import { UNASSIGNED_REASONS, type Location, type Order, type PlanInput, type Route, type StopType, type Vehicle } from "./types";

// The IDs and codes below correspond to docs/plan-rules.md.
const CODES = {
  P1: "UNKNOWN_VEHICLE",
  P2: "VEHICLE_USED_TWICE",
  P3: "UNKNOWN_ORDER",
  P4: "ORDER_MISSING",
  P5: "ORDER_ASSIGNED_TWICE",
  P6: "ORDER_ROUTED_AND_UNASSIGNED",
  P7: "DUPLICATE_UNASSIGNED_ORDER",
  P8: "UNASSIGNED_WITHOUT_REASON",
  P9: "ORDER_TOTALS_MISMATCH",
  P10: "UNKNOWN_LOCATION",
  P11: "STOP_LOCATION_MISMATCH",
  P12: "TOO_MANY_STOPS",
  P13: "EMPTY_ROUTE",
  P14: "DELIVERY_BEFORE_PICKUP",
  P15: "MISSING_DELIVERY",
  P16: "WEIGHT_OVER_CAPACITY",
  P17: "VOLUME_OVER_CAPACITY",
  P18: "VEHICLE_TYPE_MISMATCH",
  P19: "LOCATION_DISALLOWS_VEHICLE",
  P20: "TIME_WINDOW_VIOLATION",
  P21: "TIME_NOT_MONOTONIC",
  P22: "ROUTE_DURATION_EXCEEDED",
  P23: "ROUTE_DISTANCE_EXCEEDED",
  P24: "REPORTED_DISTANCE_MISMATCH",
} as const;

type Rule = keyof typeof CODES;
type References = { vehicle?: string; routeIndex?: number; stopIndex?: number; order?: string };
type Violation = References & { rule: Rule; code: typeof CODES[Rule]; severity: "error"; evidence: string };
type Emit = (rule: Rule, evidence: string, refs?: References) => void;

const LOAD_TOLERANCE = 1e-9;
const WINDOW_TOLERANCE_MINUTES = 1;
const DISTANCE_TOLERANCE_KM = 0.1;
const EARTH_RADIUS_KM = 6371.0088;

function indexById<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function haversineKm(a: Location, b: Location): number {
  const radians = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * radians / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin((b.lng - a.lng) * radians / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function reconcile(input: PlanInput, orders: Map<string, Order>, emit: Emit) {
  const routed = new Map<string, { routeIndex: number; type: StopType }[]>();
  const pickups = new Set<string>();
  const deliveries = new Set<string>();
  for (const [routeIndex, route] of input.output.routes.entries()) {
    for (const [stopIndex, { orderId, type }] of route.stops.entries()) {
      const refs = { order: orderId, routeIndex, stopIndex, vehicle: route.vehicleId };
      if (!orders.has(orderId)) emit("P3", "Stop names an unknown order", refs);
      const seen = type === "pickup" ? pickups : deliveries;
      if (seen.has(orderId)) emit("P5", `Order has an extra ${type}`, refs);
      seen.add(orderId);
      const stops = routed.get(orderId) ?? [];
      stops.push({ routeIndex, type });
      routed.set(orderId, stops);
    }
  }

  const unassigned = new Map<string, { count: number; validReason: boolean }>();
  for (const [index, { orderId, reasonCode }] of input.output.unassigned.entries()) {
    const refs = { order: orderId };
    const count = unassigned.get(orderId)?.count ?? 0;
    const validReason = reasonCode !== undefined && UNASSIGNED_REASONS.includes(reasonCode);
    if (!orders.has(orderId)) emit("P3", `Unassigned entry ${index} names an unknown order`, refs);
    if (count > 0) emit("P7", `Unassigned entry ${index} repeats this order`, refs);
    if (count === 0 && routed.has(orderId)) emit("P6", "Order is both routed and unassigned", refs);
    if (!validReason) emit("P8", `Unassigned entry ${index} needs a recognized reason code`, refs);
    unassigned.set(orderId, { count: count + 1, validReason });
  }

  let assignedCount = 0;
  let unassignedCount = 0;
  for (const order of orders.keys()) {
    const stops = routed.get(order) ?? [];
    const entry = unassigned.get(order);
    if (stops.length === 0 && !entry) emit("P4", "Order is absent from routes and unassigned entries", { order });
    if (stops.length === 0 && entry?.count === 1 && entry.validReason) unassignedCount++;
    if (!entry && stops.length === 2 && stops[0].type === "pickup" &&
      stops[1].type === "delivery" && stops[0].routeIndex === stops[1].routeIndex) {
      assignedCount++;
    }
  }

  const reported = input.output.totals;
  if (reported.assigned !== assignedCount || reported.unassigned !== unassignedCount ||
    assignedCount + unassignedCount !== orders.size) {
    emit("P9", `Expected ${orders.size} input orders accounted for, counted ${assignedCount} assigned and ${unassignedCount} unassigned; optimizer reported ${reported.assigned} assigned and ${reported.unassigned} unassigned`);
  }
  return { ordersInScope: orders.size, assigned: assignedCount, unassigned: unassignedCount, reported };
}

function checkRoute(
  route: Route, vehicle: Vehicle | undefined, orders: Map<string, Order>,
  locations: Map<string, Location>, emit: Emit,
): number | undefined {
  if (route.stops.length === 0) emit("P13", "Route has no stops");
  const distinctStops = new Set(route.stops.map((stop) => stop.locationId)).size;
  if (vehicle && distinctStops > vehicle.maxStops) {
    emit("P12", `Route visits ${distinctStops} distinct stop locations, limit is ${vehicle.maxStops}`);
  }

  const depot = vehicle && locations.get(vehicle.depotId);
  if (vehicle && !depot) emit("P10", `Unknown depot location ${vehicle.depotId}`);
  let previousLocation = depot;
  let totalDistanceKm = 0;
  let completePath = depot !== undefined;
  let previousMinute = route.startMinute;
  let weight = 0;
  let volume = 0;
  const pickedUp = new Set<string>();
  const delivered = new Set<string>();
  const onboard = new Map<string, number>();

  for (const [stopIndex, stop] of route.stops.entries()) {
    const { orderId, type, locationId, arrivalMinute } = stop;
    const refs = { order: orderId, stopIndex };
    const order = orders.get(orderId);
    const location = locations.get(locationId);
    if (!location) {
      emit("P10", `Unknown stop location ${locationId}`, refs);
      completePath = false;
    }
    if (previousLocation && location) totalDistanceKm += haversineKm(previousLocation, location);
    previousLocation = location;

    const pickup = type === "pickup";
    if (pickup) {
      pickedUp.add(orderId);
    } else {
      delivered.add(orderId);
      if (!pickedUp.has(orderId)) emit("P14", "Delivery precedes its pickup on this route", refs);
    }

    if (order) {
      const expected = pickup ? order.pickupLocationId : order.locationId;
      if (locationId !== expected) emit("P11", `Stop is at ${locationId}, expected ${expected}`, refs);
      const [from, to] = pickup ? order.pickupWindow : order.deliveryWindow;
      if (arrivalMinute < from - WINDOW_TOLERANCE_MINUTES || arrivalMinute > to + WINDOW_TOLERANCE_MINUTES) {
        emit("P20", `Arrival ${arrivalMinute} is outside [${from}, ${to}] with a 1 minute tolerance`, refs);
      }
      if (vehicle && order.requiredVehicleType && order.requiredVehicleType !== vehicle.type) {
        emit("P18", `Order requires ${order.requiredVehicleType}, vehicle is ${vehicle.type}`, refs);
      }
      const copies = onboard.get(orderId) ?? 0;
      if (pickup) {
        onboard.set(orderId, copies + 1);
        weight += order.weightKg;
        volume += order.volumeM3;
      } else if (copies > 0) {
        onboard.set(orderId, copies - 1);
        weight -= order.weightKg;
        volume -= order.volumeM3;
      }
    }

    if (vehicle && weight > vehicle.capacityKg + LOAD_TOLERANCE) {
      emit("P16", `Load ${weight} kg exceeds capacity ${vehicle.capacityKg} kg`, refs);
    }
    if (vehicle && volume > vehicle.capacityM3 + LOAD_TOLERANCE) {
      emit("P17", `Load ${volume} m³ exceeds capacity ${vehicle.capacityM3} m³`, refs);
    }
    if (vehicle && location?.allowedVehicleTypes && !location.allowedVehicleTypes.includes(vehicle.type)) {
      emit("P19", `${locationId} disallows vehicle type ${vehicle.type}`, refs);
    }
    if (arrivalMinute < previousMinute) emit("P21", `Arrival ${arrivalMinute} precedes minute ${previousMinute}`, refs);
    previousMinute = arrivalMinute;
  }
  for (const order of pickedUp) {
    if (!delivered.has(order)) emit("P15", "Pickup has no delivery on this route", { order });
  }
  if (route.endMinute < previousMinute) emit("P21", `Return ${route.endMinute} precedes minute ${previousMinute}`);
  const duration = route.endMinute - route.startMinute;
  if (vehicle && duration > vehicle.maxDurationMinutes) {
    emit("P22", `Duration ${duration} minutes exceeds limit ${vehicle.maxDurationMinutes}`);
  }

  const reported = route.reportedDistanceKm;
  if (reported === undefined) emit("P24", "Route has no reported distance");
  if (!completePath || !depot || !previousLocation || !vehicle) return undefined;
  totalDistanceKm += haversineKm(previousLocation, depot);
  if (totalDistanceKm > vehicle.maxDistanceKm) {
    emit("P23", `Distance ${totalDistanceKm} km exceeds limit ${vehicle.maxDistanceKm} km`);
  }
  if (reported !== undefined &&
    (reported < totalDistanceKm - DISTANCE_TOLERANCE_KM || reported > totalDistanceKm + DISTANCE_TOLERANCE_KM)) {
    emit("P24", `Reported ${reported} km differs from ${totalDistanceKm} km by more than ${DISTANCE_TOLERANCE_KM} km`);
  }
  return totalDistanceKm;
}

export function analyzePlan(input: PlanInput) {
  const orders = indexById(input.orders);
  const vehicles = indexById(input.vehicles);
  const locations = indexById(input.locations);
  const violations: Violation[] = [];
  const emit: Emit = (rule, evidence, refs) => {
    violations.push({ rule, code: CODES[rule], severity: "error", ...refs, evidence });
  };

  const totals = reconcile(input, orders, emit);
  const used = new Set<string>();
  const routes = input.output.routes.map((route, routeIndex) => {
    const { vehicleId } = route;
    const vehicle = vehicles.get(vehicleId);
    const emitRoute: Emit = (rule, evidence, refs) => emit(rule, evidence, { vehicle: vehicleId, routeIndex, ...refs });
    if (!vehicle) emitRoute("P1", "Route names an unknown vehicle");
    if (used.has(vehicleId)) emitRoute("P2", "Vehicle already has a route");
    used.add(vehicleId);
    const totalDistanceKm = checkRoute(route, vehicle, orders, locations, emitRoute);
    return { routeIndex, vehicle: vehicleId, totalDistanceKm, reportedDistanceKm: route.reportedDistanceKm };
  });

  return {
    runId: input.output.runId,
    valid: violations.length === 0,
    violationCount: violations.length,
    totals,
    routes,
    violations,
  };
}
