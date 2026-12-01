export interface Order {
  id: string;
  weight: number;
  pickup: string;
  delivery: string;
  pickup_window?: [number, number];
  delivery_window: [number, number];
  requires?: string[];
}

export interface Vehicle {
  id: string;
  capacity: number;
  capabilities?: string[];
}

export interface Activity {
  order: string;
  type: "pickup" | "delivery";
  node: string;
  minute: number;
}

export interface Route {
  vehicle: string;
  activities: Activity[];
}

export interface Distances {
  unit: "km";
  speed_kmh: number;
  /** Distances in kilometres, keyed by origin and destination. Reverse entries are fallbacks. */
  matrix: Partial<Record<string, Partial<Record<string, number>>>>;
}

export interface RouteDistance {
  vehicle: string;
  totalDistanceKm: number;
}

export interface RoutePlan {
  orders: Order[];
  vehicles: Vehicle[];
  routes: Route[];
  /** Optional distance matrix and speed for checking travel between consecutive activities. */
  distances?: Distances;
}

export type Rule =
  | "UNKNOWN_VEHICLE"
  | "UNKNOWN_ORDER"
  | "DELIVERY_BEFORE_PICKUP"
  | "MISSING_DELIVERY"
  | "UNSERVED_ORDER"
  | "CAPACITY_EXCEEDED"
  | "LATE_DELIVERY"
  | "EARLY_DELIVERY"
  | "DUPLICATE_ORDER_ID"
  | "DUPLICATE_VEHICLE_ID"
  | "VEHICLE_USED_TWICE"
  | "ORDER_IN_TWO_ROUTES"
  | "REPEATED_PICKUP"
  | "REPEATED_DELIVERY"
  | "NODE_MISMATCH"
  | "TIME_NOT_MONOTONIC"
  | "EARLY_PICKUP"
  | "LATE_PICKUP"
  | "INCOMPATIBLE_VEHICLE"
  | "MISSING_DISTANCE"
  | "TRAVEL_TIME_INFEASIBLE";

export interface Violation {
  rule: Rule;
  severity: "error";
  vehicle?: string;
  order?: string;
  activityIndex?: number;
  evidence: string;
}
