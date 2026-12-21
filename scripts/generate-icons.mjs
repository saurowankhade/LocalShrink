// Renders public/icons/logo.svg into crisp transparent RGBA PNG icons (16, 32, 48, 128)
// using headless Google Chrome canvas SVG rasterization so favicon, toolbar icons,
// and popup logo are all generated from the exact same vector mark.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const SIZES = [16, 32, 48, 128];
const ROOT = resolve(import.meta.dirname, '..');
const ICON_DIR = resolve(ROOT, 'public', 'icons');
const SVG_PATH = resolve(ICON_DIR, 'logo.svg');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

mkdirSync(ICON_DIR, { recursive: true });
const svg = readFileSync(SVG_PATH, 'utf8');
const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

const browser = await chromium.launch({
  executablePath: CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox'],
});

try {
  const page = await browser.newPage();
  for (const size of SIZES) {
    const dataUrl = await page.evaluate(
      async ({ src, px }) => {
        const img = new Image();
        await new Promise((resolveImg, rejectImg) => {
          img.onload = resolveImg;
          img.onerror = rejectImg;
          img.src = src;
        });
        const canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, px, px);
        return canvas.toDataURL('image/png');
      },
      { src: svgDataUrl, px: size },
    );
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    writeFileSync(resolve(ICON_DIR, `icon-${size}.png`), Buffer.from(base64, 'base64'));
  }
  writeFileSync(resolve(ICON_DIR, 'favicon.png'), readFileSync(resolve(ICON_DIR, 'icon-32.png')));
} finally {
  await browser.close();
}

console.log(`Rendered ${SIZES.length} LocalShrink icons + favicon.png from logo.svg`);
