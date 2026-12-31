import * as mupdf from "mupdf";

function latin1(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function decodeUtf16Be(bytes, offset) {
  let text = "";
  for (let i = offset; i + 1 < bytes.length; i += 2) {
    text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return text;
}

function decodeHexStrings(text) {
  return text.replace(/<([0-9a-fA-F]{4,})>/g, (match, hex) => {
    if (hex.length % 2 !== 0) return match;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return decodeUtf16Be(bytes, 2);
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      let decoded = "";
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        decoded += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
      }
      return decoded;
    }
    return latin1(bytes);
  });
}

export function dumpPdfText(bytes) {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  let dump = decodeHexStrings(doc.getTrailer().toString(true, true));
  const count = doc.countObjects();
  for (let i = 1; i < count; i++) {
    const object = doc.newIndirect(i);
    dump += `\n${decodeHexStrings(object.resolve().toString(true, true))}`;
    if (object.isStream()) {
      dump += `\n${latin1(object.readStream().asUint8Array())}`;
    }
  }

  const pages = [];
  for (let i = 0; i < doc.countPages(); i++) {
    pages.push(doc.loadPage(i).toStructuredText("preserve-whitespace").asText());
  }
  return `${dump}\n${pages.join("\n")}`;
}

export function verifyRedactedPdf(bytes, targets) {
  const haystack = dumpPdfText(bytes).toLowerCase();
  for (const target of targets) {
    const needle = String(target || "").trim();
    if (!needle) continue;
    if (haystack.includes(needle.toLowerCase())) {
      throw new Error("Redaction verification failed: targeted text is still present.");
    }
  }
}
