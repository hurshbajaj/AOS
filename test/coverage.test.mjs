import { coverageSeconds, gapsIn } from "../src/passes/geometry.js";
import { contributionOf, depthOf, fragileSeconds, gapStats, runsOf, unionOf, worstGap } from "../src/coverage/network.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const near = (a, b, slack) => Math.abs(a - b) <= slack;

const MINUTE = 60_000;
const HOUR = 3600_000;
const T0 = Date.UTC(2026, 11, 25, 0, 0, 0);

const pass = (station, fromMin, untilMin, craft = "sat-a") => ({
  id: `${craft}@${station}@${fromMin}`,
  craft,
  station,
  rise: T0 + fromMin * MINUTE,
  set: T0 + untilMin * MINUTE,
});

{
  const spans = unionOf([pass("a", 0, 10), pass("b", 5, 20), pass("c", 40, 50)]);
  ok("touching passes merge into one span", spans.length === 2);
  ok("the merged span runs end to end", spans[0].from === T0 && spans[0].until === T0 + 20 * MINUTE);
  ok("a separated pass stays its own span", spans[1].from === T0 + 40 * MINUTE);

  const abutting = unionOf([pass("a", 0, 10), pass("b", 10, 20)]);
  ok("passes that meet exactly join up", abutting.length === 1 && abutting[0].until === T0 + 20 * MINUTE);

  const swallowed = unionOf([pass("a", 0, 60), pass("b", 10, 20)]);
  ok("a pass inside another adds nothing", swallowed.length === 1 && swallowed[0].until === T0 + 60 * MINUTE);

  ok("nothing in, nothing out", unionOf([]).length === 0);
}

{
  const overlapping = [pass("a", 0, 30), pass("b", 15, 45)];
  const sum = overlapping.reduce((total, one) => total + (one.set - one.rise) / 1000, 0);
  ok("antenna seconds double-count the overlap", near(sum, 60 * 60, 1e-9), `${sum}s`);
  ok("coverage does not", near(coverageSeconds(overlapping), 45 * 60, 1e-9), `${coverageSeconds(overlapping)}s`);
  const spans = unionOf(overlapping);
  const merged = spans.reduce((total, span) => total + (span.until - span.from) / 1000, 0);
  ok("and the union agrees with coverage", near(merged, coverageSeconds(overlapping), 1e-9));
}

{
  const depth = depthOf([pass("a", 0, 30), pass("b", 15, 60)], T0, T0 + 60 * MINUTE, 60);
  ok("the depth strip has one slot a minute", depth.length === 60);
  ok("the first stretch is held by one station", depth[2] === 1);
  ok("the middle is held by two", depth[20] === 2);
  ok("the tail is held by one again", depth[50] === 1);
  ok("depth never reads below zero", [...depth].every((value) => value >= 0));

  const blind = depthOf([pass("a", 0, 10)], T0, T0 + 60 * MINUTE, 60);
  ok("an uncovered slot reads zero", blind[40] === 0);
  ok("a zero-length window gives an empty strip", depthOf([pass("a", 0, 10)], T0, T0, 60).every((v) => v === 0));
}

{
  const runs = runsOf(Uint16Array.from([0, 0, 1, 1, 1, 2, 0]));
  ok("equal neighbours collapse into one run", runs.length === 4);
  ok("the first run spans the leading zeros", runs[0].from === 0 && runs[0].until === 2 && runs[0].depth === 0);
  ok("the last run closes on the end", runs[runs.length - 1].until === 7);
  ok("an empty strip has no runs", runsOf(Uint16Array.from([])).length === 0);
  const flat = runsOf(Uint16Array.from([3, 3, 3]));
  ok("a flat strip is a single run", flat.length === 1 && flat[0].until === 3);
}

{
  const window = 2 * HOUR;
  const held = [pass("a", 0, 30), pass("b", 60, 90)];
  const gaps = gapsIn(held, T0, T0 + window);
  const stats = gapStats(gaps, window);
  ok("a window that opens covered has no leading gap", stats.count === 2, String(stats.count));
  ok("the longest is half an hour", near(stats.longestS, 30 * 60, 1e-9));
  ok("the mean is half an hour too", near(stats.meanS, 30 * 60, 1e-9));
  ok("coverage reads one hour in two", near(stats.reach, 0.5, 1e-9), stats.reach.toFixed(4));
  ok("the worst gap comes back whole", worstGap(gaps).until - worstGap(gaps).from === 30 * MINUTE);

  const none = gapStats([], window);
  ok("no gaps means full coverage", near(none.reach, 1, 1e-9) && none.count === 0);
  ok("and no longest to report", none.longestS === 0 && none.meanS === 0);
  ok("a zero window never reads NaN", Number.isFinite(gapStats([], 0).reach) && gapStats([], 0).reach === 0);
  ok("nor does the mean", Number.isFinite(none.meanS));
  ok("the worst of nothing is nothing", worstGap([]) === null);
}

{
  const held = [pass("a", 0, 30), pass("b", 10, 40), pass("c", 100, 110)];
  const rows = contributionOf(held, ["a", "b", "c"]);
  ok("every station gets a row", rows.length === 3);
  const byId = new Map(rows.map((row) => [row.id, row]));
  ok("a station that sees nothing alone is spare", byId.get("a").uniqueS > 0);
  ok("the sole cover of a stretch is unique to it", near(byId.get("c").uniqueS, 10 * 60, 1e-9));
  ok("overlapping stations keep only their own edges", near(byId.get("a").uniqueS, 10 * 60, 1e-9));
  ok("and the later one keeps its own tail", near(byId.get("b").uniqueS, 10 * 60, 1e-9));
  ok("passes are counted per station", byId.get("a").count === 1 && byId.get("c").count === 1);
  ok("rows come back worst-carrying first", rows[0].uniqueS >= rows[rows.length - 1].uniqueS);

  const redundant = contributionOf([pass("a", 0, 30), pass("b", 0, 30)], ["a", "b"]);
  ok("a fully shadowed station contributes nothing unique", redundant.every((row) => row.uniqueS === 0));
  ok("but still shows its own coverage", redundant.every((row) => near(row.coveredS, 30 * 60, 1e-9)));

  const silent = contributionOf([], ["a"]);
  ok("an empty window never divides by zero", silent[0].share === 0 && Number.isFinite(silent[0].share));
}

{
  const depth = depthOf([pass("a", 0, 30), pass("b", 15, 60)], T0, T0 + 60 * MINUTE, 60);
  ok("single-cover time is the fragile part", near(fragileSeconds(depth, T0, T0 + 60 * MINUTE), 45 * 60, 60));
  ok("a zero window reads no fragile time", fragileSeconds(depth, T0, T0) === 0);
  ok("an empty strip reads none either", fragileSeconds(Uint16Array.from([]), T0, T0 + HOUR) === 0);
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
