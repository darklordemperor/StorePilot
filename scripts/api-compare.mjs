import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { breakingChanges } from "./api-compat.mjs";

const file = "nestbackend/openapi.json";
let base = process.argv[2] ?? process.env.API_BASE_SHA;
if (/^0{40}$/.test(base)) {
  // A branch creation has no previous tip. Compare against its fork point.
  const branch = process.env.API_DEFAULT_BRANCH;
  if (!branch) throw Error("Missing default branch for new ref");
  base = execFileSync(
    "git",
    ["merge-base", "HEAD", "refs/remotes/origin/" + branch],
    { encoding: "utf8" },
  ).trim();
}
if (!/^[a-f0-9]{7,40}$/i.test(base)) throw Error("Provide a base commit SHA");
const text = execFileSync("git", ["show", base + ":" + file], {
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
});
const issues = breakingChanges(
  JSON.parse(text),
  JSON.parse(readFileSync(file, "utf8")),
);
console.log(
  "API compatibility against",
  base,
  "breaking changes:",
  issues.length,
);
for (const issue of issues.slice(0, 50)) console.error(issue);
if (issues.length) process.exitCode = 1;
