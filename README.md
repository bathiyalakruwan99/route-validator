# route-validator

Three command-line checks for logistics test data. `validate` checks a standalone route plan, `lifecycle` checks a
trip's event log, and `plan` checks optimizer output against its source orders, fleet and locations.

## Why

Route planners produce plans, but nothing in the plan file itself tells you whether the plan is even workable.
This tool checks one plan against a set of structural, capacity, time-window and compatibility rules and prints a
report. It validates only: it never claims a plan is optimal, and it never suggests changes.

## Screenshots

![HTML report showing three route violations](docs/screenshots/route-report.png)

The HTML report shows three violations from `samples/route-invalid.json` and was generated with
`npm run -s validate -- samples/route-invalid.json --format html > report.html`.

## Quick start

Requires Node.js >= 22.13 and npm. TypeScript 6.0.3 compiles the project with `tsc`.
The tests run on Node's built-in test runner. There are no runtime dependencies and the tool performs no network access.

```
npm ci
npm test
npm run validate -- samples/route-valid.json
```

Exit codes: `0` the plan is valid, `1` the plan has violations, `2` the input is malformed (MALFORMED_INPUT).

Add `--format json` for a JSON report, or `--format html` for a self-contained HTML page on stdout
(`npm run -s validate -- samples/route-invalid.json --format html > report.html`).

## Example

With `samples/route-invalid.json` (exit code 1):

```
CAPACITY_EXCEEDED vehicle="V1" order="O2" activityIndex=1 - load 7 > capacity 5 after activity index 1
LATE_DELIVERY vehicle="V1" order="O1" activityIndex=2 - minute 70 > window end 60
MISSING_DELIVERY vehicle="V1" order="O2" - order O2 was picked up but never delivered in this route
Invalid: 3 violations. Activity indexes are 0-based. Not checked: distance, travel time.
```

With `samples/route-timed.json`, which supplies a distance matrix (exit code 1, long line wrapped):

```
TRAVEL_TIME_INFEASIBLE vehicle="V1" order="O2" activityIndex=3 - A→C needs 16.0 min,
  plan allows 10 min between activity index 2 and 3
Route 0 vehicle="V1" totalDistanceKm=18
Invalid: 1 violation. Activity indexes are 0-based.
```

Other samples: `route-valid.json` is valid (exit 0), `route-compat.json` produces one INCOMPATIBLE_VEHICLE.

## Input format

A route plan is a JSON object:

- `orders`: array of `{ id, weight, pickup, delivery, delivery_window: [from, to], pickup_window?: [from, to],
  requires?: [] }`. Windows are inclusive minute ranges. `requires` lists capabilities the delivering vehicle must have.
- `vehicles`: array of `{ id, capacity, capabilities?: [] }`.
- `routes`: array of `{ vehicle, activities }`. Each activity is `{ order, type: "pickup" | "delivery", node, minute }`.
- `distances` (optional): `{ unit: "km", speed_kmh, matrix }` where `matrix[from][to]` is a distance in kilometres.
  A missing forward entry falls back to the reverse entry.

Minutes are plan minutes, not clock times; they must not decrease within a route, and equal minutes are allowed.

## Rules

| Rule | Meaning |
| --- | --- |
| MALFORMED_INPUT | The file is not a readable, structurally valid route plan (exit 2). |
| UNKNOWN_VEHICLE | A route names a vehicle not listed in `vehicles`. |
| UNKNOWN_ORDER | An activity names an order not listed in `orders`. |
| DUPLICATE_ORDER_ID / DUPLICATE_VEHICLE_ID | Two orders (or vehicles) share an id. |
| VEHICLE_USED_TWICE | Two routes use the same vehicle. |
| ORDER_IN_TWO_ROUTES | An order appears in more than one route. |
| REPEATED_PICKUP / REPEATED_DELIVERY | An order is picked up or delivered more than once on a route. |
| DELIVERY_BEFORE_PICKUP | A delivery has no earlier pickup in the same route. |
| MISSING_DELIVERY | An order was picked up but never delivered in that route. |
| UNSERVED_ORDER | An order has no pickup anywhere. |
| NODE_MISMATCH | An activity's node differs from the order's pickup or delivery node. |
| CAPACITY_EXCEEDED | Load exceeds capacity. Load is checked after every activity; load equal to capacity is allowed. |
| TIME_NOT_MONOTONIC | Minutes decrease between consecutive activities. |
| EARLY_PICKUP / LATE_PICKUP | A pickup falls outside an optional `pickup_window` (inclusive). |
| EARLY_DELIVERY / LATE_DELIVERY | A delivery falls outside its `delivery_window` (inclusive). |
| INCOMPATIBLE_VEHICLE | The vehicle lacks a capability in `order.requires`. |
| MISSING_DISTANCE | The supplied `distances` matrix has no entry for a leg in either direction. |
| TRAVEL_TIME_INFEASIBLE | With `distances` supplied, the time allowed for a leg is less than distance / speed. |

A repeated pickup adds its weight to the load again.

Without `distances`, the report ends with "Not checked: distance, travel time."

Activity indexes are 0-based everywhere; violations refer to them as "activity index N".

## Trip lifecycle check

A second command checks what happens to a trip *after* planning: a log of status changes and completed stops.
The states and rules are fictional, written for this repository; they model the kind of workflow a transport
management system enforces (assignment, execution, partial completion, reconciliation, invoicing).

```
npm run lifecycle -- samples/trips-valid.json         # exit 0
npm run lifecycle -- samples/trips-invalid.json       # exit 1, 7 violations
npm run lifecycle -- samples/trips-out-of-order.json  # exit 1, out-of-order + duplicate event
```

```mermaid
flowchart LR
    CREATED --> ASSIGNED --> NOTIFIED --> IN_PROGRESS
    IN_PROGRESS --> PARTIAL --> RESUMED
    RESUMED --> PARTIAL
    IN_PROGRESS --> COMPLETED
    RESUMED --> COMPLETED
    COMPLETED --> RECONCILED --> INVOICED
```

Input: `{ "trips": [{ "id", "vehicle", "stops": [stop ids], "events": [...] }] }`, where an event is
`{ "id", "at": ISO-8601 UTC, "kind": "status", "status" }` or `{ "id", "at", "kind": "stop_done", "stop" }`.

How events are processed, and why:
- **In time order.** Devices send events late, so the log order is not the real order. Events are applied by `at`;
  one that arrives after a later one is reported (`OUT_OF_ORDER_EVENT`) but still applied in its real place.
- **Event ids are idempotency keys.** A repeated id is reported (`DUPLICATE_EVENT`) and not applied twice, so a
  retried message cannot complete a stop twice.
- **An illegal status is not applied.** The trip keeps its previous state, so one bad event doesn't hide the next.

| Rule | Meaning |
| --- | --- |
| MALFORMED_INPUT | Unreadable file, unknown state, bad timestamp, missing field (exit 2). |
| DUPLICATE_EVENT | An event id appears again in the same trip; the repeat is ignored. |
| OUT_OF_ORDER_EVENT | An event appears in the log after an event with a later timestamp. |
| ILLEGAL_TRANSITION | The first status is other than CREATED, or a later transition is absent from the diagram. |
| STOP_OUTSIDE_PROGRESS | A stop is marked done while the trip is not IN_PROGRESS or RESUMED. |
| UNKNOWN_STOP | A stop that is not in the trip's stop list. |
| STOP_ALREADY_DONE | The same stop is completed again by a different event. |
| PREMATURE_COMPLETION | COMPLETED while stops are still open (they are listed). |
| VEHICLE_CONFLICT | One vehicle is busy on two trips at once (busy = from ASSIGNED until COMPLETED). |

Two stops may share a location; that is allowed (repeated locations are normal in multi-drop trips).

## Plan validation

`plan` reads `orders.json`, `vehicles.json`, `locations.json` and `optimizer-output.json` from one directory. It checks
pickup and delivery order, running weight and volume, vehicle compatibility and location access, time windows, driver
shift duration, depot-to-depot distance and order reconciliation. The input schema, tolerances and 24 rule IDs are
defined in [Plan rules](docs/plan-rules.md).

```sh
npm run build
npm run plan -- samples/plan/clean
npm run plan -- samples/plan/flawed
npm run -s plan -- samples/plan/flawed --format json
npm run plan -- samples/plan/flawed --format html --out plan-report.html
```

The fictional clean sample exits 0 with 19 orders assigned, one unassigned and zero errors. The flawed sample exits 1
and exercises every rule. Both produce text, JSON or self-contained HTML reports. HTML goes to stdout when `--out` is
omitted. Invalid arguments, malformed input or a report write failure exit 2.

## Tests

```
npm test
```

The suite builds with `tsc` and runs the compiled tests with Node's built-in test runner. On 2026-12-04,
all 141 tests passed across standalone route plans (63), lifecycle (10), standalone HTML reporting (6) and
optimizer plans (62).

The [CI workflow](.github/workflows/tests.yml) runs `npm ci`, the tests and the route and lifecycle sample exit
checks on Node 24. The first CI run (2026-12-01) passed with 63 tests.

## Limitations

- No optimisation and no alternative suggestions: the tool only says whether a plan is valid.
- No real road network or map service: travel-time checking needs a `distances` matrix in the input file.
- `totalDistanceKm` is partial for a route when a leg's distance is missing.
- Floating-point weights near capacity follow JavaScript number rounding.

## My role and AI assistance

I defined what the route, trip lifecycle and optimizer plan validators should check, including rules and edge cases.
I specified the expected reports and the tests that verify them, and I reviewed every change.
Claude Code and Codex CLI wrote much of the code, tests and documentation with me.
I read each change and reran its tests before accepting it.

For implementation details and supporting files, see the [interview guide](INTERVIEW_GUIDE.md).

## Licence

MIT, see [LICENSE](LICENSE).
