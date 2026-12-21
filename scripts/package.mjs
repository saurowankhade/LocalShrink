// Packages dist/ into a store-ready ZIP archive (localshrink-v<version>.zip)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
if (!existsSync(resolve(dist, 'manifest.json'))) {
  throw new Error('dist/manifest.json not found. Run `npm run build` first.');
}

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const outZip = resolve(root, `localshrink-v${pkg.version}.zip`);
rmSync(outZip, { force: true });

execFileSync('zip', ['-r', '-q', outZip, '.'], { cwd: dist, stdio: 'inherit' });
console.log(`Packaged ${outZip}`);
