import * as mupdf from "mupdf";
import {
  DEFAULT_PATTERNS,
  DOC_WIDE_LABELS,
  extractMatches,
} from "./pii.js";
import { verifyRedactedPdf } from "./verify.js";

function latin1(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function latin1Hex(text) {
  let hex = "";
  for (let i = 0; i < text.length; i++) {
    hex += (text.charCodeAt(i) & 0xff).toString(16).padStart(2, "0");
  }
  return hex;
}

function latin1Bytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function quadToRect(q) {
  const xs = [q[0], q[2], q[4], q[6]];
  const ys = [q[1], q[3], q[5], q[7]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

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

function pageText(page) {
  const stext = page.toStructuredText("preserve-whitespace");
  const text = stext.asText();
  stext.destroy();
  return text;
}

function deleteKey(object, key) {
  if (!object || object.isNull() || !object.isDictionary()) return;
  const value = object.get(key);
  if (value && !value.isNull()) object.delete(key);
}

function stripHiddenData(pdfDoc, scrubMetadata) {
  const trailer = pdfDoc.getTrailer();
  const root = trailer.get("Root");

  if (scrubMetadata) {
    deleteKey(trailer, "Info");
    deleteKey(root, "Metadata");
  }

  deleteKey(root, "OpenAction");
  deleteKey(root, "AA");
  deleteKey(root, "Outlines");
  deleteKey(root, "Names");
  deleteKey(root, "AF");
  deleteKey(root, "StructTreeRoot");
  deleteKey(root, "MarkInfo");
  deleteKey(root, "AcroForm");
  deleteKey(root, "PieceInfo");

  for (const name of Object.keys(pdfDoc.getEmbeddedFiles() || {})) {
    pdfDoc.deleteEmbeddedFile(name);
  }

  const pageCount = pdfDoc.countPages();
  for (let i = 0; i < pageCount; i++) {
    const page = pdfDoc.loadPage(i);
    const pageObject = page.getObject();
    deleteKey(pageObject, "AA");
    deleteKey(pageObject, "Annots");
    deleteKey(pageObject, "Metadata");
    deleteKey(pageObject, "PieceInfo");
    deleteKey(pageObject, "Thumb");
    page.destroy();
  }
}

function stripActualText(pdfDoc, targets) {
  const lowered = targets.map((target) => target.toLowerCase()).filter(Boolean);
  if (lowered.length === 0) return;

  const rewrite = (text) =>
    text
      .replace(/\/ActualText\s*\((?:\\.|[^\\)])*\)/g, (match) => {
        const value = match.toLowerCase();
        return lowered.some((target) => value.includes(target)) ? "/ActualText()" : match;
      })
      .replace(/\/ActualText\s*<([0-9A-Fa-f]+)>/g, (match, hex) => {
        const value = hex.toLowerCase();
        return lowered.some((target) => value.includes(latin1Hex(target)))
          ? "/ActualText()"
          : match;
      });

  const pageCount = pdfDoc.countPages();
  for (let i = 0; i < pageCount; i++) {
    const page = pdfDoc.loadPage(i);
    const contents = page.getObject().get("Contents");
    const streams = [];
    if (contents.isArray()) {
      for (let j = 0; j < contents.length; j++) streams.push(contents.get(j));
    } else if (!contents.isNull()) {
      streams.push(contents);
    }
    for (const stream of streams) {
      if (!stream.isStream()) continue;
      const original = latin1(stream.readStream().asUint8Array());
      const updated = rewrite(original);
      if (updated !== original) stream.writeStream(latin1Bytes(updated));
    }
    page.destroy();
  }
}

function rasterizeDocument(pdfDoc) {
  const output = new mupdf.PDFDocument();
  const pageCount = pdfDoc.countPages();
  for (let i = 0; i < pageCount; i++) {
    const page = pdfDoc.loadPage(i);
    const bounds = page.getBounds();
    const width = bounds[2] - bounds[0];
    const height = bounds[3] - bounds[1];
    const pixmap = page.toPixmap(
      mupdf.Matrix.scale(2, 2),
      mupdf.ColorSpace.DeviceRGB,
      false
    );
    const image = new mupdf.Image(pixmap);
    const imageObject = output.addImage(image);
    const resources = output.newDictionary();
    const xobjects = output.newDictionary();
    xobjects.put("Im0", imageObject);
    resources.put("XObject", xobjects);
    const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    const pageObject = output.addPage([0, 0, width, height], 0, resources, content);
    output.insertPage(-1, pageObject);
    page.destroy();
  }
  return output;
}

export function redactPdfBytes(arrayBuffer, options = {}) {
  const enabledPatterns = options.enabledPatterns || DEFAULT_PATTERNS;
  const customTerms = (options.customTerms || []).map((term) => term.trim()).filter(Boolean);
  const scrubMetadata = options.scrubMetadata !== false;
  const rasterize = Boolean(options.rasterize);

  const doc = mupdf.Document.openDocument(new Uint8Array(arrayBuffer), "application/pdf");
  if (doc.needsPassword()) {
    throw new Error("Password-protected PDFs are not supported.");
  }
  const pdfDoc = doc.asPDF();
  if (!pdfDoc) throw new Error("File is not a valid PDF.");

  pdfDoc.bake(true, true);

  const counts = {};
  for (const key of enabledPatterns) counts[key] = 0;
  if (customTerms.length > 0) counts.CUSTOM = 0;

  const warnings = [];
  const targetsToVerify = new Set(customTerms);
  const pageCount = pdfDoc.countPages();
  const perPageTargets = [];
  const docWideTargets = new Map();

  for (let i = 0; i < pageCount; i++) {
    const page = pdfDoc.loadPage(i);
    const text = pageText(page);
    page.destroy();

    if (!text.trim()) {
      warnings.push(`Page ${i + 1} has no extractable text.`);
    }

    const targets = new Map();
    for (const label of enabledPatterns) {
      for (const match of extractMatches(label, text)) {
        if (!targets.has(match)) targets.set(match, label);
        targetsToVerify.add(match);
        if (DOC_WIDE_LABELS.has(label) && !docWideTargets.has(match)) {
          docWideTargets.set(match, label);
        }
      }
    }
    for (const term of customTerms) {
      if (!targets.has(term)) targets.set(term, "CUSTOM");
    }
    perPageTargets.push(targets);
  }

  let totalRedactions = 0;
  for (let i = 0; i < pageCount; i++) {
    const targets = perPageTargets[i];
    for (const [text, label] of docWideTargets) {
      if (!targets.has(text)) targets.set(text, label);
    }
    if (targets.size === 0) continue;

    for (let pass = 0; pass < 20; pass++) {
      const page = pdfDoc.loadPage(i);
      let pageHasRedactions = false;
      for (const [text, label] of targets) {
        const quads = extractQuads(page.search(text, "ignore-case"));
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
      if (!pageHasRedactions) {
        page.destroy();
        break;
      }
      page.applyRedactions(
        true,
        mupdf.PDFPage.REDACT_IMAGE_PIXELS,
        mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED,
        mupdf.PDFPage.REDACT_TEXT_REMOVE
      );
      page.destroy();
      stripActualText(pdfDoc, [...targets.keys()]);
      if (pass === 19) {
        const check = pdfDoc.loadPage(i);
        const remaining = [...targets.keys()].some(
          (text) => extractQuads(check.search(text, "ignore-case")).length > 0
        );
        check.destroy();
        if (remaining) throw new Error("Redaction did not remove every match.");
      }
    }
  }

  const verifyTargets = Array.from(targetsToVerify);
  stripActualText(pdfDoc, verifyTargets);
  stripHiddenData(pdfDoc, scrubMetadata);

  const textBuffer = pdfDoc.saveToBuffer("garbage=deduplicate,compress,clean");
  const textBytes = new Uint8Array(textBuffer.asUint8Array());
  textBuffer.destroy();
  verifyRedactedPdf(textBytes, verifyTargets);

  let bytes = textBytes;
  if (rasterize) {
    const outputDoc = rasterizeDocument(pdfDoc);
    const outBuffer = outputDoc.saveToBuffer("garbage=deduplicate,compress,clean");
    bytes = new Uint8Array(outBuffer.asUint8Array());
    outBuffer.destroy();
  }
  if (totalRedactions === 0) {
    warnings.push("No matches found. Review the file before sharing.");
  }

  return { bytes, totalRedactions, counts, warnings };
}
