/**
 * Comprehensive real-Chrome E2E test for:
 *  1. Tricky real-world DOM detection patterns (ASP.NET, Parsley, Bootstrap tooltip,
 *     sibling label-row wrapper, fieldset legend, trailing max/min, spelled-out units, W:/H:, DPI)
 *  2. Under-minimum size boosting for JPEG, PNG, WebP, PDF, and Image->PDF,
 *     verifying every padded output decodes cleanly in Chrome / pdf-lib AND triggers 0 portal alerts!
 */
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const ROOT = resolve(import.meta.dirname, '..', '..');
const DIST = resolve(ROOT, 'dist');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const TEST_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>DOM & Boost Matrix</title></head>
<body>
  <input type="file" id="d-aspnet" accept=".pdf" data-val-filesize-max="204800" />
  <input type="file" id="d-parsley" accept=".pdf" data-parsley-max-file-size="300" />
  <input type="file" id="d-minmax-attr" accept=".jpg" data-min-size="20KB" data-max-size="50KB" />
  <input type="file" id="d-tooltip" accept=".jpg" data-bs-original-title="150 KB max JPG only" />

  <div class="group">
    <div class="row-head">Document Scan (from 25 kilobytes to 75 kilobytes)</div>
    <div class="row-input"><input type="file" id="d-parent-sib" accept=".pdf" /></div>
  </div>

  <fieldset>
    <legend>Supporting Docs: PDF only, 50 KB to 200 KB</legend>
    <div class="slot"><input type="file" id="d-legend-pdf" accept=".pdf" /></div>
  </fieldset>

  <div>
    <label for="d-trailing">Resume (500KB or less, PDF)</label>
    <input type="file" id="d-trailing" />
  </div>

  <div>
    <label for="d-notless">Affidavit: Must not be less than 15 KB and not exceed 45 KB</label>
    <input type="file" id="d-notless" accept=".pdf" />
  </div>

  <div>
    <label for="d-wh">Signature W: 140px H: 60px, 10-20 KB</label>
    <input type="file" id="d-wh" accept=".jpg" />
  </div>

  <div>
    <label for="d-dpi">Photo 3.5 cm x 4.5 cm @ 200 dpi, 20-50 KB</label>
    <input type="file" id="d-dpi" accept=".jpg" />
  </div>

  <!-- Boost test inputs -->
  <div>
    <label for="b-jpg">Tiny JPG Range (20 KB to 50 KB, JPG only)</label>
    <input type="file" id="b-jpg" accept=".jpg,.jpeg" />
  </div>
  <div>
    <label for="b-png">Tiny PNG Range (20 KB to 50 KB, PNG only)</label>
    <input type="file" id="b-png" accept=".png" />
  </div>
  <div>
    <label for="b-webp">Tiny WebP Range (20 KB to 50 KB, WebP only)</label>
    <input type="file" id="b-webp" accept=".webp" />
  </div>
  <div>
    <label for="b-pdf">Tiny PDF Range (50 KB to 200 KB, PDF only)</label>
    <input type="file" id="b-pdf" accept=".pdf" />
  </div>

  <script>
    window.__alerts = [];
    window.__events = [];
    window.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || el.type !== 'file') return;
      const f = el.files && el.files[0];
      if (!f) return;
      window.__events.push({ id: el.id, name: f.name, type: f.type, size: f.size });
      if (el.id === 'b-jpg' && f.size < 20 * 1024) {
        window.__alerts.push('MIN ALERT on b-jpg: ' + f.size);
        alert('MIN ALERT');
      }
      if (el.id === 'b-pdf' && f.size < 50 * 1024) {
        window.__alerts.push('MIN ALERT on b-pdf: ' + f.size);
        alert('MIN ALERT');
      }
    }, true);
  </script>
</body></html>`;

function startServer() {
  return new Promise((res) => {
    const s = http.createServer((_q, r) => {
      r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      r.end(TEST_HTML);
    });
    s.listen(0, '127.0.0.1', () => res({ server: s, url: `http://127.0.0.1:${s.address().port}/` }));
  });
}

async function getPill(page, id) {
  return page.evaluate((inputId) => {
    const el = document.getElementById(inputId);
    const next = el?.nextElementSibling;
    return next?.hasAttribute('data-localshrink-host')
      ? next.shadowRoot?.querySelector('[data-sc-pill]')?.textContent?.trim() || ''
      : '';
  }, id);
}

async function makeTinyImg(page, mime) {
  return page.evaluate(async (m) => {
    const c = document.createElement('canvas');
    c.width = 140;
    c.height = 60;
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, 140, 60);
    x.strokeStyle = '#0f172a';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(15, 42);
    x.quadraticCurveTo(55, 10, 95, 38);
    x.stroke();
    const b = await new Promise((r) => c.toBlob(r, m, 0.45));
    const u = new Uint8Array(await b.arrayBuffer());
    let bin = '';
    for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(bin);
  }, mime);
}

async function uploadAndWait(page, id, name, mime, b64) {
  const prev = await page.evaluate((i) => window.__events.filter((e) => e.id === i).length, id);
  await page.evaluate(
    ({ inputId, fn, fm, data }) => {
      const bin = atob(data);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const f = new File([u], fn, { type: fm });
      const dt = new DataTransfer();
      dt.items.add(f);
      const inp = document.getElementById(inputId);
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { inputId: id, fn: name, fm: mime, data: b64 },
  );
  await page.waitForFunction(
    ({ inputId, count }) => window.__events.filter((e) => e.id === inputId).length > count,
    { inputId: id, count: prev },
    { timeout: 25000 },
  );
  return page.evaluate(async (inputId) => {
    const f = document.getElementById(inputId).files[0];
    let width;
    let height;
    if (f.type.startsWith('image/')) {
      const bmp = await createImageBitmap(f);
      width = bmp.width;
      height = bmp.height;
      bmp.close();
    }
    const u = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return { name: f.name, type: f.type, size: f.size, width, height, b64: btoa(bin) };
  }, id);
}

async function run() {
  const { server, url } = await startServer();
  const dir = mkdtempSync(resolve(tmpdir(), 'ls-dom-boost-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(dir, {
      executablePath: CHROME_PATH,
      headless: false,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--headless=new', '--enable-unsafe-extension-debugging', '--no-sandbox', '--disable-gpu-sandbox'],
    });
    const cdp = await ctx.browser().newBrowserCDPSession();
    await cdp.send('Extensions.loadUnpacked', { path: DIST });
    await ctx.waitForEvent('serviceworker', { timeout: 10000 });

    const page = await ctx.newPage();
    let sawDialog = null;
    page.on('dialog', async (d) => {
      sawDialog = d.message();
      await d.dismiss();
    });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);

    // 1. Verify ALL tricky DOM patterns detected accurately
    const expected = [
      ['d-aspnet', '200 KB'],
      ['d-parsley', '300 KB'],
      ['d-minmax-attr', '20 KB'],
      ['d-tooltip', '150 KB'],
      ['d-parent-sib', '25 KB'],
      ['d-parent-sib', '75 KB'],
      ['d-legend-pdf', '50 KB'],
      ['d-legend-pdf', '200 KB'],
      ['d-trailing', '500 KB'],
      ['d-trailing', 'PDF'],
      ['d-notless', '15 KB'],
      ['d-notless', '45 KB'],
      ['d-wh', '140×60'],
      ['d-wh', '10 KB'],
      ['d-dpi', '276×354'],
    ];
    for (const [id, token] of expected) {
      const txt = await getPill(page, id);
      assert.ok(txt.includes(token), `Pill for #${id} ("${txt}") missing "${token}"`);
    }
    console.log('PASS [all 10 tricky DOM patterns detected accurately]');

    // 2. Tiny JPEG -> boosted cleanly into [20 KB, 50 KB], decodes in Chrome, 0 alerts
    const tinyJpg = await makeTinyImg(page, 'image/jpeg');
    const origJpgLen = Buffer.from(tinyJpg, 'base64').length;
    const outJpg = await uploadAndWait(page, 'b-jpg', 'sig.jpg', 'image/jpeg', tinyJpg);
    assert.ok(outJpg.size >= 20 * 1024 && outJpg.size <= 50 * 1024, `JPEG boost out of range: ${outJpg.size}`);
    assert.equal(outJpg.width, 140);
    assert.equal(outJpg.height, 60);
    console.log(`PASS [boost JPEG]: ${origJpgLen}B -> ${outJpg.size}B (${outJpg.width}x${outJpg.height}, decoded cleanly)`);

    // 3. Tiny PNG -> boosted cleanly into [20 KB, 50 KB], decodes in Chrome
    const tinyPng = await makeTinyImg(page, 'image/png');
    const origPngLen = Buffer.from(tinyPng, 'base64').length;
    const outPng = await uploadAndWait(page, 'b-png', 'sig.png', 'image/png', tinyPng);
    assert.ok(outPng.size >= 20 * 1024 && outPng.size <= 50 * 1024, `PNG boost out of range: ${outPng.size}`);
    assert.equal(outPng.width, 140);
    assert.equal(outPng.height, 60);
    console.log(`PASS [boost PNG]: ${origPngLen}B -> ${outPng.size}B (${outPng.width}x${outPng.height}, decoded cleanly)`);

    // 4. Tiny WebP -> boosted cleanly into [20 KB, 50 KB], decodes in Chrome
    const tinyWebp = await makeTinyImg(page, 'image/webp');
    const origWebpLen = Buffer.from(tinyWebp, 'base64').length;
    const outWebp = await uploadAndWait(page, 'b-webp', 'sig.webp', 'image/webp', tinyWebp);
    assert.ok(outWebp.size >= 20 * 1024 && outWebp.size <= 50 * 1024, `WebP boost out of range: ${outWebp.size}`);
    assert.equal(outWebp.width, 140);
    assert.equal(outWebp.height, 60);
    console.log(`PASS [boost WebP]: ${origWebpLen}B -> ${outWebp.size}B (${outWebp.width}x${outWebp.height}, decoded cleanly)`);

    // 5. Tiny PDF -> boosted cleanly into [50 KB, 200 KB], valid pdf-lib reload, 0 alerts
    const tinyPdfDoc = await PDFDocument.create();
    const font = await tinyPdfDoc.embedFont(StandardFonts.Helvetica);
    tinyPdfDoc.addPage([300, 200]).drawText('Small PDF doc', { x: 20, y: 120, size: 12, font });
    const tinyPdfBuf = Buffer.from(await tinyPdfDoc.save());
    const outPdf = await uploadAndWait(page, 'b-pdf', 'small.pdf', 'application/pdf', tinyPdfBuf.toString('base64'));
    assert.ok(outPdf.size >= 50 * 1024 && outPdf.size <= 200 * 1024, `PDF boost out of range: ${outPdf.size}`);
    const reloaded = await PDFDocument.load(Buffer.from(outPdf.b64, 'base64'));
    assert.equal(reloaded.getPageCount(), 1);
    console.log(`PASS [boost PDF]: ${tinyPdfBuf.length}B -> ${outPdf.size}B (valid PDF, 1 page)`);

    // 6. Tiny JPG into PDF-only 50-200 KB field -> Image->PDF + XMP boost into [50 KB, 200 KB]
    const outImgPdf = await uploadAndWait(page, 'b-pdf', 'photo.jpg', 'image/jpeg', tinyJpg);
    assert.equal(outImgPdf.type, 'application/pdf');
    assert.ok(outImgPdf.size >= 50 * 1024 && outImgPdf.size <= 200 * 1024, `Image->PDF boost out of range: ${outImgPdf.size}`);
    const reloaded2 = await PDFDocument.load(Buffer.from(outImgPdf.b64, 'base64'));
    assert.equal(reloaded2.getPageCount(), 1);
    console.log(`PASS [Image->PDF + min boost]: ${origJpgLen}B -> ${outImgPdf.size}B (valid PDF, 1 page)`);

    // Confirm 0 portal alerts fired during all automatic boost operations
    assert.equal(sawDialog, null, `No portal alert() should fire during boost! Got: ${sawDialog}`);
    assert.equal(await page.evaluate(() => window.__alerts.length), 0);
    console.log('PASS [0 portal min-size alerts fired during boost]');

    // 7. Undo restores exact original bytes on #b-pdf (page validator may now legitimately see original size)
    const clickedUndo = await page.evaluate(() => {
      const inp = document.getElementById('b-pdf');
      const btn = inp?.nextElementSibling?.shadowRoot?.querySelector('[data-sc-undo]');
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.ok(clickedUndo, 'Expected Restore original button on boosted PDF');
    await page.waitForTimeout(250);
    const restoredSize = await page.evaluate(() => document.getElementById('b-pdf').files[0].size);
    assert.equal(restoredSize, origJpgLen, 'Undo must restore exact original file');
    console.log(`PASS [Undo restored original]: ${restoredSize}B`);

    console.log('\nALL DOM MATRIX & BOOST CHECKS PASSED!');
  } finally {
    await ctx?.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('DOM/BOOST VERIFY FAILED:', err);
  process.exit(1);
});
