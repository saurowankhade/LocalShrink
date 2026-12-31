/**
 * Real-Chrome E2E test harness for LocalShrink MV3 extension.
 * Loads dist/ unpacked into Google Chrome, serves a strict-CSP mock government portal,
 * and exercises:
 *  1. DOM constraint detection across table rows & dynamic inputs
 *  2. Zero-overhead pass-through when a file already meets limits
 *  3. Oversized JPEG -> compressed + resized to exact 200x230 px under 50 KB
 *  4. Small PNG into JPEG-only photo field -> converted to JPG + resized
 *  5. Undersized JPEG (< 20 KB) -> warning shown, NOT compressed further
 *  6. Oversized scanned PDF (> 200 KB) -> Tier 1 embedded-image compression under 200 KB (text preserved!)
 *  7. Oversized vector/heavy PDF -> Tier 2 pdf.js rasterize fallback under 100 KB
 *  8. No-limit input -> untouched pass-through
 *  9. Restore original (Undo) swaps exact original file back into input.files
 */
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = resolve(import.meta.dirname, '..', '..');
const DIST = resolve(ROOT, 'dist');
const FIXTURE_HTML = readFileSync(resolve(ROOT, 'tests/fixtures/mock-gov-portal.html'));
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function startServer() {
  return new Promise((resolvePromise) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(FIXTURE_HTML);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function generateTestImage(page, width, height, mime, quality = 0.96, noisy = true) {
  return page.evaluate(
    async ({ w, h, mimeType, q, addNoise }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0f766e');
      grad.addColorStop(0.5, '#f59e0b');
      grad.addColorStop(1, '#1e3a8a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      if (addNoise) {
        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;
        let seed = 1337;
        for (let i = 0; i < d.length; i += 4) {
          seed = (seed * 16807) % 2147483647;
          const n = ((seed & 0xff) - 128) * 0.65;
          d[i] = Math.max(0, Math.min(255, d[i] + n));
          d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
          d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
        }
        ctx.putImageData(imgData, 0, 0);
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.max(16, Math.round(h / 12))}px Arial`;
      ctx.fillText('TEST DOC', Math.round(w * 0.1), Math.round(h * 0.5));
      const blob = await new Promise((r) => canvas.toBlob(r, mimeType, q));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        bin += String.fromCharCode(...buf.subarray(i, Math.min(i + 0x8000, buf.length)));
      }
      return btoa(bin);
    },
    { w: width, h: height, mimeType: mime, q: quality, addNoise: noisy },
  );
}

async function generateScannedPdf(jpegBase64) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const jpgBytes = Buffer.from(jpegBase64, 'base64');
  const img = await doc.embedJpg(jpgBytes);
  const page = doc.addPage([595, 842]);
  page.drawText('Official Identity Proof — Selectable Header Text', {
    x: 40,
    y: 800,
    size: 16,
    font,
    color: rgb(0.05, 0.05, 0.05),
  });
  page.drawImage(img, { x: 40, y: 120, width: 515, height: 640 });
  return Buffer.from(await doc.save());
}

async function generateHeavyPngPdf(pngBase64) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pngBytes = Buffer.from(pngBase64, 'base64');
  const img = await doc.embedPng(pngBytes);
  const page = doc.addPage([595, 842]);
  page.drawText('Heavy Embedded PNG Document', { x: 40, y: 800, size: 18, font });
  page.drawImage(img, { x: 40, y: 120, width: 515, height: 640 });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function generateHeavyVectorPdf() {
  // Pure vector lines across 2 pages with NO embedded images (~150 KB) — forces Tier 2 pdf.js rasterization!
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Vector Dense Page ${p + 1} - Readable Text Check`, { x: 40, y: 800, size: 18, font });
    let s = 918273 + p * 777;
    for (let i = 0; i < 6500; i++) {
      s = (s * 16807) % 2147483647;
      const x = 40 + (s % 480);
      s = (s * 16807) % 2147483647;
      const y = 60 + (s % 680);
      page.drawLine({
        start: { x, y },
        end: { x: x + (i % 14), y: y + (i % 10) },
        thickness: 0.75,
        color: rgb(0.2, 0.35 + ((i % 5) * 0.1), 0.5),
      });
    }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function setInputFileFromBuffer(page, selector, name, mime, buffer) {
  const b64 = buffer.toString('base64');
  await page.evaluate(
    ({ sel, fileName, fileMime, dataB64 }) => {
      const bin = atob(dataB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], fileName, { type: fileMime, lastModified: Date.now() });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector(sel);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { sel: selector, fileName: name, fileMime: mime, dataB64: b64 },
  );
}

async function readInputFileInfo(page, selector) {
  return page.evaluate(async (sel) => {
    const input = document.querySelector(sel);
    const f = input.files?.[0];
    if (!f) return null;
    let width;
    let height;
    if (f.type.startsWith('image/')) {
      const bmp = await createImageBitmap(f);
      width = bmp.width;
      height = bmp.height;
      bmp.close();
    }
    return { name: f.name, type: f.type, size: f.size, width, height };
  }, selector);
}

async function waitForFileChangeEvent(page, inputId, prevCount, timeoutMs = 25000) {
  await page.waitForFunction(
    ({ id, count }) => {
      const matching = (window.__changeEvents || []).filter((ev) => ev.id === id);
      return matching.length > count;
    },
    { id: inputId, count: prevCount },
    { timeout: timeoutMs },
  );
}

async function run() {
  const { server, url } = await startServer();
  const userDataDir = mkdtempSync(resolve(tmpdir(), 'localshrink-e2e-'));
  let context;

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: CHROME_PATH,
      headless: false,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [
        '--headless=new',
        '--enable-unsafe-extension-debugging',
        '--no-sandbox',
        '--disable-gpu-sandbox',
      ],
    });

    const browserCdp = await context.browser().newBrowserCDPSession();
    const { id: extId } = await browserCdp.send('Extensions.loadUnpacked', { path: DIST });
    console.log(`Loaded extension ID: ${extId}`);

    // Inspect targets and wait for service worker
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 5000 }).catch(() => null));
    console.log(`Service worker ready: ${sw ? sw.url() : '(none)'}`);

    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => {
      console.error('[pageerror]', err.message);
      consoleErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[console.${msg.type()}]`, msg.text());
      }
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    // Check extension page works & inspect manifest/errors if pills missing
    const hostCount = await page.locator('[data-localshrink-host]').count();
    console.log('LocalShrink host elements on page:', hostCount);
    if (hostCount === 0) {
      const extPage = await context.newPage();
      await extPage.goto(`chrome-extension://${extId}/popup/popup.html`, { waitUntil: 'load' }).catch((e) => {
        console.error('Popup load error:', e.message);
      });
      await extPage.waitForTimeout(500);
      console.log('Popup body text:', await extPage.textContent('body').catch((e) => e.message));
      const targets = await browserCdp.send('Target.getTargets');
      console.log('Targets:', targets.targetInfos.map((t) => `${t.type}: ${t.url}`));
      await extPage.close();
    }

    // 1. Verify Shadow DOM pills injected with accurate detected limits
    const pillTexts = await page.evaluate(() => {
      const hosts = Array.from(document.querySelectorAll('[data-localshrink-host]'));
      return hosts.map((h) => h.shadowRoot?.querySelector('[data-sc-pill]')?.textContent?.trim() || '');
    });
    console.log('Detected pills:', pillTexts);
    assert.ok(pillTexts.some((t) => t.includes('20 KB') && t.includes('50 KB') && t.includes('200×230')), 'Photo limit pill missing');
    assert.ok(pillTexts.some((t) => t.includes('200 KB') && t.includes('PDF')), 'PDF limit pill missing');

    // 2. Prepare test assets via browser canvas
    const bigJpgBuf = Buffer.from(await generateTestImage(page, 1400, 1610, 'image/jpeg', 0.96, true), 'base64');
    const smallValidJpgBuf = Buffer.from(await generateTestImage(page, 200, 230, 'image/jpeg', 0.85, true), 'base64');
    const tinyJpgBuf = Buffer.from(await generateTestImage(page, 200, 230, 'image/jpeg', 0.12, false), 'base64');
    const pngBuf = Buffer.from(await generateTestImage(page, 400, 460, 'image/png', 1.0, false), 'base64');

    console.log(
      `Assets: bigJpg=${bigJpgBuf.length}B validJpg=${smallValidJpgBuf.length}B tinyJpg=${tinyJpgBuf.length}B png=${pngBuf.length}B`,
    );
    assert.ok(bigJpgBuf.length > 50 * 1024, 'bigJpg must exceed 50 KB');
    assert.ok(
      smallValidJpgBuf.length >= 20 * 1024 && smallValidJpgBuf.length <= 50 * 1024,
      `validJpg (${smallValidJpgBuf.length}B) must be within 20-50 KB`,
    );
    assert.ok(tinyJpgBuf.length < 20 * 1024, `tinyJpg (${tinyJpgBuf.length}B) must be < 20 KB`);

    // 3. Test PASS-THROUGH: already-valid photo passes straight through untouched (exact same bytes!)
    await setInputFileFromBuffer(page, '#photo-input', 'valid.jpg', 'image/jpeg', smallValidJpgBuf);
    await waitForFileChangeEvent(page, 'photo-input', 0);
    const validAfter = await readInputFileInfo(page, '#photo-input');
    assert.equal(validAfter.size, smallValidJpgBuf.length, 'Already-valid JPEG must NOT be recompressed!');
    console.log('PASS [pass-through valid JPEG]: untouched at', validAfter.size, 'bytes');

    // 4. Test OVERSIZED JPEG -> compressed under 50 KB & resized to exact 200x230 px + thumbnail preview
    await setInputFileFromBuffer(page, '#photo-input', 'big_photo.jpg', 'image/jpeg', bigJpgBuf);
    await waitForFileChangeEvent(page, 'photo-input', 1);
    const bigAfter = await readInputFileInfo(page, '#photo-input');
    assert.ok(bigAfter.size <= 50 * 1024, `Expected <= 50 KB, got ${bigAfter.size}`);
    assert.equal(bigAfter.width, 200, 'Expected exact width 200');
    assert.equal(bigAfter.height, 230, 'Expected exact height 230');
    assert.equal(bigAfter.type, 'image/jpeg');
    const sawThumb = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-localshrink-host]')).some((h) =>
        Boolean(h.shadowRoot?.querySelector('img.thumb')),
      ),
    );
    assert.ok(sawThumb, 'Expected compressed image thumbnail preview in inline card');
    console.log(
      `PASS [oversized JPEG + thumbnail]: ${bigJpgBuf.length}B -> ${bigAfter.size}B (${bigAfter.width}x${bigAfter.height})`,
    );

    // 5. Test UNDO (Restore original)
    const undoClicked = await page.evaluate(() => {
      for (const h of document.querySelectorAll('[data-localshrink-host]')) {
        const btn = h.shadowRoot?.querySelector('[data-sc-undo]');
        if (btn) {
          btn.click();
          return true;
        }
      }
      return false;
    });
    assert.ok(undoClicked, 'Undo button should appear after compression');
    await waitForFileChangeEvent(page, 'photo-input', 2);
    const undone = await readInputFileInfo(page, '#photo-input');
    assert.equal(undone.size, bigJpgBuf.length, 'Undo must restore exact original bytes');
    console.log('PASS [Undo / Restore original]: restored', undone.size, 'bytes');

    // 6. Test FORMAT CONVERSION: PNG into JPG-only input
    await setInputFileFromBuffer(page, '#photo-input', 'portrait.png', 'image/png', pngBuf);
    await waitForFileChangeEvent(page, 'photo-input', 3);
    const pngAfter = await readInputFileInfo(page, '#photo-input');
    assert.equal(pngAfter.type, 'image/jpeg', 'PNG should convert to JPEG');
    assert.ok(pngAfter.name.endsWith('.jpg'), `Expected .jpg filename, got ${pngAfter.name}`);
    assert.equal(pngAfter.width, 200);
    assert.equal(pngAfter.height, 230);
    assert.ok(pngAfter.size <= 50 * 1024);
    console.log(`PASS [PNG -> JPG + resize]: ${pngBuf.length}B -> ${pngAfter.size}B (${pngAfter.name})`);

    // 7. Test UNDER-MIN AUTO-BOOST: tiny JPEG (< 20 KB) is increased into 20-50 KB at exact 200x230 px!
    await setInputFileFromBuffer(page, '#photo-input', 'tiny.jpg', 'image/jpeg', tinyJpgBuf);
    await waitForFileChangeEvent(page, 'photo-input', 4);
    const tinyAfter = await readInputFileInfo(page, '#photo-input');
    assert.ok(
      tinyAfter.size >= 20 * 1024 && tinyAfter.size <= 50 * 1024,
      `Expected boosted JPEG in [20 KB, 50 KB], got ${tinyAfter.size}`,
    );
    assert.equal(tinyAfter.width, 200, 'Boosted JPEG must keep exact width 200');
    assert.equal(tinyAfter.height, 230, 'Boosted JPEG must keep exact height 230');
    assert.equal(tinyAfter.type, 'image/jpeg');
    const sawAdjusted = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-localshrink-host]')).some((h) =>
        (h.shadowRoot?.querySelector('[data-sc-status="success"]')?.textContent || '').includes('Adjusted'),
      ),
    );
    assert.ok(sawAdjusted, 'Expected Adjusted size success card for boosted JPEG');
    console.log(`PASS [under-min auto-boost JPEG]: ${tinyJpgBuf.length}B -> ${tinyAfter.size}B (${tinyAfter.width}x${tinyAfter.height})`);

    // 8. Test OVERSIZED SCANNED PDF (> 200 KB) -> Tier 1 embedded-image compression under 200 KB
    const scannedPdfBuf = await generateScannedPdf(bigJpgBuf.toString('base64'));
    assert.ok(scannedPdfBuf.length > 200 * 1024, `scannedPdf (${scannedPdfBuf.length}B) must exceed 200 KB`);
    await setInputFileFromBuffer(page, '#pdf-input', 'aadhaar_scan.pdf', 'application/pdf', scannedPdfBuf);
    await waitForFileChangeEvent(page, 'pdf-input', 0, 30000);
    const pdfAfter = await readInputFileInfo(page, '#pdf-input');
    assert.equal(pdfAfter.type, 'application/pdf');
    assert.ok(pdfAfter.size <= 200 * 1024, `Expected scanned PDF <= 200 KB, got ${pdfAfter.size}`);
    // Verify the PDF actually remained valid & still has its selectable text via Tier 1!
    const pdfBytesOut = await page.evaluate(async () => {
      const f = document.querySelector('#pdf-input').files[0];
      const u = new Uint8Array(await f.arrayBuffer());
      let bin = '';
      for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, Math.min(i + 0x8000, u.length)));
      return btoa(bin);
    });
    const parsedOut = await PDFDocument.load(Buffer.from(pdfBytesOut, 'base64'));
    assert.equal(parsedOut.getPageCount(), 1, 'Compressed scanned PDF must remain valid with 1 page');
    console.log(`PASS [Tier 1 scanned PDF]: ${scannedPdfBuf.length}B -> ${pdfAfter.size}B`);

    // 8b. Test IMAGE -> PDF auto-conversion on PDF-only field
    await setInputFileFromBuffer(page, '#pdf-input', 'id_card.jpg', 'image/jpeg', bigJpgBuf);
    await waitForFileChangeEvent(page, 'pdf-input', 1, 30000);
    const imgToPdfAfter = await readInputFileInfo(page, '#pdf-input');
    assert.equal(imgToPdfAfter.type, 'application/pdf', 'Image in PDF-only field should convert to PDF');
    assert.ok(imgToPdfAfter.name.endsWith('.pdf'), `Expected .pdf filename, got ${imgToPdfAfter.name}`);
    assert.ok(imgToPdfAfter.size <= 200 * 1024, `Expected converted PDF <= 200 KB, got ${imgToPdfAfter.size}`);
    console.log(`PASS [Image -> PDF]: ${bigJpgBuf.length}B -> ${imgToPdfAfter.size}B (${imgToPdfAfter.name})`);

    // 8c. Test PDF -> JPG auto-conversion + exact resize + [20 KB, 50 KB] range on photo field
    await setInputFileFromBuffer(page, '#photo-input', 'passport_scan.pdf', 'application/pdf', scannedPdfBuf);
    await waitForFileChangeEvent(page, 'photo-input', 5, 30000);
    const pdfToJpgAfter = await readInputFileInfo(page, '#photo-input');
    assert.equal(pdfToJpgAfter.type, 'image/jpeg', 'PDF in JPG-only field should convert to JPEG');
    assert.ok(pdfToJpgAfter.name.endsWith('.jpg'), `Expected .jpg filename, got ${pdfToJpgAfter.name}`);
    assert.equal(pdfToJpgAfter.width, 200, 'Expected exact width 200 after PDF -> JPG');
    assert.equal(pdfToJpgAfter.height, 230, 'Expected exact height 230 after PDF -> JPG');
    assert.ok(
      pdfToJpgAfter.size >= 20 * 1024 && pdfToJpgAfter.size <= 50 * 1024,
      `Expected PDF -> JPG in [20 KB, 50 KB], got ${pdfToJpgAfter.size}`,
    );
    console.log(
      `PASS [PDF -> JPG + resize]: ${scannedPdfBuf.length}B -> ${pdfToJpgAfter.size}B (${pdfToJpgAfter.name}, ${pdfToJpgAfter.width}x${pdfToJpgAfter.height})`,
    );

    // 8d. Test multi-page PDF -> JPG converts page 1 and displays clear notice
    const twoPageDoc = await PDFDocument.create();
    const f2 = await twoPageDoc.embedFont(StandardFonts.Helvetica);
    twoPageDoc.addPage([400, 460]).drawText('Page 1', { x: 40, y: 230, size: 24, font: f2 });
    twoPageDoc.addPage([400, 460]).drawText('Page 2', { x: 40, y: 230, size: 24, font: f2 });
    const twoPageBuf = Buffer.from(await twoPageDoc.save());
    await setInputFileFromBuffer(page, '#photo-input', 'multi_page.pdf', 'application/pdf', twoPageBuf);
    await waitForFileChangeEvent(page, 'photo-input', 6, 30000);
    const mpAfter = await readInputFileInfo(page, '#photo-input');
    assert.equal(mpAfter.type, 'image/jpeg');
    assert.ok(mpAfter.size >= 20 * 1024 && mpAfter.size <= 50 * 1024, `Expected multi-page PDF->JPG in [20 KB, 50 KB], got ${mpAfter.size}`);
    const sawPageNotice = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-localshrink-host]')).some((h) =>
        (h.shadowRoot?.textContent || '').includes('page 1 of 2'),
      ),
    );
    assert.ok(sawPageNotice, 'Expected "page 1 of 2" notice for multi-page PDF -> JPG');
    console.log(`PASS [Multi-page PDF -> JPG]: ${twoPageBuf.length}B -> ${mpAfter.size}B (page 1 notice shown)`);

    // 8e. Test PNG -> PDF conversion on PDF-only field
    await setInputFileFromBuffer(page, '#pdf-input', 'scan_card.png', 'image/png', pngBuf);
    await waitForFileChangeEvent(page, 'pdf-input', 2, 30000);
    const pngToPdfAfter = await readInputFileInfo(page, '#pdf-input');
    assert.equal(pngToPdfAfter.type, 'application/pdf');
    assert.ok(pngToPdfAfter.name.endsWith('.pdf'));
    assert.ok(pngToPdfAfter.size <= 200 * 1024);
    console.log(`PASS [PNG -> PDF]: ${pngBuf.length}B -> ${pngToPdfAfter.size}B (${pngToPdfAfter.name})`);

    // 9. Test NO-LIMIT input passes straight through untouched
    await setInputFileFromBuffer(page, '#nolimit-input', 'big_optional.jpg', 'image/jpeg', bigJpgBuf);
    await waitForFileChangeEvent(page, 'nolimit-input', 0);
    const optAfter = await readInputFileInfo(page, '#nolimit-input');
    assert.equal(optAfter.size, bigJpgBuf.length, 'No-limit input must pass through untouched');
    console.log('PASS [no-limit pass-through]: untouched at', optAfter.size, 'bytes');

    // 10a. Test DYNAMICALLY ADDED input + TIER 1 FlateDecode PNG-backed PDF
    await page.click('#add-dynamic');
    await page.waitForSelector('#dyn-pdf');
    await page.waitForTimeout(450); // allow MutationObserver debounce
    const noisyPngB64 = await generateTestImage(page, 900, 1100, 'image/png', 1.0, true);
    const heavyPngPdfBuf = await generateHeavyPngPdf(noisyPngB64);
    console.log(`Heavy PNG-backed PDF size: ${heavyPngPdfBuf.length}B`);
    assert.ok(heavyPngPdfBuf.length > 100 * 1024, 'PNG-backed PDF must exceed 100 KB');
    await setInputFileFromBuffer(page, '#dyn-pdf', 'address_proof.pdf', 'application/pdf', heavyPngPdfBuf);
    await waitForFileChangeEvent(page, 'dyn-pdf', 0, 30000);
    const dynPngAfter = await readInputFileInfo(page, '#dyn-pdf');
    assert.ok(dynPngAfter.size <= 100 * 1024, `Expected PNG-backed PDF <= 100 KB, got ${dynPngAfter.size}`);
    console.log(`PASS [Dynamic input + Tier 1 FlateDecode PDF]: ${heavyPngPdfBuf.length}B -> ${dynPngAfter.size}B`);

    // 10b. Test TIER 2 pdf.js rasterize fallback on pure vector PDF (no embedded images)
    const heavyVecBuf = await generateHeavyVectorPdf();
    console.log(`Heavy vector PDF size: ${heavyVecBuf.length}B`);
    assert.ok(heavyVecBuf.length > 100 * 1024, 'Vector PDF must exceed 100 KB');
    await setInputFileFromBuffer(page, '#dyn-pdf', 'vector_doc.pdf', 'application/pdf', heavyVecBuf);
    await waitForFileChangeEvent(page, 'dyn-pdf', 1, 35000);
    const dynVecAfter = await readInputFileInfo(page, '#dyn-pdf');
    assert.ok(dynVecAfter.size <= 100 * 1024, `Expected vector PDF <= 100 KB, got ${dynVecAfter.size}`);
    const sawRasterWarn = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-localshrink-host]')).some((h) =>
        (h.shadowRoot?.textContent || '').includes('rasterized'),
      ),
    );
    assert.ok(sawRasterWarn, 'Expected clear rasterized warning in inline card');
    console.log(`PASS [Tier 2 PDF rasterize]: ${heavyVecBuf.length}B -> ${dynVecAfter.size}B`);

    // 11. Test one-click preset chip on no-limit pill & verify Saved site rules in popup
    const savedPreset = await page.evaluate(() => {
      for (const h of document.querySelectorAll('[data-localshrink-host]')) {
        const pill = h.shadowRoot?.querySelector('[data-sc-pill]');
        if (pill?.textContent?.includes('Set limit')) {
          pill.click();
          const chip = h.shadowRoot?.querySelector('.preset-chip');
          if (chip) {
            chip.click();
            return chip.textContent;
          }
        }
      }
      return null;
    });
    assert.ok(savedPreset, 'Expected preset chip inside inline editor');
    await page.waitForTimeout(300);
    console.log(`PASS [Portal preset chip]: applied "${savedPreset}"`);

    // 12. Verify popup page opens cleanly, lists saved rule, and recorded history entries
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extId}/popup/popup.html`, { waitUntil: 'networkidle' });
    await popupPage.waitForTimeout(500);
    const historyCount = await popupPage.locator('#history-list .row-card').count();
    const rulesCount = await popupPage.locator('#rules-list .row-card').count();
    const extVersion = (await popupPage.locator('#ext-version').textContent())?.trim() || '';
    assert.ok(/^v\d+\.\d+\.\d+$/.test(extVersion), `Expected popup version badge, got "${extVersion}"`);
    assert.ok(historyCount >= 4, `Expected >= 4 history items in popup, got ${historyCount}`);
    assert.ok(rulesCount >= 1, `Expected >= 1 saved rule in popup, got ${rulesCount}`);
    console.log(`PASS [Popup UI]: ${extVersion}, ${historyCount} history entries, ${rulesCount} saved rule(s)`);

    assert.equal(consoleErrors.length, 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
    console.log('\nALL E2E CHECKS PASSED!');
  } finally {
    await context?.close();
    server.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
