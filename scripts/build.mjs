import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// 1. Copy public/ (manifest.json, icons)
cpSync(resolve(root, 'public'), dist, { recursive: true });

// 2. Build popup & offscreen HTML pages with Vite
await viteBuild({ configFile: resolve(root, 'vite.config.ts') });

// 3. Copy pdf.js worker into dist/assets/pdf.worker.mjs (loaded locally by offscreen doc)
const workerCandidates = [
  resolve(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  resolve(root, 'node_modules/pdfjs-dist/build/pdf.worker.mjs'),
];
const workerSrc = workerCandidates.find((p) => existsSync(p));
if (!workerSrc) {
  throw new Error('Could not find pdfjs-dist worker file in node_modules');
}
mkdirSync(resolve(dist, 'assets'), { recursive: true });
cpSync(workerSrc, resolve(dist, 'assets/pdf.worker.mjs'));

// 4. Build MV3 service worker (ESM)
await esbuild({
  entryPoints: [resolve(root, 'src/background/index.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  minify: true,
  outfile: resolve(dist, 'background.js'),
});

// 5. Build content script (classic IIFE — MV3 content scripts cannot be ESM without dynamic import hacks)
await esbuild({
  entryPoints: [resolve(root, 'src/content/index.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  minify: true,
  outfile: resolve(dist, 'content.js'),
});

console.log('Built LocalShrink MV3 extension into dist/');
