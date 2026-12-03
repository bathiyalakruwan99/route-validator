import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { analyzeTripLog, LifecycleInputError, loadTripLog } from "../src/lifecycle";

function at(minute: number): string {
  return `2026-01-01T09:${String(minute).padStart(2, "0")}:00Z`;
}

function status(minute: number, status: string, id = `E${minute}`) {
  return { id, at: at(minute), kind: "status", status };
}

function stop(minute: number, stop: string, id = `E${minute}`) {
  return { id, at: at(minute), kind: "stop_done", stop };
}

function starting(offset = 0) {
  return [status(offset, "CREATED"), status(offset + 1, "ASSIGNED"),
    status(offset + 2, "NOTIFIED"), status(offset + 3, "IN_PROGRESS")];
}

function trip(events: ReturnType<typeof status | typeof stop>[], stops: string[] = [], id = "T1", vehicle = "V1") {
  return { id, vehicle, stops, events };
}

function check(...trips: ReturnType<typeof trip>[]) {
  return analyzeTripLog(JSON.stringify({ trips })).violations;
}

function rules(...trips: ReturnType<typeof trip>[]) {
  return check(...trips).map(({ rule, eventId }) => [rule, eventId]);
}

function runCli(...args: string[]) {
  const result = spawnSync(process.execPath, ["dist/src/lifecycle-cli.js", ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("accepts well-formed logs and rejects malformed input", () => {
  assert.deepEqual(check(trip([{ ...status(0, "CREATED"), at: "2024-02-29T09:00:00+00:00" }])), []);
  for (const input of ["{", "null", "{}", '{"trips":[{}]}', '{"trips":[{"id":"T1","vehicle":"V1","stops":[]}]}']) {
    assert.throws(() => analyzeTripLog(input), LifecycleInputError);
  }
  for (const event of [
    status(0, "constructor"),
    { ...status(0, "CREATED"), at: "2026-02-29T09:00:00Z" },
    { ...status(0, "CREATED"), at: "2026-01-01T09:00:00+01:00" },
    { ...status(0, "CREATED"), at: "2026-01-01" },
    { ...status(0, "CREATED"), status: undefined },
    { ...stop(0, "S1"), stop: undefined },
    { ...status(0, "CREATED"), kind: "unknown" },
  ]) {
    const input = JSON.stringify({ trips: [{ ...trip([]), events: [event] }] });
    assert.throws(() => analyzeTripLog(input), (error: unknown) => error instanceof LifecycleInputError
      && error.violation.rule === "MALFORMED_INPUT" && error.violation.trip === "T1" && error.violation.eventId === "E0");
  }
  assert.throws(() => check(trip([], ["S1", "S1"])), LifecycleInputError);
  const unreadable = runCli("samples/does-not-exist.json", "--format", "json");
  assert.equal(unreadable.status, 2);
  assert.equal(JSON.parse(unreadable.stdout).violations[0].rule, "MALFORMED_INPUT");
  const invalidJson = runCli("src/lifecycle.ts");
  assert.equal(invalidJson.status, 2);
  assert.match(invalidJson.stderr, /^MALFORMED_INPUT .*invalid JSON/);
});

test("scopes event ids to a trip and ignores duplicate payloads", () => {
  assert.deepEqual(check(trip(starting()), trip(starting(), [], "T2", "V2")), []);
  assert.deepEqual(rules(trip([...starting(), stop(5, "S1"), stop(6, "S2", "E5"),
    stop(7, "S2"), status(8, "COMPLETED")], ["S1", "S2"])), [["DUPLICATE_EVENT", "E5"]]);
  assert.deepEqual(rules(trip([status(1, "CREATED", "X"), status(0, "ASSIGNED", "X"),
    status(2, "ASSIGNED")])), [["OUT_OF_ORDER_EVENT", "X"], ["DUPLICATE_EVENT", "X"]]);
});

test("reports every backward timestamp and preserves equal-time order", () => {
  const [created, assigned, notified, inProgress] = starting();
  const done = { ...stop(3, "S1", "stop"), at: "2026-01-01T09:03:00.000+00:00" };
  const completed = { ...status(3, "COMPLETED", "end"), at: "2026-01-01T09:03:00.0001Z" };
  assert.deepEqual(check(trip([created, assigned, notified, inProgress, done, completed], ["S1"])), []);
  assert.deepEqual(rules(trip([notified, created, assigned, inProgress, completed, done], ["S1"])), [
    ["OUT_OF_ORDER_EVENT", "E0"], ["OUT_OF_ORDER_EVENT", "E1"], ["OUT_OF_ORDER_EVENT", "stop"],
  ]);
});

test("allows the lifecycle paths and preserves state after illegal transitions", () => {
  const rest = [status(8, "RECONCILED"), status(9, "INVOICED")];
  assert.deepEqual(check(trip([...starting(), status(4, "COMPLETED"), ...rest])), []);
  assert.deepEqual(check(trip([...starting(), status(4, "PARTIAL"), status(5, "RESUMED"),
    status(6, "PARTIAL"), status(7, "RESUMED"), status(8, "COMPLETED"),
    status(9, "RECONCILED"), status(10, "INVOICED")])), []);
  assert.deepEqual(rules(trip([status(0, "ASSIGNED", "first"), ...starting(), status(4, "COMPLETED"),
    status(5, "INVOICED"), ...rest, status(10, "INVOICED")])), [
    ["ILLEGAL_TRANSITION", "first"], ["ILLEGAL_TRANSITION", "E5"], ["ILLEGAL_TRANSITION", "E10"],
  ]);
});

test("accepts stops in progress and reports stops outside progress", () => {
  const paused = [...starting(), status(5, "PARTIAL")];
  assert.deepEqual(check(trip([...starting(), stop(4, "S1"), status(5, "PARTIAL"),
    status(6, "RESUMED"), stop(7, "S2"), status(8, "COMPLETED")], ["S1", "S2"])), []);
  assert.deepEqual(rules(trip([...paused, stop(6, "S1"), status(7, "RESUMED"),
    status(8, "COMPLETED")], ["S1"])), [
    ["STOP_OUTSIDE_PROGRESS", "E6"], ["PREMATURE_COMPLETION", "E8"],
  ]);
});

test("accepts known stops and reports unknown stops", () => {
  assert.deepEqual(check(trip([...starting(), stop(4, "S1")], ["S1"])), []);
  assert.deepEqual(rules(trip([...starting(), stop(4, "S2")], ["S1"])), [["UNKNOWN_STOP", "E4"]]);
  assert.deepEqual(rules(trip([stop(0, "S2")], ["S1"])), [
    ["STOP_OUTSIDE_PROGRESS", "E0"], ["UNKNOWN_STOP", "E0"],
  ]);
});

test("accepts distinct stops and reports a stop done twice across a pause", () => {
  const events = [...starting(), stop(4, "S1"), status(5, "PARTIAL"), status(6, "RESUMED")];
  assert.deepEqual(check(trip([...events, stop(7, "S2")], ["S1", "S2"])), []);
  assert.deepEqual(rules(trip([...events, stop(7, "S1")], ["S1", "S2"])), [["STOP_ALREADY_DONE", "E7"]]);
});

test("allows completion after all stops and lists every open stop otherwise", () => {
  assert.deepEqual(check(trip([...starting(), stop(4, "S1"), stop(5, "S2"), status(6, "COMPLETED")], ["S1", "S2"])), []);
  assert.deepEqual(check(trip([...starting(), stop(4, "S1"), status(6, "COMPLETED"),
    status(7, "RECONCILED"), status(8, "INVOICED")], ["S1", "S2", "S3"])), [
    { rule: "PREMATURE_COMPLETION", trip: "T1", eventId: "E6", message: 'open stops: "S2", "S3"' },
  ]);
});

test("reports each vehicle overlap once and permits assignment at completion", () => {
  const first = trip([...starting(), status(5, "COMPLETED"), status(9, "RECONCILED")]);
  const second = trip(starting(4), [], "T2");
  assert.deepEqual(check(second, first, trip(starting(), [], "T3", "V2")), []);
  const unfinished = trip([...starting(), status(5, "PARTIAL"), status(6, "RESUMED")]);
  const overlapping = trip([...starting(3), status(8, "COMPLETED")], [], "T3");
  assert.deepEqual(check(second, overlapping, unfinished), [
    { rule: "VEHICLE_CONFLICT", trip: "T3", eventId: "E4", message: 'vehicle "V1" is also busy on trip "T1"' },
    { rule: "VEHICLE_CONFLICT", trip: "T2", eventId: "E5", message: 'vehicle "V1" is also busy on trip "T1"' },
    { rule: "VEHICLE_CONFLICT", trip: "T2", eventId: "E5", message: 'vehicle "V1" is also busy on trip "T3"' },
  ]);
});

test("reports the three lifecycle samples with the expected output and exit codes", () => {
  const valid = runCli("samples/trips-valid.json");
  assert.equal(valid.status, 0);
  assert.equal(valid.stderr, "");
  assert.equal(valid.stdout.trim(), "Valid: 1 trips, 11 events.");

  const invalid = runCli("samples/trips-invalid.json", "--format", "json");
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, "");
  const report = JSON.parse(invalid.stdout);
  assert.equal(report.valid, false);
  assert.equal(report.violationCount, 7);
  assert.deepEqual(report.violations.map(({ rule }: { rule: string }) => rule).sort(), [
    "DUPLICATE_EVENT", "ILLEGAL_TRANSITION", "PREMATURE_COMPLETION", "STOP_ALREADY_DONE",
    "STOP_OUTSIDE_PROGRESS", "UNKNOWN_STOP", "VEHICLE_CONFLICT",
  ]);

  const path = "samples/trips-out-of-order.json";
  assert.deepEqual(loadTripLog(path).violations.map(({ rule }) => rule), ["OUT_OF_ORDER_EVENT", "DUPLICATE_EVENT"]);
  const outOfOrder = runCli(path);
  assert.equal(outOfOrder.status, 1);
  const lines = outOfOrder.stdout.trimEnd().split(/\r?\n/);
  assert.match(lines[0], /^OUT_OF_ORDER_EVENT trip="T1" eventId="E2" - /);
  assert.match(lines[1], /^DUPLICATE_EVENT trip="T1" eventId="E5" - /);
  assert.equal(lines[2], "Invalid: 2 violations.");
});
