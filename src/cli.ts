import { parseArgs } from "node:util";
import { InputError, loadRoutePlan } from "./load";
import { formatReport } from "./report";
import { analyzeRoutePlan } from "./validate";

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
      throw new Error("expected one route plan path and an optional text or json format");
    }
    [path] = positionals;
    format = values.format;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Usage: npm run validate -- <route-plan.json> [--format text|json]");
    return 2;
  }

  try {
    const { violations, routes } = analyzeRoutePlan(loadRoutePlan(path));
    console.log(formatReport(violations, format, routes));
    return violations.length === 0 ? 0 : 1;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
}

process.exitCode = main(process.argv.slice(2));
