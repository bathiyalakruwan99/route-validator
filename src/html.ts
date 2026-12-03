import { basename } from "node:path";
import { createReport } from "./report";
import type { RouteDistance, Violation } from "./types";

function escapeHtml(value: string | number | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function tableRow(...values: (string | number | undefined)[]): string {
  return `      <tr>${values.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`;
}

export function formatHtmlReport(path: string, violations: Violation[], routes?: RouteDistance[]): string {
  const report = createReport(violations, routes);
  const noun = report.violationCount === 1 ? "violation" : "violations";
  const result = report.valid ? "Valid" : `Invalid: ${report.violationCount} ${noun}`;
  const violationRows = report.violations.map(({ rule, vehicle, order, activityIndex, evidence }) =>
    tableRow(rule, vehicle, order, activityIndex, evidence.replace(/[\r\n]/g, " ")));
  const distanceTable = report.routes === undefined ? "" : `
  <table>
    <caption>Route distances</caption>
    <thead>
      <tr><th scope="col">Route</th><th scope="col">Vehicle</th><th scope="col">Total distance (km)</th></tr>
    </thead>
    <tbody>
${report.routes.map(({ vehicle, totalDistanceKm }, index) => tableRow(index, vehicle, totalDistanceKm)).join("\n")}
    </tbody>
  </table>`;
  const notChecked = report.notChecked.length === 0
    ? ""
    : `\n  <p>Not checked: ${escapeHtml(report.notChecked.join(", "))}.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>route-validator report</title>
  <style>
    :root { color-scheme: light; --border: #737373; }
    @media (prefers-color-scheme: dark) {
      :root { color-scheme: dark; --border: #a3a3a3; }
    }
    body { font: 1rem/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 72rem; padding: 0 1rem; }
    table { border-collapse: collapse; margin: 1rem 0; width: 100%; }
    caption { font-weight: bold; margin-bottom: .5rem; text-align: left; }
    th, td { border: 1px solid var(--border); overflow-wrap: anywhere; padding: .5rem; text-align: left; }
  </style>
</head>
<body>
<main>
  <h1>route-validator report</h1>
  <p>Input file: ${escapeHtml(basename(path))}</p>
  <p><strong>${escapeHtml(result)}</strong></p>
  <table>
    <caption>Violations</caption>
    <thead>
      <tr><th scope="col">Rule</th><th scope="col">Vehicle</th><th scope="col">Order</th><th scope="col">Activity index</th><th scope="col">Message</th></tr>
    </thead>
    <tbody>
${violationRows.join("\n")}
    </tbody>
  </table>${distanceTable}
  <p>Activity indexes are 0-based.</p>${notChecked}
</main>
</body>
</html>`;
}
