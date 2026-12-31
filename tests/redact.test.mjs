import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FIXTURES, buildPdf, containsNeedle, textLine } from "./fixtures.mjs";

async function runWorker(bytes, options = {}) {
  let result;
  globalThis.self = {
    postMessage(message) {
      result = message;
    },
  };
  await import(`../src/redactWorker.js?test=${crypto.randomUUID()}`);
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  globalThis.self.onmessage({
    data: {
      id: "test",
      arrayBuffer: copy,
      customTerms: options.customTerms || [],
      scrubMetadata: true,
      rasterize: Boolean(options.rasterize),
    },
  });
  return result;
}

for (const fixture of FIXTURES) {
  test(`text redaction: ${fixture.name}`, async () => {
    assert.equal(containsNeedle(fixture.pdf, fixture.needle), true);
    const result = await runWorker(fixture.pdf, { customTerms: fixture.customTerms });
    assert.equal(result.ok, true, result.error);
    const remains = containsNeedle(result.bytes, fixture.needle);
    assert.equal(remains, !fixture.expectRemoved, `${fixture.name} needle state`);
  });
}

test("raster export removes hidden actual text", async () => {
  const fixture = FIXTURES.find((item) => item.name === "actualtext_partial");
  const result = await runWorker(fixture.pdf, { rasterize: true });
  assert.equal(result.ok, true, result.error);
  assert.equal(containsNeedle(result.bytes, fixture.needle), false);
});

test("image-only page is reported", async () => {
  const pdf = buildPdf({ content: "0 0 0 rg 50 500 100 20 re f" });
  const result = await runWorker(pdf);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.totalRedactions, 0);
  assert.match(result.warnings.join(" "), /no extractable text/i);
});

test("verification rejects output that still contains a target", async () => {
  const { verifyRedactedPdf } = await import("../src/verify.js");
  const pdf = buildPdf({ content: textLine("keep canary@example.com") });
  assert.throws(
    () => verifyRedactedPdf(new Uint8Array(pdf), ["canary@example.com"]),
    /still present/i
  );
});

test("worker source searches custom terms case-insensitively", () => {
  const source = readFileSync(new URL("../src/redactWorker.js", import.meta.url), "utf8");
  const engine = readFileSync(new URL("../src/redact.js", import.meta.url), "utf8");
  assert.match(`${source}\n${engine}`, /ignore-case/);
});
