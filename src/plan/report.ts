import type { analyzePlan } from "./validate";

type Report = ReturnType<typeof analyzePlan>;

function orderSummary({ ordersInScope, assigned, unassigned }: Report["totals"]): string {
  return `Orders: ${ordersInScope} in scope, ${assigned} assigned, ${unassigned} unassigned.`;
}

function resultSummary({ valid, violationCount }: Report): string {
  const noun = violationCount === 1 ? "error" : "errors";
  return `${valid ? "Valid" : "Invalid"}: ${violationCount} ${noun}.`;
}

export function formatPlanText(report: Report): string {
  const findings = report.violations.map(({ rule, code, severity, evidence, routeIndex, stopIndex, vehicle, order }) => {
    const fields = [];
    if (routeIndex !== undefined) fields.push(`route=${routeIndex}`);
    if (stopIndex !== undefined) fields.push(`stop=${stopIndex}`);
    if (vehicle !== undefined) fields.push(`vehicle=${JSON.stringify(vehicle)}`);
    if (order !== undefined) fields.push(`order=${JSON.stringify(order)}`);
    return [rule, code, severity, ...fields, "-", evidence.replace(/[\r\n]/g, " ")].join(" ");
  });
  const distances = report.routes.map(({ routeIndex, vehicle, totalDistanceKm, reportedDistanceKm }) =>
    `Route ${routeIndex} vehicle=${JSON.stringify(vehicle)} calculatedKm=${totalDistanceKm?.toFixed(3) ?? "unavailable"} reportedKm=${reportedDistanceKm ?? "unavailable"}`);
  return [
    `Optimizer run ${JSON.stringify(report.runId)}`,
    orderSummary(report.totals),
    `Optimizer reported ${report.totals.reported.assigned} assigned and ${report.totals.reported.unassigned} unassigned.`,
    ...findings,
    ...distances,
    resultSummary(report),
  ].join("\n");
}

function escapeHtml(value: string | number | undefined): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function row(...cells: (string | number | undefined)[]): string {
  return `    <tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`;
}

export function formatPlanHtml(report: Report): string {
  const findings = report.violations.map(({ rule, code, severity, routeIndex, stopIndex, vehicle, order, evidence }) =>
    row(rule, code, severity, routeIndex, stopIndex, vehicle, order, evidence));
  const distances = report.routes.map(({ routeIndex, vehicle, totalDistanceKm, reportedDistanceKm }) =>
    row(routeIndex, vehicle, totalDistanceKm?.toFixed(3), reportedDistanceKm));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Optimizer plan validation</title>
  <style>
    :root { color-scheme: light dark; }
    body { font: 1rem/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 78rem; padding: 0 1rem; }
    table { border-collapse: collapse; margin: 1rem 0; width: 100%; }
    caption { font-weight: bold; text-align: left; }
    th, td { border: 1px solid #737373; overflow-wrap: anywhere; padding: .5rem; text-align: left; }
  </style>
</head>
<body>
<main>
  <h1>Optimizer plan validation</h1>
  <p>Run ${escapeHtml(report.runId)}</p>
  <p><strong>${escapeHtml(resultSummary(report))}</strong></p>
  <p>${escapeHtml(orderSummary(report.totals))} Optimizer reported ${report.totals.reported.assigned} assigned and ${report.totals.reported.unassigned} unassigned.</p>
  <table>
    <caption>Findings</caption>
    <thead><tr><th scope="col">Rule</th><th scope="col">Code</th><th scope="col">Severity</th><th scope="col">Route</th><th scope="col">Stop</th><th scope="col">Vehicle</th><th scope="col">Order</th><th scope="col">Evidence</th></tr></thead>
    <tbody>
${findings.join("\n")}
    </tbody>
  </table>
  <table>
    <caption>Route distances (km)</caption>
    <thead><tr><th scope="col">Route</th><th scope="col">Vehicle</th><th scope="col">Calculated</th><th scope="col">Reported</th></tr></thead>
    <tbody>
${distances.join("\n")}
    </tbody>
  </table>
  <p>Route and stop indexes are zero-based. A blank distance means the value was unavailable.</p>
</main>
</body>
</html>`;
}
