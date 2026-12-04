import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlanInput } from "../src/plan/types";
import { analyzePlan } from "../src/plan/validate";

// Two one-degree legs along the equator, including the return to the depot.
const ROUND_TRIP_KM = 2 * 6371.0088 * Math.PI / 180;

function cleanFixture(): PlanInput {
  const order = {
    id: "DEMO-1", pickupLocationId: "HUB", locationId: "SITE", weightKg: 5, volumeM3: 3,
    pickupWindow: [10, 15] as [number, number], deliveryWindow: [20, 30] as [number, number],
    requiredVehicleType: "VAN" as const,
  };
  return {
    orders: [order, { ...order, id: "DEMO-2" }],
    vehicles: [{
      id: "VAN-1", type: "VAN", depotId: "HUB", capacityKg: 5, capacityM3: 3,
      maxStops: 2, maxDistanceKm: 223, maxDurationMinutes: 40,
    }],
    locations: [
      { id: "HUB", lat: 0, lng: -140 },
      { id: "SITE", lat: 0, lng: -139, allowedVehicleTypes: ["VAN"] },
    ],
    output: {
      runId: "DEMO",
      routes: [{
        vehicleId: "VAN-1", startMinute: 0, endMinute: 40, reportedDistanceKm: ROUND_TRIP_KM,
        stops: [
          { orderId: "DEMO-1", type: "pickup", locationId: "HUB", arrivalMinute: 10 },
          { orderId: "DEMO-1", type: "delivery", locationId: "SITE", arrivalMinute: 20 },
        ],
      }],
      unassigned: [{ orderId: "DEMO-2", reasonCode: "CAPACITY" }],
      totals: { assigned: 1, unassigned: 1 },
    },
  };
}

type Fixture = (input: PlanInput) => void;
const route = (input: PlanInput) => input.output.routes[0];
const vehicle = (input: PlanInput) => input.vehicles[0];

// Each pair asserts the rule ID and the oracle's code and severity.
const cases: { id: string; code: string; fail: Fixture; pass?: Fixture }[] = [
  { id: "P1", code: "UNKNOWN_VEHICLE", fail: (i) => { route(i).vehicleId = "UNKNOWN"; } },
  { id: "P2", code: "VEHICLE_USED_TWICE", fail: (i) => {
    i.output.routes.push({ ...route(i), stops: [], reportedDistanceKm: 0 });
  } },
  { id: "P3", code: "UNKNOWN_ORDER", fail: (i) => { i.output.unassigned[0].orderId = "UNKNOWN"; } },
  { id: "P4", code: "ORDER_MISSING", fail: (i) => { i.output.unassigned = []; } },
  { id: "P5", code: "ORDER_ASSIGNED_TWICE", fail: (i) => {
    route(i).stops.push({ ...route(i).stops[1] });
  } },
  { id: "P6", code: "ORDER_ROUTED_AND_UNASSIGNED", fail: (i) => {
    i.output.unassigned.push({ orderId: "DEMO-1", reasonCode: "CAPACITY" });
  } },
  { id: "P7", code: "DUPLICATE_UNASSIGNED_ORDER", fail: (i) => {
    i.output.unassigned.push({ ...i.output.unassigned[0] });
  } },
  { id: "P8", code: "UNASSIGNED_WITHOUT_REASON", fail: (i) => { delete i.output.unassigned[0].reasonCode; } },
  { id: "P9", code: "ORDER_TOTALS_MISMATCH", fail: (i) => { i.output.totals = { assigned: 2, unassigned: 0 }; } },
  { id: "P10", code: "UNKNOWN_LOCATION", fail: (i) => { vehicle(i).depotId = "UNKNOWN"; } },
  { id: "P11", code: "STOP_LOCATION_MISMATCH", fail: (i) => { route(i).stops[0].locationId = "SITE"; } },
  { id: "P12", code: "TOO_MANY_STOPS", fail: (i) => { vehicle(i).maxStops = 1; } },
  { id: "P13", code: "EMPTY_ROUTE", fail: (i) => { route(i).stops = []; } },
  { id: "P14", code: "DELIVERY_BEFORE_PICKUP", fail: (i) => { route(i).stops.reverse(); } },
  { id: "P15", code: "MISSING_DELIVERY", fail: (i) => { route(i).stops.pop(); } },
  { id: "P16", code: "WEIGHT_OVER_CAPACITY", fail: (i) => { vehicle(i).capacityKg -= 0.001; },
    pass: (i) => { vehicle(i).capacityKg -= 0.5e-9; } },
  { id: "P17", code: "VOLUME_OVER_CAPACITY", fail: (i) => { vehicle(i).capacityM3 -= 0.001; },
    pass: (i) => { vehicle(i).capacityM3 -= 0.5e-9; } },
  { id: "P18", code: "VEHICLE_TYPE_MISMATCH", fail: (i) => { i.orders[0].requiredVehicleType = "REEFER"; } },
  { id: "P19", code: "LOCATION_DISALLOWS_VEHICLE", fail: (i) => { i.locations[1].allowedVehicleTypes = []; } },
  { id: "P20", code: "TIME_WINDOW_VIOLATION", fail: (i) => { route(i).stops[0].arrivalMinute = 8.99; },
    pass: (i) => { [route(i).stops[0].arrivalMinute, route(i).stops[1].arrivalMinute] = [9, 31]; } },
  { id: "P21", code: "TIME_NOT_MONOTONIC", fail: (i) => { route(i).startMinute = 11; },
    pass: (i) => { route(i).startMinute = 10; route(i).endMinute = 20; } },
  { id: "P22", code: "ROUTE_DURATION_EXCEEDED", fail: (i) => { route(i).endMinute = 40.01; } },
  { id: "P23", code: "ROUTE_DISTANCE_EXCEEDED", fail: (i) => { vehicle(i).maxDistanceKm = 222; } },
  { id: "P24", code: "REPORTED_DISTANCE_MISMATCH", fail: (i) => { route(i).reportedDistanceKm = ROUND_TRIP_KM + 0.101; },
    pass: (i) => { route(i).reportedDistanceKm = ROUND_TRIP_KM + 0.099; } },
];

for (const { id, code, pass, fail } of cases) {
  test(`${id} ${code} accepts the passing fixture`, () => {
    const input = cleanFixture();
    pass?.(input);
    assert.deepEqual(analyzePlan(input).violations, []);
  });

  test(`${id} ${code} rejects the failing fixture`, () => {
    const input = cleanFixture();
    fail(input);
    const report = analyzePlan(input);
    const finding = report.violations.find((finding) => finding.rule === id);
    assert.ok(finding, JSON.stringify(report.violations));
    assert.equal(finding.code, code);
    assert.equal(finding.severity, "error");
    assert.equal(report.valid, false);
  });
}

test("P5, P9, P14 and P15 evaluate assignment and precedence across routes", () => {
  const input = cleanFixture();
  const first = route(input);
  const delivery = first.stops.pop()!;
  input.vehicles.push({ ...vehicle(input), id: "VAN-2" });
  input.output.routes.push({ ...first, vehicleId: "VAN-2", stops: [delivery, { ...delivery }] });
  const report = analyzePlan(input);
  assert.equal(report.totals.assigned, 0);
  for (const id of ["P5", "P9", "P14", "P15"]) assert.ok(report.violations.some(({ rule }) => rule === id), id);
});

test("P4 and P9 detect a missing disposition even when both reported counts match", () => {
  const input = cleanFixture();
  input.output.unassigned = [];
  input.output.totals.unassigned = 0;
  assert.deepEqual(analyzePlan(input).violations.map(({ rule }) => rule), ["P4", "P9"]);
});

test("P12, P16 and P17 allow successive full loads and repeated visits", () => {
  const input = cleanFixture();
  const [pickup, delivery] = route(input).stops;
  route(input).stops.push({ ...pickup, orderId: "DEMO-2", arrivalMinute: 21 },
    { ...delivery, orderId: "DEMO-2", arrivalMinute: 25 });
  input.orders[1].pickupWindow = [20, 25];
  input.output.unassigned = [];
  input.output.totals = { assigned: 2, unassigned: 0 };
  route(input).reportedDistanceKm = ROUND_TRIP_KM * 2;
  vehicle(input).maxDistanceKm = 446;
  assert.deepEqual(analyzePlan(input).violations, []);
});

test("P14, P16 and P17 prevent premature deliveries from offsetting later loads", () => {
  const input = cleanFixture();
  route(input).stops.reverse();
  vehicle(input).capacityKg = 4;
  vehicle(input).capacityM3 = 2;
  const report = analyzePlan(input);
  for (const id of ["P14", "P16", "P17"]) assert.ok(report.violations.some(({ rule }) => rule === id), id);
});

test("P20 and P21 report a late arrival and an earlier depot return", () => {
  const input = cleanFixture();
  route(input).stops[1].arrivalMinute = 31.01;
  route(input).endMinute = 31;
  assert.deepEqual(analyzePlan(input).violations.map(({ rule }) => rule), ["P20", "P21"]);
});

test("P23 and P24 include depot legs, compare either direction and require a distance", () => {
  const input = cleanFixture();
  const calculated = analyzePlan(input).routes[0].totalDistanceKm!;
  assert.ok(Math.abs(calculated - ROUND_TRIP_KM) < 1e-10);
  vehicle(input).maxDistanceKm = calculated;
  route(input).reportedDistanceKm = calculated - 0.1;
  assert.deepEqual(analyzePlan(input).violations, []);
  route(input).reportedDistanceKm = calculated - 0.101;
  assert.deepEqual(analyzePlan(input).violations.map(({ rule }) => rule), ["P24"]);

  route(input).stops[0].locationId = "UNKNOWN";
  const unresolved = analyzePlan(input);
  assert.equal(unresolved.routes[0].totalDistanceKm, undefined);
  assert.deepEqual(unresolved.violations.map(({ rule }) => rule), ["P10", "P11"]);
  delete route(input).reportedDistanceKm;
  assert.deepEqual(analyzePlan(input).violations.map(({ rule }) => rule), ["P10", "P11", "P24"]);
});
