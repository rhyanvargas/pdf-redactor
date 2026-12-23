import * as mupdf from "mupdf";

const DATE_VALUE =
  "(?:\\d{1,2}[/-]\\d{1,2}[/-](?:\\d{4}|\\d{2})|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{4})";

const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";

const PII_PATTERNS = {
  EMAIL: [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  SSN: [/\b\d{3}-\d{2}-\d{4}\b/g],
  PHONE: [/(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g],
  CREDIT_CARD: [/\b(?:\d{4}[-\s]?){3}\d{4}\b/g],
  IPV4: [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  DOB: [
    new RegExp(
      `\\b(?:date\\s+of\\s+birth|birth\\s*date|d\\.?o\\.?b\\.?|born(?:\\s+on)?)\\b\\s*[:#-]?\\s*(${DATE_VALUE})`,
      "gi"
    ),
  ],
  POLICY_NUMBER: [
    /\b(?:policy|contract|certificate)(?:\s*(?:number|no\.?|num\.?|id|#)|\s*:)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,}[A-Z0-9])\b/gi,
  ],
  ADDRESS: [
    /\b\d{1,6}[ \t]+(?:[NSEW]\.?[ \t]+)?[A-Za-z0-9][A-Za-z0-9.' \t-]{1,40}\b(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Court|Ct\.?|Circle|Cir\.?|Place|Pl\.?|Terrace|Ter\.?|Parkway|Pkwy\.?|Trail|Trl\.?|Highway|Hwy\.?|Loop|Pass|Pike|Alley|Aly\.?|Square|Sq\.?)(?:[ \t,]+(?:Apt\.?|Apartment|Suite|Ste\.?|Unit|Bldg\.?|Building|Fl\.?|Floor|Rm\.?|Room|#)[ \t]*[A-Za-z0-9-]+)?\b/gi,
    /\bP\.?[ \t]*O\.?[ \t]*Box[ \t]+\d+[A-Za-z]?\b/gi,
    new RegExp(
      `\\b[A-Z][A-Za-z.'-]*(?:[ \\t]+[A-Z][A-Za-z.'-]*){0,3},?[ \\t]+(?:${US_STATES})[ \\t]+\\d{5}(?:-\\d{4})?\\b`,
      "g"
    ),
  ],
};

// Labels whose discovered values should also be redacted when they reappear unlabeled on other pages
const DOC_WIDE_LABELS = new Set(["DOB", "POLICY_NUMBER"]);

function extractMatches(label, pageText) {
  const regexes = PII_PATTERNS[label];
  if (!regexes) return [];
  const results = new Set();

  for (const regex of regexes) {
    regex.lastIndex = 0;
    for (const match of pageText.matchAll(regex)) {
      const value = (match[1] ?? match[0]).replace(/\s+/g, " ").trim();
      if (!value) continue;
      if (label === "POLICY_NUMBER" && !/\d/.test(value)) continue;
      results.add(value);
    }
  }
  return Array.from(results);
}

function quadToRect(q) {
  const xs = [q[0], q[2], q[4], q[6]];
  const ys = [q[1], q[3], q[5], q[7]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Normalizes search results across MuPDF.js versions (flat quads vs nested hit arrays)
function extractQuads(hits) {
  const quads = [];
  for (const hit of hits || []) {
    if (Array.isArray(hit) && typeof hit[0] === "number" && hit.length === 8) {
      quads.push(hit);
    } else if (Array.isArray(hit)) {
      for (const q of hit) {
        if (Array.isArray(q) && q.length === 8) quads.push(q);
      }
    }
  }
  return quads;
}

self.onmessage = (event) => {
  const {
    id,
    arrayBuffer,
    enabledPatterns = [
      "EMAIL",
      "SSN",
      "PHONE",
      "CREDIT_CARD",
      "IPV4",
      "DOB",
      "ADDRESS",
      "POLICY_NUMBER",
    ],
    customTerms = [],
    scrubMetadata = true,
  } = event.data;

  try {
    const doc = mupdf.Document.openDocument(
      new Uint8Array(arrayBuffer),
      "application/pdf"
    );
    const pdfDoc = doc.asPDF();
    if (!pdfDoc) {
      throw new Error("File is not a valid PDF.");
    }

    const counts = {};
    for (const key of enabledPatterns) counts[key] = 0;
    if (customTerms.length > 0) counts.CUSTOM = 0;

    let totalRedactions = 0;
    const pageCount = pdfDoc.countPages();

    // Pass 1: extract matches per page and collect doc-wide values (e.g. policy #, DOB)
    const perPageTargets = [];
    const docWideTargets = new Map(); // text -> label

    for (let i = 0; i < pageCount; i++) {
      const page = pdfDoc.loadPage(i);
      const stext = page.toStructuredText("preserve-whitespace");
      const pageText = stext.asText();
      stext.destroy();
      page.destroy();

      const targets = new Map(); // text -> label

      for (const label of enabledPatterns) {
        for (const text of extractMatches(label, pageText)) {
          if (!targets.has(text)) targets.set(text, label);
          if (DOC_WIDE_LABELS.has(label) && !docWideTargets.has(text)) {
            docWideTargets.set(text, label);
          }
        }
      }

      for (const raw of customTerms) {
        const text = raw.trim();
        if (text && !targets.has(text)) targets.set(text, "CUSTOM");
      }

      perPageTargets.push(targets);
    }

    // Pass 2: apply redaction annotations and permanently burn them into each page
    for (let i = 0; i < pageCount; i++) {
      const targets = perPageTargets[i];
      for (const [text, label] of docWideTargets) {
        if (!targets.has(text)) targets.set(text, label);
      }
      if (targets.size === 0) continue;

      const page = pdfDoc.loadPage(i);
      let pageHasRedactions = false;

      for (const [text, label] of targets) {
        const quads = extractQuads(page.search(text));
        for (const quad of quads) {
          const annot = page.createAnnotation("Redact");
          annot.setRect(quadToRect(quad));
          annot.setColor([0, 0, 0]);
          annot.update();
          counts[label] = (counts[label] || 0) + 1;
          totalRedactions++;
          pageHasRedactions = true;
        }
      }

      if (pageHasRedactions) {
        page.applyRedactions(
          true,
          mupdf.PDFPage.REDACT_IMAGE_PIXELS,
          mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED,
          mupdf.PDFPage.REDACT_TEXT_REMOVE
        );
      }

      page.destroy();
    }

    if (scrubMetadata) {
      for (const field of [
        "info:Title",
        "info:Author",
        "info:Subject",
        "info:Keywords",
        "info:Creator",
        "info:Producer",
      ]) {
        pdfDoc.setMetaData(field, "");
      }
    }

    const outBuffer = pdfDoc.saveToBuffer("garbage=deduplicate,compress,clean");
    // Copy out of WASM heap before destroying MuPDF objects
    const safeCopy = new Uint8Array(outBuffer.asUint8Array());

    outBuffer.destroy();
    pdfDoc.destroy();

    self.postMessage(
      { id, ok: true, bytes: safeCopy, totalRedactions, counts },
      [safeCopy.buffer]
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    });
  }
};
