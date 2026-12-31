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

function repeatedTermPdf(count) {
  let content = "BT /F1 6 Tf 20 780 Td\n";
  for (let i = 0; i < count; i++) content += "(SECRETWORD) Tj 0 -1.4 Td\n";
  content += "ET";
  return buildPdf({ content });
}

test("more than 500 matches are removed before raster export", async () => {
  const pdf = repeatedTermPdf(520);
  const result = await runWorker(pdf, { customTerms: ["SECRETWORD"], rasterize: true });
  assert.equal(result.ok, true, result.error);
  assert.equal(containsNeedle(result.bytes, "SECRETWORD"), false);
  assert.ok(result.totalRedactions > 500);
});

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

test("verification detects UTF-16 metadata", async () => {
  const { verifyRedactedPdf } = await import("../src/verify.js");
  const utf16 = Buffer.from("\ufeffJane Doe", "utf16le");
  const swapped = Buffer.alloc(utf16.length);
  for (let i = 0; i < utf16.length; i += 2) {
    swapped[i] = utf16[i + 1];
    swapped[i + 1] = utf16[i];
  }
  const pdf = buildPdf({
    content: textLine("Visible text"),
    extra: [`<</Author<${swapped.toString("hex")}>>>`],
    trailer: "/Info 6 0 R",
  });
  assert.throws(
    () => verifyRedactedPdf(new Uint8Array(pdf), ["Jane Doe"]),
    /still present/i
  );
});

test("worker source searches custom terms case-insensitively", () => {
  const source = readFileSync(new URL("../src/redactWorker.js", import.meta.url), "utf8");
  const engine = readFileSync(new URL("../src/redact.js", import.meta.url), "utf8");
  assert.match(`${source}\n${engine}`, /ignore-case/);
});
