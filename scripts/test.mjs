import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const ORDER = [
  "world",
  "saver",
  "strip",
  "filters",
  "tracking",
  "gestures",
  "ephemeris",
  "forecast",
  "formula",
  "catalogue",
  "rustdoc",
  "docs-ui",
  "debris",
  "showers",
  "passes",
  "passes-ui",
  "coverage",
  "coverage-ui",
  "conjunctions",
  "avoidance",
  "screening-ui",
  "nudge",
  "nudge-ui",
  "llm",
  "profile",
  "accounts",
  "auth",
  "core",
  "scripts",
  "core-ui",
  "agent-scripts",
  "picker",
  "highlight",
];

const KNOWN = new Set(ORDER);
const found = readdirSync(new URL("../test", import.meta.url))
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => name.replace(/\.test\.mjs$/, ""));

const SEPARATE = new Set(["forge", "examples"]);
const stray = found.filter((name) => !KNOWN.has(name) && !SEPARATE.has(name));
const missing = ORDER.filter((name) => !found.includes(name));

const failed = [];
for (const name of ORDER) {
  if (!found.includes(name)) {
    continue;
  }
  const run = spawnSync(process.execPath, [`test/${name}.test.mjs`], { cwd: root, stdio: "inherit" });
  if (run.status !== 0) {
    failed.push(name);
  }
}

console.log("");
if (stray.length) {
  console.log(`not run, add them to scripts/test.mjs: ${stray.join(", ")}`);
}
if (missing.length) {
  console.log(`listed but not on disk: ${missing.join(", ")}`);
}
console.log(`${ORDER.length - failed.length - missing.length} suites passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join(", ")}`);
}
process.exit(failed.length ? 1 : 0);
