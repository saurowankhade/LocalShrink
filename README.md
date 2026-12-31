<div align="center">
  <img src="public/icons/logo.svg" width="84" height="84" alt="LocalShrink Chrome extension logo" />

  <h1>LocalShrink: Local In-Place PDF and Image Compressor for Chrome</h1>
  <p><strong>A privacy-first Manifest V3 Chrome extension that detects upload size limits on web forms and compresses PDFs and images locally inside the page, with zero file uploads and no extra tabs.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-0f766e?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local-0891b2?style=flat-square" alt="100% Local Processing" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tests-Vitest%20%2B%20Chrome%20E2E-0d9488?style=flat-square" alt="Vitest and Chrome E2E tests" />
  </p>

  <!-- Once pushed to GitHub, uncomment and replace <OWNER>/<REPO>:
  <a href="https://github.com/<OWNER>/<REPO>/actions/workflows/release.yml">
    <img src="https://github.com/<OWNER>/<REPO>/actions/workflows/release.yml/badge.svg" alt="Build and Release workflow" />
  </a>
  -->
</div>

---

## What is LocalShrink?

LocalShrink is a free, client-side Chrome extension that compresses PDF files and images directly inside website upload fields. Instead of leaving a form to upload sensitive documents (passports, Aadhaar cards, PAN cards, tax forms, certificates, or resumes) to a third-party PDF compressor website, LocalShrink processes every file inside your browser and places the compressed file back into the form automatically.

It is built specifically for government portals, exam registration forms, university applications, and job portals that enforce strict file size, format, and pixel dimension limits such as "20 KB to 50 KB, JPG only, 200 x 230 px" or "PDF only, maximum 200 KB".

## LocalShrink vs. online PDF compressor websites

| Criteria | Online compressor websites | LocalShrink Chrome extension |
| --- | --- | --- |
| Document privacy | Files are uploaded to external servers | 100% local processing in your browser |
| Workflow | Leave form, upload, wait, download, return, re-upload | Stay on the upload page; swaps file in place |
| Form limit detection | Manual target guessing | Reads size, format, and pixel limits from the DOM |
| Already-valid files | Often recompressed anyway | Passes straight through untouched |
| Strict site CSP support | Not applicable | Runs in an isolated MV3 offscreen document |
| Minimum size protection | Easy to over-compress below minimum KB | Warns when a file is under the required minimum |

## Key features

- **Zero-overhead pass-through:** If a selected file already meets the detected size, format, and dimension rules, or if no limit is found, the file passes straight through untouched. The compression worker does not start unless work is needed.
- **Automatic DOM limit detection:** Inspects `accept` attributes, `<label>` elements, `aria-describedby`, table rows, sibling hints, and `data-max-size` attributes to extract max size, min size, ranges (for example `20 KB to 50 KB`), file formats, pixel dimensions (`200 x 230 px`), and physical dimensions with DPI (`3.5 cm x 4.5 cm @ 200 dpi`).
- **Decimal and binary KB safety margin:** Compresses to roughly 95% of the detected maximum byte limit so outputs pass both 1000-byte and 1024-byte server checks.
- **Two-tier PDF compression:**
  - **Tier 1 (preserves selectable text):** Removes XMP metadata, enables PDF object streams, and recompresses embedded JPEG (`DCTDecode`) and unmasked 8-bit RGB/Gray (`FlateDecode`) images using `pdf-lib` and Canvas.
  - **Tier 2 (rasterize fallback):** When a vector-heavy PDF still exceeds the limit, renders pages via `pdfjs-dist` to JPEG images at decreasing DPI and quality to hit the target size. Shows a clear warning and offers one-click restore of the original file.
- **Smart image compression and resizing:** Uses `OffscreenCanvas` binary-search quality tuning with progressive scaling, automatic PNG to JPG conversion when allowed, and aspect-safe resizing for passport photo and signature boxes.
- **In-place image to PDF conversion:** Selecting a JPG, PNG, or WebP file on a PDF-only upload field automatically wraps and compresses it into an A4-scaled PDF.
- **Minimum file size warnings:** Detects when a file is smaller than a required minimum (for example `12 KB` on a `20 KB to 50 KB` field) and warns you without compressing further.
- **One-click portal presets:** The inline Shadow DOM popover includes presets for Photo (20-50 KB, 200x230 px), Signature (10-20 KB, 140x60 px), PDF under 200 KB, PDF under 300 KB, and PDF under 1 MB.
- **Preview and undo:** Displays a thumbnail preview for compressed images, before-and-after byte savings, live progress, and a Restore original button.
- **Popup control center:** Provides global and per-site enable toggles, a list of detected upload inputs on the active tab, a saved site rules manager, a standalone Quick local compress tool, a PDF rasterize fallback toggle, and recent compression history.

## How in-place compression works

```mermaid
flowchart LR
    A["Page upload input"] --> B["DOM Detector (Content Script)"]
    B --> C["Shadow DOM Pill and Presets"]
    C --> D{"Meets rules?"}
    D -- "Yes or no limit" --> E["Pass straight through"]
    D -- "Below minimum" --> F["Warn only"]
    D -- "Exceeds or mismatch" --> G["MV3 Offscreen Document"]
    G --> H["Canvas, pdf-lib, and pdf.js"]
    H --> I["Swap input.files via DataTransfer"]
    I --> J["Re-dispatch input and change"]
```

- All compression libraries (`pdf-lib`, `pdfjs-dist`, and `pdf.worker.mjs`) are bundled locally inside `dist/`. No external API or CDN is called.
- The content script injected into pages is 38 KB. Heavy compression modules load lazily inside the extension-origin Manifest V3 offscreen document only when a file needs optimization.

## Supported file formats

| Input format | Supported actions |
| --- | --- |
| PDF (`application/pdf`) | Lossless object-stream optimization, embedded JPEG and unmasked `FlateDecode` image recompression, optional `pdf.js` page rasterization |
| JPEG (`image/jpeg`) | Quality binary search, progressive downscaling, exact dimension resize, image to PDF conversion |
| PNG (`image/png`) | Lossless resize, automatic PNG to JPG conversion when allowed, image to PDF conversion |
| WebP (`image/webp`) | Quality binary search, resize, format conversion, image to PDF conversion |
| GIF and BMP | Converted and compressed when the target field expects JPG, PNG, WebP, or PDF |
| Encrypted PDFs | Skipped safely with a warning so files are never corrupted |

## Quick start

### 1. Build from source

Requires Node.js 20 or newer (tested on Node 22 and Node 26).

```bash
npm install
npm run build
```

### 2. Load the unpacked extension in Chrome, Edge, or Brave

1. Open `chrome://extensions`.
2. Turn on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `dist/` folder.
4. Optional: to test on `file://` pages, open **LocalShrink -> Details** and enable **Allow access to file URLs**.

### 3. Test locally without personal documents

Serve [mock-gov-portal.html](tests/fixtures/mock-gov-portal.html) over localhost to test strict Content Security Policy rules, table-row hints, dynamically added inputs, exact passport photo resizing, image-to-PDF conversion, and two-tier PDF compression:

```bash
python3 -m http.server 8080 --directory tests/fixtures
```

Then open `http://localhost:8080/mock-gov-portal.html` in Chrome.

## Available scripts

| Command | Purpose |
| --- | --- |
| `npm run icons` | Renders `icon-16/32/48/128.png` and `favicon.png` from [logo.svg](public/icons/logo.svg) using headless Chrome |
| `npm run typecheck` | Runs strict TypeScript checks (`tsc --noEmit`) |
| `npm test` | Runs Vitest unit tests (`sizeParser`, `evaluator`, `base64`, `format`) |
| `npm run build` | Builds the Manifest V3 extension into `dist/` using Vite and esbuild |
| `npm run package` | Packages `dist/` into `localshrink-v<version>.zip` |
| `npm run test:e2e` | Runs the end-to-end suite in real Google Chrome against the mock portal |

## Project structure

```text
.github/workflows/
  ci.yml                  Pull request verification only (no build on push to main)
  release.yml             Manual Build and Release workflow with auto-generated notes
public/
  manifest.json           Chrome Manifest V3 configuration
  icons/                  logo.svg (single source of truth) and rendered PNG icons
scripts/
  build.mjs               Vite (popup and offscreen) plus esbuild (service worker and content script)
  bump-version.mjs        Syncs semver across package.json, package-lock.json, and manifest.json
  generate-icons.mjs      Converts logo.svg to transparent PNG icons and favicon
  package.mjs             Builds localshrink-v<version>.zip
src/
  shared/                 Constraint parser, pass-through evaluator, presets, base64, storage
  content/                DOM scanner, capture-phase change interceptor, Shadow DOM inline UI
  compression/            OffscreenCanvas image, image-to-PDF, and two-tier PDF compressors
  offscreen/              MV3 offscreen document (chunked IPC and rAF shim for pdf.js)
  background/             MV3 service worker (offscreen lifecycle, settings, history)
  popup/                  Extension popup UI and saved site rules manager
tests/
  unit/                   Vitest unit tests
  fixtures/               Strict-CSP mock government upload portal
  e2e/                    Real Google Chrome E2E test runner
```

## Privacy and Chrome permissions

LocalShrink makes zero network requests and sends no document bytes or analytics anywhere. All compression runs on your device.

| Permission | Why it is required |
| --- | --- |
| `offscreen` | Runs Canvas, `pdf-lib`, and `pdf.js` in an isolated extension-origin page so strict website CSP headers cannot block compression. |
| `storage` | Saves your enabled toggle, paused domains, custom per-site limits, and recent compression metadata locally in `chrome.storage.local`. |
| `activeTab` | Lists detected file upload inputs on the active tab when you open the popup. |

Broad `tabs` and `cookies` permissions are not requested.

## Build and release workflow (GitHub Actions)

Pushes to `main` do not trigger builds.

- **[PR Check](.github/workflows/ci.yml):** Runs `typecheck`, `npm test`, and `npm run build` only on pull requests targeting `main`.
- **[Build and Release](.github/workflows/release.yml):** Run manually from **Actions -> Build & Release -> Run workflow**:
  1. Select `patch`, `minor`, or `major`, or enter an exact `custom_version` such as `0.2.0` or `1.0.0-beta.1`.
  2. Optionally add summary `release_notes` or mark the release as a pre-release.
  3. The workflow reads the latest `vX.Y.Z` tag, applies the bumped version only inside the build runner (stripping pre-release suffixes for Chrome), runs checks, builds, packages `localshrink-vX.Y.Z.zip`, and verifies `manifest.json` is at the ZIP root.
  4. It publishes a GitHub Release tagged on the current commit with the direct uploadable `localshrink-vX.Y.Z.zip` attached and adds a direct download link to the workflow summary. It does **not** push any version-bump commit back to `main` and does **not** create double-zipped Actions artifacts.

Make sure **Settings -> Actions -> General -> Workflow permissions** is set to **Read and write permissions** so the release workflow can create the tag and GitHub Release.

## Frequently asked questions

### Does LocalShrink upload my PDFs or photos to a server?
No. Every compression, resize, and format conversion happens locally inside your browser using Canvas, `pdf-lib`, and `pdf.js`. No files or metadata leave your device.

### Does LocalShrink compress files that already meet the upload limit?
No. When a file already satisfies the detected size, format, and pixel dimensions (or when no limit is detected), the `change` event passes straight through untouched.

### How do I compress a photo to 20 KB to 50 KB for government forms?
Open the upload page and choose your image. If the page mentions the limit next to the upload box, LocalShrink detects it automatically and resizes and compresses your photo in place. If the limit is not shown on the page, click the **LocalShrink / Set limit** pill next to the field and choose the **Photo** or **Signature** preset.

### Will a compressed PDF still have selectable text?
Yes whenever Tier 1 optimization or embedded image recompression reaches the target size. If a PDF is vector-heavy and requires Tier 2 rasterization, LocalShrink warns you clearly and keeps a **Restore original** button so you can switch back anytime. You can also turn off **Allow PDF rasterize fallback** in the popup.

### Why didn't LocalShrink shrink my password-protected PDF?
Encrypted PDFs cannot be recompressed safely without unlocking them first, so LocalShrink leaves them untouched and displays a warning.

### Why aren't updated icons showing in Chrome?
Run `npm run icons && npm run build`, then open `chrome://extensions` and click **Reload** on the LocalShrink card.

## Roadmap

- Optional grayscale and contrast cleanup for phone photos of signatures
- Combining multiple images (for example ID front and back) into one compressed PDF
- Drag-and-drop dropzone interception alongside `<input type="file">`
- Optional MozJPEG and WebP WebAssembly codecs for sharper text at 10 KB to 30 KB limits
- Embedded image compression for `.docx`, `.xlsx`, and `.pptx` files

## Contributing

Issues and pull requests are welcome. Before opening a pull request, run:

```bash
npm run typecheck && npm test && npm run build
```

If you change DOM limit detection or compression logic, also run `npm run test:e2e`.
