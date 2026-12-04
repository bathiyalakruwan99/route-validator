import { parseArgs } from "node:util";
import { formatHtmlReport } from "./html";
import { InputError, loadRoutePlan } from "./load";
import { formatReport } from "./report";
import { analyzeRoutePlan } from "./validate";

function main(args: string[]): number {
  let path: string;
  let format: "text" | "json" | "html";
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { format: { type: "string", default: "text" } },
    });
    if (positionals.length !== 1 ||
      (values.format !== "text" && values.format !== "json" && values.format !== "html")) {
      throw new Error("expected one route plan path and an optional text, json, or html format");
    }
    [path] = positionals;
    format = values.format;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Usage: npm run validate -- <route-plan.json> [--format text|json|html]");
    return 2;
  }

  try {
    const { violations, routes } = analyzeRoutePlan(loadRoutePlan(path));
    console.log(format === "html" ? formatHtmlReport(path, violations, routes) : formatReport(violations, format, routes));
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
