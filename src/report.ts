import type { RouteDistance, Violation } from "./types";

export function createReport(violations: Violation[], routes?: RouteDistance[]) {
  return {
    valid: violations.length === 0,
    violationCount: violations.length,
    violations,
    notChecked: routes === undefined ? ["distance", "travel time"] : [],
    ...(routes === undefined ? {} : { routes }),
  };
}

export function formatReport(violations: Violation[], format: "text" | "json", routes?: RouteDistance[]): string {
  const report = createReport(violations, routes);
  if (format === "json") {
    return JSON.stringify(report, null, 2);
  }

  const lines = violations.map(({ rule, vehicle, order, activityIndex, evidence }) => {
    const fields = [];
    if (vehicle !== undefined) fields.push(`vehicle=${JSON.stringify(vehicle)}`);
    if (order !== undefined) fields.push(`order=${JSON.stringify(order)}`);
    if (activityIndex !== undefined) fields.push(`activityIndex=${activityIndex}`);
    return [rule, ...fields, "-", evidence.replace(/[\r\n]/g, " ")].join(" ");
  });

  for (const [routeIndex, { vehicle, totalDistanceKm }] of (report.routes ?? []).entries()) {
    lines.push(`Route ${routeIndex} vehicle=${JSON.stringify(vehicle)} totalDistanceKm=${totalDistanceKm}`);
  }
  const noun = report.violationCount === 1 ? "violation" : "violations";
  const notChecked = report.notChecked.length > 0 ? ` Not checked: ${report.notChecked.join(", ")}.` : "";
  lines.push(
    `${report.valid ? "Valid" : "Invalid"}: ${report.violationCount} ${noun}. ` +
    `Activity indexes are 0-based.${notChecked}`,
  );
  return lines.join("\n");
}
