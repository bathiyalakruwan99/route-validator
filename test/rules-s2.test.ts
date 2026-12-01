import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { InputError, loadRoutePlan, parseRoutePlan } from "../src/load";
import type { RoutePlan } from "../src/types";
import { validateRoutePlan } from "../src/validate";

const compatSample = "samples/route-compat.json";

function makePlan(): RoutePlan {
  return {
    orders: [{ id: "O1", weight: 3, pickup: "A", delivery: "B", delivery_window: [0, 60] }],
    vehicles: [{ id: "V1", capacity: 5 }],
    routes: [{ vehicle: "V1", activities: [
      { order: "O1", type: "pickup", node: "A", minute: 5 },
      { order: "O1", type: "delivery", node: "B", minute: 10 },
    ] }],
  };
}

test("DUPLICATE_ORDER_ID identifies both order indexes", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.orders.push({ ...plan.orders[0] });
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "DUPLICATE_ORDER_ID", severity: "error", order: "O1",
    evidence: "id O1 appears at orders[0] and orders[1]",
  }]);
});

test("DUPLICATE_VEHICLE_ID identifies both vehicle indexes", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.vehicles.push({ ...plan.vehicles[0] });
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "DUPLICATE_VEHICLE_ID", severity: "error", vehicle: "V1",
    evidence: "id V1 appears at vehicles[0] and vehicles[1]",
  }]);
});

test("VEHICLE_USED_TWICE detects reuse even on an empty route", () => {
  const plan = makePlan();
  plan.vehicles.push({ id: "V2", capacity: 5 });
  plan.routes.push({ vehicle: "V2", activities: [] });
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.routes[1].vehicle = "V1";
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "VEHICLE_USED_TWICE", severity: "error", vehicle: "V1",
    evidence: "vehicle V1 is used at route indexes 0 and 1",
  }]);
});

test("ORDER_IN_TWO_ROUTES fires once for an order on the second route", () => {
  const plan = makePlan();
  plan.vehicles.push({ id: "V2", capacity: 5 });
  plan.routes.push({ vehicle: "V2", activities: [] });
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.routes[1].activities.push(...plan.routes[0].activities);
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "ORDER_IN_TWO_ROUTES", severity: "error", vehicle: "V2", order: "O1", activityIndex: 0,
    evidence: "order O1 appears at route indexes 0 and 1 (activity index 0)",
  }]);
});

test("REPEATED_PICKUP counts both pickups toward capacity", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  const activities = plan.routes[0].activities;
  activities.splice(1, 0, { ...activities[0] });
  assert.deepEqual(validateRoutePlan(plan), [
    {
      rule: "CAPACITY_EXCEEDED", severity: "error", vehicle: "V1", order: "O1", activityIndex: 1,
      evidence: "load 6 > capacity 5 after activity index 1",
    },
    {
      rule: "REPEATED_PICKUP", severity: "error", vehicle: "V1", order: "O1", activityIndex: 1,
      evidence: "order O1 has a repeated pickup at activity index 1",
    },
  ]);
});

test("REPEATED_DELIVERY identifies the second delivery", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  const activities = plan.routes[0].activities;
  activities.push({ ...activities[1] });
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "REPEATED_DELIVERY", severity: "error", vehicle: "V1", order: "O1", activityIndex: 2,
    evidence: "order O1 has a repeated delivery at activity index 2",
  }]);
});

test("NODE_MISMATCH checks the corresponding node for pickups and deliveries", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  const [pickup, delivery] = plan.routes[0].activities;
  [pickup.node, delivery.node] = [delivery.node, pickup.node];
  assert.deepEqual(validateRoutePlan(plan), [
    {
      rule: "NODE_MISMATCH", severity: "error", vehicle: "V1", order: "O1", activityIndex: 0,
      evidence: 'pickup at activity index 0 has node "B", expected "A"',
    },
    {
      rule: "NODE_MISMATCH", severity: "error", vehicle: "V1", order: "O1", activityIndex: 1,
      evidence: 'delivery at activity index 1 has node "A", expected "B"',
    },
  ]);
});

test("TIME_NOT_MONOTONIC allows equal minutes and reports a decrease", () => {
  const plan = makePlan();
  const [pickup, delivery] = plan.routes[0].activities;
  delivery.minute = pickup.minute;
  assert.deepEqual(validateRoutePlan(plan), []);
  delivery.minute -= 1;
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "TIME_NOT_MONOTONIC", severity: "error", vehicle: "V1", order: "O1", activityIndex: 1,
    evidence: "minute 4 at activity index 1 < minute 5 at activity index 0",
  }]);
});

test("EARLY_PICKUP allows the lower endpoint", () => {
  const plan = makePlan();
  plan.orders[0].pickup_window = [5, 8];
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.routes[0].activities[0].minute = 4;
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "EARLY_PICKUP", severity: "error", vehicle: "V1", order: "O1", activityIndex: 0,
    evidence: "minute 4 at activity index 0 < window start 5",
  }]);
});

test("LATE_PICKUP allows the upper endpoint", () => {
  const plan = makePlan();
  plan.orders[0].pickup_window = [2, 5];
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.routes[0].activities[0].minute = 6;
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "LATE_PICKUP", severity: "error", vehicle: "V1", order: "O1", activityIndex: 0,
    evidence: "minute 6 at activity index 0 > window end 5",
  }]);
});

test("INCOMPATIBLE_VEHICLE lists every missing capability once per order on a route", () => {
  const plan = makePlan();
  assert.deepEqual(validateRoutePlan(plan), []);
  plan.orders[0].requires = ["cold", "lift", "rack"];
  plan.vehicles[0].capabilities = ["cold"];
  assert.deepEqual(validateRoutePlan(plan), [{
    rule: "INCOMPATIBLE_VEHICLE", severity: "error", vehicle: "V1", order: "O1", activityIndex: 0,
    evidence: 'missing capabilities "lift", "rack" at activity index 0',
  }]);
  plan.vehicles[0].capabilities.push("lift", "rack");
  assert.deepEqual(validateRoutePlan(plan), []);
  delete plan.vehicles[0].capabilities;
  assert.match(validateRoutePlan(plan)[0].evidence, /"cold", "lift", "rack"/);
});

test("the compatibility sample reports exactly one incompatible vehicle", () => {
  assert.deepEqual(validateRoutePlan(loadRoutePlan(compatSample)), [{
    rule: "INCOMPATIBLE_VEHICLE", severity: "error", vehicle: "V1", order: "O1", activityIndex: 0,
    evidence: 'missing capabilities "cold" at activity index 0',
  }]);
});

test("CLI exits 1 and prints the compatibility violation", () => {
  const result = spawnSync(process.execPath, ["dist/src/cli.js", compatSample], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  assert.deepEqual(result.stdout.trimEnd().split(/\r?\n/), [
    'INCOMPATIBLE_VEHICLE vehicle="V1" order="O1" activityIndex=0 - missing capabilities "cold" at activity index 0',
    "Invalid: 1 violation. Activity indexes are 0-based. Not checked: distance, travel time.",
  ]);
});

test("parsing preserves a valid pickup window and capability arrays", () => {
  const plan = makePlan();
  plan.orders[0].pickup_window = [0, 5];
  plan.orders[0].requires = ["cold"];
  plan.vehicles[0].capabilities = ["cold"];
  assert.deepEqual(parseRoutePlan(JSON.stringify(plan)), plan);
});

for (const [field, value, suffix] of [
  ["requires", "cold", ""],
  ["requires", [3], "[0]"],
  ["capabilities", null, ""],
  ["capabilities", [false], "[0]"],
  ["pickup_window", "0,10", ""],
  ["pickup_window", [0], ""],
  ["pickup_window", [0, "10"], "[1]"],
  ["pickup_window", [10, 0], ""],
] as const) {
  const collection = field === "capabilities" ? "vehicles" : "orders";
  const path = `${collection}[0].${field}${suffix}`;
  test(`malformed ${field} ${JSON.stringify(value)} identifies ${path}`, () => {
    const plan = makePlan();
    Object.assign(plan[collection][0], { [field]: value });
    assert.throws(() => parseRoutePlan(JSON.stringify(plan)), (error) =>
      error instanceof InputError && error.message.startsWith(`MALFORMED_INPUT at ${path}: `));
  });
}
