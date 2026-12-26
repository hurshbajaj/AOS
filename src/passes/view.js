import { atmosphericDb, gainDb } from "./stations.js";
import { compass, contactSeconds, coverageSeconds, dopplerHz, freeSpaceLossDb } from "./geometry.js";

const NS = "http://www.w3.org/2000/svg";

export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

export const ink = (node, text, from = 0) => {
  node.replaceChildren();
  const words = String(text).split(" ");
  let index = from;
  words.forEach((word, at) => {
    const run = el("span", "ink__word");
    for (const letter of word) {
      const glyph = el("span", "ink", letter);
      glyph.style.setProperty("--i", String(index));
      index += 1;
      run.append(glyph);
    }
    node.append(run);
    if (at < words.length - 1) {
      const gap = el("span", "ink", " ");
      gap.style.setProperty("--i", String(index));
      index += 1;
      node.append(gap);
    }
  });
  return node;
};

export function inkNumbers(root) {
  const floor = globalThis.innerHeight ?? 900;
  let shown = 0;
  let last = null;
  let line = -1;
  for (const node of root.querySelectorAll("span, h2, p")) {
    if (shown >= 90) {
      return;
    }
    if (node.children.length || !/\d/.test(node.textContent) || node.closest(".ink__word, .ink, .range__note")) {
      continue;
    }
    const top = Math.round(node.getBoundingClientRect().top);
    if (top > floor) {
      return;
    }
    if (last === null || Math.abs(top - last) > 4) {
      line += 1;
      last = top;
    }
    ink(node, node.textContent, Math.min(line * 2, 24));
    shown += 1;
  }
}

export const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  return node;
};

export const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export const spell = (seconds) => {
  const whole = Math.round(seconds);
  if (whole < 60) {
    return `${whole}s`;
  }
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) {
    return `${minutes}m ${String(whole % 60).padStart(2, "0")}s`;
  }
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
};

const hertz = (value) => {
  const size = Math.abs(value);
  if (size >= 1e6) {
    return `${(value / 1e6).toFixed(2)} MHz`;
  }
  if (size >= 1e3) {
    return `${(value / 1e3).toFixed(1)} kHz`;
  }
  return `${Math.round(value)} Hz`;
};

export const grade = (elevation) => (elevation >= 45 ? "high" : elevation >= 20 ? "fair" : "low");

const pathOf = (points) =>
  points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

function resample(points, count) {
  if (points.length === count) {
    return points;
  }
  const out = [];
  for (let at = 0; at < count; at += 1) {
    const where = (at / (count - 1)) * (points.length - 1);
    const low = Math.floor(where);
    const high = Math.min(points.length - 1, low + 1);
    const t = where - low;
    out.push([
      points[low][0] + (points[high][0] - points[low][0]) * t,
      points[low][1] + (points[high][1] - points[low][1]) * t,
    ]);
  }
  return out;
}

const SPREAD = 0.16;
const BOW = 0.09;

export function bend(from, to, t) {
  const count = Math.max(from.length, to.length);
  const a = orient(from, to);
  const b = resample(to, count);

  let mx = 0;
  let my = 0;
  for (let at = 0; at < count; at += 1) {
    mx += b[at][0] - a[at][0];
    my += b[at][1] - a[at][1];
  }
  const reach = Math.hypot(mx, my) || 1;
  const nx = -my / reach;
  const ny = mx / reach;

  return a.map(([x, y], at) => {
    const lead = count > 1 ? (at / (count - 1)) * SPREAD : 0;
    const local = Math.max(0, Math.min(1, (t - lead) / (1 - SPREAD)));
    const eased = 1 - (1 - local) ** 3;
    const off = Math.sin(Math.PI * eased) * BOW * (reach / count);
    return [x + (b[at][0] - x) * eased + nx * off, y + (b[at][1] - y) * eased + ny * off];
  });
}

export function orient(from, to) {
  const count = Math.max(from.length, to.length);
  const a = resample(from, count);
  const b = resample(to, count);
  const walk = (one) => one.reduce((sum, [x, y], at) => sum + Math.hypot(b[at][0] - x, b[at][1] - y), 0);
  return walk(a) <= walk([...a].reverse()) ? a : [...a].reverse();
}

export function wedgeOf(cx, cy, r, turned) {
  const held = Math.max(0, Math.min(360, turned));
  if (held <= 0) {
    return "";
  }
  if (held >= 359.5) {
    return `M${cx - r} ${cy}A${r} ${r} 0 1 1 ${cx + r} ${cy}A${r} ${r} 0 1 1 ${cx - r} ${cy}Z`;
  }
  const at = (deg) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const [x, y] = at(held);
  return `M${cx} ${cy}L${cx} ${cy - r}A${r} ${r} 0 ${held > 180 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}Z`;
}

let sweeping = 0;

function sweep(plot, mid, size) {
  cancelAnimationFrame(sweeping);
  const id = `sky-sweep-${Math.random().toString(36).slice(2, 8)}`;
  const defs = svg("defs");
  const clip = svg("clipPath", { id });
  const wedge = svg("path", { d: "" });
  clip.append(wedge);
  defs.append(clip);
  plot.insertBefore(defs, plot.firstChild);

  const body = svg("g", { "clip-path": `url(#${id})` });
  while (plot.childNodes.length > 1) {
    body.append(plot.childNodes[1]);
  }
  plot.append(body);

  const reach = size;
  const done = () => {
    cancelAnimationFrame(sweeping);
    body.removeAttribute("clip-path");
  };

  const started = performance.now() - 70;
  const step = (now) => {
    const t = Math.min(1, (now - started) / 1600);
    const eased = 1 - (1 - t) ** 5;
    wedge.setAttribute("d", wedgeOf(mid, mid, reach, eased * 360));
    if (t < 1) {
      sweeping = requestAnimationFrame(step);
      return;
    }
    done();
  };
  plot.classList.remove("is-held");
  plot.classList.add("is-drawing");
  step(performance.now());
  setTimeout(done, 2400);
  setTimeout(() => plot.classList.remove("is-drawing"), 2600);
}

let lastTrack = null;
let bending = 0;

function morph(plot, arc, marks, points) {
  cancelAnimationFrame(bending);
  const from = lastTrack;
  lastTrack = points;
  if (!from || from.length < 2) {
    return;
  }
  const put = (held) => {
    arc.setAttribute("d", pathOf(held));
    marks.rise.setAttribute("cx", held[0][0]);
    marks.rise.setAttribute("cy", held[0][1]);
    marks.set.setAttribute("cx", held[held.length - 1][0]);
    marks.set.setAttribute("cy", held[held.length - 1][1]);
  };
  const started = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - started) / 420);
    put(bend(from, points, t));
    if (t < 1) {
      bending = requestAnimationFrame(step);
    }
  };
  put(from);
  bending = requestAnimationFrame(step);
}

export function pathBudget(pass, band, station) {
  const carrier = band.downHz;
  const loss = freeSpaceLossDb(pass.minRangeKm, carrier);
  const worst = freeSpaceLossDb(pass.maxRangeKm, carrier);
  const dish = gainDb(station.dishM, carrier);
  const air = atmosphericDb(pass.peakElevation, band);
  return {
    carrier,
    lossDb: loss,
    worstLossDb: worst,
    dishDb: dish,
    airDb: air,
    netDb: dish - loss - air,
    spreadDb: worst - loss,
  };
}

export function renderStations(root, {
  stations, chosen, counts, query, shown, total, adding, draft, errors, circulars, account,
  onToggle, onAdd, onDrop, onOpenForm, onSearch, onMore,
}) {
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Ground segment"));
  const add = el("button", `range__add${adding ? " is-on" : ""}`, adding ? "Close" : "Add a site");
  add.type = "button";
  add.addEventListener("click", () => onOpenForm(!adding));
  head.append(add);
  root.append(head);

  if (adding) {
    root.append(stationForm({ draft, errors, onAdd }));
  }

  const find = el("label", "range__find");
  const input = document.createElement("input");
  input.className = "range__find-input";
  input.type = "search";
  input.placeholder = `Search ${total.toLocaleString()} filed sites`;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = query;
  input.setAttribute("aria-label", "Search the register");
  input.addEventListener("input", () => onSearch(input.value));
  find.append(input);
  root.append(find);

  if (!stations.length) {
    root.append(ink(el("p", "panel__empty"), query.trim() ? "No filed site goes by that." : "The register is empty."));
    return;
  }

  const bands = new Map();
  for (const station of stations) {
    const band = station.picked ? "Chosen" : station.own ? "Added by you" : "The register";
    if (!bands.has(band)) {
      bands.set(band, []);
    }
    bands.get(band).push(station);
  }

  let group = null;
  for (const station of stations.slice(0, shown)) {
    const band = station.picked ? "Chosen" : station.own ? "Added by you" : "The register";
    if (band !== group) {
      group = band;
      const held = bands.get(band) ?? [];
      const note =
        band === "Chosen"
          ? `${held.length} booked · ${[...new Set(held.map((one) => one.place))].length} administrations`
          : band === "Added by you"
            ? (account ? `${held.length} you added` : `${held.length} you added · this device only`)
            : `${held.length.toLocaleString()} filed · ${[...new Set(held.map((one) => one.place))].length} administrations`;
      root.append(groupHead(band === "Chosen" ? "chosen" : band === "Added by you" ? "own" : "register", band, note));
    }
    root.append(stationRow(station, chosen, counts, onToggle, onDrop));
  }

  if (stations.length > shown) {
    const more = el("button", "range__more", `${(stations.length - shown).toLocaleString()} more`);
    more.type = "button";
    more.addEventListener("click", onMore);
    root.append(more);
  }

  if (circulars) {
    root.append(
      el(
        "p",
        "range__note",
        `Filed earth stations read out of ITU BR IFIC circulars ${circulars[0]} to ${circulars[1]}. ` +
          "Where a filing carried no horizon mask, five degrees stands in; where it carried no dish, none is shown.",
      ),
    );
  }
}

function stationRow(station, chosen, counts, onToggle, onDrop) {
  const row = el("div", `range__station${chosen.has(station.id) ? " is-on" : ""}`);
  const hit = el("button", "range__station-hit");
  hit.type = "button";
  hit.append(el("span", "range__dot"));
  const text = el("span", "range__station-text");
  text.append(el("span", "range__station-name", station.name));
  const shape = [
    station.place,
    station.dishM ? `${station.dishM} m` : null,
    `${station.mask}° mask`,
  ]
    .filter(Boolean)
    .join(" · ");
  text.append(el("span", "range__station-place", shape));
  hit.append(text);
  const tally = counts.get(station.id) ?? 0;
  hit.append(el("span", "range__station-count", tally ? String(tally) : "—"));
  hit.addEventListener("click", () => onToggle(station.id));
  row.append(hit);
  if (station.own) {
    const drop = el("button", "range__drop", "×");
    drop.type = "button";
    drop.title = `Remove ${station.name}`;
    drop.setAttribute("aria-label", `Remove ${station.name}`);
    drop.addEventListener("click", () => onDrop(station.id));
    row.append(drop);
  }
  return row;
}

const SITE_FIELDS = [
  { key: "name", label: "Name", placeholder: "Rooftop" },
  { key: "place", label: "Where", placeholder: "optional" },
  { key: "lat", label: "Latitude", placeholder: "28.61" },
  { key: "lon", label: "Longitude", placeholder: "77.21" },
  { key: "altKm", label: "Height, km", placeholder: "0.22" },
  { key: "mask", label: "Mask, °", placeholder: "5" },
  { key: "dishM", label: "Dish, m", placeholder: "3" },
];

function stationForm({ draft, errors, onAdd }) {
  const form = el("form", "range__form");
  const values = { ...draft };
  for (const field of SITE_FIELDS) {
    const wrap = el("label", `range__field${errors[field.key] ? " is-bad" : ""}`);
    wrap.append(el("span", "range__field-label", field.label));
    const input = document.createElement("input");
    input.className = "range__input";
    input.type = "text";
    input.value = values[field.key] ?? "";
    input.placeholder = field.placeholder;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.addEventListener("input", () => {
      values[field.key] = input.value;
    });
    wrap.append(input);
    if (errors[field.key]) {
      wrap.append(ink(el("span", "range__field-error"), errors[field.key]));
    }
    form.append(wrap);
  }
  const submit = el("button", "range__submit", "Add the site");
  submit.type = "submit";
  form.append(submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    onAdd(values);
  });
  return form;
}

const SHELL = [
  [225, "Low Earth"],
  [1200, "Medium Earth"],
  [Infinity, "Geosynchronous and beyond"],
];

export const shellOf = (periodMinutes) =>
  SHELL.find(([edge]) => periodMinutes < edge)?.[1] ?? SHELL[SHELL.length - 1][1];

const MU = 398600.4418;
const EARTH = 6378.137;

export const altitudeOf = (periodSeconds) =>
  Math.cbrt(MU * (periodSeconds / (2 * Math.PI)) ** 2) - EARTH;

const MARK = {
  chosen: '<path d="M3 7.4 5.9 10.3 11.3 4.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  low: '<circle cx="7" cy="7" r="3.4" fill="currentColor"/><circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" stroke-width="1"/>',
  medium: '<circle cx="7" cy="7" r="2" fill="currentColor"/><circle cx="7" cy="7" r="5.8" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="1.5 1.8"/>',
  geo: '<circle cx="7" cy="7" r="1.8" fill="currentColor"/><ellipse cx="7" cy="7" rx="6.2" ry="2.6" fill="none" stroke="currentColor" stroke-width="1"/><circle cx="13.2" cy="7" r="1.2" fill="currentColor"/>',
  own: '<path d="M7 2.6 2.4 6.3v5.1h9.2V6.3z" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/><path d="M5.6 11.4V8.3h2.8v3.1" fill="none" stroke="currentColor" stroke-width="1"/>',
  register: '<path d="M2.8 2.8h8.4v8.4H2.8z" fill="none" stroke="currentColor" stroke-width="1"/><path d="M4.8 5.4h4.4M4.8 7.4h4.4M4.8 9.4h2.6" stroke="currentColor" stroke-width="1" stroke-linecap="round"/>',
};

function groupHead(kind, label, note) {
  const row = el("div", "range__band");
  const mark = document.createElement("span");
  mark.className = "range__band-mark";
  mark.title = label;
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", label);
  mark.innerHTML = `<svg viewBox="0 0 14 14" aria-hidden="true">${MARK[kind] ?? MARK.register}</svg>`;
  row.append(mark);
  row.append(el("span", "range__band-note", note));
  return row;
}

const span = (numbers) => {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

export function renderCraft(root, { craft, chosen, query, state, shown, total, onToggle, onSearch, onMore }) {
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Spacecraft"));
  head.append(el("span", "panel__note", state === "ready" ? `${total.toLocaleString()} tracked` : ""));
  root.append(head);

  const find = el("label", "range__find");
  const input = document.createElement("input");
  input.className = "range__find-input";
  input.type = "search";
  input.placeholder = "Search every tracked object";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = query;
  input.setAttribute("aria-label", "Search the catalogue");
  input.addEventListener("input", () => onSearch(input.value));
  find.append(input);
  root.append(find);

  if (state === "loading") {
    root.append(ink(el("p", "panel__empty"), "Reading the catalogue. Every tracked object comes down at once, so this takes a moment."));
    return;
  }
  if (state === "failed") {
    root.append(ink(el("p", "panel__empty"), "The catalogue could not be reached. Reload to try it again."));
    return;
  }
  if (!craft.length) {
    root.append(ink(el("p", "panel__empty"), query.trim() ? "Nothing tracked goes by that name or number." : "The catalogue came back empty."));
    return;
  }

  const tally = new Map();
  for (const one of craft) {
    const group = one.picked ? "Chosen" : shellOf(one.period / 60);
    if (!tally.has(group)) {
      tally.set(group, []);
    }
    tally.get(group).push(one.period);
  }

  let shell = null;
  for (const one of craft.slice(0, shown)) {
    const group = one.picked ? "Chosen" : shellOf(one.period / 60);
    if (group !== shell) {
      shell = group;
      const periods = tally.get(group) ?? [];
      const middle = span(periods);
      const height = altitudeOf(middle);
      const kind =
        group === "Chosen" ? "chosen" : group === "Low Earth" ? "low" : group === "Medium Earth" ? "medium" : "geo";
      const note =
        group === "Chosen"
          ? `${periods.length} of 10 picked`
          : `${periods.length.toLocaleString()} · ${
              middle / 60 < 600 ? `${Math.round(middle / 60)} min` : `${(middle / 3600).toFixed(1)} h`
            } · ${Math.round(height).toLocaleString()} km up`;
      root.append(groupHead(kind, group, note));
    }
    root.append(craftRow(one, chosen, onToggle));
  }

  if (craft.length > shown) {
    const more = el("button", "range__more", `${(craft.length - shown).toLocaleString()} more`);
    more.type = "button";
    more.addEventListener("click", onMore);
    root.append(more);
  }
}

function craftRow(one, chosen, onToggle) {
  const row = el("button", `range__craft${chosen.has(one.id) ? " is-on" : ""}`);
  row.type = "button";
  row.append(el("span", "range__dot"));
  const text = el("span", "range__craft-text");
  text.append(el("span", "range__craft-name", one.name));
  const minutes = one.period / 60;
  const shape = Number.isFinite(minutes)
    ? `${one.inclination.toFixed(1)}° · ${minutes < 600 ? `${Math.round(minutes)} min` : `${(minutes / 60).toFixed(1)} h`}`
    : "elements only";
  text.append(el("span", "range__craft-note", `${shape} · ${one.noradId}`));
  row.append(text);
  row.addEventListener("click", () => onToggle(one.id));
  return row;
}

export function renderTimeline(root, { passes, stations, from, until, selected, dropped, onPick }) {
  root.replaceChildren();
  if (!stations.length) {
    root.append(el("p", "panel__empty", "Pick a station on the left and the window fills in."));
    return;
  }

  const lost = new Set(dropped.map((pass) => pass.id));
  const rowH = 30;
  const gap = 6;
  const left = 112;
  const right = 14;
  const top = 26;
  const height = top + stations.length * (rowH + gap);
  const width = 1000;
  const span = until - from;
  const at = (ms) => left + ((ms - from) / span) * (width - left - right);

  const frame = svg("svg", {
    class: "range__timeline",
    viewBox: `0 0 ${width} ${height}`,
    height,
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": "Passes over the window",
  });

  const stepH = span > 12 * 3600_000 ? 3 : 1;
  const firstTick = Math.ceil(from / (stepH * 3600_000)) * stepH * 3600_000;
  for (let tick = firstTick; tick <= until; tick += stepH * 3600_000) {
    frame.append(svg("line", { class: "range__grid", x1: at(tick), x2: at(tick), y1: top - 8, y2: height }));
    const mark = svg("text", { class: "range__tick", x: at(tick), y: top - 13, "text-anchor": "middle" });
    mark.textContent = clock(tick);
    frame.append(mark);
  }

  stations.forEach((station, index) => {
    const y = top + index * (rowH + gap);
    const label = svg("text", { class: "range__row-label", x: 0, y: y + rowH / 2 + 4 });
    label.textContent = station.name;
    frame.append(label);
    frame.append(svg("rect", { class: "range__lane", x: left, y, width: width - left - right, height: rowH, rx: 7 }));

    for (const pass of passes.filter((one) => one.station === station.id)) {
      const x = at(pass.rise);
      const w = Math.max(2.5, at(pass.set) - x);
      const bar = svg("rect", {
        class: `range__pass is-${grade(pass.peakElevation)}${pass.id === selected ? " is-picked" : ""}${
          lost.has(pass.id) ? " is-lost" : ""
        }`,
        x,
        y: y + 3,
        width: w,
        height: rowH - 6,
        rx: 4,
      });
      const title = svg("title");
      title.textContent = `${pass.craftName} · ${clock(pass.rise)}–${clock(pass.set)} · peak ${Math.round(
        pass.peakElevation,
      )}°`;
      bar.append(title);
      bar.addEventListener("click", () => onPick(pass.id));
      frame.append(bar);
    }
  });

  const now = Date.now();
  if (now >= from && now <= until) {
    frame.append(svg("line", { class: "range__now", x1: at(now), x2: at(now), y1: top - 8, y2: height }));
  }

  root.append(frame);
}

export function renderSky(root, { pass, station, band, intro = false }) {
  const before = heldValues(root);
  root.replaceChildren();
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Sky track"));
  if (pass) {
    head.append(el("span", "panel__note", `${station?.name ?? ""} · ${clock(pass.rise)}`));
  }
  root.append(head);

  if (!pass) {
    root.append(el("p", "panel__empty", "Choose a pass on the timeline to see where it crosses the sky."));
    return null;
  }

  const size = 260;
  const mid = size / 2;
  const radius = mid - 20;
  const plot = svg("svg", {
    class: `range__sky${intro ? " is-held" : ""}`,
    viewBox: `0 0 ${size} ${size}`,
    role: "img",
    "aria-label": `Sky track for ${pass.craftName} over ${pass.stationName}`,
  });

  const place = (azimuth, elevation) => {
    const r = ((90 - Math.max(0, elevation)) / 90) * radius;
    const a = ((azimuth - 90) * Math.PI) / 180;
    return [mid + r * Math.cos(a), mid + r * Math.sin(a)];
  };

  for (const ring of [0, 30, 60]) {
    const r = ((90 - ring) / 90) * radius;
    plot.append(svg("circle", { class: "range__ring", cx: mid, cy: mid, r }));
    if (ring) {
      const mark = svg("text", { class: "range__ring-label", x: mid + 3, y: mid - ((90 - ring) / 90) * radius + 10 });
      mark.textContent = `${ring}°`;
      plot.append(mark);
    }
  }
  for (const [label, azimuth] of [["N", 0], ["E", 90], ["S", 180], ["W", 270]]) {
    const [x, y] = place(azimuth, -4);
    const mark = svg("text", { class: "range__compass", x, y: y + 4, "text-anchor": "middle" });
    mark.textContent = label;
    plot.append(mark);
    plot.append(svg("line", { class: "range__spoke", x1: mid, y1: mid, x2: place(azimuth, 0)[0], y2: place(azimuth, 0)[1] }));
  }

  const points = pass.track.map((point) => place(point.azimuth, point.elevation));
  const arc = svg("path", { class: "range__arc", d: pathOf(points) });
  plot.append(arc);

  const [riseX, riseY] = points[0];
  const [setX, setY] = points[points.length - 1];
  const rise = svg("circle", { class: "range__edge", cx: riseX, cy: riseY, r: 3.4 });
  const set = svg("circle", { class: "range__edge", cx: setX, cy: setY, r: 3.4 });
  plot.append(rise);
  plot.append(set);
  const [peakX, peakY] = place(pass.peakAzimuth, pass.peakElevation);
  const top = svg("circle", { class: `range__peak is-${grade(pass.peakElevation)}`, cx: peakX, cy: peakY, r: 4.6 });
  plot.append(top);

  const cross = svg("g", { class: "range__cross" });
  cross.append(svg("line", { class: "range__cross-line", x1: 0, x2: size, y1: 0, y2: 0 }));
  cross.append(svg("line", { class: "range__cross-line", x1: 0, x2: 0, y1: 0, y2: size }));
  cross.append(svg("circle", { class: "range__cross-dot", cx: 0, cy: 0, r: 3 }));
  plot.append(cross);

  const aos = svg("text", { class: "range__edge-label", x: riseX, y: riseY - 8, "text-anchor": "middle" });
  aos.textContent = "AOS";
  plot.append(aos);
  const los = svg("text", { class: "range__edge-label", x: setX, y: setY - 8, "text-anchor": "middle" });
  los.textContent = "LOS";
  plot.append(los);

  const hold = el("div", "range__sky-hold");
  hold.append(plot);
  root.append(hold);
  const begin = intro ? () => sweep(plot, mid, size) : null;
  morph(plot, arc, { rise, set }, points);
  skyHover(hold, plot, { size, mid, radius, points, track: pass.track, band });

  const swing = Math.abs(dopplerHz(pass.closingKms, band.downHz)) + Math.abs(dopplerHz(pass.openingKms, band.downHz));
  const budget = station ? pathBudget(pass, band, station) : null;

  const facts = el("div", "range__facts");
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
  put("Spacecraft", pass.craftName);
  put("AOS", `${clock(pass.rise)} · ${compass(pass.riseAzimuth)} ${Math.round(pass.riseAzimuth)}°`);
  put("LOS", `${clock(pass.set)} · ${compass(pass.setAzimuth)} ${Math.round(pass.setAzimuth)}°`);
  put("Over the horizon", pass.continuous ? "the whole window" : spell((pass.set - pass.rise) / 1000));
  put("Peak elevation", `${pass.peakElevation.toFixed(1)}°`, grade(pass.peakElevation));
  put("Closest", `${Math.round(pass.minRangeKm).toLocaleString()} km`);
  put("At the horizon", `${Math.round(pass.maxRangeKm).toLocaleString()} km`);
  put("Range rate", `${pass.closingKms.toFixed(2)} to ${pass.openingKms.toFixed(2)} km/s`);
  put(`Doppler swing, ${band.name}`, hertz(swing));
  if (budget) {
    put("Free space loss", `${budget.lossDb.toFixed(1)} dB at closest`);
    put("Loss at the horizon", `+${budget.spreadDb.toFixed(1)} dB`);
    put(`Dish gain, ${station.dishM} m`, `${budget.dishDb.toFixed(1)} dBi`);
    put("Atmosphere", `${budget.airDb.toFixed(2)} dB`);
    put("Path, best case", `${budget.netDb.toFixed(1)} dB`);
  }
  root.append(facts);
  root.append(
    el(
      "p",
      "range__note",
      "Geometry is propagated from the published elements. The path figures cover the station dish, " +
        "the free space loss and a clear-air term only; what the spacecraft transmits is not in them.",
    ),
  );

  return begin;
}

export function nearestOnTrack(points, track, vx, vy) {
  let best = null;
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const dx = bx - ax;
    const dy = by - ay;
    const span = dx * dx + dy * dy;
    const t = span > 0 ? Math.max(0, Math.min(1, ((vx - ax) * dx + (vy - ay) * dy) / span)) : 0;
    const x = ax + t * dx;
    const y = ay + t * dy;
    const gap = Math.hypot(vx - x, vy - y);
    if (!best || gap < best.gap) {
      best = { gap, x, y, index: i - 1, t };
    }
  }
  if (!best) {
    return null;
  }
  const one = track[best.index];
  const two = track[Math.min(track.length - 1, best.index + 1)];
  const mix = (key) => one[key] + (two[key] - one[key]) * best.t;
  let azimuth = one.azimuth;
  const turn = ((two.azimuth - one.azimuth + 540) % 360) - 180;
  azimuth = (((one.azimuth + turn * best.t) % 360) + 360) % 360;
  return {
    x: best.x,
    y: best.y,
    gap: best.gap,
    at: mix("at"),
    azimuth,
    elevation: mix("elevation"),
    rangeKm: mix("rangeKm"),
    rangeRateKms: mix("rangeRateKms"),
  };
}

function skyHover(hold, plot, { size, mid, radius, points, track, band }) {
  if (points.length < 2) {
    return;
  }
  const cross = plot.querySelector(".range__cross");
  const [across, down, dot] = cross.children;
  const readout = el("div", "range__read");
  readout.hidden = true;
  hold.append(readout);

  let box = null;
  let frame = 0;
  let at = null;

  const forget = () => {
    box = null;
  };

  const hide = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    at = null;
    cross.classList.remove("is-lit");
    readout.hidden = true;
  };

  const paint = () => {
    frame = 0;
    if (!at || !box?.width || !box?.height) {
      return;
    }
    let vx = ((at.x - box.left) / box.width) * size;
    let vy = ((at.y - box.top) / box.height) * size;

    const reach = Math.hypot(vx - mid, vy - mid);
    if (reach > radius) {
      vx = mid + ((vx - mid) / reach) * radius;
      vy = mid + ((vy - mid) / reach) * radius;
    }
    const elevation = 90 - (Math.min(reach, radius) / radius) * 90;
    const azimuth = (((Math.atan2(vy - mid, vx - mid) * 180) / Math.PI + 90) % 360 + 360) % 360;

    across.setAttribute("y1", vy);
    across.setAttribute("y2", vy);
    down.setAttribute("x1", vx);
    down.setAttribute("x2", vx);
    cross.classList.add("is-lit");

    const found = nearestOnTrack(points, track, vx, vy);
    dot.setAttribute("cx", found ? found.x : vx);
    dot.setAttribute("cy", found ? found.y : vy);

    readout.replaceChildren(
      el(
        "span",
        "range__read-look",
        elevation > 89.5 ? "overhead · 90.0° up" : `${compass(azimuth)} ${Math.round(azimuth)}° · ${elevation.toFixed(1)}° up`,
      ),
    );
    if (found) {
      readout.append(
        el(
          "span",
          "range__read-track",
          `${clock(found.at)} · ${Math.round(found.rangeKm).toLocaleString()} km · ${hertz(dopplerHz(found.rangeRateKms, band.downHz))}`,
        ),
      );
    }
    readout.hidden = false;

    const left = (vx / size) * box.width;
    const top = (vy / size) * box.height;
    const flip = left > box.width - 150;
    readout.classList.toggle("is-flipped", flip);
    if (flip) {
      readout.style.left = "auto";
      readout.style.right = `${Math.max(0, box.width - left + 20)}px`;
    } else {
      readout.style.right = "auto";
      readout.style.left = `${left + 20}px`;
    }
    readout.style.top = `${Math.max(2, Math.min(top + 11, box.height - 44))}px`;
  };

  plot.addEventListener("pointerenter", () => {
    box = plot.getBoundingClientRect();
  });
  plot.addEventListener("pointermove", (event) => {
    box ??= plot.getBoundingClientRect();
    at = { x: event.clientX, y: event.clientY };
    if (!frame) {
      frame = requestAnimationFrame(paint);
    }
  });
  plot.addEventListener("pointerleave", hide);
  window.addEventListener("resize", forget, { passive: true });
  window.addEventListener("scroll", forget, { passive: true, capture: true });
}

export function renderPasses(root, { passes, selected, dropped, band, onPick }) {
  root.replaceChildren();
  const lost = new Set(dropped.map((pass) => pass.id));
  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", "Passes"));
  head.append(el("span", "panel__note", `${passes.length} in the window`));
  root.append(head);

  if (!passes.length) {
    root.append(el("p", "panel__empty", "Nothing rises over the chosen stations in this window."));
    return;
  }

  for (const pass of passes) {
    const row = el(
      "button",
      `range__row${pass.id === selected ? " is-picked" : ""}${lost.has(pass.id) ? " is-lost" : ""}`,
    );
    row.type = "button";
    row.append(el("span", `range__pip is-${grade(pass.peakElevation)}`));
    const text = el("span", "range__row-text");
    text.append(el("span", "range__row-craft", pass.craftName));
    text.append(
      el(
        "span",
        "range__row-note",
        pass.continuous
          ? `${pass.stationName} · in view the whole window`
          : `${pass.stationName} · ${clock(pass.rise)}–${clock(pass.set)} · ${spell((pass.set - pass.rise) / 1000)}`,
      ),
    );
    row.append(text);
    const right = el("span", "range__row-right");
    right.append(el("span", "range__row-elev", `${Math.round(pass.peakElevation)}°`));
    right.append(el("span", "range__row-doppler", hertz(Math.abs(dopplerHz(pass.closingKms, band.downHz)))));
    row.append(right);
    row.addEventListener("click", () => onPick(pass.id));
    root.append(row);
  }
}

export function heldValues(root) {
  const out = new Map();
  for (const row of root.querySelectorAll?.(".range__fact") ?? []) {
    const key = row.querySelector(".range__fact-key")?.textContent?.trim();
    const value = row.querySelector(".range__fact-value")?.textContent?.trim();
    if (key) {
      out.set(key, value);
    }
  }
  return out;
}

export function renderSummary(root, { passes, dropped, gaps, stations, from, until, band, onBand, bands, hours, onHours }) {
  const before = heldValues(root);
  root.replaceChildren();

  const controls = el("div", "range__controls");
  const group = (title, options, current, onPick) => {
    const wrap = el("div", "range__group");
    wrap.append(el("span", "range__group-title", title));
    const line = el("div", "range__segmented");
    for (const option of options) {
      const choice = el("button", `range__seg${option.id === current ? " is-on" : ""}`, option.label);
      choice.type = "button";
      choice.addEventListener("click", () => onPick(option.id));
      line.append(choice);
    }
    wrap.append(line);
    return wrap;
  };
  controls.append(
    group(
      "Window",
      [
        { id: 6, label: "6 h" },
        { id: 12, label: "12 h" },
        { id: 24, label: "24 h" },
        { id: 48, label: "48 h" },
      ],
      hours,
      onHours,
    ),
  );
  controls.append(group("Band", bands.map((one) => ({ id: one.id, label: one.name })), band.id, onBand));
  root.append(controls);

  const contact = contactSeconds(passes);
  const covered = coverageSeconds(passes);
  const longest = gaps.reduce((top, gap) => Math.max(top, gap.until - gap.from), 0);
  const window = Math.max(1, (until - from) / 1000);

  const facts = el("div", "range__facts range__facts--wide");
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
  facts.style.setProperty("--facts", "4");
  const swing = passes.reduce(
    (most, pass) =>
      Math.max(most, Math.abs(dopplerHz(pass.closingKms, band.downHz)), Math.abs(dopplerHz(pass.openingKms, band.downHz))),
    0,
  );

  put("Stations", String(stations.length));
  put("Passes", String(passes.length));
  put("Antenna hours", spell(contact));
  put("Coverage", passes.length ? `${((covered / window) * 100).toFixed(1)}%` : "—");
  put("Longest blackout", longest ? spell(longest / 1000) : "none");
  put("Dish clashes", dropped.length ? `${dropped.length} dropped` : "none", dropped.length ? "low" : "");
  put("Downlink", `${(band.downHz / 1e9).toFixed(3)} GHz`);
  put("Widest Doppler", swing ? hertz(swing) : "—");
  root.append(facts);
}
