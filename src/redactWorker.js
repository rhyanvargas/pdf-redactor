import { redactPdfBytes } from "./redact.js";

self.onmessage = (event) => {
  const { id, arrayBuffer, ...options } = event.data;
  try {
    const result = redactPdfBytes(arrayBuffer, options);
    self.postMessage(
      {
        id,
        ok: true,
        bytes: result.bytes,
        totalRedactions: result.totalRedactions,
        counts: result.counts,
        warnings: result.warnings,
      },
      [result.bytes.buffer]
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    });
  }
};
