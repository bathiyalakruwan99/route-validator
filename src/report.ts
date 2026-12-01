import type { Violation } from "./types";

export function createReport(violations: Violation[]) {
  return {
    valid: violations.length === 0,
    violationCount: violations.length,
    violations,
    notChecked: ["distance", "travel time"],
  };
}

export function formatReport(violations: Violation[], format: "text" | "json"): string {
  const report = createReport(violations);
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

  const noun = report.violationCount === 1 ? "violation" : "violations";
  lines.push(
    `${report.valid ? "Valid" : "Invalid"}: ${report.violationCount} ${noun}. ` +
    `Activity indexes are 0-based. Not checked: ${report.notChecked.join(", ")}.`,
  );
  return lines.join("\n");
}
