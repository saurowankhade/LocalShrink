import { concatChunks, splitIntoChunks } from '../shared/base64';
import { compressFileBytes } from '../compression/index';
import type {
  CompressionProgress,
  CompressionResultMeta,
  OffscreenRequest,
} from '../shared/types';

// Chrome MV3 offscreen documents are non-rendered background pages where native
// requestAnimationFrame() never fires, which causes pdf.js page.render() to stall forever.
// Redirect rAF to a macrotask timer inside this offscreen document only.
if (typeof globalThis.requestAnimationFrame === 'function') {
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    return globalThis.setTimeout(() => cb(performance.now()), 0) as unknown as number;
  };
  globalThis.cancelAnimationFrame = (id: number): void => {
    globalThis.clearTimeout(id);
  };
}

interface JobState {
  uploadChunks: string[];
  expectedChunks: number;
  receivedChunks: number;
  progress: CompressionProgress;
  resultChunks?: string[];
  resultMeta?: CompressionResultMeta;
  touchedAt: number;
}

const jobs = new Map<string, JobState>();
const JOB_TTL_MS = 5 * 60 * 1000;

function cleanupStaleJobs() {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.touchedAt > JOB_TTL_MS) {
      jobs.delete(id);
    }
  }
}

setInterval(cleanupStaleJobs, 60 * 1000);

function getOrCreateJob(jobId: string, totalChunks = 0): JobState {
  let job = jobs.get(jobId);
  if (!job) {
    job = {
      uploadChunks: new Array(totalChunks),
      expectedChunks: totalChunks,
      receivedChunks: 0,
      progress: {
        jobId,
        status: 'uploading',
        stage: 'Preparing file…',
        percent: 5,
      },
      touchedAt: Date.now(),
    };
    jobs.set(jobId, job);
  }
  job.touchedAt = Date.now();
  return job;
}

chrome.runtime.onMessage.addListener((message: OffscreenRequest, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  if (message.type === 'PING') {
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'COMPRESS_UPLOAD_CHUNK') {
    const job = getOrCreateJob(message.jobId, message.totalChunks);
    if (job.uploadChunks[message.chunkIndex] === undefined) {
      job.receivedChunks++;
    }
    job.uploadChunks[message.chunkIndex] = message.data;
    job.progress.percent = Math.min(
      14,
      Math.round((job.receivedChunks / Math.max(1, job.expectedChunks)) * 14),
    );
    sendResponse({ ok: true, receivedChunks: job.receivedChunks });
    return false;
  }

  if (message.type === 'COMPRESS_START') {
    const job = jobs.get(message.jobId);
    if (!job) {
      sendResponse({ ok: false, error: 'Upload buffer not found.' });
      return false;
    }
    job.touchedAt = Date.now();
    job.progress = {
      jobId: message.jobId,
      status: 'running',
      stage: 'Starting compression…',
      percent: 15,
    };

    // Kick off async work immediately and return so the message channel never times out
    (async () => {
      try {
        const inputBytes = concatChunks(job.uploadChunks);
        // Free upload base64 chunks immediately to cut peak RAM in half
        job.uploadChunks = [];

        const workerSrc = chrome.runtime.getURL('assets/pdf.worker.mjs');
        const result = await compressFileBytes(inputBytes, message.meta, message.options, {
          pdfWorkerSrc: workerSrc,
          onProgress: (stage, percent) => {
            job.touchedAt = Date.now();
            job.progress = {
              jobId: message.jobId,
              status: 'running',
              stage,
              percent,
            };
          },
        });

        const resultChunks = splitIntoChunks(result.bytes);
        const { bytes: _omit, ...meta } = result;
        job.resultChunks = resultChunks;
        job.resultMeta = meta;
        job.touchedAt = Date.now();
        job.progress = {
          jobId: message.jobId,
          status: 'done',
          stage: 'Done',
          percent: 100,
          resultMeta: meta,
          totalResultChunks: resultChunks.length,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        job.touchedAt = Date.now();
        job.progress = {
          jobId: message.jobId,
          status: 'error',
          stage: 'Failed',
          percent: 0,
          error: msg,
        };
      }
    })();

    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'COMPRESS_STATUS') {
    const job = jobs.get(message.jobId);
    if (!job) {
      sendResponse({ ok: false, error: 'Compression job expired or missing.' });
      return false;
    }
    job.touchedAt = Date.now();
    sendResponse({ ok: true, progress: job.progress });
    return false;
  }

  if (message.type === 'COMPRESS_DOWNLOAD_CHUNK') {
    const job = jobs.get(message.jobId);
    if (!job || !job.resultChunks || job.resultChunks[message.chunkIndex] === undefined) {
      sendResponse({ ok: false, error: 'Result chunk unavailable.' });
      return false;
    }
    job.touchedAt = Date.now();
    sendResponse({ ok: true, data: job.resultChunks[message.chunkIndex] });
    return false;
  }

  if (message.type === 'COMPRESS_RELEASE') {
    jobs.delete(message.jobId);
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
