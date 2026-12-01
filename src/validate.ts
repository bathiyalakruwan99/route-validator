import { checkRoute, checkRouteTravel } from "./rules";
import type { RouteDistance, RoutePlan, Violation } from "./types";

export function validateRoutePlan(plan: RoutePlan): Violation[] {
  return analyzeRoutePlan(plan).violations;
}

export function analyzeRoutePlan(plan: RoutePlan): { violations: Violation[]; routes?: RouteDistance[] } {
  const violations: Violation[] = [];
  const { distances } = plan;
  const routeDistances: RouteDistance[] = [];
  const orders = indexDefinitions(plan.orders, "orders", violations);
  const vehicles = indexDefinitions(plan.vehicles, "vehicles", violations);
  const served = new Set<string>();
  const firstVehicleRoute = new Map<string, number>();
  const firstOrderRoute = new Map<string, number>();

  for (const [routeIndex, route] of plan.routes.entries()) {
    const vehicleRoute = firstVehicleRoute.get(route.vehicle);
    if (vehicleRoute === undefined) {
      firstVehicleRoute.set(route.vehicle, routeIndex);
    } else {
      violations.push({
        rule: "VEHICLE_USED_TWICE",
        severity: "error",
        vehicle: route.vehicle,
        evidence: `vehicle ${route.vehicle} is used at route indexes ${vehicleRoute} and ${routeIndex}`,
      });
    }

    const routeOrders = new Set<string>();
    for (const [activityIndex, { order }] of route.activities.entries()) {
      if (routeOrders.has(order)) continue;
      routeOrders.add(order);
      const firstRoute = firstOrderRoute.get(order);
      if (firstRoute === undefined) {
        firstOrderRoute.set(order, routeIndex);
      } else {
        violations.push({
          rule: "ORDER_IN_TWO_ROUTES",
          severity: "error",
          vehicle: route.vehicle,
          order,
          activityIndex,
          evidence: `order ${order} appears at route indexes ${firstRoute} and ${routeIndex} (activity index ${activityIndex})`,
        });
      }
    }

    for (const violation of checkRoute(route, vehicles.get(route.vehicle), orders, served)) {
      violations.push(violation);
    }
    if (distances !== undefined) {
      routeDistances.push(checkRouteTravel(route, distances, violations));
    }
  }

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

  violations.sort((left, right) =>
    compareText(left.vehicle ?? "", right.vehicle ?? "") ||
    (left.activityIndex ?? Number.MAX_SAFE_INTEGER) -
      (right.activityIndex ?? Number.MAX_SAFE_INTEGER) ||
    compareText(left.rule, right.rule));
  return distances === undefined ? { violations } : { violations, routes: routeDistances };
}

function indexDefinitions<T extends { id: string }>(
  definitions: readonly T[],
  field: "orders" | "vehicles",
  violations: Violation[],
): Map<string, T> {
  const byId = new Map<string, T>();
  const firstIndexes = new Map<string, number>();

  for (const [index, definition] of definitions.entries()) {
    const { id } = definition;
    const firstIndex = firstIndexes.get(id);
    if (firstIndex === undefined) {
      firstIndexes.set(id, index);
    } else {
      violations.push({
        ...(field === "orders"
          ? { rule: "DUPLICATE_ORDER_ID", order: id } as const
          : { rule: "DUPLICATE_VEHICLE_ID", vehicle: id } as const),
        severity: "error",
        evidence: `id ${id} appears at ${field}[${firstIndex}] and ${field}[${index}]`,
      });
    }
    byId.set(id, definition);
  }

  return byId;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
