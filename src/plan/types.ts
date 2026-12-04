export const VEHICLE_TYPES = ["TRUCK", "VAN", "REEFER"] as const;
export const UNASSIGNED_REASONS: readonly string[] = [
  "CAPACITY", "NO_COMPATIBLE_VEHICLE", "LOCATION_RESTRICTION", "INVALID_LOCATION",
];

export type VehicleType = typeof VEHICLE_TYPES[number];
export type StopType = "pickup" | "delivery";
export type Window = [number, number];

export interface Order {
  id: string;
  pickupLocationId: string;
  locationId: string;
  weightKg: number;
  volumeM3: number;
  pickupWindow: Window;
  deliveryWindow: Window;
  requiredVehicleType?: VehicleType;
}

export interface Vehicle {
  id: string;
  type: VehicleType;
  capacityKg: number;
  capacityM3: number;
  depotId: string;
  maxStops: number;
  maxDurationMinutes: number;
  maxDistanceKm: number;
}

export interface Location {
  id: string;
  lat: number;
  lng: number;
  allowedVehicleTypes?: VehicleType[];
}

export interface Stop {
  orderId: string;
  type: StopType;
  locationId: string;
  arrivalMinute: number;
}

export interface Route {
  vehicleId: string;
  startMinute: number;
  endMinute: number;
  reportedDistanceKm?: number;
  stops: Stop[];
}

export interface Totals {
  assigned: number;
  unassigned: number;
}

export interface PlanInput {
  orders: Order[];
  vehicles: Vehicle[];
  locations: Location[];
  output: {
    runId: string;
    routes: Route[];
    unassigned: { orderId: string; reasonCode?: string }[];
    totals: Totals;
  };
}
