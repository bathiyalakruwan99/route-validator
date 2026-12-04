import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { InputError } from "./load";
import { loadPlan } from "./plan/load";
import { formatPlanHtml, formatPlanText } from "./plan/report";
import { analyzePlan } from "./plan/validate";

function main(args: string[]): number {
  let path: string;
  let format: "text" | "json" | "html";
  let out: string | undefined;
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { format: { type: "string", default: "text" }, out: { type: "string" } },
    });
    const requestedFormat = values.format;
    if (positionals.length !== 1 ||
      (requestedFormat !== "text" && requestedFormat !== "json" && requestedFormat !== "html") ||
      (values.out !== undefined && (requestedFormat !== "html" || values.out.trim() === ""))) {
      throw new Error("expected one plan directory, an optional report format, and --out only for HTML");
    }
    [path] = positionals;
    format = requestedFormat;
    out = values.out;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Usage: npm run plan -- <directory> [--format text|json|html] [--out <html-file>]");
    return 2;
  }

  try {
    const report = analyzePlan(loadPlan(path));
    if (format === "html") {
      const html = formatPlanHtml(report);
      if (out === undefined) console.log(html);
      else {
        try {
          writeFileSync(out, html + "\n", "utf8");
        } catch (error) {
          console.error(`Cannot write HTML report to ${out}: ${String(error)}`);
          return 2;
        }
      }
    } else {
      console.log(format === "json" ? JSON.stringify(report, null, 2) : formatPlanText(report));
    }
    return report.valid ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(error.message);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
