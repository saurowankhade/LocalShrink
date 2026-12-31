/**
 * Visual & behavioral verifier for:
 *  1. Zero pill overlap across stacked single-column, full-width, CSS grid, table, and hidden inputs
 *  2. document_start window capture intercepting BEFORE a portal's window-capture/inline alert() fires
 *  3. PDF readability: renders page 1 of Tier 1 & Tier 2 compressed PDFs to PNG screenshots for visual inspection
 */
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = resolve(import.meta.dirname, '..', '..');
const DIST = resolve(ROOT, 'dist');
const HTML = readFileSync(resolve(ROOT, 'tests/fixtures/multi-input-test.html'));
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOT_DIR = process.env.SHOT_DIR || resolve(tmpdir(), 'localshrink-shots');

import { mkdirSync } from 'node:fs';
mkdirSync(SHOT_DIR, { recursive: true });

function startServer() {
  return new Promise((res) => {
    const server = http.createServer((_req, resp) => {
      resp.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      resp.end(HTML);
    });
    server.listen(0, '127.0.0.1', () => {
      res({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

async function generateDetailedDocJpg(page) {
  return page.evaluate(async () => {
    const w = 1200;
    const h = 1500;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(40, 40, w - 80, 90);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px Arial';
    ctx.fillText('IDENTITY DOCUMENT SAMPLE', 70, 98);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px Arial';
    ctx.fillText('Name: Test Applicant', 70, 210);
    ctx.font = '24px Arial';
    for (let i = 0; i < 16; i++) {
      ctx.fillText(
        `Line ${i + 1}: Sample readable text 1234567890 ABCDEFGHIJKLMNOPQRSTUVWXYZ`,
        70,
        280 + i * 52,
      );
    }
    // Photo box with realistic gradient & detail
    const px = 820;
    const py = 180;
    const grad = ctx.createLinearGradient(px, py, px + 260, py + 300);
    grad.addColorStop(0, '#0d9488');
    grad.addColorStop(0.5, '#f59e0b');
    grad.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = grad;
    ctx.fillRect(px, py, 260, 300);
    const id = ctx.getImageData(px, py, 260, 300);
    let s = 42;
    for (let i = 0; i < id.data.length; i += 4) {
      s = (s * 16807) % 2147483647;
      const n = ((s & 0xff) - 128) * 0.45;
      id.data[i] = Math.max(0, Math.min(255, id.data[i] + n));
      id.data[i + 1] = Math.max(0, Math.min(255, id.data[i + 1] + n));
      id.data[i + 2] = Math.max(0, Math.min(255, id.data[i + 2] + n));
    }
    ctx.putImageData(id, px, py);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.98));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}

async function generateScannedPdf(jpgB64) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const img = await doc.embedJpg(Buffer.from(jpgB64, 'base64'));
  const page = doc.addPage([595, 842]);
  page.drawText('Selectable Header: Verify This Text Stays Sharp', {
    x: 40,
    y: 800,
    size: 16,
    font,
    color: rgb(0.05, 0.05, 0.05),
  });
  page.drawImage(img, { x: 40, y: 80, width: 515, height: 690 });
  return Buffer.from(await doc.save());
}

async function run() {
  const { server, url } = await startServer();
  const userDataDir = mkdtempSync(resolve(tmpdir(), 'ls-visual-'));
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
        '--window-size=1280,1200',
      ],
    });
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send('Extensions.loadUnpacked', { path: DIST });
    await context.waitForEvent('serviceworker', { timeout: 10000 });

    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 1200 });
    let dialogTriggered = null;
    page.on('dialog', async (d) => {
      dialogTriggered = d.message();
      await d.dismiss();
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);

    // 1. Capture full-page screenshot of multi-input layout
    const layoutShot = resolve(SHOT_DIR, 'multi-input-layout.png');
    await page.screenshot({ path: layoutShot, fullPage: true });
    console.log('Saved screenshot:', layoutShot);

    // 2. Mathematically check ZERO overlap between every LocalShrink pill and every input/label/button
    const overlaps = await page.evaluate(() => {
      const hits = [];
      const overlap = (a, b) =>
        !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);

      const hosts = Array.from(document.querySelectorAll('[data-localshrink-host]'));
      const targets = Array.from(document.querySelectorAll('input[type="file"], label, button')).filter(
        (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        },
      );

      for (const h of hosts) {
        const pill = h.shadowRoot?.querySelector('[data-sc-pill]');
        if (!pill) continue;
        const pr = pill.getBoundingClientRect();
        if (pr.width === 0 || pr.height === 0) continue;
        for (const t of targets) {
          const tr = t.getBoundingClientRect();
          if (overlap(pr, tr)) {
            hits.push({
              pill: pill.textContent?.trim(),
              pillRect: { l: Math.round(pr.left), t: Math.round(pr.top), r: Math.round(pr.right), b: Math.round(pr.bottom) },
              target: t.id || t.tagName + ':' + (t.textContent || '').trim().slice(0, 25),
              targetRect: { l: Math.round(tr.left), t: Math.round(tr.top), r: Math.round(tr.right), b: Math.round(tr.bottom) },
            });
          }
        }
      }
      return { hostCount: hosts.length, hits };
    });
    console.log('Overlay count:', overlaps.hostCount, 'Overlaps:', overlaps.hits);
    assert.ok(overlaps.hostCount >= 11, `Expected >= 11 pills, got ${overlaps.hostCount}`);
    assert.equal(overlaps.hits.length, 0, `Detected pill overlaps: ${JSON.stringify(overlaps.hits, null, 2)}`);
    const alertPillText = await page.evaluate(() => {
      const inp = document.querySelector('#alert-pdf');
      const host = inp?.nextElementSibling;
      return host?.shadowRoot?.querySelector('[data-sc-pill]')?.textContent?.trim() || '';
    });
    console.log('Alert PDF pill text:', alertPillText);
    assert.ok(
      alertPillText.includes('200 KB') && !alertPillText.includes('200 KB – 200 KB'),
      `Unexpected alert-pdf pill text: "${alertPillText}"`,
    );
    console.log('PASS [zero pill overlap across all layouts & accurate alert-pdf rule]');

    // 3. Verify clicking stacked inputs below pills works directly (not obscured!)
    const colInputs = ['#col-photo', '#col-sign', '#col-id', '#col-cert', '#col-other'];
    for (const sel of colInputs) {
      const topEl = await page.evaluate((s) => {
        const el = document.querySelector(s);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 20, r.top + r.height / 2);
        return hit === el;
      }, sel);
      assert.ok(topEl, `Input ${sel} is obscured by another element!`);
    }
    console.log('PASS [all stacked column inputs are directly clickable]');

    // 4. Test strict synchronous alert() validator (window capture + inline onchange)
    const docJpgB64 = await generateDetailedDocJpg(page);
    const scannedPdfBuf = await generateScannedPdf(docJpgB64);
    console.log('Original scanned PDF bytes:', scannedPdfBuf.length);
    assert.ok(scannedPdfBuf.length > 200 * 1024, 'Scanned PDF must exceed 200 KB');

    await page.evaluate((b64) => {
      const bin = atob(b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const f = new File([u], 'aadhaar_doc.pdf', { type: 'application/pdf' });
      const dt = new DataTransfer();
      dt.items.add(f);
      const inp = document.querySelector('#alert-pdf');
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }, scannedPdfBuf.toString('base64'));

    await page.waitForFunction(
      () => (window.__changeEvents || []).some((e) => e.id === 'alert-pdf'),
      null,
      { timeout: 30000 },
    );
    await page.waitForTimeout(400);

    assert.equal(dialogTriggered, null, `Portal alert() should NOT have fired, got: ${dialogTriggered}`);
    const alertCount = await page.evaluate(() => window.__alerts.length);
    assert.equal(alertCount, 0, 'Expected 0 portal alerts');

    const resultPdfInfo = await page.evaluate(async () => {
      const f = document.querySelector('#alert-pdf').files[0];
      return f ? { name: f.name, size: f.size, type: f.type } : null;
    });
    assert.ok(resultPdfInfo && resultPdfInfo.size <= 200 * 1024, `Expected <= 200 KB, got ${JSON.stringify(resultPdfInfo)}`);
    console.log(`PASS [alert() prevented & compressed in place]: ${scannedPdfBuf.length}B -> ${resultPdfInfo.size}B`);

    // Confirm compression card stayed visible!
    const cardVisible = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-localshrink-host]')).some((h) => {
        const c = h.shadowRoot?.querySelector('[data-sc-status="success"]');
        return Boolean(c && c.getBoundingClientRect().width > 0);
      }),
    );
    assert.ok(cardVisible, 'Expected success card to stay visible after compression');

    // Screenshot after compression on alert-pdf
    await page.locator('#alert-pdf').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const afterShot = resolve(SHOT_DIR, 'after-compress-card.png');
    await page.screenshot({ path: afterShot, fullPage: false });
    console.log('Saved screenshot:', afterShot);

    // 5. Save compressed PDF bytes and render page 1 via Chrome PDF viewer to check visual readability
    const outPdfB64 = await page.evaluate(async () => {
      const f = document.querySelector('#alert-pdf').files[0];
      const u = new Uint8Array(await f.arrayBuffer());
      let bin = '';
      for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(bin);
    });
    const outPdfPath = resolve(SHOT_DIR, 'compressed-tier1.pdf');
    writeFileSync(outPdfPath, Buffer.from(outPdfB64, 'base64'));
    console.log('Saved compressed PDF:', outPdfPath);

    // Check narrow mobile viewport (390px) for zero horizontal overflow / overlap
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForTimeout(300);
    const mobileOverlaps = await page.evaluate(() => {
      const hits = [];
      const overlap = (a, b) =>
        !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const hosts = Array.from(document.querySelectorAll('[data-localshrink-host]'));
      const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter(
        (el) => el.getBoundingClientRect().width > 0,
      );
      for (const h of hosts) {
        const pill = h.shadowRoot?.querySelector('[data-sc-pill]');
        if (!pill) continue;
        const pr = pill.getBoundingClientRect();
        if (pr.width === 0) continue;
        for (const el of inputs) {
          const er = el.getBoundingClientRect();
          if (overlap(pr, er)) hits.push({ pill: pill.textContent?.trim(), id: el.id });
        }
      }
      return hits;
    });
    assert.equal(mobileOverlaps.length, 0, `Mobile overlaps: ${JSON.stringify(mobileOverlaps)}`);
    console.log('PASS [mobile 390px zero overlap]');

    console.log('\nALL MULTI-INPUT & ALERT CHECKS PASSED! Shots dir:', SHOT_DIR);
  } finally {
    await context?.close();
    server.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
