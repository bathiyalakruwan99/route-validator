import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const CLI = join(__dirname, "../src/plan-cli.js");
const ROOT = join(__dirname, "../..");
const CLEAN = join(ROOT, "samples/plan/clean");
const FLAWED = join(ROOT, "samples/plan/flawed");

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

function tempDir(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "route-validator-plan-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const ruleSpec = readFileSync(join(ROOT, "docs/plan-rules.md"), "utf8");
const ruleCodes = new Map([...ruleSpec.matchAll(/^\| (P\d+) \| [^|]+ \| `([A-Z_]+)` \|/gm)]
  .map(([, rule, code]) => [rule, code]));
const ruleIds = [...ruleCodes.keys()];

test("plan prints a clean text report and exits 0", () => {
  const clean = run(CLEAN);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /20 in scope, 19 assigned, 1 unassigned/);
  assert.match(clean.stdout, /Valid: 0 errors/);
  assert.equal(clean.stderr, "");
});

test("plan prints every documented rule in the flawed sample and exits 1", () => {
  const flawed = run(FLAWED);
  assert.equal(flawed.status, 1, flawed.stderr);
  assert.match(flawed.stdout, /Invalid: \d+ errors/);
  assert.equal(ruleIds.length, 24);
  const found = [...flawed.stdout.matchAll(/^(P\d+) /gm)].map(([, rule]) => rule);
  assert.deepEqual(new Set(found), new Set(ruleIds));
});

test("plan returns JSON reports with findings, reconciliation and distances", () => {
  const clean = run(CLEAN, "--format", "json");
  const flawed = run(FLAWED, "--format", "json");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(flawed.status, 1, flawed.stderr);
  const validReport = JSON.parse(clean.stdout);
  const invalidReport = JSON.parse(flawed.stdout);
  assert.equal(validReport.valid, true);
  assert.equal(validReport.violationCount, 0);
  assert.equal(validReport.totals.assigned, 19);
  assert.ok(validReport.routes.every((r: { totalDistanceKm: number }) => r.totalDistanceKm > 0));
  assert.equal(invalidReport.valid, false);
  assert.equal(invalidReport.violationCount, invalidReport.violations.length);
  assert.deepEqual(new Set(invalidReport.violations.map(({ rule }: { rule: string }) => rule)), new Set(ruleIds));
  for (const { rule, code, severity } of invalidReport.violations) {
    assert.equal(code, ruleCodes.get(rule));
    assert.equal(severity, "error");
  }
});

test("plan writes both HTML reports and preserves their exit codes", (t) => {
  const directory = tempDir(t);
  for (const [sample, expected] of [[CLEAN, 0], [FLAWED, 1]] as const) {
    const destination = join(directory, `report ${expected}.html`);
    const result = run(sample, "--format", "html", "--out", destination);
    assert.equal(result.status, expected, result.stderr);
    assert.equal(result.stdout, "");
    const html = readFileSync(destination, "utf8");
    assert.match(html, /^<!doctype html>/);
    assert.match(html, /Route distances/);
    if (expected === 0) assert.match(html, /Valid: 0 errors/);
    else for (const rule of ruleIds) assert.ok(html.includes(`<td>${rule}</td>`), rule);
  }
});

test("plan HTML escapes values originating in optimizer input", (t) => {
  const directory = tempDir(t);
  cpSync(CLEAN, directory, { recursive: true });
  const path = join(directory, "optimizer-output.json");
  const output = JSON.parse(readFileSync(path, "utf8"));
  output.runId = '<demo & "test">';
  writeFileSync(path, JSON.stringify(output));
  const result = run(directory, "--format", "html");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("&lt;demo &amp; &quot;test&quot;&gt;"));
  assert.ok(!result.stdout.includes(output.runId));
});

test("plan distinguishes an unreadable directory and invalid options from findings", (t) => {
  const missing = run(join(tempDir(t), "absent"), "--format", "json");
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /MALFORMED_INPUT.*orders\.json/);

  const options = run(CLEAN, "--format", "json", "--out", "report.html");
  assert.equal(options.status, 2);
  assert.match(options.stderr, /Usage: npm run plan/);
});

test("plan rejects malformed JSON, null records and duplicate reference IDs", (t) => {
  const directory = tempDir(t);
  cpSync(CLEAN, directory, { recursive: true });
  const orders = join(directory, "orders.json");
  const [order] = JSON.parse(readFileSync(orders, "utf8"));
  for (const [body, message] of [
    ["[", /invalid JSON/],
    ["[null]", /orders\.json\[0\].*expected an object/],
    [JSON.stringify([order, order]), /duplicate ID/],
  ] as const) {
    writeFileSync(orders, body);
    const result = run(directory);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /MALFORMED_INPUT/);
    assert.match(result.stderr, message);
  }
});

test("plan reports an HTML write failure with exit 2", (t) => {
  const destination = join(tempDir(t), "absent", "report.html");
  const result = run(CLEAN, "--format", "html", "--out", destination);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Cannot write HTML report/);
});
