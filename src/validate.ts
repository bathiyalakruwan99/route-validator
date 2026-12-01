import { checkRoute } from "./rules";
import type { RoutePlan, Violation } from "./types";

export function validateRoutePlan(plan: RoutePlan): Violation[] {
  const orders = new Map(plan.orders.map((order) => [order.id, order]));
  const vehicles = new Map(plan.vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const served = new Set<string>();
  const violations = plan.routes.flatMap((route) =>
    checkRoute(route, vehicles.get(route.vehicle), orders, served));

  for (const order of orders.values()) {
    if (!served.has(order.id)) {
      violations.push({
        rule: "UNSERVED_ORDER",
        severity: "error",
        order: order.id,
        evidence: `order ${order.id} was never picked up in any route`,
      });
    }
  }

  return violations.sort((left, right) =>
    compareText(left.vehicle ?? "", right.vehicle ?? "") ||
    (left.activityIndex ?? Number.MAX_SAFE_INTEGER) -
      (right.activityIndex ?? Number.MAX_SAFE_INTEGER) ||
    compareText(left.rule, right.rule));
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
