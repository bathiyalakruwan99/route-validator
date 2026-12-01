export interface Order {
  id: string;
  weight: number;
  pickup: string;
  delivery: string;
  delivery_window: [number, number];
}

export interface Vehicle {
  id: string;
  capacity: number;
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

export interface RoutePlan {
  orders: Order[];
  vehicles: Vehicle[];
  routes: Route[];
}

export type Rule =
  | "UNKNOWN_VEHICLE"
  | "UNKNOWN_ORDER"
  | "DELIVERY_BEFORE_PICKUP"
  | "MISSING_DELIVERY"
  | "UNSERVED_ORDER"
  | "CAPACITY_EXCEEDED"
  | "LATE_DELIVERY"
  | "EARLY_DELIVERY";

export interface Violation {
  rule: Rule;
  severity: "error";
  vehicle?: string;
  order?: string;
  activityIndex?: number;
  evidence: string;
}
