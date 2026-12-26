import { install, textOf } from "./dom-shim.mjs";

install();

const { renderGaps, renderRibbon, renderShare, renderWindow } = await import("../src/passes/coverage.js");
const { gapStats } = await import("../src/coverage/network.js");
const { gapsIn } = await import("../src/passes/geometry.js");

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const flat = (node) => textOf(node).join("");

const find = (node, className, out = []) => {
  for (const child of node.children ?? []) {
    if (child.classList?.contains?.(className)) {
      out.push(child);
    }
    find(child, className, out);
  }
  return out;
};

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 25, 0, 0, 0);
const UNTIL = T0 + 120 * MINUTE;

const pass = (station, fromMin, untilMin, craft = "cat-25544") => ({
  id: `${craft}@${station}@${fromMin}`,
  craft,
  craftName: "ISS",
  station,
  stationName: station,
  rise: T0 + fromMin * MINUTE,
  set: T0 + untilMin * MINUTE,
});

const root = () => document.createElement("div");

{
  const held = [pass("a", 0, 30), pass("b", 60, 90)];
  const stats = gapStats(gapsIn(held, T0, UNTIL), UNTIL - T0);

  const node = root();
  renderWindow(node, {
    stats,
    antennaS: 3600,
    fragileS: 3600,
    craft: 1,
    stations: 2,
    hours: 24,
    ready: true,
    onHours: () => {},
  });
  const text = flat(node);
  ok("the coverage figure is shown as a percentage", text.includes("50.0%"), text.slice(0, 60));
  ok("the longest blind stretch is named", text.includes("Longest blind"));
  ok("so is the number of stretches", text.includes("Blind stretches"));
  ok("and the single-cover time", text.includes("Single cover"));
  ok("antenna hours stay separate from coverage", text.includes("Antenna hours"));
  ok("four window lengths are offered", find(node, "range__segmented").at(-1).children.length === 4);
  ok("only the window length in force is lit", find(node, "range__seg").filter((one) => one.classList.contains("is-on")).length === 1);
}

{
  const node = root();
  renderWindow(node, {
    stats: gapStats([], 0),
    antennaS: 0,
    fragileS: 0,
    craft: 0,
    stations: 0,
    hours: 24,
    ready: false,
    onHours: () => {},
  });
  const text = flat(node);
  ok("nothing reads NaN before the first result", !text.includes("NaN"), text.slice(0, 80));
  ok("the unknown figures hold a dash instead", text.includes("—"));
}

{
  const node = root();
  renderRibbon(node, {
    craft: { id: "cat-25544", name: "ISS" },
    passes: [pass("a", 0, 30), pass("b", 15, 45)],
    from: T0,
    until: UNTIL,
  });
  const runs = find(node, "cover__run");
  ok("the lane is painted as runs of equal depth", runs.length > 1, String(runs.length));
  ok("a blind run is drawn", runs.some((one) => one.classList.contains("is-blind")));
  ok("a singly covered run is drawn", runs.some((one) => one.classList.contains("is-thin")));
  ok("a doubly covered run is drawn", runs.some((one) => one.classList.contains("is-held")));
  ok("exactly one lane is drawn", find(node, "cover__lane").length === 1);
  ok("the spacecraft is named in the head, not in the lane", flat(node).includes("ISS"));
  ok("the longest blind stretch is called out", flat(node).includes("blind"));
  ok("the depth key is shown", find(node, "cover__key-swatch").length === 4);
}

{
  const node = root();
  renderRibbon(node, { craft: null, passes: [], from: T0, until: UNTIL });
  ok("an empty ribbon asks for a pick rather than drawing nothing", flat(node).toLowerCase().includes("pick"));
  ok("and draws no runs", find(node, "cover__run").length === 0);
}

{
  const node = root();
  const gaps = gapsIn([pass("a", 0, 30), pass("b", 60, 90)], T0, UNTIL);
  renderGaps(node, { gaps, craftName: "ISS", ready: true });
  const rows = find(node, "cover__gap");
  ok("every blind stretch gets a row", rows.length === gaps.length, String(rows.length));
  ok("the longest is listed first", flat(rows[0]).includes("30m"));
  ok("each row carries a duration", find(node, "cover__gap-span").length === rows.length);
}

{
  const node = root();
  renderGaps(node, { gaps: [], craftName: "ISS", ready: true });
  ok("a fully covered window says so plainly", flat(node).toLowerCase().includes("whole window"));
}

{
  const node = root();
  renderShare(node, {
    rows: [
      { id: "a", count: 2, coveredS: 1800, uniqueS: 600, share: 0.5, busyS: 1800 },
      { id: "b", count: 1, coveredS: 900, uniqueS: 0, share: 0.25, busyS: 900 },
    ],
    sites: [
      { id: "a", name: "Metsahovi" },
      { id: "b", name: "Effelsberg" },
    ],
    windowS: 7200,
    ready: true,
  });
  const lines = find(node, "cover__site");
  ok("each chosen station gets a line", lines.length === 2);
  ok("stations are named, not shown as ids", flat(node).includes("Metsahovi"));
  ok("a station that adds nothing unique reads spare", flat(node).includes("spare"));
  ok("and is marked as such", lines.some((one) => one.classList.contains("is-spare")));
  ok("the carrying station shows its unique time", flat(lines[0]).includes("10m"));
  ok("no percentage comes back NaN", !flat(node).includes("NaN"));
}

{
  const node = root();
  renderShare(node, { rows: [], sites: [], windowS: 0, ready: false });
  ok("an empty share panel asks for stations", flat(node).toLowerCase().includes("pick stations"));
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
