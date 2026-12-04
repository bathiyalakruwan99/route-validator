import { parseArgs } from "node:util";
import { LifecycleInputError, loadTripLog } from "./lifecycle";

type Analysis = ReturnType<typeof loadTripLog>;

function formatReport(analysis: Analysis, format: "text" | "json"): string {
  const { violations, tripCount, eventCount } = analysis;
  const violationCount = violations.length;
  if (format === "json") {
    return JSON.stringify({ valid: violationCount === 0, violationCount, ...analysis }, null, 2);
  }

  const lines = violations.map(({ rule, trip, eventId, message }) => {
    const fields = [`trip=${JSON.stringify(trip)}`];
    if (eventId !== undefined) fields.push(`eventId=${JSON.stringify(eventId)}`);
    return [rule, ...fields, "-", message.replace(/[\r\n]/g, " ")].join(" ");
  });
  lines.push(violationCount === 0
    ? `Valid: ${tripCount} trips, ${eventCount} events.`
    : `Invalid: ${violationCount} violations.`);
  return lines.join("\n");
}

function main(args: string[]): number {
  let path: string;
  let format: "text" | "json";
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { format: { type: "string", default: "text" } },
    });
    if (positionals.length !== 1 || (values.format !== "text" && values.format !== "json")) {
      throw new Error("expected one trip log path and an optional text or json format");
    }
    [path] = positionals;
    format = values.format;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Usage: npm run lifecycle -- <trip-log.json> [--format text|json]");
    return 2;
  }

  try {
    const analysis = loadTripLog(path);
    console.log(formatReport(analysis, format));
    return analysis.violations.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof LifecycleInputError)) throw error;
    const report = formatReport({ violations: [error.violation], tripCount: 0, eventCount: 0 }, format);
    if (format === "json") console.log(report);
    else console.error(report);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
