import type { Distances, Order, Route, RouteDistance, Vehicle, Violation } from "./types";

export function checkRoute(
  route: Route,
  vehicle: Vehicle | undefined,
  orders: ReadonlyMap<string, Order>,
  served: Set<string>,
): Violation[] {
  const violations: Violation[] = [];
  const pickedUp = new Set<string>();
  const delivered = new Set<string>();
  const capabilities = new Set(vehicle?.capabilities);
  let load = 0;

  if (vehicle === undefined) {
    violations.push({
      rule: "UNKNOWN_VEHICLE",
      severity: "error",
      vehicle: route.vehicle,
      evidence: `vehicle ${route.vehicle} is not listed in vehicles`,
    });
  }

  for (const [activityIndex, activity] of route.activities.entries()) {
    const location = {
      severity: "error" as const,
      vehicle: route.vehicle,
      order: activity.order,
      activityIndex,
    };
    const previous = route.activities[activityIndex - 1];
    if (previous !== undefined && activity.minute < previous.minute) {
      violations.push({
        ...location,
        rule: "TIME_NOT_MONOTONIC",
        evidence: `minute ${activity.minute} at activity index ${activityIndex} < minute ${previous.minute} at activity index ${activityIndex - 1}`,
      });
    }

    const order = orders.get(activity.order);
    if (order === undefined) {
      violations.push({
        ...location,
        rule: "UNKNOWN_ORDER",
        evidence: `order ${activity.order} is not listed in orders`,
      });
    } else {
      const isPickup = activity.type === "pickup";
      const expectedNode = order[activity.type];
      if (activity.node !== expectedNode) {
        violations.push({
          ...location,
          rule: "NODE_MISMATCH",
          evidence: `${activity.type} at activity index ${activityIndex} has node ${JSON.stringify(activity.node)}, expected ${JSON.stringify(expectedNode)}`,
        });
      }

      if (vehicle !== undefined && !pickedUp.has(order.id) && !delivered.has(order.id)) {
        const missing = [...new Set(order.requires)].filter((required) => !capabilities.has(required));
        if (missing.length > 0) {
          violations.push({
            ...location,
            rule: "INCOMPATIBLE_VEHICLE",
            evidence: `missing capabilities ${missing.map((capability) => JSON.stringify(capability)).join(", ")} at activity index ${activityIndex}`,
          });
        }
      }

      // Pickups and deliveries share this check; pick the set for this activity type.
      const ordersWithThisActivity = isPickup ? pickedUp : delivered;
      if (ordersWithThisActivity.has(order.id)) {
        violations.push({
          ...location,
          rule: isPickup ? "REPEATED_PICKUP" : "REPEATED_DELIVERY",
          evidence: `order ${order.id} has a repeated ${activity.type} at activity index ${activityIndex}`,
        });
      }
      ordersWithThisActivity.add(order.id);

      // Load follows every performed activity, including repeated pickups and deliveries.
      if (isPickup) {
        served.add(order.id);
        load += order.weight;
      } else {
        load -= order.weight;
      }
      if (!isPickup && !pickedUp.has(order.id)) {
        violations.push({
          ...location,
          rule: "DELIVERY_BEFORE_PICKUP",
          evidence: `order ${order.id} has no earlier pickup in this route`,
        });
      }

      const window = isPickup ? order.pickup_window : order.delivery_window;
      if (window !== undefined) {
        const [from, to] = window;
        const minuteEvidence = isPickup ? `minute ${activity.minute} at activity index ${activityIndex}` : `minute ${activity.minute}`;
        if (activity.minute < from) {
          violations.push({
            ...location,
            rule: isPickup ? "EARLY_PICKUP" : "EARLY_DELIVERY",
            evidence: `${minuteEvidence} < window start ${from}`,
          });
        } else if (activity.minute > to) {
          violations.push({
            ...location,
            rule: isPickup ? "LATE_PICKUP" : "LATE_DELIVERY",
            evidence: `${minuteEvidence} > window end ${to}`,
          });
        }
      }
    }

    if (vehicle !== undefined && load > vehicle.capacity) {
      violations.push({
        ...location,
        rule: "CAPACITY_EXCEEDED",
        evidence: `load ${load} > capacity ${vehicle.capacity} after activity index ${activityIndex}`,
      });
    }
  }

  for (const order of pickedUp) {
    if (!delivered.has(order)) {
      violations.push({
        rule: "MISSING_DELIVERY",
        severity: "error",
        vehicle: route.vehicle,
        order,
        evidence: `order ${order} was picked up but never delivered in this route`,
      });
    }
  }
  return violations;
}

// Floating-point slack: 1.1 km at 40 km/h computes to 1.6500000000000001 min, not 1.65,
// so a plan that allows exactly the required time must not be flagged.
const MINUTE_TOLERANCE = 1e-9;

function matrixDistance(matrix: Distances["matrix"], from: string, to: string): number | undefined {
  const row = Object.hasOwn(matrix, from) ? matrix[from] : undefined;
  return row !== undefined && Object.hasOwn(row, to) ? row[to] : undefined;
}

export function checkRouteTravel(route: Route, distances: Distances, violations: Violation[]): RouteDistance {
  let totalDistanceKm = 0;
  for (let activityIndex = 1; activityIndex < route.activities.length; activityIndex++) {
    const previous = route.activities[activityIndex - 1];
    const activity = route.activities[activityIndex];
    const from = previous.node;
    const to = activity.node;
    let distance: number | undefined;
    if (from === to) {
      distance = 0;
    } else {
      // Use A→B if given, otherwise B→A. `??` (not `||`) so an explicit 0 km is kept.
      const forwardDistance = matrixDistance(distances.matrix, from, to);
      distance = forwardDistance ?? matrixDistance(distances.matrix, to, from);
    }
    const leg = `${from}→${to}`;
    const indexes = `between activity index ${activityIndex - 1} and ${activityIndex}`;
    const location = {
      severity: "error" as const,
      vehicle: route.vehicle,
      order: activity.order,
      activityIndex,
    };

    if (distance === undefined) {
      violations.push({ ...location, rule: "MISSING_DISTANCE", evidence: `missing distance for ${leg} ${indexes}` });
      continue;
    }

    totalDistanceKm += distance;
    const requiredMinutes = distance / distances.speed_kmh * 60;
    const allowedMinutes = activity.minute - previous.minute;
    if (allowedMinutes < requiredMinutes - MINUTE_TOLERANCE) {
      violations.push({
        ...location,
        rule: "TRAVEL_TIME_INFEASIBLE",
        evidence: `${leg} needs ${requiredMinutes.toFixed(1)} min, plan allows ${allowedMinutes} min ${indexes}`,
      });
    }
  }
  return { vehicle: route.vehicle, totalDistanceKm };
}
