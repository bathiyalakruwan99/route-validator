import assert from "node:assert/strict";
import { test } from "node:test";
import { InputError, loadRoutePlan, parseRoutePlan } from "../src/load";
import { validateRoutePlan } from "../src/validate";

const validSample = "samples/route-valid.json";

test("the valid sample has no violations", () => {
  assert.deepEqual(validateRoutePlan(loadRoutePlan(validSample)), []);
});

test("the invalid sample has the three expected violations in order", () => {
  const violations = validateRoutePlan(loadRoutePlan("samples/route-invalid.json"));
  assert.deepEqual(violations, [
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
  ]);
});

test("load equal to capacity is valid", () => {
  const plan = loadRoutePlan(validSample);
  plan.vehicles[0].capacity = 4;
  assert.deepEqual(validateRoutePlan(plan), []);
});

for (const [minute, expectedRules] of [
  [0, []],
  [60, []],
  [61, ["LATE_DELIVERY"]],
  [-1, ["EARLY_DELIVERY"]],
] as const) {
  test(`delivery at minute ${minute} against the inclusive window [0, 60]`, () => {
    const plan = loadRoutePlan(validSample);
    // Only O1, so moving its delivery cannot put time out of order against O2's activities.
    plan.orders = plan.orders.filter(({ id }) => id === "O1");
    plan.routes[0].activities = plan.routes[0].activities.slice(0, 2);
    plan.routes[0].activities[0].minute = Math.min(0, minute);
    plan.routes[0].activities[1].minute = minute;
    assert.deepEqual(validateRoutePlan(plan).map(({ rule }) => rule), expectedRules);
  });
}

test("an unknown vehicle is reported", () => {
  const plan = loadRoutePlan(validSample);
  plan.routes[0].vehicle = "V2";
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "UNKNOWN_VEHICLE", severity: "error", vehicle: "V2",
    evidence: "vehicle V2 is not listed in vehicles",
  }]);
});

test("an unknown order is reported at its activity index", () => {
  const plan = loadRoutePlan(validSample);
  plan.routes[0].activities.push({ order: "O3", type: "pickup", node: "A", minute: 40 });
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "UNKNOWN_ORDER", severity: "error", vehicle: "V1", order: "O3", activityIndex: 4,
    evidence: "order O3 is not listed in orders",
  }]);
});

test("a delivery before its pickup is reported", () => {
  const plan = loadRoutePlan(validSample);
  const activities = plan.routes[0].activities;
  [activities[0], activities[1]] = [activities[1], activities[0]];
  // Keep time moving forward so only the precedence rule is under test.
  activities[0].minute = 0;
  activities[1].minute = 5;
  assert.deepEqual(validateRoutePlan(plan).map(({ rule, activityIndex }) => [rule, activityIndex]),
    [["DELIVERY_BEFORE_PICKUP", 0]]);
});

test("pickup and delivery must occur in the same route", () => {
  const plan = loadRoutePlan(validSample);
  plan.vehicles[0].capacity = 7;
  const route = plan.routes[0];
  const [delivery] = route.activities.splice(1, 1);
  // A second vehicle, so the only problem is the order split across two routes.
  plan.vehicles.push({ id: "V2", capacity: 7 });
  plan.routes.push({ vehicle: "V2", activities: [delivery] });
  assert.deepEqual(validateRoutePlan(plan).map(({ rule, activityIndex }) => [rule, activityIndex]),
    [["MISSING_DELIVERY", undefined], ["DELIVERY_BEFORE_PICKUP", 0], ["ORDER_IN_TWO_ROUTES", 0]]);
});

test("an order is unserved even if it has a delivery but no pickup", () => {
  const plan = loadRoutePlan(validSample);
  plan.routes[0].activities.shift();
  assert.deepEqual(validateRoutePlan(plan).map(({ rule, order }) => [rule, order]),
    [["UNSERVED_ORDER", "O1"], ["DELIVERY_BEFORE_PICKUP", "O1"]]);
});

const malformedCases: Array<[string, string, () => string]> = [
  ["invalid JSON", "$", () => "{"],
  ["missing routes", "routes", () => '{"orders":[],"vehicles":[]}'],
  ["invalid activity type", "routes[0].activities[0].type", () => {
    const plan = loadRoutePlan(validSample);
    Object.assign(plan.routes[0].activities[0], { type: "drop" });
    return JSON.stringify(plan);
  }],
  ["reversed delivery window", "orders[0].delivery_window", () => {
    const plan = loadRoutePlan(validSample);
    plan.orders[0].delivery_window = [60, 0];
    return JSON.stringify(plan);
  }],
  ["negative weight", "orders[0].weight", () => {
    const plan = loadRoutePlan(validSample);
    plan.orders[0].weight = -1;
    return JSON.stringify(plan);
  }],
  ["negative capacity", "vehicles[0].capacity", () => {
    const plan = loadRoutePlan(validSample);
    plan.vehicles[0].capacity = -1;
    return JSON.stringify(plan);
  }],
  ["wrong field type", "routes[0].activities[1].minute", () => {
    const plan = loadRoutePlan(validSample);
    Object.assign(plan.routes[0].activities[1], { minute: "10" });
    return JSON.stringify(plan);
  }],
];

for (const [name, path, input] of malformedCases) {
  test(`malformed input identifies the path for ${name}`, () => {
    assert.throws(() => parseRoutePlan(input()), (error) =>
      error instanceof InputError && error.message.startsWith(`MALFORMED_INPUT at ${path}: `));
  });
}
