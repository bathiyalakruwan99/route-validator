import { readFileSync } from "node:fs";

const transitions = {
  CREATED: ["ASSIGNED"],
  ASSIGNED: ["NOTIFIED"],
  NOTIFIED: ["IN_PROGRESS"],
  IN_PROGRESS: ["PARTIAL", "COMPLETED"],
  PARTIAL: ["RESUMED"],
  RESUMED: ["PARTIAL", "COMPLETED"],
  COMPLETED: ["RECONCILED"],
  RECONCILED: ["INVOICED"],
  INVOICED: [],
} as const;

type State = keyof typeof transitions;
type Event = { id: string; at: string } & (
  { kind: "status"; status: State } | { kind: "stop_done"; stop: string }
);
type Trip = { id: string; vehicle: string; stops: string[]; events: Event[] };
type Location = { trip: string; eventId?: string };
type Rule = "MALFORMED_INPUT" | "DUPLICATE_EVENT" | "OUT_OF_ORDER_EVENT" | "ILLEGAL_TRANSITION"
  | "STOP_OUTSIDE_PROGRESS" | "UNKNOWN_STOP" | "STOP_ALREADY_DONE" | "PREMATURE_COMPLETION" | "VEHICLE_CONFLICT";
type Violation = Location & { rule: Rule; message: string };
type BusyPeriod = { trip: string; assignment: Event; end?: string };

export class LifecycleInputError extends Error {
  readonly violation: Violation;

  constructor(message: string, location: Location = { trip: "$" }) {
    super(message);
    this.violation = { rule: "MALFORMED_INPUT", ...location, message };
  }
}

function readObject(value: unknown, path: string, location?: Location): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new LifecycleInputError(`${path} must be an object`, location);
  }
  return value as Record<string, unknown>;
}

function readArray(value: unknown, path: string, location?: Location): unknown[] {
  if (!Array.isArray(value)) throw new LifecycleInputError(`${path} must be an array`, location);
  return value;
}

function readString(value: unknown, path: string, location: Location): string {
  if (typeof value !== "string") throw new LifecycleInputError(`${path} must be a string`, location);
  return value;
}

function readTimestamp(value: unknown, location: Location): string {
  const at = readString(value, "at", location);
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:Z|\+00:00)$/.exec(at);
  if (match && match[0] === at) {
    const [, minute, second = "00", fraction = ""] = match;
    const wholeSecond = `${minute}:${second}`;
    const date = new Date(`${wholeSecond}Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${wholeSecond}.`)) {
      // Normalize UTC timestamps for exact string comparison, including fractions beyond milliseconds.
      return `${wholeSecond}.${fraction.replace(/0+$/, "")}`;
    }
  }
  throw new LifecycleInputError("at must be a valid ISO-8601 UTC timestamp", location);
}

function readEvent(value: unknown, index: number, trip: string): Event {
  const event = readObject(value, `events[${index}]`, { trip });
  const id = readString(event.id, `events[${index}].id`, { trip });
  const location = { trip, eventId: id };
  const at = readTimestamp(event.at, location);
  if (event.kind === "stop_done") {
    return { id, at, kind: event.kind, stop: readString(event.stop, "stop", location) };
  }
  if (event.kind === "status") {
    const status = readString(event.status, "status", location);
    if (!Object.hasOwn(transitions, status)) {
      throw new LifecycleInputError(`unknown status ${JSON.stringify(status)}`, location);
    }
    return { id, at, kind: event.kind, status: status as State };
  }
  throw new LifecycleInputError("kind must be status or stop_done", location);
}

function parseTrips(text: string): Trip[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new LifecycleInputError("invalid JSON");
    throw error;
  }
  const log = readObject(value, "the trip log");
  return readArray(log.trips, "trips").map((value, index) => {
    const path = `trips[${index}]`;
    const trip = readObject(value, path);
    const id = readString(trip.id, `${path}.id`, { trip: "$" });
    const location = { trip: id };
    const vehicle = readString(trip.vehicle, "vehicle", location);
    const stops = readArray(trip.stops, "stops", location).map((stop, index) =>
      readString(stop, `stops[${index}]`, location));
    if (new Set(stops).size !== stops.length) {
      throw new LifecycleInputError("stop ids must be unique within a trip", location);
    }
    const events = readArray(trip.events, "events", location).map((event, index) => readEvent(event, index, id));
    return { id, vehicle, stops, events };
  });
}

function sortByTime<T>(items: T[], timestamp: (item: T) => string): T[] {
  return items.sort((left, right) => {
    const a = timestamp(left);
    const b = timestamp(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function checkTrip(trip: Trip, violations: Violation[]): BusyPeriod | undefined {
  const events: Event[] = [];
  const seen = new Set<string>();
  let latest: Event | undefined;
  for (const event of trip.events) {
    const location = { trip: trip.id, eventId: event.id };
    if (latest !== undefined && event.at < latest.at) {
      violations.push({ ...location, rule: "OUT_OF_ORDER_EVENT", message: `timestamp precedes earlier event ${JSON.stringify(latest.id)}` });
    } else {
      latest = event;
    }
    if (seen.has(event.id)) {
      violations.push({ ...location, rule: "DUPLICATE_EVENT", message: "event id already appeared in this trip" });
    } else {
      seen.add(event.id);
      events.push(event);
    }
  }

  let state: State | undefined;
  let busy: BusyPeriod | undefined;
  const stops = new Set(trip.stops);
  const done = new Set<string>();
  for (const event of sortByTime(events, (event) => event.at)) {
    const location = { trip: trip.id, eventId: event.id };
    if (event.kind === "stop_done") {
      const progressing = state === "IN_PROGRESS" || state === "RESUMED";
      const known = stops.has(event.stop);
      if (!progressing) {
        violations.push({ ...location, rule: "STOP_OUTSIDE_PROGRESS", message: `stop done while in ${state ?? "no state"}` });
      }
      if (!known) {
        violations.push({ ...location, rule: "UNKNOWN_STOP", message: `stop ${JSON.stringify(event.stop)} is not listed for this trip` });
      }
      if (done.has(event.stop)) {
        violations.push({ ...location, rule: "STOP_ALREADY_DONE", message: `stop ${JSON.stringify(event.stop)} is already done` });
      }
      if (progressing && known) done.add(event.stop);
      continue;
    }

    const allowed: readonly State[] = state === undefined ? ["CREATED"] : transitions[state];
    if (!allowed.includes(event.status)) {
      violations.push({ ...location, rule: "ILLEGAL_TRANSITION", message: `${state ?? "no state"} -> ${event.status} is not allowed` });
      continue;
    }
    state = event.status;
    if (state === "ASSIGNED") busy = { trip: trip.id, assignment: event };
    if (state === "COMPLETED") {
      const open = trip.stops.filter((stop) => !done.has(stop));
      if (open.length > 0) {
        violations.push({ ...location, rule: "PREMATURE_COMPLETION", message: `open stops: ${open.map((stop) => JSON.stringify(stop)).join(", ")}` });
      }
      if (busy !== undefined) busy.end = event.at;
    }
  }
  return busy;
}

function checkVehicle(vehicle: string, periods: BusyPeriod[], violations: Violation[]): void {
  sortByTime(periods, (period) => period.assignment.at);
  for (const [index, earlier] of periods.entries()) {
    for (let next = index + 1; next < periods.length; next++) {
      const later = periods[next];
      if (earlier.end !== undefined && earlier.end <= later.assignment.at) break;
      violations.push({
        rule: "VEHICLE_CONFLICT",
        trip: later.trip,
        eventId: later.assignment.id,
        message: `vehicle ${JSON.stringify(vehicle)} is also busy on trip ${JSON.stringify(earlier.trip)}`,
      });
    }
  }
}

export function analyzeTripLog(text: string) {
  const trips = parseTrips(text);
  const violations: Violation[] = [];
  const byVehicle = new Map<string, BusyPeriod[]>();
  let eventCount = 0;
  for (const trip of trips) {
    eventCount += trip.events.length;
    const period = checkTrip(trip, violations);
    // An assignment completed at the same instant occupies no time.
    if (period === undefined || period.end === period.assignment.at) continue;
    const periods = byVehicle.get(trip.vehicle);
    if (periods === undefined) byVehicle.set(trip.vehicle, [period]);
    else periods.push(period);
  }
  for (const [vehicle, periods] of byVehicle) checkVehicle(vehicle, periods, violations);
  return { tripCount: trips.length, eventCount, violations };
}

export function loadTripLog(path: string) {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new LifecycleInputError(error instanceof Error ? error.message : String(error));
  }
  return analyzeTripLog(text);
}
