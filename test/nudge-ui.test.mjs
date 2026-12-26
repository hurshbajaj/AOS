import { El, flush, install, textOf } from "./dom-shim.mjs";

install();

const { asDv, costTint, frameOf, renderCold, renderField, renderSay, renderWhen, shortOdds, spell, strain } =
  await import("../src/nudge/view.js");
const view = await import("../src/nudge/view.js");
const { paneOf, planNudge, ringsFor } = await import("../src/nudge/plan.js");
const { asOdds, burnForDrift, collisionProbability } = await import("../src/orbital/avoidance.js");

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const words = (node) => textOf(node).join(" ");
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

const row = {
  mine: "sat-1",
  mineName: "AURORA 1",
  other: "deb-88",
  name: "COSMOS 2251 DEB",
  km: 0.31,
  at: "2026-12-26T04:12:00.000Z",
  inHours: 18.4,
  alert: true,
  act: true,
  pc: 3.4e-4,
  relKms: 13.6,
  sigmaAlongKm: 0.72,
  sigmaCrossKm: 0.3,
  mineAgeDays: 1.2,
  otherAgeDays: 4.8,
  missVec: { x: 0.28, y: 0.12, z: 0.04 },
  alongUnit: { x: 1, y: 0, z: 0 },
};

const sigma = { along: row.sigmaAlongKm, cross: row.sigmaCrossKm };
const before = collisionProbability(row.km, sigma.along, sigma.cross);
const rings = ringsFor({ ...row, before });
const threshold = rings.at(-2).threshold;
const planAt = (more = {}) =>
  planNudge({ ...row, leadSeconds: row.inHours * 3600, threshold, budgetMs: 1.5, ...more });
const plan = planAt();
const pane = paneOf({ ...row, way: plan.way });

{
  ok("the fixture is a plannable encounter", plan.solved, plan.why ?? "");
  ok("millimetres per second stay readable", asDv(0.0031) === "3.1 mm/s", asDv(0.0031));
  ok("centimetres per second too", asDv(0.42) === "42.00 cm/s", asDv(0.42));
  ok("and whole metres per second", asDv(2.5) === "2.50 m/s", asDv(2.5));
  ok("a missing figure is a dash, not a zero", asDv(null) === "—");
  ok("a chance reads as odds", asOdds(1e-7) === "1 in 10 million" && asOdds(8.2e-6) === "1 in 122,000", asOdds(8.2e-6));
  ok("billions as well", asOdds(1e-9) === "1 in 1 billion", asOdds(1e-9));
  ok("and nothing at all is said plainly", asOdds(0) === "no chance");
  ok("a ring wears the short form", shortOdds(1e-8) === "1 in 100M" && shortOdds(1e-4) === "1 in 10K", shortOdds(1e-4));
  ok("hours and minutes over raw seconds", spell(18.4 * 3600) === "18h 24m", spell(18.4 * 3600));
}

{
  ok("each ring sits further out than the last", rings.length > 2 && rings.every((ring, at) => !at || ring.km > rings[at - 1].km));
  ok("and the chance on it is the chance it names", rings.every((ring) => Math.abs(collisionProbability(ring.km, sigma.along, sigma.cross) / ring.threshold - 1) < 1e-3));
  ok("a line the pass already clears is not offered", ringsFor({ ...row, before: 5e-7 }).every((ring) => ring.threshold <= 5e-7));
  const on = rings.find((ring) => ring.threshold === threshold);
  ok("the burn lands the craft on its ring", Math.abs(Math.hypot(pane.x + plan.driftM / 1000, pane.y) - on.km) < 0.01, `${on.km.toFixed(3)} km`);
  ok("and it starts where the pass is", Math.abs(Math.hypot(pane.x, pane.y) - Math.hypot(...Object.values(row.missVec))) < 1e-9);
}

{
  const frame = frameOf({ limit: 866, height: 600, rings, pane, driftKm: plan.driftM / 1000 });
  ok("the widest ring stops short of the figures", frame.cx + rings.at(-1).km * frame.scale < 866);
  ok("cheap burns read calm and ruinous ones do not", strain(0.01, 10, 0.01) === "good" && strain(2, 10, 0.01) === "warn" && strain(11, 10, 0.01) === "bad");
  ok("and the colour moves with them", new Set([0.01, 1, 4, 11].map((dv) => costTint(dv, 10, 0.01))).size === 4);
}

const lead = plan.leadSeconds;
const atMs = new Date(row.at).getTime();
const base = { row, plan, rings, budgetMs: 1.5, atMs, lead };
const other = { key: "a", name: "SL-16 R/B", missVec: { x: 2, y: 0, z: 0 }, alongUnit: row.alongUnit, sigmaAlongKm: 0.72, sigmaCrossKm: 0.3, atMs: atMs - 3_600_000, beforeKm: 2, before: 1e-6, km: 2, pc: 1e-6 };

{
  const root = new El("div");
  let picked = null;
  const field = renderField(root, { row, plan, rings, pane, sigma, limit: 1300, onTarget: (value) => (picked = value) });
  const chips = find(root, "nudge__chip");
  ok("every ring has a button on it", chips.length === rings.length, String(chips.length));
  ok("one of them is the line in force", chips.filter((chip) => chip.classList.contains("is-on")).length === 1);
  chips[0].dispatch("click");
  ok("pressing one asks for it", picked === rings[0].threshold);
  picked = null;
  find(root, "nudge__ring-grab")[1].dispatch("click");
  ok("so does pressing the ring itself", picked === rings[1].threshold);

  const path = find(root, "nudge__path")[0];
  field.fly(0);
  const none = Number(path.getAttribute("width"));
  field.fly(0.5);
  const half = Number(path.getAttribute("width"));
  field.fly(1);
  const all = Number(path.getAttribute("width"));
  ok("the craft slides out as its drift builds", none === 0 && Math.abs(half * 2 - all) < 0.05 && all > 0, `${half} of ${all}`);

  const beside = new El("div");
  const late = renderField(beside, { row, plan, rings, pane, sigma, limit: 1300, settled: false, onTarget() {} });
  late.fly(0);
  const veiled = () => find(beside, "nudge__chip").filter((chip) => chip.classList.contains("is-hidden")).length;
  ok("the map stays blank until the page opens", veiled() === rings.length);
  const real = performance.now.bind(performance);
  late.open();
  for (const ms of [1, 900, 2000, 4000]) {
    performance.now = () => real() + ms;
    late.fly(1);
  }
  performance.now = real;
  ok("then every ring is drawn in full", veiled() === 0 && find(beside, "nudge__ring").every((ring) => ring.getAttribute("stroke-dasharray") === "none"));
  ok("each ring says how far out it is", rings.every((ring) => words(beside).includes(`${ring.km.toFixed(1)} km`)), words(beside));
  const burnMs = atMs - 12 * 3600_000;
  late.timing({ burnMs, atMs, driftKm: plan.driftM / 1000 });
  const apart = () => Number.parseFloat(words(find(beside, "nudge__reading-km")[0]));
  const between = words(find(beside, "nudge__gaps")[0]);
  ok("neighbouring rings say how far apart they are", between.includes(`${(rings[1].km - rings[0].km).toFixed(1)} km`), between);
  const prices = find(beside, "nudge__ring-price").map((one) => words(one).trim());
  ok("each ring says what burn reaches it", prices[rings.findIndex((one) => one.threshold === plan.threshold)] === asDv(planAt({ leadSeconds: 12 * 3600 }).dvMs), prices.join(" "));
  late.fly(0);
  ok("the tape starts at the miss as it stands", Math.abs(apart() - row.km) < 0.02, `${apart()} against ${row.km}`);
  late.fly(1);
  ok("and ends at the miss the nudge buys", Math.abs(apart() - plan.missKm) < 0.02, `${apart()} against ${plan.missKm}`);
  const stops = view.stopsOf({ burnMs, atMs, px: 600 });
  ok("clock marks sit where the drift will have got to", stops.length > 1 && stops.every((one) => Math.abs(one.share - (one.ms - burnMs) / (atMs - burnMs)) < 1e-9 && new Date(one.ms).getMinutes() === 0));
  const ring = find(beside, "nudge__ripple")[0];
  ok("the closing ripple comes from where the craft ends up", ring.getAttribute("cx") === find(beside, "nudge__goal")[0].getAttribute("cx"));

  field.aim(planAt({ threshold: rings[0].threshold }));
  ok("another ring is lit in place, not redrawn", find(root, "nudge__chip")[0] === chips[0] && chips[0].classList.contains("is-on"));
}

{
  const root = new El("div");
  const said = renderSay(root, { row });
  const lines = () => find(root, "nudge__line").map((line) => line.children.map((part) => flat(part)).join(" "));
  const say = (more = {}) => said.at({ plan, lead, budgetMs: 1.5, atMs, others: [other], ...more });
  say();
  ok("the burn is the headline", flat(find(root, "nudge__figure")[0]) === asDv(plan.dvMs), flat(find(root, "nudge__figure")[0]));
  ok("the rest is figures with names, not sentences", lines().length >= 5 && !/[.!]$/.test(words(root).trim()) && !/clears it|closest approach|tank/.test(lines().join(" ")), lines().join(" | "));
  ok("it names the next closest pass", lines().some((line) => /SL-16 R\/B/.test(line)));
  say({ lead: lead / 2, moving: true });
  ok("waiting half the time doubles it", find(root, "nudge__figure")[0].textContent === asDv(burnForDrift(plan.driftM, lead / 2)));
  say({ lead: plan.deadlineS / 2 });
  ok("a burn past the fuel reads as one", root.dataset.tone === "bad" && lines().some((line) => /^Fuel 200%/.test(line)), lines().join(" | "));

  const bare = new El("div");
  renderSay(bare, { row }).at({ plan: planAt({ budgetMs: null }), lead, budgetMs: null, atMs, others: [] });
  ok("no filed budget shows no fuel", !/Fuel/.test(words(bare)));

  const quiet = new El("div");
  renderSay(quiet, { row }).at({ plan: { solved: false, needed: false, before: 1e-9 }, lead: 0, budgetMs: null, atMs, others: [] });
  ok("nothing to fly says so in two words", flat(find(quiet, "nudge__figure")[0]) === "No burn");
}

{
  const root = new El("div");
  let held = null;
  const when = renderWhen(root, { ...base, others: [other], onLead: (value) => (held = value), onHold() {} });
  const flag = () => flat(find(root, "nudge__flag")[0]);
  when.at(lead);
  ok("it opens on burning now", flag() === "Burn now");
  const slide = find(root, "nudge__slide")[0];
  slide.value = "500";
  slide.dispatch("input");
  ok("the slider hands back a time to burn", held < lead && held > 120, spell(held));
  when.at(held);
  ok("and the flag gives the hour and the wait", /^Burn \d\d:\d\d, in \d+h/.test(flag()), flag());
  when.at(130);
  ok("near the end the flag turns back inside", find(root, "nudge__flag")[0].classList.contains("is-flipped"));
  ok("the craft's other passes sit on the line", find(root, "nudge__bead").length === 1);
  const bead = find(root, "nudge__bead")[0];
  when.others([{ ...other, pc: 1e-9 }]);
  const calm = bead.style.fill;
  when.others([{ ...other, pc: 1e-4 }]);
  ok("and change colour as the nudge moves them", bead.style.fill !== calm);
}

{
  const root = new El("div");
  let went = false;
  renderCold(root, { onBack: () => (went = true) });
  const said = words(root);
  ok("arriving with nothing picked explains itself", said.includes("No encounter in hand"));
  ok("it does not draw an empty chart", find(root, "nudge__cost").length === 0 && find(root, "nudge__plot").length === 0);
  find(root, "nudge__cold-go")[0].dispatch("click", { currentTarget: find(root, "nudge__cold-go")[0] });
  ok("and offers the way back", went);
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
