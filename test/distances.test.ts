import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { InputError, loadRoutePlan, parseRoutePlan } from "../src/load";
import { createReport } from "../src/report";
import type { Distances } from "../src/types";
import { analyzeRoutePlan, validateRoutePlan } from "../src/validate";

const timedSample = "samples/route-timed.json";

function makePlan(matrix: Distances["matrix"], deliveryMinute = 10, destination = "B") {
  const plan = loadRoutePlan("samples/route-valid.json");
  plan.orders = plan.orders.slice(0, 1);
  plan.orders[0].delivery = destination;
  plan.routes[0].activities = plan.routes[0].activities.slice(0, 2);
  Object.assign(plan.routes[0].activities[1], { node: destination, minute: deliveryMinute });
  plan.distances = { unit: "km", speed_kmh: 30, matrix };
  return plan;
}

test("the timed sample reports exactly one infeasible leg and includes all known distances", () => {
  const result = spawnSync(process.execPath, ["dist/src/cli.js", timedSample, "--format", "json"], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), {
    valid: false,
    violationCount: 1,
    violations: [{
      rule: "TRAVEL_TIME_INFEASIBLE", severity: "error", vehicle: "V1", order: "O2", activityIndex: 3,
      evidence: "A→C needs 16.0 min, plan allows 10 min between activity index 2 and 3",
    }],
    notChecked: [],
    routes: [{ vehicle: "V1", totalDistanceKm: 18 }],
  });
});

test("the exact fractional boundary passes without rounding travel time up", () => {
  assert.deepEqual(validateRoutePlan(makePlan({ A: { B: 5.25 } }, 10.5)), []);
});

test("travel feasibility allows only the specified floating-point tolerance", () => {
  assert.deepEqual(validateRoutePlan(makePlan({ A: { B: 5 } }, 10 - 5e-10)), []);
  assert.deepEqual(validateRoutePlan(makePlan({ A: { B: 5 } }, 10 - 2e-9)).map(({ rule }) => rule),
    ["TRAVEL_TIME_INFEASIBLE"]);
});

test("a missing leg names both nodes and leaves known legs in the route total", () => {
  const plan = loadRoutePlan(timedSample);
  plan.distances = { unit: "km", speed_kmh: 30, matrix: { A: { B: 5 } } };
  const { violations, routes } = analyzeRoutePlan(plan);
  assert.deepEqual(violations, [{
    rule: "MISSING_DISTANCE", severity: "error", vehicle: "V1", order: "O2", activityIndex: 3,
    evidence: "missing distance for A→C between activity index 2 and 3",
  }]);
  assert.deepEqual(routes, [{ vehicle: "V1", totalDistanceKm: 10 }]);
});

test("the reverse matrix entry supplies a leg with no forward entry", () => {
  const plan = makePlan({ B: { A: 5 } });
  assert.deepEqual(analyzeRoutePlan(plan), {
    violations: [], routes: [{ vehicle: "V1", totalDistanceKm: 5 }],
  });
});

test("a zero forward entry takes precedence over a positive reverse entry", () => {
  const plan = makePlan({ A: { B: 0 }, B: { A: 5 } }, 0);
  assert.deepEqual(analyzeRoutePlan(plan), {
    violations: [], routes: [{ vehicle: "V1", totalDistanceKm: 0 }],
  });
});

test("same-node legs take zero time and add zero distance", () => {
  for (const matrix of [{}, { A: { A: 99 } }]) {
    assert.deepEqual(analyzeRoutePlan(makePlan(matrix, 0, "A")), {
      violations: [], routes: [{ vehicle: "V1", totalDistanceKm: 0 }],
    });
  }
});

test("only matrix entries supplied by the input count as distances", () => {
  const plan = makePlan({ A: {} }, 10, "constructor");
  assert.deepEqual(validateRoutePlan(parseRoutePlan(JSON.stringify(plan))).map(({ rule }) => rule),
    ["MISSING_DISTANCE"]);
});

test("distance totals are reported separately for each route, including an empty route", () => {
  const plan = makePlan({ A: { B: 5 } });
  plan.vehicles.push({ id: "V2", capacity: 5 });
  plan.routes.push({ vehicle: "V2", activities: [] });
  assert.deepEqual(analyzeRoutePlan(plan).routes, [
    { vehicle: "V1", totalDistanceKm: 5 },
    { vehicle: "V2", totalDistanceKm: 0 },
  ]);
});

for (const [name, distances, path] of [
  ["wrong unit", '{"unit":"mi","speed_kmh":30,"matrix":{}}', "distances.unit"],
  ["zero speed", '{"unit":"km","speed_kmh":0,"matrix":{}}', "distances.speed_kmh"],
  ["negative speed", '{"unit":"km","speed_kmh":-1,"matrix":{}}', "distances.speed_kmh"],
  ["nonfinite speed", '{"unit":"km","speed_kmh":1e309,"matrix":{}}', "distances.speed_kmh"],
  ["negative distance", '{"unit":"km","speed_kmh":30,"matrix":{"A":{"B":-1}}}', 'distances.matrix["A"]["B"]'],
  ["nonfinite distance", '{"unit":"km","speed_kmh":30,"matrix":{"A":{"B":1e309}}}', 'distances.matrix["A"]["B"]'],
  ["nonnumeric distance", '{"unit":"km","speed_kmh":30,"matrix":{"A":{"B":"5"}}}', 'distances.matrix["A"]["B"]'],
  ["malformed row", '{"unit":"km","speed_kmh":30,"matrix":{"A":[]}}', 'distances.matrix["A"]'],
] as const) {
  test(`malformed distance input identifies the path for ${name}`, () => {
    assert.throws(() => parseRoutePlan(`{"orders":[],"vehicles":[],"routes":[],"distances":${distances}}`),
      (error) => error instanceof InputError && error.message.startsWith(`MALFORMED_INPUT at ${path}: `));
  });
}

test("existing samples retain their report shape and unchecked checks without distances", () => {
  for (const [sample, violationCount] of [["valid", 0], ["invalid", 3], ["compat", 1]] as const) {
    const { violations, routes } = analyzeRoutePlan(loadRoutePlan(`samples/route-${sample}.json`));
    assert.deepEqual(createReport(violations, routes), {
      valid: violationCount === 0, violationCount, violations, notChecked: ["distance", "travel time"],
    });
  }
});
