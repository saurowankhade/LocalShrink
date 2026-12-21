<div align="center">
  <img src="public/icons/logo.svg" width="84" height="84" alt="LocalShrink logo" />

  <h1>LocalShrink</h1>
  <p><strong>In-place PDF &amp; image compressor for Chrome — 100% local, zero uploads, zero extra tabs.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-0f766e?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local-0891b2?style=flat-square" alt="100% Local" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tests-Vitest%20%2B%20Chrome%20E2E-0d9488?style=flat-square" alt="Tests" />
  </p>

  <!-- Once pushed to GitHub, uncomment and replace <OWNER>/<REPO>:
  <a href="https://github.com/<OWNER>/<REPO>/actions/workflows/ci.yml">
    <img src="https://github.com/<OWNER>/<REPO>/actions/workflows/ci.yml/badge.svg" alt="CI Status" />
  </a>
  -->
</div>

---

## Why LocalShrink?

Government portals, exam registrations, and job applications almost always reject files with strict rules like *"20 KB – 50 KB, JPG only, 200×230 px"* or *"PDF under 200 KB"*. Usually that means leaving the form, uploading sensitive IDs (passports, Aadhaar, PAN, tax forms) to a random website, downloading the result, switching back, and retrying until it fits.

**LocalShrink fixes that right inside the upload page:**
- It automatically reads size, format, and pixel dimension limits from the DOM next to `<input type="file">`.
- If the file you pick **already fits**, it passes straight through untouched — zero delay, zero quality loss.
- If it fails a rule, LocalShrink compresses, converts, or resizes it **100% locally in your browser** and swaps it straight back into the file input, ready to submit.

---

## Features

| Feature | How it works |
| --- | --- |
| **Zero-overhead pass-through** | Valid files (and fields with no detected limit) bypass compression completely — the offscreen worker isn't even started. |
| **Smart DOM limit detection** | Parses `accept`, labels, `aria-describedby`, table rows, sibling hints, and `data-max-size` attributes for ranges (`20 KB – 50 KB`), max/min limits, formats, pixel dimensions (`200×230 px`), and physical units with DPI (`3.5 cm × 4.5 cm @ 200 dpi`). |
| **Decimal & binary KB safety** | Compresses to ~95% of the detected max so files pass both `1000`-byte and `1024`-byte server checks. |
| **Two-tier PDF engine** | **Tier 1:** Strips XMP metadata, enables object streams, and recompresses embedded JPEG (`DCTDecode`) and unmasked RGB/Gray (`FlateDecode`) images via `pdf-lib` + Canvas — **keeps selectable text intact**. <br> **Tier 2:** Falls back to `pdfjs-dist` rasterization on heavy/vector PDFs, with a clear warning and one-click **Restore original**. |
| **Image optimization & conversion** | `OffscreenCanvas` binary-search quality + progressive scaling, automatic PNG → JPG conversion when allowed, and aspect-safe resizing for exact photo/signature dimensions. |
| **In-place Image → PDF** | Dropping a JPG/PNG/WebP into a PDF-only field wraps and compresses it into an A4-scaled PDF automatically. |
| **Minimum-size protection** | Warns when a file is below a portal's required minimum (e.g., `12 KB < 20 KB`) without compressing it further. |
| **One-click portal presets** | Inline Shadow DOM popover includes *Photo (20–50 KB)*, *Signature (10–20 KB)*, *PDF ≤ 200 KB*, *PDF ≤ 300 KB*, and *PDF ≤ 1 MB* presets, plus per-site rule persistence. |
| **Preview & Undo** | Shows a thumbnail preview for compressed images, before → after savings, live progress, and **Restore original** to swap back the exact original `File`. |
| **Popup control center** | Global & per-site enable/pause toggles, detected fields on the active tab, saved site rules manager, **Quick local compress** standalone tool, PDF rasterize toggle, and recent compression log. |
| **Strict-CSP resilient** | All compression runs inside an extension-origin MV3 **Offscreen Document**, so strict site CSP headers cannot block Canvas or `pdf.js` workers. |

---

## Architecture

```mermaid
flowchart LR
    A["Page upload input"] --> B["DOM Detector (Content Script)"]
    B --> C["Shadow DOM Pill & Presets"]
    C --> D{"Meets rules?"}
    D -- "Yes / no limit" --> E["Pass straight through"]
    D -- "Below min" --> F["Warn only"]
    D -- "Exceeds / wrong format or px" --> G["MV3 Offscreen Document"]
    G --> H["Canvas / pdf-lib / pdf.js"]
    H --> I["Swap input.files via DataTransfer"]
    I --> J["Re-dispatch input & change"]
```

- **Zero external requests:** all libraries (`pdf-lib`, `pdfjs-dist`, `pdf.worker.mjs`) are bundled locally inside `dist/`.
- **Minimal MV3 footprint:** the injected content script is ~38 KB; heavy PDF/image modules stay lazy inside the offscreen document.

---

## Quick Start

### 1. Build from source

Requires Node.js 20+ (tested on Node 22 and Node 26).

```bash
npm install
npm run build
```

### 2. Load in Chrome (or Edge / Brave)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** on (top-right).
3. Click **Load unpacked** and choose the `dist/` folder.
4. *(Optional)* To run on `file://` pages, open **LocalShrink → Details** and enable **Allow access to file URLs**.

### 3. Test safely on the built-in mock portal

Serve [mock-gov-portal.html](tests/fixtures/mock-gov-portal.html) over localhost to exercise strict CSP, table-row limits, dynamic fields, exact photo dimensions, and PDF compression without using real personal documents:

```bash
python3 -m http.server 8080 --directory tests/fixtures
```

Then visit `http://localhost:8080/mock-gov-portal.html`.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run icons` | Renders `icon-16/32/48/128.png` and `favicon.png` from [logo.svg](public/icons/logo.svg) via headless Chrome |
| `npm run typecheck` | Runs strict TypeScript checks (`tsc --noEmit`) |
| `npm test` | Runs Vitest unit tests (`sizeParser`, `evaluator`, `base64`, `format`) |
| `npm run build` | Builds the MV3 extension into `dist/` (Vite + esbuild) |
| `npm run package` | Zips `dist/` into `localshrink-v<version>.zip` for store upload |
| `npm run test:e2e` | Runs the real Google Chrome E2E suite against the strict-CSP mock portal |

---

## Project Structure

```text
├── .github/workflows/
│   ├── ci.yml                # PR & main branch CI: typecheck, unit tests, build, package artifact
│   └── release.yml           # Tag-triggered GitHub Release publisher (v*)
├── public/
│   ├── manifest.json         # Chrome MV3 manifest
│   └── icons/                # logo.svg (source of truth) + rendered PNG icons & favicon
├── scripts/
│   ├── build.mjs             # Vite (popup/offscreen) + esbuild (SW/content script)
│   ├── generate-icons.mjs    # SVG -> transparent PNG icon generator
│   └── package.mjs           # Builds localshrink-v<version>.zip
├── src/
│   ├── shared/               # Pure size/DPI parser, pass-through gate, presets, base64, storage
│   ├── content/              # DOM scanner, capture-phase interceptor, Shadow DOM inline UI
│   ├── compression/          # OffscreenCanvas image, Image->PDF, and two-tier PDF compressors
│   ├── offscreen/            # MV3 Offscreen Document (chunked transfer, rAF shim for pdf.js)
│   ├── background/           # MV3 Service Worker (offscreen lifecycle, settings, history)
│   └── popup/                # Extension popup UI & saved rules manager
└── tests/
    ├── unit/                 # Vitest unit suites
    ├── fixtures/             # Strict-CSP mock government upload portal
    └── e2e/                  # Real Google Chrome E2E verification script
```

---

## Privacy & Permissions

LocalShrink sends **zero data over the network**. Every byte is processed locally on your device.

| Permission | Reason |
| --- | --- |
| `offscreen` | Creates an isolated extension-origin worker page for Canvas, `pdf-lib`, and `pdf.js` compression outside host-page CSP restrictions. |
| `storage` | Stores your on/off toggle, paused sites, saved per-site overrides, and recent compression metadata locally (`chrome.storage.local`). |
| `activeTab` | Queries detected file inputs on the current tab when you open the popup. |

*(Broad `tabs` and `cookies` permissions are intentionally not requested.)*

---

## CI / CD (GitHub Actions)

- **[CI](.github/workflows/ci.yml):** Runs on every push and pull request to `main` — executes `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run package`, then uploads `localshrink-v<version>.zip` as a build artifact.
- **[Release](.github/workflows/release.yml):** Push a version tag (e.g. `v0.1.0`) to automatically verify, build, package, and attach `localshrink-v0.1.0.zip` to a GitHub Release.

---

## FAQ / Troubleshooting

- **Why didn't LocalShrink compress my file?** Either the file already meets the detected limits (check the green *"Already meets limit — untouched"* pill), the field had no detectable rule (click **Set limit** to add one or pick a preset), or the file was **below** the minimum required size.
- **Why does a compressed PDF sometimes show a "rasterized" notice?** When a PDF is vector-heavy or still above the limit after Tier 1 lossless/image recompression, Tier 2 renders pages to JPEG images to guarantee the target size is met. Click **Restore original** if you need selectable text instead, or uncheck *Allow PDF rasterize fallback* in the popup.
- **Encrypted / password-protected PDFs:** Skipped cleanly with a warning so they are never corrupted.
- **Icon updates not showing?** Re-run `npm run icons && npm run build`, then click **Reload** on the extension card in `chrome://extensions`.

---

## Roadmap

- Optional grayscale/contrast cleanup for phone photos of signatures
- Multi-image combine (e.g., ID front + back → single PDF)
- Drag-and-drop dropzone interception alongside `<input type="file">`
- Optional MozJPEG / WebP WASM codecs for sharper text at 10–30 KB limits
- Office document (`.docx` / `.xlsx` / `.pptx`) embedded image compression

## Contributing

Issues and pull requests are welcome. Before opening a PR, please ensure:

```bash
npm run typecheck && npm test && npm run build
```

and, if you changed DOM detection or compression behavior, run `npm run test:e2e`.
