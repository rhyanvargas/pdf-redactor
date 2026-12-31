import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("page does not load a third-party script", () => {
  assert.equal(html.includes("cdn.tailwindcss.com"), false);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
});

test("filenames are rendered as text and downloads use neutral names", () => {
  assert.equal(main.includes("li.innerHTML"), false);
  assert.equal(main.includes("${item.file.name}"), false);
  assert.match(main, /redacted-\$\{/);
  assert.equal(main.includes("_redacted.pdf"), false);
});

test("worker failures resolve the pending file", () => {
  assert.match(main, /addEventListener\("error"/);
  assert.match(main, /createWorker\(\)/);
});

test("clear all also clears custom terms", () => {
  assert.match(main, /custom-terms/);
  const clearHandler = main.slice(main.indexOf('clearBtn.addEventListener'));
  assert.match(clearHandler, /custom-terms/);
});
