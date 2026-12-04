import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InputError } from "../load";
import { VEHICLE_TYPES, type Location, type Order, type PlanInput, type Route, type Stop, type Vehicle, type VehicleType, type Window } from "./types";

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const detail = error instanceof SyntaxError ? "invalid JSON" : String(error);
    throw new InputError(path, detail);
  }
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError(path, "expected an object");
  }
  return value as Record<string, unknown>;
}

function array<T>(value: unknown, path: string, read: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) throw new InputError(path, "expected an array");
  return value.map((item, index) => read(item, `${path}[${index}]`));
}

function id(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError(path, "expected a nonblank string");
  }
  return value;
}

function number(value: unknown, path: string, min = 0, max = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new InputError(path, `expected a finite number between ${min} and ${max}`);
  }
  return value;
}

function count(value: unknown, path: string): number {
  const result = number(value, path, 0, Number.MAX_SAFE_INTEGER);
  if (!Number.isInteger(result)) throw new InputError(path, "expected a whole number");
  return result;
}

function window(value: unknown, path: string): Window {
  const times = array(value, path, number);
  if (times.length !== 2 || times[0] > times[1]) {
    throw new InputError(path, "expected two ordered endpoints");
  }
  return [times[0], times[1]];
}

function vehicleType(value: unknown, path: string): VehicleType {
  const type = VEHICLE_TYPES.find((candidate) => candidate === value);
  if (type === undefined) throw new InputError(path, `expected ${VEHICLE_TYPES.join(", ")}`);
  return type;
}

function readOrder(item: unknown, path: string): Order {
  const o = object(item, path);
  return {
    id: id(o.id, `${path}.id`),
    pickupLocationId: id(o.pickupLocationId, `${path}.pickupLocationId`),
    locationId: id(o.locationId, `${path}.locationId`),
    weightKg: number(o.weightKg, `${path}.weightKg`),
    volumeM3: number(o.volumeM3, `${path}.volumeM3`),
    pickupWindow: window(o.pickupWindow, `${path}.pickupWindow`),
    deliveryWindow: window(o.deliveryWindow, `${path}.deliveryWindow`),
    requiredVehicleType: o.requiredVehicleType === undefined
      ? undefined : vehicleType(o.requiredVehicleType, `${path}.requiredVehicleType`),
  };
}

function readVehicle(item: unknown, path: string): Vehicle {
  const v = object(item, path);
  return {
    id: id(v.id, `${path}.id`),
    type: vehicleType(v.type, `${path}.type`),
    depotId: id(v.depotId, `${path}.depotId`),
    capacityKg: number(v.capacityKg, `${path}.capacityKg`),
    capacityM3: number(v.capacityM3, `${path}.capacityM3`),
    maxStops: count(v.maxStops, `${path}.maxStops`),
    maxDurationMinutes: number(v.maxDurationMinutes, `${path}.maxDurationMinutes`),
    maxDistanceKm: number(v.maxDistanceKm, `${path}.maxDistanceKm`),
  };
}

function readLocation(item: unknown, path: string): Location {
  const l = object(item, path);
  return {
    id: id(l.id, `${path}.id`),
    lat: number(l.lat, `${path}.lat`, -90, 90),
    lng: number(l.lng, `${path}.lng`, -180, 180),
    allowedVehicleTypes: l.allowedVehicleTypes === undefined
      ? undefined : array(l.allowedVehicleTypes, `${path}.allowedVehicleTypes`, vehicleType),
  };
}

function readStop(item: unknown, path: string): Stop {
  const s = object(item, path);
  if (s.type !== "pickup" && s.type !== "delivery") {
    throw new InputError(`${path}.type`, "expected pickup or delivery");
  }
  return {
    type: s.type,
    orderId: id(s.orderId, `${path}.orderId`),
    locationId: id(s.locationId, `${path}.locationId`),
    arrivalMinute: number(s.arrivalMinute, `${path}.arrivalMinute`),
  };
}

function readRoute(item: unknown, path: string): Route {
  const r = object(item, path);
  return {
    vehicleId: id(r.vehicleId, `${path}.vehicleId`),
    startMinute: number(r.startMinute, `${path}.startMinute`),
    endMinute: number(r.endMinute, `${path}.endMinute`),
    reportedDistanceKm: r.reportedDistanceKm === undefined
      ? undefined : number(r.reportedDistanceKm, `${path}.reportedDistanceKm`),
    stops: array(r.stops, `${path}.stops`, readStop),
  };
}

function readUnassigned(item: unknown, path: string) {
  const entry = object(item, path);
  const reasonCode = entry.reasonCode;
  if (reasonCode !== undefined && typeof reasonCode !== "string") {
    throw new InputError(`${path}.reasonCode`, "expected a string");
  }
  return { orderId: id(entry.orderId, `${path}.orderId`), reasonCode };
}

function readReference<T extends { id: string }>(
  directory: string, file: string, read: (item: unknown, path: string) => T,
): T[] {
  const path = join(directory, file);
  const entries = array(readJson(path), path, read);
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (seen.has(entry.id)) throw new InputError(`${path}[${index}].id`, `duplicate ID ${entry.id}`);
    seen.add(entry.id);
  }
  return entries;
}

export function loadPlan(directory: string): PlanInput {
  const orders = readReference(directory, "orders.json", readOrder);
  const vehicles = readReference(directory, "vehicles.json", readVehicle);
  const locations = readReference(directory, "locations.json", readLocation);
  const path = join(directory, "optimizer-output.json");
  const output = object(readJson(path), path);
  const totals = object(output.totals, `${path}.totals`);
  return {
    orders, vehicles, locations,
    output: {
      runId: id(output.runId, `${path}.runId`),
      routes: array(output.routes, `${path}.routes`, readRoute),
      unassigned: array(output.unassigned, `${path}.unassigned`, readUnassigned),
      totals: {
        assigned: count(totals.assigned, `${path}.totals.assigned`),
        unassigned: count(totals.unassigned, `${path}.totals.unassigned`),
      },
    },
  };
}
