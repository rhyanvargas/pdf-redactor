# PDF Redactor

Local PDF redaction for personally identifiable information. The web app runs entirely in the browser with MuPDF WebAssembly. A companion Python CLI uses PyMuPDF. Files are processed on the machine that opens them and are not uploaded to an application server.

## Features

- Batch redaction of one or more PDFs, with per-file status and download
- Content-stream redaction that removes matched text and overlapping image pixels
- Built-in rules for email addresses, SSNs, phone numbers, credit card numbers, IPv4 addresses, labeled birth dates, US-style addresses, and labeled policy numbers
- Case-insensitive custom terms for names and other literal strings
- Metadata, bookmark, attachment, comment, link, and form-field cleanup
- Output verification that rejects a file if a targeted value is still present
- Optional raster export that rebuilds each page as an image
- Neutral download names such as `redacted-1.pdf`

## Requirements

- Node.js 20 or later
- npm
- Python 3.10 or later, only for the CLI and CLI tests

## Quick start

```bash
git clone https://github.com/rhyanvargas/pdf-redactor.git
cd pdf-redactor
npm install
npm run dev
```

Open the local URL printed by Vite, usually `http://localhost:5173/`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build the static site into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the Node redaction and UI tests |
| `npm run test:cli` | Run the Python CLI tests |

`npm run test:cli` requires PyMuPDF:

```bash
python3 -m pip install -r cli/requirements.txt
npm run test:cli
```

## Usage

1. Drop or select one or more PDFs.
2. Enable the rules you want. All built-in rules and metadata scrubbing are on by default.
3. Add custom terms as a comma-separated list when you need to remove names or other exact strings.
4. Leave **Rasterize pages** off to keep selectable text. Turn it on when the output must not retain hidden text structures.
5. Run redaction, then download the result.

A file is marked as an error if verification finds a targeted value still present. Pages with no extractable text, and files with no matches, are reported with a warning. Review those outputs before sharing them.

Names are not detected automatically. Add them as custom terms.

## CLI

```bash
python3 -m pip install -r cli/requirements.txt
python3 cli/redact_pdf.py document.pdf -t "Jane Doe" "456 Oak Ave"
python3 cli/redact_pdf.py ./pdfs -o ./redacted --rasterize
```

| Option | Description |
| --- | --- |
| `-o`, `--output` | Output file, or output folder when the input is a folder |
| `-t`, `--terms` | Extra literal strings to redact |
| `--labels` | Draw a label inside each redaction box |
| `--rasterize` | Rebuild each page as an image after redaction |

If `--output` is omitted, a single file is written as `redacted-1.pdf` next to the input. A folder is written to `redacted/` with the same naming scheme.

## Project layout

```text
.
├── cli/redact_pdf.py      Python CLI
├── src/main.js            Browser UI
├── src/redact.js          Redaction engine
├── src/redactWorker.js    Web Worker entry
├── src/pii.js             Detection rules
├── src/verify.js          Post-redaction checks
├── tests/                 Synthetic fixtures and tests
└── .github/workflows/     GitHub Pages deployment
```

## Deployment

Pushes to `main` run the GitHub Actions workflow in `.github/workflows/deploy.yml`. The workflow installs dependencies, runs `npm test`, builds the site, and publishes `dist/` to GitHub Pages.

To enable it, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.

## Limitations

- Scanned or image-only pages have no text layer. The app warns about those pages and does not OCR them.
- Detection depends on the built-in patterns and the custom terms you provide.
- Password-protected PDFs are rejected.
- This tool reduces exposure. It does not replace a manual review of the output.

## License

This project is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`), consistent with MuPDF.js and PyMuPDF.
