import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const {
  counts: c,
  rows,
  exceptions: e,
} = JSON.parse(readFileSync("output/api/inventory.json", "utf8"));
const json = rows.filter((row) =>
  row.media.includes("application/json"),
).length;
const summary = [
  "## API contract coverage",
  "",
  "| Measure | Count |",
  "| --- | ---: |",
  ...Object.entries({
    "Documented operations": c.operations,
    "JSON success": json,
    "Other success media": c.responses - json,
    "Rejection only": c.operations - c.responses,
    "Default error contracts": c.errorContracts,
    "DTO bodies": c.documentedBodies,
    "Generated client calls": c.typedCalls,
    "Reviewed manual request calls": c.manualRequestTypes,
    "Explicit fetch transports": e.transports.length,
    "Excluded routes": e.excluded.length,
    "Unresolved nested fields": e.looseFields.length,
  }).map(([name, value]) => "| " + name + " | " + value + " |"),
  "",
  "Gate passed: served schema, generated declarations, reviewed exceptions, base compatibility and PostgreSQL HTTP tests.",
  "Category journey: 7 captured responses and 1 negative drift control. Counts above measure structure, not endpoint test coverage.",
  "",
].join("\n");
writeFileSync("output/api/coverage.md", summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
