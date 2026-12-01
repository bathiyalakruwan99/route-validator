import type { Order, Route, Vehicle, Violation } from "./types";

export function checkRoute(
  route: Route,
  vehicle: Vehicle | undefined,
  orders: ReadonlyMap<string, Order>,
  served: Set<string>,
): Violation[] {
  const violations: Violation[] = [];
  const pickedUp = new Set<string>();
  const delivered = new Set<string>();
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
    const order = orders.get(activity.order);
    if (order === undefined) {
      violations.push({
        ...location,
        rule: "UNKNOWN_ORDER",
        evidence: `order ${activity.order} is not listed in orders`,
      });
    } else if (activity.type === "pickup") {
      pickedUp.add(order.id);
      served.add(order.id);
      load += order.weight;
    } else {
      delivered.add(order.id);
      load -= order.weight;
      if (!pickedUp.has(order.id)) {
        violations.push({
          ...location,
          rule: "DELIVERY_BEFORE_PICKUP",
          evidence: `order ${order.id} has no earlier pickup in this route`,
        });
      }
      const [from, to] = order.delivery_window;
      if (activity.minute < from) {
        violations.push({
          ...location,
          rule: "EARLY_DELIVERY",
          evidence: `minute ${activity.minute} < window start ${from}`,
        });
      } else if (activity.minute > to) {
        violations.push({
          ...location,
          rule: "LATE_DELIVERY",
          evidence: `minute ${activity.minute} > window end ${to}`,
        });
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
