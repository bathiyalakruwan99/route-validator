# route-validator

A command-line validator that checks a JSON route plan for pickup/delivery consistency and reports every violation it finds.

## Why

Route planners produce plans, but nothing in the plan file itself tells you whether the plan is even workable. This tool checks one plan against a set of structural, capacity, time-window and compatibility rules and prints a report. It validates only: it never claims a plan is optimal, and it never suggests changes.

## Quick start

Requires Node.js >= 22.13 and npm. TypeScript 6.0.3 compiles the project with `tsc`; the tests run on Node's built-in test runner. There are no runtime dependencies and the tool performs no network access.

```
npm ci
npm test
npm run validate -- samples/route-valid.json
```

Exit codes: `0` the plan is valid, `1` the plan has violations, `2` the input is malformed (MALFORMED_INPUT).

Add `--format json` for a JSON report instead of text.

## Example

With `samples/route-invalid.json` (exit code 1):

```
CAPACITY_EXCEEDED vehicle="V1" order="O2" activityIndex=1 - load 7 > capacity 5 after activity index 1
LATE_DELIVERY vehicle="V1" order="O1" activityIndex=2 - minute 70 > window end 60
MISSING_DELIVERY vehicle="V1" order="O2" - order O2 was picked up but never delivered in this route
Invalid: 3 violations. Activity indexes are 0-based. Not checked: distance, travel time.
```

With `samples/route-timed.json`, which supplies a distance matrix (exit code 1):

```
TRAVEL_TIME_INFEASIBLE vehicle="V1" order="O2" activityIndex=3 - A→C needs 16.0 min, plan allows 10 min between activity index 2 and 3
Route 0 vehicle="V1" totalDistanceKm=18
Invalid: 1 violation. Activity indexes are 0-based.
```

Other samples: `route-valid.json` is valid (exit 0), `route-compat.json` produces one INCOMPATIBLE_VEHICLE.

## Input format

A route plan is a JSON object:

- `orders`: array of `{ id, weight, pickup, delivery, delivery_window: [from, to], pickup_window?: [from, to], requires?: [] }`. Windows are inclusive minute ranges. `requires` lists capabilities the delivering vehicle must have.
- `vehicles`: array of `{ id, capacity, capabilities?: [] }`.
- `routes`: array of `{ vehicle, activities }`. Each activity is `{ order, type: "pickup" | "delivery", node, minute }`.
- `distances` (optional): `{ unit: "km", speed_kmh, matrix }` where `matrix[from][to]` is a distance in kilometres. Distances are looked up in either direction: a missing forward entry falls back to the reverse entry.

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
| REPEATED_PICKUP / REPEATED_DELIVERY | An order is picked up (or delivered) more than once in a route. A repeated pickup adds its weight to the load again. |
| DELIVERY_BEFORE_PICKUP | A delivery has no earlier pickup in the same route. |
| MISSING_DELIVERY | An order was picked up but never delivered in that route. |
| UNSERVED_ORDER | An order has no pickup anywhere. |
| NODE_MISMATCH | An activity's node differs from the order's pickup or delivery node. |
| CAPACITY_EXCEEDED | Load exceeds capacity. Load is checked after every activity; load equal to capacity is allowed. |
| TIME_NOT_MONOTONIC | Minutes decrease between consecutive activities. |
| EARLY_PICKUP / LATE_PICKUP | A pickup falls outside an optional `pickup_window` (inclusive). |
| EARLY_DELIVERY / LATE_DELIVERY | A delivery falls outside its `delivery_window` (inclusive). |
| INCOMPATIBLE_VEHICLE | The vehicle lacks a capability in `order.requires`. |
| MISSING_DISTANCE | With a `distances` matrix supplied, a leg between consecutive activities has no distance entry in either direction. |
| TRAVEL_TIME_INFEASIBLE | With a `distances` matrix supplied, the plan's minutes between two activities are less than distance / speed. |

Without `distances`, the report ends with "Not checked: distance, travel time."

Activity indexes are 0-based everywhere; violations refer to them as "activity index N".

## Tests

```
npm test
```

The suite builds with `tsc` and runs the compiled tests with Node's built-in test runner. The last run (2026-12-01) passed 63 of 63 tests.

CI: `.github/workflows/tests.yml` runs `npm ci`, the tests and both sample exit codes on Node 24 First run 2026-12-01: passed (63 tests).

## Limitations

- No optimisation and no alternative suggestions: the tool only says whether a plan is valid.
- No real road network or map service: travel-time checking needs a `distances` matrix in the input file.
- `totalDistanceKm` is partial for a route when a leg's distance is missing.
- Floating-point weights near capacity follow JavaScript number rounding.

## Licence

MIT, see [LICENSE](LICENSE).
