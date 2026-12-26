import { clock, el, heldValues, ink, spell, svg } from "./view.js";
import { depthOf, runsOf, worstGap } from "../coverage/network.js";

const WIDTH = 1000;
const LEFT = 30;
const RIGHT = 14;
const TOP = 30;
const ROW = 52;
const SLOTS = 720;

const shade = (depth) => (depth === 0 ? "blind" : depth === 1 ? "thin" : depth === 2 ? "held" : "deep");

export function renderWindow(root, { stats, antennaS, fragileS, craft, stations, hours, onHours, ready }) {
  const before = heldValues(root);
  root.replaceChildren();

  const controls = el("div", "range__controls");
  const wrap = el("div", "range__group");
  wrap.append(el("span", "range__group-title", "Window"));
  const line = el("div", "range__segmented");
  for (const option of [6, 12, 24, 48]) {
    const choice = el("button", `range__seg${option === hours ? " is-on" : ""}`, `${option} h`);
    choice.type = "button";
    choice.addEventListener("click", () => onHours(option));
    line.append(choice);
  }
  wrap.append(line);
  controls.append(wrap);
  root.append(controls);

  const facts = el("div", "range__facts range__facts--wide");
  facts.style.setProperty("--facts", "4");
  let moved = 0;
  const put = (key, value, tone) => {
    const fresh = before.size > 0 && before.get(key) !== String(value).trim();
    const row = el("div", `range__fact${tone ? ` is-${tone}` : ""}`);
    row.append(el("span", "range__fact-key", key));
    const shown = el("span", "range__fact-value");
    if (fresh) {
      ink(shown, value, moved * 3);
      moved += 1;
    } else {
      shown.textContent = value;
    }
    row.append(shown);
    facts.append(row);
  };

  const reach = ready ? `${(stats.reach * 100).toFixed(1)}%` : "—";
  const tone = !ready ? "" : stats.reach >= 0.75 ? "high" : stats.reach >= 0.4 ? "fair" : "low";

  put("Coverage", reach, tone);
  put("Longest blind", ready && stats.longestS ? spell(stats.longestS) : ready ? "none" : "—");
  put("Blind stretches", ready ? String(stats.count) : "—");
  put("Mean blind", ready && stats.count ? spell(stats.meanS) : ready ? "none" : "—");
  put("Single cover", ready ? (fragileS ? spell(fragileS) : "none") : "—", ready && fragileS ? "fair" : "");
  put("Antenna hours", ready ? spell(antennaS) : "—");
  put("Stations", String(stations));
  put("Spacecraft", String(craft));
  root.append(facts);
}

export function renderRibbon(root, { craft, passes, from, until }) {
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Where the network goes blind"));
  if (craft) {
    head.append(el("span", "panel__note", craft.name));
  }
  root.append(head);

  if (!craft) {
    root.append(ink(el("p", "panel__empty"), "Pick a spacecraft and a station, and the blind stretches draw themselves."));
    return;
  }

  const hold = el("div", "cover__hold");
  const span = until - from;
  const height = TOP + ROW;
  const at = (ms) => LEFT + ((ms - from) / Math.max(1, span)) * (WIDTH - LEFT - RIGHT);

  const frame = svg("svg", {
    class: "cover__ribbon",
    viewBox: `0 0 ${WIDTH} ${height}`,
    height,
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": "Coverage and blind stretches over the window",
  });

  const stepH = span > 12 * 3600_000 ? 3 : 1;
  const firstTick = Math.ceil(from / (stepH * 3600_000)) * stepH * 3600_000;
  for (let tick = firstTick; tick <= until; tick += stepH * 3600_000) {
    frame.append(svg("line", { class: "range__grid", x1: at(tick), x2: at(tick), y1: TOP - 10, y2: height }));
    const mark = svg("text", { class: "range__tick", x: at(tick), y: TOP - 15, "text-anchor": "middle" });
    mark.textContent = clock(tick);
    frame.append(mark);
  }

  const mine = passes.filter((pass) => pass.craft === craft.id);
  const depth = depthOf(mine, from, until, SLOTS);

  const lane = svg("g", { class: "cover__lane" });
  lane.append(svg("rect", { class: "range__lane", x: LEFT, y: TOP, width: WIDTH - LEFT - RIGHT, height: ROW, rx: 7 }));

  const body = svg("g", { class: "cover__lane-body" });
  const unit = (WIDTH - LEFT - RIGHT) / SLOTS;
  for (const run of runsOf(depth)) {
    const x = LEFT + run.from * unit;
    const w = Math.max(0.8, (run.until - run.from) * unit);
    body.append(
      svg("rect", { class: `cover__run is-${shade(run.depth)}`, x, y: TOP + 5, width: w, height: ROW - 10, rx: 3 }),
    );
  }
  lane.append(body);

  const worst = worstGap(blindRuns(depth, from, until));
  if (worst && worst.until - worst.from > span / 40) {
    const x1 = at(worst.from);
    const x2 = at(worst.until);
    const bar = TOP - 5;
    const bracket = svg("g", { class: "cover__worst" });
    bracket.append(svg("line", { x1, x2, y1: bar, y2: bar }));
    bracket.append(svg("line", { x1, x2: x1, y1: bar, y2: bar + 4 }));
    bracket.append(svg("line", { x1: x2, x2, y1: bar, y2: bar + 4 }));
    const note = svg("text", {
      class: "cover__worst-label",
      x: (x1 + x2) / 2,
      y: bar - 4,
      "text-anchor": "middle",
    });
    note.textContent = `blind ${spell((worst.until - worst.from) / 1000)}`;
    bracket.append(note);
    lane.append(bracket);
  }

  frame.append(lane);
  hold.append(frame);
  root.append(hold);
  ribbonHover(hold, frame, { craft, depth, from, until, height });

  const key = el("div", "cover__key");
  for (const [name, label] of [["blind", "no station"], ["thin", "one station"], ["held", "two"], ["deep", "three or more"]]) {
    const mark = el("span", "cover__key-item");
    mark.append(el("span", `cover__key-swatch is-${name}`));
    mark.append(el("span", "cover__key-text", label));
    key.append(mark);
  }
  root.append(key);
}

function blindRuns(depth, fromMs, untilMs) {
  const span = untilMs - fromMs;
  const out = [];
  for (const run of runsOf(depth)) {
    if (run.depth === 0) {
      out.push({
        from: fromMs + (run.from / depth.length) * span,
        until: fromMs + (run.until / depth.length) * span,
      });
    }
  }
  return out;
}

function ribbonHover(hold, frame, { craft, depth, from, until, height }) {
  const readout = el("div", "cover__read");
  readout.hidden = true;
  hold.append(readout);

  let box = null;
  let tick = 0;
  let at = null;

  const forget = () => {
    box = null;
  };

  const hide = () => {
    cancelAnimationFrame(tick);
    tick = 0;
    at = null;
    readout.hidden = true;
  };

  const paint = () => {
    tick = 0;
    if (!at || !box?.width || !box?.height) {
      return;
    }
    const left = at.x - box.left;
    const top = at.y - box.top;
    const vx = (left / box.width) * WIDTH;

    const reach = WIDTH - LEFT - RIGHT;
    const part = Math.max(0, Math.min(1, (vx - LEFT) / reach));
    const when = from + part * (until - from);
    const slot = Math.max(0, Math.min(depth.length - 1, Math.floor(part * depth.length)));
    const seen = depth[slot];

    readout.replaceChildren(
      el("span", "cover__read-when", `${craft.name} · ${clock(when)}`),
      el(
        "span",
        `cover__read-state is-${shade(seen)}`,
        seen === 0 ? "blind" : seen === 1 ? "one station" : `${seen} stations`,
      ),
    );
    readout.hidden = false;

    const flip = left > box.width - 160;
    readout.classList.toggle("is-flipped", flip);
    if (flip) {
      readout.style.left = "auto";
      readout.style.right = `${Math.max(0, box.width - left + 20)}px`;
    } else {
      readout.style.right = "auto";
      readout.style.left = `${left + 20}px`;
    }
    readout.style.top = `${Math.max(2, Math.min(top + 11, box.height - 42))}px`;
  };

  frame.addEventListener("pointerenter", () => {
    box = hold.getBoundingClientRect();
  });
  frame.addEventListener("pointermove", (event) => {
    box ??= hold.getBoundingClientRect();
    at = { x: event.clientX, y: event.clientY };
    if (!tick) {
      tick = requestAnimationFrame(paint);
    }
  });
  frame.addEventListener("pointerleave", hide);
  window.addEventListener("resize", forget, { passive: true });
  window.addEventListener("scroll", forget, { passive: true, capture: true });
}

export function renderGaps(root, { gaps, craftName, ready }) {
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Blind stretches"));
  if (craftName) {
    head.append(el("span", "panel__note", craftName));
  }
  root.append(head);

  if (!ready) {
    root.append(el("p", "panel__empty", "Nothing propagated yet."));
    return;
  }
  if (!gaps.length) {
    root.append(ink(el("p", "panel__empty"), "The network holds the whole window. There is no blind stretch to report."));
    return;
  }

  const longest = gaps.reduce((top, gap) => Math.max(top, gap.until - gap.from), 1);
  const list = el("div", "cover__gaps");
  for (const gap of [...gaps].sort((a, b) => b.until - b.from - (a.until - a.from))) {
    const length = gap.until - gap.from;
    const row = el("div", "cover__gap");
    const text = el("span", "cover__gap-text");
    text.append(el("span", "cover__gap-when", `${clock(gap.from)} – ${clock(gap.until)}`));
    const bar = el("span", "cover__gap-bar");
    const fill = el("span", "cover__gap-fill");
    fill.style.width = `${(length / longest) * 100}%`;
    bar.append(fill);
    text.append(bar);
    row.append(text);
    row.append(el("span", "cover__gap-span", spell(length / 1000)));
    list.append(row);
  }
  root.append(list);
}

export function renderShare(root, { rows, sites, windowS, ready }) {
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "What each station carries"));
  root.append(head);

  if (!ready || !rows.length) {
    root.append(el("p", "panel__empty", "Pick stations on the left to see which of them earns its keep."));
    return;
  }

  const nameOf = (id) => sites.find((one) => one.id === id)?.name ?? id;
  const top = rows.reduce((most, row) => Math.max(most, row.coveredS), 1);
  const list = el("div", "cover__share");

  for (const row of rows) {
    const line = el("div", `cover__site${row.uniqueS <= 0 ? " is-spare" : ""}`);
    const text = el("span", "cover__site-text");
    text.append(el("span", "cover__site-name", nameOf(row.id)));
    text.append(
      el(
        "span",
        "cover__site-note",
        row.count
          ? `${row.count} pass${row.count === 1 ? "" : "es"} · ${windowS > 0 ? ((row.coveredS / windowS) * 100).toFixed(1) : "0.0"}% of the window`
          : "no pass in this window",
      ),
    );
    const bar = el("span", "cover__site-bar");
    const held = el("span", "cover__site-fill");
    held.style.width = `${(row.coveredS / top) * 100}%`;
    const only = el("span", "cover__site-only");
    only.style.width = `${(row.uniqueS / top) * 100}%`;
    bar.append(held, only);
    text.append(bar);
    line.append(text);
    line.append(el("span", "cover__site-unique", row.uniqueS > 0 ? spell(row.uniqueS) : "spare"));
    list.append(line);
  }
  root.append(list);
  root.append(
    el(
      "p",
      "range__note",
      "The lighter bar is everything the station sees. The bright part is what it alone sees, so a station reading spare could be dropped without opening a blind stretch.",
    ),
  );
}
