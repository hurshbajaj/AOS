import { El, flush, install, textOf } from "./dom-shim.mjs";

install();

const { Inspector } = await import("../src/orbital/ui.js");
const { CAVEAT } = await import("../src/orbital/conjunctions.js");

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const find = (node, className) => node.querySelector(`.${className}`);
const all = (node, className) => {
  const out = [];
  const walk = (n) => { for (const c of n.children) { if (c._cls.has(className)) out.push(c); walk(c); } };
  walk(node);
  return out;
};

const root = new El("div");
const inspector = new Inspector(root);
const noop = { onBack() {}, onRun() {}, onFocus() {} };

{
  let asked = 0;
  const panel = inspector.showConsoles([], {
    signedIn: true,
    documents: [],
    onOpen() {}, onCreate() {}, onRename() {}, onDelete() {},
    onAddDoc() {}, onDropDoc() {},
    onScreen: () => (asked += 1),
  });
  const button = find(panel, "screenbtn");
  ok("the consoles panel offers screening", Boolean(button));
  ok("under the documents, not among the consoles", textOf(button).join(" ").includes("Conjunction screening"));
  button.dispatch("click");
  ok("and pressing it asks for the mode", asked === 1);

  const out = inspector.showConsoles([], { signedIn: false, onOpen() {}, onCreate() {}, onRename() {}, onDelete() {}, onScreen() {} });
  ok("signed out it is not offered at all", !find(out, "screenbtn"));
}

{
  const panel = inspector.showScreening({ message: "Fetching the tracked catalogue…", fraction: null, detail: "one download a session" }, noop);
  ok("a run in progress says what it is doing", textOf(panel).some((line) => /Fetching the tracked catalogue/.test(line)));
  const fill = find(panel, "screen__fill");
  ok("with a bar", Boolean(fill));
  ok("which paces while there is nothing to measure", fill._cls.has("is-sliding"));

  const half = inspector.showScreening({ message: "Screening…", fraction: 0.5 }, noop);
  ok("and fills once there is", !find(half, "screen__fill")._cls.has("is-sliding"));
  ok("to the fraction given", /scaleX\(0.5\)/.test(find(half, "screen__fill").style.transform ?? ""), find(half, "screen__fill").style.transform);
}

{
  const result = {
    from: new Date().toISOString(),
    hours: 24,
    alertKm: 10,
    catalogue: 18556,
    total: 6548,
    alerts: 17,
    fleet: [{ id: "mesh-1", name: "AOS-04", screened: 2227, encounters: 1714, closestKm: 1.97 }],
    encounters: [
      { mine: "mesh-1", mineName: "AOS-04", other: "norad-1", name: "FENGYUN 1C DEB", km: 1.973, inHours: 16.27, alert: true },
      { mine: "mesh-1", mineName: "AOS-04", other: "norad-2", name: "COSMOS 2251 DEB", km: 48.1, inHours: 3.4, alert: false },
    ],
    histogram: [{ from: 1, to: 2, n: 1 }, { from: 25, to: 50, n: 1 }],
  };

  let focused = null;
  let backed = 0;
  const panel = inspector.showScreening({ result, caveat: CAVEAT }, { onBack: () => (backed += 1), onRun() {}, onFocus: (row) => (focused = row) });
  const words = textOf(panel).join(" ");

  ok("the result says what it screened against", /18,556 objects/.test(words), words.slice(0, 90));
  ok("and over what horizon", /24 h/.test(words));
  ok("the closest approach is on the face of it", /1.97 km/.test(words));
  ok("as is how many need looking at", /17/.test(words));

  const left = find(panel, "screen__left");
  ok("the chart and its figures are one half", Boolean(left) && Boolean(find(left, "screen__facts")) && Boolean(find(left, "screen__chart")));
  ok("and the list is not inside that half", !find(left, "screen__list"));
  ok("the two halves are siblings under the body", find(panel, "screen__body").children.length === 2);

  const grid = all(panel, "screen__grid");
  ok("no grid line lands on the plot edge", grid.every((g) => {
    const x = Number(g.getAttribute("x1"));
    return x > 0.5 && x < 599.5;
  }), grid.map((g) => g.getAttribute("x1")).join(","));

  const dots = all(panel, "screen__dot");
  ok("every encounter is a point on the chart", dots.length === 2, String(dots.length));
  ok("the close one is marked as such", dots.filter((d) => d._cls.has("is-alert")).length === 1);
  ok("and the line it crossed is drawn", Boolean(find(panel, "screen__floor")));

  const rows = all(panel, "screen__row");
  ok("each is a row as well", rows.length === 2);
  ok("the alerting one is flagged", rows[0]._cls.has("is-alert"));
  rows[0].dispatch("click");
  ok("and picking one hands back which", focused?.other === "norad-1");

  const back = find(panel, "backlink--screen");
  ok("there is a way out", Boolean(back));
  back.dispatch("click");
  ok("which works", backed === 1);
}

{
  const quiet = inspector.showScreening({
    result: { hours: 24, alertKm: 10, catalogue: 2667, total: 0, alerts: 0, fleet: [], encounters: [], histogram: [] },
    caveat: CAVEAT,
  }, noop);
  ok("an empty result gets the shape of a result", Boolean(find(quiet, "screen__none")));
  ok("saying what was found", textOf(quiet).some((line) => /No close approaches/.test(line)));

  const apart = inspector.showScreening({
    result: { hours: 24, alertKm: 10, catalogue: 2667, pairs: 0, total: 0, alerts: 0, fleet: [{ id: "a" }, { id: "b" }], encounters: [], histogram: [] },
  }, noop);
  ok("a fleet nowhere near the catalogue says so instead", textOf(apart).some((line) => /Nothing to screen against/.test(line)));
  ok("and explains that no pair was ever in range", textOf(apart).some((line) => /share an altitude band/.test(line)));
  ok("and what it was looked for in", textOf(quiet).some((line) => /2,667 tracked objects/.test(line)));
  ok("with no chart to read, since there is nothing in it", !find(quiet, "screen__svg"));
  ok("and no caveat, since there are no distances for it to qualify", !textOf(quiet).some((line) => /covariance/.test(line)));

  const sample = inspector.showScreening({
    result: { hours: 24, alertKm: 10, catalogue: 18556, total: 10704, alerts: 31, fleet: [], encounters: [], histogram: [] },
  }, noop);

  let cancelled = 0;
  const running = inspector.showScreening({ message: "Sweeping\u2026", fraction: 0.4 }, { ...noop, onCancel: () => (cancelled += 1) });
  const stop = find(running, "screen__cancel");
  ok("a run in flight can be called off", Boolean(stop));
  stop.dispatch("click");
  ok("which says so", cancelled === 1);
  ok("and there is no cancel once it has finished", !find(sample, "screen__cancel"));

  let retried = 0;
  const bad = inspector.showScreening({ error: "CelesTrak returned 403 for active" }, { ...noop, onRun: () => (retried += 1) });
  const words = textOf(bad).join(" ");
  ok("a failure says what happened in words", /The catalogue did not answer/.test(words), words.slice(0, 80));
  ok("and what to do about it", /another go/.test(words));
  ok("drawn as a clear sky is, not as a fault", Boolean(find(bad, "screen__none")));
  ok("with no stack trace under it", !/403/.test(words));
  const retry = find(bad, "screen__retry");
  ok("and a button sized to itself", Boolean(retry) && !find(bad, "detail__new"));
  retry.dispatch("click");
  ok("which runs it again", retried === 1);
  ok("the way out is still there when it failed", Boolean(find(bad, "backlink--screen")));

  const modelled = inspector.showScreening({ error: "The fleet on screen is modelled rather than tracked" }, noop);
  ok("a modelled fleet is explained rather than retried", /not tracked/.test(textOf(modelled).join(" ")));
  ok("and offers no button that cannot help", !find(modelled, "screen__retry"));
}

{
  const { Chat } = await import("../src/orbital/ui.js");
  const root = new El("div");
  const log = new El("ul");
  const form = new El("form");
  const input = new El("input");
  root.querySelector = (sel) =>
    ({ "[data-chat-log]": log, "[data-chat-form]": form, "[data-chat-input]": input })[sel] ?? null;
  const chat = new Chat(root, { onSend() {} });

  ok("an empty log still has the idle mark in it", Boolean(find(log, "chat__idle")));
  ok("with the art in a child, since a container cannot style itself", Boolean(find(log, "chat__idle-art")));

  chat.push("you", "hello");
  ok("and it stays last as messages arrive", log.children.at(-1) === chat.idle);
  chat.push("agent", "hello back");
  ok("still last", log.children.at(-1) === chat.idle);

  globalThis.getComputedStyle = () => ({ paddingTop: "16px", paddingBottom: "16px" });
  const withMark = chat.naturalHeight();
  chat.idle.remove();
  ok("and it is not counted in the drag ceiling", chat.naturalHeight() === withMark, `${chat.naturalHeight()} vs ${withMark}`);
}

{
  const result = {
    hours: 24,
    alertKm: 10,
    catalogue: 18556,
    total: 3,
    alerts: 1,
    fleet: [{ id: "mesh-1", name: "AOS-04" }],
    encounters: [
      { mine: "mesh-1", mineName: "AOS-04", other: "n1", name: "FENGYUN 1C DEB", km: 1.97, inHours: 16.27, alert: true },
      { mine: "mesh-1", mineName: "AOS-04", other: "n2", name: "COSMOS 2251 DEB", km: 40.5, inHours: 12, alert: false },
      { mine: "mesh-1", mineName: "AOS-04", other: "n3", name: "IRIDIUM 33 DEB", km: 2.4, inHours: 12.05, alert: true },
    ],
    histogram: [],
  };
  const panel = inspector.showScreening({ result, caveat: CAVEAT }, noop);
  const svg = find(panel, "screen__svg");
  const rule = find(panel, "screen__rule");
  const readout = find(panel, "screen__read");

  const top = Math.max(result.alertKm * 4, 40);
  const atHour = (h) => (h / result.hours) * 272;
  const atKm = (km) => ((150 - (Math.min(km, top) / top) * 144 - 3) / 150) * 44;
  const move = (x, y) => {
    svg.dispatch("pointermove", { clientX: x, clientY: y });
    flush();
  };
  const lit = () => all(panel, "screen__dot").filter((d) => d._cls.has("is-lit"));

  ok("the chart carries a crosshair", Boolean(rule));
  ok("hidden until the pointer is over it", rule.style.display === "none");
  ok("and a readout that starts closed", readout.hidden === true);

  svg.dispatch("pointerenter", {});
  move(atHour(16.27), atKm(1.97));
  ok("hovering an encounter opens the readout", readout.hidden === false);
  const said = textOf(readout).join(" ");
  ok("naming the miss distance", /1\.97 km/.test(said), said);
  ok("and both objects in the pair", /AOS-04/.test(said) && /FENGYUN 1C DEB/.test(said), said);
  ok("and when it happens", /T\+16\.27 h/.test(said), said);
  ok("the rule is shown", rule.style.display !== "none");
  ok("an alerting encounter is marked as such", readout._cls.has("is-alert"));
  ok("and tints the rule with it", rule._cls.has("is-alert"));
  ok("its dot is lit", lit().length === 1);

  const between = (atHour(12) + atHour(16.27)) / 2;
  move(between, atKm(5));
  ok("the rule sits under the pointer, not on a dot", Math.abs(Number(rule.getAttribute("x1")) - (between / 272) * 600) < 0.5, rule.getAttribute("x1"));
  ok("and never leaves the plot", Number(rule.getAttribute("x1")) >= 0 && Number(rule.getAttribute("x1")) <= 600);

  move(-40, 20);
  ok("a pointer left of the plot clamps to its edge", Number(rule.getAttribute("x1")) === 0, rule.getAttribute("x1"));

  move(atHour(12.02), atKm(2.4));
  ok("low in the chart reads the close approach", /2\.40 km/.test(textOf(readout).join(" ")), textOf(readout).join(" "));
  move(atHour(12.02), atKm(40.5));
  ok("high in the chart reads the distant one", /40\.50 km/.test(textOf(readout).join(" ")), textOf(readout).join(" "));
  ok("a safe encounter clears the alert tint", !readout._cls.has("is-alert") && !rule._cls.has("is-alert"));
  ok("only ever one dot lit at a time", lit().length === 1);

  move(atHour(23.6), atKm(5));
  ok("close to the right edge the box flips", readout._cls.has("is-flipped"));
  ok("anchoring to the right so it can use the room", readout.style.right !== "auto" && readout.style.right !== undefined, String(readout.style.right));
  ok("and letting go of the left edge", readout.style.left === "auto", String(readout.style.left));

  move(atHour(4), atKm(5));
  ok("away from the edge it anchors left again", !readout._cls.has("is-flipped") && readout.style.right === "auto");
  ok("offset clear of the rule", Number.parseFloat(readout.style.left) > (atHour(4) / 272) * 600 * 0 + 1, String(readout.style.left));

  svg.dispatch("pointerleave", {});
  ok("leaving the chart closes the readout", readout.hidden === true);
  ok("puts the rule away", rule.style.display === "none");
  ok("and unlights every dot", lit().length === 0);
}

{
  const row = {
    mine: "mesh-1",
    mineName: "AOS-04",
    other: "n1",
    name: "FENGYUN 1C DEB",
    km: 1.2,
    inHours: 9,
    alert: true,
    pc: 4.1e-5,
    sigmaAlongKm: 2.7,
    sigmaCrossKm: 1.5,
    mineAgeDays: 0.6,
    otherAgeDays: 1.4,
    relKms: 11.4,
  };
  const result = {
    hours: 24, alertKm: 10, catalogue: 18556, total: 1, alerts: 1,
    fleet: [{ id: "mesh-1", name: "AOS-04" }], encounters: [row], histogram: [],
  };

  let picked = null;
  let cleared = 0;
  let planned = null;
  const handlers = {
    onBack() {}, onRun() {},
    onFocus: (r) => (picked = r),
    onDeselect: () => (cleared += 1),
    onPlan: (r) => (planned = r),
  };

  const said = (node) =>
    all(node, "screen__fact")
      .map((cell) => cell.children.map((part) => textOf(part).join("")).join(" "))
      .join(" ");
  const listing = inspector.showScreening({ result, caveat: CAVEAT }, handlers);
  ok("with nothing picked the list is shown", Boolean(find(listing, "screen__list")));
  ok("and no manoeuvre view", !find(listing, "screen__solve"));
  all(listing, "screen__row")[0].dispatch("click");
  ok("clicking a row hands it back", picked?.other === "n1");

  const solving = inspector.showScreening(
    { result, caveat: CAVEAT, selected: row, target: 1e-6, solution: { solved: true, dvMs: 0.0084, direction: "retrograde", leadSeconds: 9 * 3600, missKm: 3.4, after: 8.1e-7, driftM: 816, budgetFraction: 0.00042 } },
    handlers,
  );
  ok("picking one replaces the list", !find(solving, "screen__list") && Boolean(find(solving, "screen__solve")));
  ok("and the chart is still there", Boolean(find(solving, "screen__svg")));

  const words = textOf(solving).join(" ");
  ok("the pair is named", /AOS-04/.test(words) && /FENGYUN 1C DEB/.test(words));
  ok("the miss and probability are given", /^1 in [\d,]+$/.test(textOf(all(solving, "screen__versus-now")[1]).join("")), words.slice(0, 120));
  ok("the detail is left to the planner, not crammed in here", !/2\.7 \/ 1\.5 km/.test(words) && !/0\.6 \/ 1\.4 d/.test(words));
  ok("the lead reads as a span, not a decimal of hours", /9h 00m/.test(said(solving)) && !/9\.00 h/.test(words));

  ok("the burn is the headline, in units that suit its size", /8\.4 mm\/s/.test(said(solving)), words.slice(0, 200));
  ok("with its direction and its share of the fuel", /Retrograde burn 8\.4 mm\/s Fuel 0\.04%/.test(said(solving)));

  const versus = ["now", "then"].map((side) => all(solving, `screen__versus-${side}`).map((cell) => textOf(cell).join("")));
  ok("as it stands sits beside the nudge, line for line", versus[0].length === versus[1].length && versus[0].length > 1, JSON.stringify(versus));
  ok("in distance and in odds", versus[0][0] === "1.20 km" && versus[1][0] === "3.40 km" && versus[1][1] === "1 in 1.2 million");
  ok("and no second graph is drawn", !find(solving, "screen__flyby"));

  ok("the target picker has left the console", all(solving, "screen__aim-opt").length === 0);
  const open = find(solving, "screen__plan");
  ok("one button leads to the planner instead", Boolean(open) && textOf(open).join("").includes("Plan the nudge"), textOf(open ?? solving).join(""));
  open.dispatch("click", { currentTarget: open });
  ok("and it hands the encounter over", planned?.other === "n1");

  find(solving, "backlink--inline").dispatch("click");
  ok("the back arrow returns to the list", cleared === 1);

  const stuck = inspector.showScreening(
    { result, caveat: CAVEAT, selected: row, target: 1e-9, solution: { solved: false, needed: true, why: "No along-track burn brings this under the threshold within 50 km of displacement." } },
    handlers,
  );
  ok("an unsolvable aim says so plainly", /Nudge Out of reach/.test(said(stuck)));
  ok("and proposes no burn", !/(pro|retro)grade/.test(textOf(stuck).join(" ")));
}

console.log(failures ? `\n${failures} failed` : "\nall green");
process.exit(failures ? 1 : 0);
