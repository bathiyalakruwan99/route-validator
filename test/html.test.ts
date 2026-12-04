import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { formatHtmlReport } from "../src/html";
import { loadRoutePlan } from "../src/load";
import { analyzeRoutePlan } from "../src/validate";

const validSample = "samples/route-valid.json";

function runHtml(path: string) {
  const result = spawnSync(process.execPath, ["dist/src/cli.js", path, "--format", "html"], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("HTML reports the valid sample with no violation rows", () => {
  const { status, stdout, stderr } = runHtml(validSample);
  assert.equal(status, 0);
  assert.equal(stderr, "");
  assert.match(stdout, /^<!doctype html>/);
  assert.match(stdout, /<title>route-validator report<\/title>/);
  assert.match(stdout, /<strong>Valid<\/strong>/);
  assert.match(stdout, /<tbody>\s*<\/tbody>/);
  assert.match(stdout, /Activity indexes are 0-based\./);
  assert.match(stdout, /Not checked: distance, travel time\./);
  assert.doesNotMatch(stdout, /Route distances/);
});

test("HTML lists one row per violation in the invalid sample", () => {
  const { status, stdout, stderr } = runHtml("samples/route-invalid.json");
  assert.equal(status, 1);
  assert.equal(stderr, "");
  assert.match(stdout, /<strong>Invalid: 3 violations<\/strong>/);
  const rows = Array.from(stdout.matchAll(/<tr><td>(.*?)<\/td>(.*?)<\/tr>/g), ([, rule, cells]) => [rule, cells]);
  assert.deepEqual(rows, [
    ["CAPACITY_EXCEEDED", "<td>V1</td><td>O2</td><td>1</td><td>load 7 &gt; capacity 5 after activity index 1</td>"],
    ["LATE_DELIVERY", "<td>V1</td><td>O1</td><td>2</td><td>minute 70 &gt; window end 60</td>"],
    ["MISSING_DELIVERY", "<td>V1</td><td>O2</td><td></td><td>order O2 was picked up but never delivered in this route</td>"],
  ]);
});

test("HTML escapes an order ID, its message, and the input name", () => {
  const plan = loadRoutePlan(validSample);
  plan.routes[0].activities[0].order = `<script>&"'`;
  const { violations, routes } = analyzeRoutePlan(plan);
  const html = formatHtmlReport("samples/route&'.json", violations, routes);
  const escapedOrder = "&lt;script&gt;&amp;&quot;&#39;";
  assert.ok(html.includes(`<td>${escapedOrder}</td>`));
  assert.ok(html.includes(`<td>order ${escapedOrder} is not listed in orders</td>`));
  assert.match(html, /Input file: route&amp;&#39;\.json/);
  assert.doesNotMatch(html, /<script>/);
});

test("HTML shows only the base name of an absolute input path", () => {
  const path = resolve(validSample);
  const { status, stdout, stderr } = runHtml(path);
  assert.equal(status, 0);
  assert.equal(stderr, "");
  assert.match(stdout, /Input file: route-valid\.json<\/p>/);
  assert.ok(!stdout.includes(dirname(path)));
});

test("HTML shows the timed sample's route distance", () => {
  const { status, stdout, stderr } = runHtml("samples/route-timed.json");
  assert.equal(status, 1);
  assert.equal(stderr, "");
  assert.match(stdout, /<caption>Route distances<\/caption>/);
  assert.match(stdout, /<tr><td>0<\/td><td>V1<\/td><td>18<\/td><\/tr>/);
  assert.doesNotMatch(stdout, /Not checked/);
});

test("HTML mode writes malformed input as text to stderr", () => {
  const { status, stdout, stderr } = runHtml("src/cli.ts");
  assert.equal(status, 2);
  assert.equal(stdout, "");
  assert.equal(stderr.trimEnd(), "MALFORMED_INPUT at $: invalid JSON");
});
