# Local Batch PDF PII Redactor

Client-side WebAssembly web app (MuPDF.js + Vite) and companion Python CLI (`PyMuPDF`) that permanently delete matched PII characters from PDF content streams and scrub document metadata locally.

## Features

- **In-Browser WebAssembly Engine (`MuPDF.js`)**: Runs locally inside a Web Worker with no backend server uploads.
- **Batch Processing**: Drop or select one or multiple PDFs at once, track per-file progress, and download individually or all together.
- **True Content-Stream Redaction**: Physically removes underlying characters and overlapping image pixels rather than drawing visual-only rectangles.
- **Configurable Rules**: Toggle Emails, SSNs, Phone Numbers, Credit Cards, IPv4 addresses, metadata scrubbing, plus comma-separated custom names/terms.
- **Optional Python CLI (`cli/redact_pdf.py`)**: Single-dependency (`pymupdf`) local script for command-line batch redaction.

## Quick Start (Web App)

```bash
npm install
npm run dev
```

Build static assets for production:

```bash
npm run build
```

## Deploy to GitHub Pages & Embed in Google Sites

1. Create a public GitHub repository (for example, `pdf-redactor`) and push this folder to the `main` branch:
   ```bash
   git init
   git add .
   git commit -m "Initial client-side batch PDF PII redactor"
   git branch -M main
   git remote add origin https://github.com/<your-username>/pdf-redactor.git
   git push -u origin main
   ```
2. In GitHub, go to **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Wait for the **Deploy PDF Redactor to GitHub Pages** workflow in the **Actions** tab to finish. Your live URL will be:
   `https://<your-username>.github.io/pdf-redactor/`
4. In **Google Sites**, choose **Insert → Embed → By URL**, paste your GitHub Pages URL, choose **Whole page**, and click **Publish**.

## Optional Python CLI Usage

```bash
pip install -r cli/requirements.txt
python cli/redact_pdf.py document.pdf -t "Jane Doe" "456 Oak Ave" --labels
```

## License

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0-only)** to comply with MuPDF / PyMuPDF open-source licensing. See `LICENSE` for details.
