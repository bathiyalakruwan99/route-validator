import { readFileSync } from "node:fs";
import type { Activity, Distances, Order, Route, RoutePlan, Vehicle } from "./types";

export class InputError extends Error {
  constructor(path: string, detail: string) {
    super(`MALFORMED_INPUT at ${path}: ${detail}`);
    this.name = "InputError";
  }
}

function readObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InputError(path, "expected an object");
  }
  return value as Record<string, unknown>;
}

function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new InputError(path, "expected an array");
  }
  return value;
}

function readString(value: unknown, path: string): string {
  if (typeof value !== "string") {
    throw new InputError(path, "expected a string");
  }
  return value;
}

function readStringArray(value: unknown, path: string): string[] {
  return readArray(value, path).map((item, index) => readString(item, `${path}[${index}]`));
}

function readNumber(value: unknown, path: string, minimum = -Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new InputError(path, "expected a finite number");
  }
  if (value < minimum) {
    throw new InputError(path, `expected a number >= ${minimum}`);
  }
  return value;
}

function readWindow(value: unknown, path: string): [number, number] {
  const window = readArray(value, path);
  if (window.length !== 2) {
    throw new InputError(path, "expected two window endpoints");
  }
  const from = readNumber(window[0], `${path}[0]`);
  const to = readNumber(window[1], `${path}[1]`);
  if (from > to) {
    throw new InputError(path, "window start must be <= window end");
  }
  return [from, to];
}

function readOrder(value: unknown, path: string): Order {
  const order = readObject(value, path);
  const result: Order = {
    id: readString(order.id, `${path}.id`),
    weight: readNumber(order.weight, `${path}.weight`, 0),
    pickup: readString(order.pickup, `${path}.pickup`),
    delivery: readString(order.delivery, `${path}.delivery`),
    delivery_window: readWindow(order.delivery_window, `${path}.delivery_window`),
  };
  if (order.pickup_window !== undefined) {
    result.pickup_window = readWindow(order.pickup_window, `${path}.pickup_window`);
  }
  if (order.requires !== undefined) {
    result.requires = readStringArray(order.requires, `${path}.requires`);
  }
  return result;
}

function readVehicle(value: unknown, path: string): Vehicle {
  const vehicle = readObject(value, path);
  const result: Vehicle = {
    id: readString(vehicle.id, `${path}.id`),
    capacity: readNumber(vehicle.capacity, `${path}.capacity`, 0),
  };
  if (vehicle.capabilities !== undefined) {
    result.capabilities = readStringArray(vehicle.capabilities, `${path}.capabilities`);
  }
  return result;
}

function readActivity(value: unknown, path: string): Activity {
  const activity = readObject(value, path);
  if (activity.type !== "pickup" && activity.type !== "delivery") {
    throw new InputError(`${path}.type`, "expected pickup or delivery");
  }
  return {
    order: readString(activity.order, `${path}.order`),
    type: activity.type,
    node: readString(activity.node, `${path}.node`),
    minute: readNumber(activity.minute, `${path}.minute`),
  };
}

function readRoute(value: unknown, path: string): Route {
  const route = readObject(value, path);
  const activitiesPath = `${path}.activities`;
  return {
    vehicle: readString(route.vehicle, `${path}.vehicle`),
    activities: readArray(route.activities, activitiesPath).map((activity, index) =>
      readActivity(activity, `${activitiesPath}[${index}]`)),
  };
}

function readDistances(value: unknown): Distances {
  const distances = readObject(value, "distances");
  if (distances.unit !== "km") {
    throw new InputError("distances.unit", "expected km");
  }
  const speed = readNumber(distances.speed_kmh, "distances.speed_kmh");
  if (speed <= 0) {
    throw new InputError("distances.speed_kmh", "expected a number > 0");
  }

  // matrix is { from: { to: km } }. Read it row by row so each error names the exact cell path.
  const rows: [string, Record<string, number>][] = [];
  for (const [from, row] of Object.entries(readObject(distances.matrix, "distances.matrix"))) {
    const rowPath = `distances.matrix[${JSON.stringify(from)}]`;
    const cells: [string, number][] = [];
    for (const [to, distance] of Object.entries(readObject(row, rowPath))) {
      cells.push([to, readNumber(distance, `${rowPath}[${JSON.stringify(to)}]`, 0)]);
    }
    rows.push([from, Object.fromEntries(cells)]);
  }
  const matrix = Object.fromEntries(rows);
  return { unit: distances.unit, speed_kmh: speed, matrix };
}

export function parseRoutePlan(text: string): RoutePlan {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new InputError("$", "invalid JSON");
    }
    throw error;
  }
  const plan = readObject(value, "$");
  const result: RoutePlan = {
    orders: readArray(plan.orders, "orders").map((order, index) =>
      readOrder(order, `orders[${index}]`)),
    vehicles: readArray(plan.vehicles, "vehicles").map((vehicle, index) =>
      readVehicle(vehicle, `vehicles[${index}]`)),
    routes: readArray(plan.routes, "routes").map((route, index) =>
      readRoute(route, `routes[${index}]`)),
  };
  if (plan.distances !== undefined) {
    result.distances = readDistances(plan.distances);
  }
  return result;
}

export function loadRoutePlan(path: string): RoutePlan {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new InputError(path, detail);
  }
  return parseRoutePlan(text);
}
