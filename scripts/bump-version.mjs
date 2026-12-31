// Bumps version consistently across package.json, package-lock.json, and public/manifest.json.
// Usage:
//   node scripts/bump-version.mjs <patch|minor|major|X.Y.Z[-prerelease]> [--from X.Y.Z] [--dry-run]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fromIdx = args.indexOf('--from');
const fromVersion = fromIdx >= 0 ? args[fromIdx + 1] : undefined;
const positional = args.filter((a, i) => !a.startsWith('--') && (fromIdx < 0 || i !== fromIdx + 1));
const target = positional[0];

if (!target) {
  console.error('Usage: node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [--from X.Y.Z] [--dry-run]');
  process.exit(1);
}

if (fromIdx >= 0 && !fromVersion) {
  console.error('Missing value for --from flag.');
  process.exit(1);
}

const ROOT = resolve(import.meta.dirname, '..');
const pkgPath = resolve(ROOT, 'package.json');
const lockPath = resolve(ROOT, 'package-lock.json');
const manifestPath = resolve(ROOT, 'public/manifest.json');

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const current = (fromVersion || pkg.version).replace(/^v/, '').trim();
const match = current.match(/^(\d+)\.(\d+)\.(\d+)/);
if (!match) {
  throw new Error(`Base version "${current}" is not valid semver.`);
}

let [, majS, minS, patS] = match;
let major = Number.parseInt(majS, 10);
let minor = Number.parseInt(minS, 10);
let patch = Number.parseInt(patS, 10);

let nextVersion;
if (target === 'major') {
  major += 1;
  minor = 0;
  patch = 0;
  nextVersion = `${major}.${minor}.${patch}`;
} else if (target === 'minor') {
  minor += 1;
  patch = 0;
  nextVersion = `${major}.${minor}.${patch}`;
} else if (target === 'patch') {
  patch += 1;
  nextVersion = `${major}.${minor}.${patch}`;
} else {
  const cleaned = target.replace(/^v/, '').trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleaned)) {
    throw new Error(`Invalid version "${target}". Expected patch, minor, major, or X.Y.Z[-prerelease].`);
  }
  nextVersion = cleaned;
}

// Chrome manifest.json only accepts dot-separated integers (no -beta suffix)
const manifestVersion = nextVersion.split('-')[0];

if (!dryRun) {
  pkg.version = nextVersion;
  lock.version = nextVersion;
  if (lock.packages && lock.packages['']) {
    lock.packages[''].version = nextVersion;
  }
  manifest.version = manifestVersion;

  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

console.log(nextVersion);
