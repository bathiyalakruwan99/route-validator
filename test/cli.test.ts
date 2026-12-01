import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function runCli(...args: string[]) {
  const result = spawnSync(process.execPath, ["dist/src/cli.js", ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("CLI exits 0 for the valid sample and prints its summary", () => {
  const result = runCli("samples/route-valid.json");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^Valid: 0 violations\. Activity indexes are 0-based\./);
});

test("CLI exits 1 for the invalid sample and prints one line per violation", () => {
  const result = runCli("samples/route-invalid.json");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  const lines = result.stdout.trimEnd().split(/\r?\n/);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^CAPACITY_EXCEEDED .*activityIndex=1 .*load 7 > capacity 5 after activity index 1$/);
  assert.match(lines[1], /^LATE_DELIVERY .*activityIndex=2 .*minute 70 > window end 60$/);
  assert.match(lines[2], /^MISSING_DELIVERY .*order="O2"/);
  assert.match(lines[3], /^Invalid: 3 violations\. Activity indexes are 0-based\./);
});

test("CLI exits 2 and identifies malformed input", () => {
  const result = runCli("src/cli.ts");
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /MALFORMED_INPUT at \$: invalid JSON/);
});

test("CLI emits the JSON report without changing the exit status", () => {
  const result = runCli("samples/route-invalid.json", "--format", "json");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  const report: unknown = JSON.parse(result.stdout);
  assert.deepEqual(report, {
    valid: false,
    violationCount: 3,
    violations: [
      {
        rule: "CAPACITY_EXCEEDED", severity: "error", vehicle: "V1", order: "O2",
        activityIndex: 1, evidence: "load 7 > capacity 5 after activity index 1",
      },
      {
        rule: "LATE_DELIVERY", severity: "error", vehicle: "V1", order: "O1",
        activityIndex: 2, evidence: "minute 70 > window end 60",
      },
      {
        rule: "MISSING_DELIVERY", severity: "error", vehicle: "V1", order: "O2",
        evidence: "order O2 was picked up but never delivered in this route",
      },
    ],
    notChecked: ["distance", "travel time"],
  });
});
