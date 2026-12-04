# Optimizer plan validation rules

The `plan` command reads four UTF-8 JSON files from one directory. These rules define the fictional optimizer contract.

| File | Shape |
| --- | --- |
| `orders.json` | Array of `{ id, pickupLocationId, locationId, weightKg, volumeM3, pickupWindow, deliveryWindow, requiredVehicleType? }`. `locationId` is the delivery location. Each window is `[startMinute, endMinute]`. |
| `vehicles.json` | Array of `{ id, type, capacityKg, capacityM3, depotId, maxStops, maxDurationMinutes, maxDistanceKm }`. |
| `locations.json` | Array of `{ id, lat, lng, allowedVehicleTypes? }`. Coordinates are decimal degrees. Optional descriptive fields such as `name` may be included. |
| `optimizer-output.json` | `{ runId, routes, unassigned, totals }`. Each route is `{ vehicleId, startMinute, endMinute, reportedDistanceKm?, stops }`. Each stop is `{ orderId, type, locationId, arrivalMinute }`. Each unassigned entry is `{ orderId, reasonCode? }`. `totals` is `{ assigned, unassigned }`. |

IDs and `runId` are nonblank strings and are matched exactly. IDs in each reference file must be unique. Vehicle types are `TRUCK`, `VAN` and `REEFER`. Stop types are `pickup` and `delivery`. Numbers are finite and nonnegative except coordinates, which are within ±90° latitude and ±180° longitude. Counts are nonnegative safe integers. Times are minutes from a common plan origin and window endpoints must be ordered. `startMinute` and `endMinute` represent depot departure and return. Extra fields are ignored. File, JSON and shape errors emit `MALFORMED_INPUT` and exit 2.

All rule findings below have severity `error` and cause exit 1. A tolerance of zero applies unless stated. Limits are inclusive and comparisons use unrounded values. Checks use the listed stop order and skip lookups that depend on unknown references. A route may revisit a location. References in reports use zero-based route and stop indexes.

| ID | Rule | Code | Definition and tolerance |
| --- | --- | --- | --- |
| P1 | Known vehicle | `UNKNOWN_VEHICLE` | Each route must name a vehicle from `vehicles.json`. |
| P2 | Single route per vehicle | `VEHICLE_USED_TWICE` | Each vehicle ID may appear on at most one route, including IDs reported by P1. Emit once per extra route. |
| P3 | Known order | `UNKNOWN_ORDER` | Each stop and each unassigned entry must name an order from `orders.json`. |
| P4 | Order accounted for | `ORDER_MISSING` | Every input order ID must occur in at least one stop or unassigned entry. |
| P5 | Unique pickup and delivery | `ORDER_ASSIGNED_TWICE` | Each `(orderId, stop type)` may occur at most once across all routes. Emit once per extra stop. |
| P6 | Exclusive disposition | `ORDER_ROUTED_AND_UNASSIGNED` | An order ID may appear in routes or in `unassigned`, with one finding per ID appearing in both. |
| P7 | Unique unassigned entry | `DUPLICATE_UNASSIGNED_ORDER` | Each order ID may occur at most once in `unassigned`. Emit once per extra entry. |
| P8 | Unassigned reason | `UNASSIGNED_WITHOUT_REASON` | Each unassigned entry must have a `reasonCode` of `CAPACITY`, `NO_COMPATIBLE_VEHICLE`, `LOCATION_RESTRICTION` or `INVALID_LOCATION`. The reason is a reported category. |
| P9 | Reconciliation totals | `ORDER_TOTALS_MISMATCH` | Count an input order as assigned if it has exactly one pickup and one delivery in the same route in that order and zero unassigned entries. Count it as unassigned if it has zero stops and exactly one unassigned entry with a P8 reason. Both optimizer totals must equal these counts, and the sum of the counts must equal the input order count. Emit one finding when any equality fails. Operational route checks apply independently. |
| P10 | Known locations | `UNKNOWN_LOCATION` | Every route stop and the depot of every known vehicle used by a route must exist in `locations.json`. |
| P11 | Order location | `STOP_LOCATION_MISMATCH` | For a known order, the pickup stop must use `pickupLocationId` and the delivery stop must use `locationId`. |
| P12 | Distinct stop limit | `TOO_MANY_STOPS` | For a known vehicle, the number of distinct stop location IDs on its route must be at most `maxStops`. Implicit depot endpoints do not count. |
| P13 | Nonempty route | `EMPTY_ROUTE` | Every route must contain at least one stop. |
| P14 | Pickup precedes delivery | `DELIVERY_BEFORE_PICKUP` | Every delivery must have a pickup for its order at an earlier index on the same route. |
| P15 | Pickup has a delivery | `MISSING_DELIVERY` | Each order ID picked up on a route must have a delivery somewhere on that route. P14 checks its position. Emit once per order ID per route. |
| P16 | Weight capacity | `WEIGHT_OVER_CAPACITY` | Starting with zero load, add a known order's weight at each pickup and subtract it at a delivery only when it matches an earlier unmatched pickup on this route. After each stop, load must be at most `capacityKg` plus `1e-9` kg. Applies to known vehicles. |
| P17 | Volume capacity | `VOLUME_OVER_CAPACITY` | Track volume by the same pickup and delivery accounting as P16. After each stop, load must be at most `capacityM3` plus `1e-9` m³. Applies to known vehicles. |
| P18 | Required vehicle type | `VEHICLE_TYPE_MISMATCH` | At each stop with a known order and vehicle, the vehicle's type must equal `requiredVehicleType` when the order specifies it. |
| P19 | Location vehicle access | `LOCATION_DISALLOWS_VEHICLE` | At each stop with a known vehicle and location, the vehicle type must be listed in `allowedVehicleTypes` when supplied. An empty list permits no types. |
| P20 | Stop time window | `TIME_WINDOW_VIOLATION` | For every stop with a known order, `arrivalMinute` must be in the order's matching pickup or delivery window, expanded by 1 minute on each side. |
| P21 | Route chronology | `TIME_NOT_MONOTONIC` | Times in the list `[startMinute, ...arrivalMinutes, endMinute]` must be nondecreasing. Emit once per decrease. |
| P22 | Driver shift duration | `ROUTE_DURATION_EXCEEDED` | For a known vehicle, `endMinute - startMinute` must be at most its `maxDurationMinutes`. P21 handles reversed times. |
| P23 | Route distance limit | `ROUTE_DISTANCE_EXCEEDED` | Sum haversine distances between consecutive points on `[depot, ...stops, depot]` with a spherical Earth radius of 6371.0088 km. The sum must be at most the vehicle's `maxDistanceKm`. A known vehicle and a fully resolved path are required. An empty route with a known depot has zero distance. |
| P24 | Reported route distance | `REPORTED_DISTANCE_MISMATCH` | `reportedDistanceKm` must be supplied and represent the same distance metric as P23. For a fully resolved path, its absolute difference from the calculated sum must be at most 0.1 km in either direction. Check for a missing report even if the path is unresolved. |
