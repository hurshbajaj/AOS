import { Sky } from "../profile/sky.js";
import { closeAperture, openAperture, originOf } from "../aperture.js";
import { ambient, markHandoff } from "../ambient.js";
import { catalogueGroup } from "../orbital/catalogue.js";
import { contactSeconds, gapsIn, schedule } from "./geometry.js";
import { BANDS, CIRCULARS, STATIONS, bandOf, checkStation, fetchSites, loadPicks, loadStations, pushPicks, pushSites, savePicks, saveStations } from "./stations.js";
import { ink, inkNumbers, renderCraft, renderPasses, renderSky, renderStations, renderSummary, renderTimeline, svg } from "./view.js";
import { renderGaps, renderRibbon, renderShare, renderWindow } from "./coverage.js";
import { contributionOf, depthOf, fragileSeconds, gapStats } from "../coverage/network.js";

const $ = (selector) => document.querySelector(selector);

const where = {
  sky: $("[data-sky]"),
  stations: $("[data-stations]"),
  craft: $("[data-craft]"),
  summary: $("[data-summary]"),
  timeline: $("[data-timeline]"),
  list: $("[data-list]"),
  detail: $("[data-detail]"),
  ribbon: $("[data-ribbon]"),
  gaps: $("[data-gaps]"),
  share: $("[data-share]"),
  flip: $("[data-flip]"),
  status: $("[data-status]"),
  back: $("[data-back]"),
  loader: $("[data-loader]"),
  loaderFill: $("[data-loader-fill]"),
  loaderStatus: $("[data-loader-status]"),
};

const SLOTS = 720;

function opening(fraction, text) {
  if (!where.loader) {
    return;
  }
  const pct = Math.max(0, Math.min(1, fraction));
  where.loaderFill.style.transform = `scaleX(${pct})`;
  where.loader.setAttribute("aria-valuenow", String(Math.round(pct * 100)));
  if (text) {
    where.loaderStatus.textContent = text;
  }
}

const waiting = [];
let clear = false;

function afterOpening(run) {
  if (clear) {
    run();
    return;
  }
  waiting.push(run);
}

function opened() {
  if (clear) {
    return;
  }
  clear = true;
  const loader = where.loader;
  const go = () => {
    while (waiting.length) {
      waiting.shift()();
    }
  };
  if (!loader) {
    go();
    return;
  }
  loader.classList.add("is-done");
  let fired = false;
  const settle = () => setTimeout(go, 320);
  loader.addEventListener(
    "transitionend",
    (event) => {
      if (event.propertyName !== "opacity" || fired) {
        return;
      }
      fired = true;
      settle();
    },
    { once: false },
  );
  setTimeout(() => {
    if (!fired) {
      fired = true;
      settle();
    }
  }, 1100);
}

function stalled(text) {
  where.loader?.classList.add("is-failed");
  if (where.loaderStatus) {
    where.loaderStatus.textContent = text;
  }
}

new Sky(where.sky).start();
ambient();

where.stations.addEventListener(
  "scroll",
  () => {
    if (
      where.stations.scrollTop + where.stations.clientHeight > where.stations.scrollHeight - 160 &&
      state.siteResults.length > state.siteShown
    ) {
      state.siteShown += PAGE;
      draw();
    }
  },
  { passive: true },
);

where.craft.addEventListener(
  "scroll",
  () => {
    if (where.craft.scrollTop + where.craft.clientHeight > where.craft.scrollHeight - 160 && state.results.length > state.shown) {
      more();
    }
  },
  { passive: true },
);

const arrived = sessionStorage.getItem("passes:enter");
if (arrived !== null) {
  sessionStorage.removeItem("passes:enter");
  let origin = null;
  try {
    origin = JSON.parse(arrived);
  } catch {
    origin = null;
  }
  openAperture(origin);
}

where.back.addEventListener("click", async (event) => {
  const origin = originOf(event.currentTarget);
  sessionStorage.setItem("aos:return", "deck");
  sessionStorage.setItem("aos:from", "passes");
  markHandoff();
  await closeAperture(origin);
  location.href = "/";
});

const PAGE = 60;

const OPEN_SITES = ["METSAHOVI", "EFFELSBERG", "FORTALEZA", "HARTRAO"];

const state = {
  view: "passes",
  sites: [...STATIONS, ...loadStations()],
  account: false,
  adding: false,
  draft: {},
  siteErrors: {},
  query: "",
  results: [],
  siteQuery: "",
  siteResults: [],
  siteShown: PAGE,
  pool: [],
  poolState: "loading",
  shown: PAGE,
  stations: new Set(),
  craft: new Set(),
  focus: null,
  hours: 24,
  band: bandOf("s"),
  passes: [],
  dropped: [],
  from: Date.now(),
  until: Date.now(),
  selected: null,
  running: false,
  queued: false,
  drawn: false,
  ready: false,
};

function showView() {
  document.body.dataset.view = state.view;
}

const field = [];

for (let row = -2; row <= 2; row += 1) {
  for (let col = -2; col <= 2; col += 1) {
    if (Math.hypot(col, row) < 2.3) {
      const node = svg("circle", { cx: 11 + col * 4.4, cy: 11 + row * 4.4, r: 1.35 });
      field.push({ col, row, node });
      where.flip.querySelector("[data-field]").append(node);
    }
  }
}

const ARCS = [
  [[0, -1], [1, -1], [-1, 0], [2, 0], [-2, 1]],
  [[-1, -1], [0, -1], [-2, 0], [1, 0], [2, 1]],
  [[0, -1], [1, -1], [-2, 0], [-1, 0], [2, 0]],
  [[0, -1], [1, -1], [2, -1], [-2, 0], [-1, 0], [0, 0], [-2, 1]],
  [[-2, -1], [-1, -1], [0, 0], [1, 1], [2, 1]],
  [[1, -1], [2, -1], [-1, 0], [0, 0], [1, 0], [-2, 1], [-1, 1]],
  [[-1, -1], [0, -1], [-2, 0], [0, 0], [1, 0], [2, 1]],
  [[2, -1], [-1, 0], [0, 0], [1, 0], [-2, 1]],
  [[0, -1], [1, -1], [2, -1], [-1, 0], [0, 0], [-2, 1]],
];
let arc = null;

function newTrack() {
  const others = ARCS.filter((one) => one !== arc);
  arc = others[Math.floor(Math.random() * others.length)];
  for (const { col, row, node } of field) {
    const off = Math.min(...arc.map(([x, y]) => Math.hypot(x - col, y - row)));
    node.classList.toggle("is-track", off === 0);
    node.style.setProperty("--off", off.toFixed(2));
  }
}

function markView() {
  const other = state.view === "passes" ? "Coverage" : "Passes";
  if (state.view === "passes") {
    newTrack();
  }
  where.flip.dataset.at = state.view;
  where.flip.setAttribute("aria-label", `Show ${other.toLowerCase()}`);
  ink(where.flip.querySelector("[data-flip-word]"), other);
}

markView();
where.flip.addEventListener("click", () => setView(state.view === "passes" ? "coverage" : "passes"));

function setView(view) {
  if (view === state.view) {
    return;
  }
  state.view = view;
  markView();
  turn();
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const EASE = "cubic-bezier(0.22, 0.61, 0.36, 1)";
let turning = 0;
let leaving = [];

const panelsOf = (view) => [...document.querySelectorAll(`.range__swap[data-swap="${view}"] > .panel`)];

async function turn() {
  turning += 1;
  const mine = turning;
  const shown = document.body.dataset.view;
  if (!calm.matches) {
    const fading = [...panelsOf(shown).map((panel) => panel.firstElementChild), where.summary.querySelector(".range__facts")];
    leaving.push(
      ...fading.filter(Boolean).map((node) => node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: "ease-out", fill: "forwards" })),
    );
    await new Promise((done) => setTimeout(done, 130));
    if (mine !== turning) {
      return;
    }
  }

  const summary = where.summary.parentElement;
  const was = [summary, ...panelsOf(shown)].map((panel) => panel.offsetHeight);
  leaving.forEach((one) => one.cancel());
  leaving = [];
  showView();
  if (state.ready) {
    told();
  }
  state.drawn = state.drawn && state.view !== "passes";
  draw(paintView);
  if (calm.matches) {
    return;
  }

  const panels = [summary, ...panelsOf(state.view)];
  panels.slice(0, 2).forEach((panel, at) => {
    const to = panel.offsetHeight;
    if (was[at] && Math.abs(was[at] - to) > 1) {
      panel.animate([{ height: `${was[at]}px` }, { height: `${to}px` }], { duration: 340, easing: EASE });
    }
  });
  for (const panel of panels) {
    inkNumbers(panel);
  }
  for (const panel of panels.slice(1)) {
    [...panel.firstElementChild.children].filter((node) => !node.classList.contains("range__sky-hold")).slice(0, 16).forEach((node, at) => {
      node.animate(
        [{ opacity: 0, transform: "translateX(-8px)" }, { opacity: 1, transform: "none" }],
        { duration: 300, delay: at * 18, easing: EASE, fill: "backwards" },
      );
    });
  }
}

showView();

document.body.classList.add("is-arriving");
const settle = () => document.body.classList.remove("is-arriving");
let settled = setTimeout(settle, 25_000);

let worker = null;

const sky = { open: false, begin: null };
afterOpening(() =>
  setTimeout(() => {
    sky.open = true;
    sky.begin?.();
  }, 260),
);

function say(text, tone = "") {
  where.status.textContent = text;
  where.status.dataset.tone = tone;
}

function tally(text, tone) {
  if (where.status.textContent !== text) {
    ink(where.status, text);
  }
  where.status.dataset.tone = tone;
}

function counts() {
  const out = new Map();
  for (const pass of state.passes) {
    out.set(pass.station, (out.get(pass.station) ?? 0) + 1);
  }
  return out;
}

const siteOf = (id) => state.sites.find((station) => station.id === id) ?? null;

function keepSites() {
  saveStations(state.sites);
  if (state.account) {
    pushSites(state.sites).then((ok) => {
      if (!ok) {
        say("Your sites are on this device, but the account would not take them.", "warn");
      }
    });
  }
}

let picking = 0;

function keepPicks() {
  const picks = { stations: [...state.stations], craft: [...state.craft], focus: state.focus, hours: state.hours, band: state.band.id };
  savePicks(picks);
  if (!state.account) {
    return;
  }
  clearTimeout(picking);
  picking = setTimeout(() => pushPicks(picks), 500);
}

function takePicks(picks) {
  if (!picks) {
    return;
  }
  const sites = new Set(state.sites.map((one) => one.id));
  const craft = new Set(state.pool.map((one) => one.id));
  state.stations = new Set(picks.stations.filter((id) => sites.has(id)));
  state.craft = new Set(picks.craft.filter((id) => craft.has(id)).slice(0, 10));
  state.focus = state.craft.has(picks.focus) ? picks.focus : null;
  state.hours = [6, 12, 24, 48].includes(picks.hours) ? picks.hours : state.hours;
  state.band = bandOf(picks.band) ?? state.band;
}

function matchSites() {
  const needle = state.siteQuery.trim().toLowerCase();
  const picked = state.sites.filter((one) => state.stations.has(one.id)).map((one) => ({ ...one, picked: true }));
  const rest = state.sites.filter((one) => !state.stations.has(one.id));
  if (!needle) {
    state.siteResults = [...picked, ...rest.filter((one) => one.own), ...rest.filter((one) => !one.own)];
    return;
  }
  const hits = [];
  for (const one of rest) {
    const name = one.name.toLowerCase();
    const place = String(one.place ?? "").toLowerCase();
    const at = name.indexOf(needle);
    if (at >= 0) {
      hits.push({ one, rank: at === 0 ? 0 : 1 });
    } else if (place.includes(needle)) {
      hits.push({ one, rank: 2 });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.one.name.localeCompare(b.one.name));
  state.siteResults = [...picked, ...hits.map((hit) => hit.one)];
}

function addSite(fields) {
  const checked = checkStation(fields);
  state.draft = fields;
  state.siteErrors = checked.errors;
  if (!checked.ok) {
    draw();
    return;
  }
  if (state.sites.some((one) => one.id === checked.station.id)) {
    state.siteErrors = { name: "There is already a site at that name and place." };
    draw();
    return;
  }
  state.sites = [...state.sites, checked.station];
  state.stations.add(checked.station.id);
  matchSites();
  keepSites();
  keepPicks();
  state.adding = false;
  state.draft = {};
  state.siteErrors = {};
  draw();
  run();
}

function dropSite(id) {
  state.sites = state.sites.filter((one) => one.id !== id);
  state.stations.delete(id);
  matchSites();
  keepSites();
  keepPicks();
  draw();
  run();
}

function toggleCraft(id) {
  if (state.craft.has(id)) {
    state.craft.delete(id);
    if (state.focus === id) {
      state.focus = [...state.craft][0] ?? null;
    }
  } else if (state.craft.size < 10) {
    state.craft.add(id);
    state.focus = id;
  } else {
    say("Ten spacecraft is as many as one window will take.", "warn");
    return;
  }
  match();
  keepPicks();
  draw();
  run();
}

function chosenCraft() {
  return state.pool.filter((one) => state.craft.has(one.id));
}

function focused() {
  const picked = chosenCraft();
  return picked.find((one) => one.id === state.focus) ?? picked[0] ?? null;
}

function draw(part = paint) {
  try {
    part();
  } catch (error) {
    say(`The panel could not be drawn: ${String(error?.message ?? error)}`, "bad");
  }
}

function keepCaret(root, redraw) {
  const typing = root.querySelector(".range__find-input:focus");
  const caret = typing && [typing.selectionStart, typing.selectionEnd];
  redraw();
  if (caret) {
    const box = root.querySelector(".range__find-input");
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(...caret);
  }
}

function paint() {
  const atSites = where.stations.scrollTop;
  keepCaret(where.stations, () => renderStations(where.stations, {
    stations: state.siteResults,
    chosen: state.stations,
    counts: counts(),
    query: state.siteQuery,
    shown: state.siteShown,
    total: state.sites.length,
    circulars: CIRCULARS,
    account: state.account,
    adding: state.adding,
    draft: state.draft,
    errors: state.siteErrors,
    onOpenForm: (open) => {
      state.adding = open;
      state.siteErrors = {};
      draw();
    },
    onAdd: addSite,
    onDrop: dropSite,
    onSearch: (value) => {
      state.siteQuery = value;
      state.siteShown = PAGE;
      matchSites();
      draw();
    },
    onMore: () => {
      state.siteShown += PAGE;
      draw();
    },
    onToggle: (id) => {
      if (state.stations.has(id)) {
        state.stations.delete(id);
      } else {
        state.stations.add(id);
      }
      matchSites();
      keepPicks();
      draw();
      run();
    },
  }));
  where.stations.scrollTop = atSites;

  const held = where.craft.scrollTop;
  keepCaret(where.craft, () => renderCraft(where.craft, {
    craft: state.results,
    chosen: state.craft,
    query: state.query,
    state: state.poolState,
    shown: state.shown,
    total: state.pool.length,
    onToggle: toggleCraft,
    onSearch: search,
    onMore: more,
  }));
  where.craft.scrollTop = held;

  paintView();
}

function paintView() {
  const chosen = state.sites.filter((station) => state.stations.has(station.id));
  if (state.view === "coverage") {
    paintCoverage(chosen);
    return;
  }
  paintPasses(chosen);
}

function paintPasses(chosen) {
  renderSummary(where.summary, {
    passes: state.passes,
    dropped: state.dropped,
    gaps: gapsIn(state.passes, state.from, state.until),
    stations: chosen,
    from: state.from,
    until: state.until,
    band: state.band,
    bands: BANDS,
    hours: state.hours,
    onBand: (id) => {
      state.band = bandOf(id);
      keepPicks();
      draw(paintView);
    },
    onHours: (hours) => {
      state.hours = hours;
      keepPicks();
      draw(paintView);
      run();
    },
  });

  renderTimeline(where.timeline, {
    passes: state.passes,
    stations: chosen,
    from: state.from,
    until: state.until,
    selected: state.selected,
    dropped: state.dropped,
    onPick: pick,
  });

  renderPasses(where.list, {
    passes: state.passes,
    selected: state.selected,
    dropped: state.dropped,
    band: state.band,
    onPick: pick,
  });

  const pass = state.passes.find((one) => one.id === state.selected) ?? null;
  const intro = Boolean(pass) && state.ready && !state.drawn;
  if (intro) {
    clearTimeout(settled);
    settled = setTimeout(settle, 1500);
  }
  const begin = renderSky(where.detail, { pass, station: pass ? siteOf(pass.station) : null, band: state.band, intro });
  sky.begin = begin && (() => {
    state.drawn = true;
    begin();
  });
  if (sky.open) {
    sky.begin?.();
  }
}

function paintCoverage(chosen) {
  const one = focused();
  const mine = one ? state.passes.filter((pass) => pass.craft === one.id) : [];
  const gaps = one ? gapsIn(mine, state.from, state.until) : [];
  const window = Math.max(0, state.until - state.from);
  const stats = gapStats(gaps, window);
  const depth = one ? depthOf(mine, state.from, state.until, SLOTS) : new Uint16Array(SLOTS);

  renderWindow(where.summary, {
    stats,
    antennaS: contactSeconds(mine),
    fragileS: fragileSeconds(depth, state.from, state.until),
    craft: state.craft.size,
    stations: chosen.length,
    hours: state.hours,
    ready: state.ready && Boolean(one) && chosen.length > 0,
    onHours: (hours) => {
      state.hours = hours;
      keepPicks();
      draw(paintView);
      run();
    },
  });

  renderRibbon(where.ribbon, {
    craft: one,
    passes: state.passes,
    from: state.from,
    until: state.until,
  });

  renderGaps(where.gaps, {
    gaps,
    craftName: one?.name ?? "",
    ready: state.ready && Boolean(one) && chosen.length > 0,
  });

  renderShare(where.share, {
    rows: contributionOf(mine, [...state.stations]),
    sites: state.sites,
    windowS: window / 1000,
    ready: state.ready && chosen.length > 0,
  });
}

function shape(set) {
  const noradId = set.one.slice(2, 7).trim();
  return {
    id: `cat-${noradId}`,
    noradId,
    name: set.name,
    tle: [set.one, set.two],
    inclination: Number(set.two.slice(8, 16)),
    period: 86400 / Number(set.two.slice(52, 63)),
  };
}

function match() {
  const needle = state.query.trim().toLowerCase();
  const picked = state.pool.filter((one) => state.craft.has(one.id)).map((one) => ({ ...one, picked: true }));
  if (!needle) {
    state.results = [...picked, ...state.pool.filter((one) => !state.craft.has(one.id))];
    return;
  }
  const hits = [];
  for (const one of state.pool) {
    if (state.craft.has(one.id)) {
      continue;
    }
    const name = one.name.toLowerCase();
    const at = name.indexOf(needle);
    if (at >= 0) {
      hits.push({ one, rank: at === 0 ? 0 : 1 });
    } else if (one.noradId.startsWith(needle)) {
      hits.push({ one, rank: 2 });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.one.name.length - b.one.name.length || a.one.name.localeCompare(b.one.name));
  state.results = [...picked, ...hits.map((hit) => hit.one)];
}

function search(value) {
  state.query = value;
  state.shown = PAGE;
  match();
  draw();
}

function more() {
  state.shown += PAGE;
  draw();
}

function spread(pass) {
  const elevations = pass.track.map((point) => point.elevation);
  const turn = pass.track.reduce((most, point) => {
    const gap = Math.abs(((point.azimuth - pass.track[0].azimuth + 540) % 360) - 180);
    return Math.max(most, gap);
  }, 0);
  return Math.max(...elevations) - Math.min(...elevations) + turn;
}

function worthSeeing(passes) {
  const moving = passes.filter((pass) => !pass.continuous && pass.track?.length > 1 && spread(pass) > 12);
  const best = (moving.length ? moving : passes).reduce(
    (top, pass) => (!top || pass.peakElevation > top.peakElevation ? pass : top),
    null,
  );
  return best?.id ?? null;
}

function pick(id) {
  state.selected = state.selected === id ? null : id;
  draw();
}

function told() {
  if (state.view === "coverage") {
    const one = focused();
    const mine = one ? state.passes.filter((pass) => pass.craft === one.id) : [];
    const reach = gapStats(gapsIn(mine, state.from, state.until), state.until - state.from).reach;
    tally(`${(reach * 100).toFixed(1)}% Covr.`, reach >= 0.5 ? "good" : "warn");
    return;
  }
  tally(`${state.passes.length} Passes`, "good");
}

function run(attempt = 1) {
  if (state.running) {
    state.queued = true;
    return;
  }
  const stations = state.sites.filter((station) => state.stations.has(station.id));
  const craft = chosenCraft();
  if (!stations.length || !craft.length) {
    state.passes = [];
    state.dropped = [];
    state.ready = false;
    say(stations.length ? "Pick a spacecraft." : "Pick a station.");
    opened();
    draw();
    return;
  }

  state.running = true;
  say(`Propagating ${craft.length} spacecraft over ${stations.length} stations…`);

  worker?.terminate();
  worker = new Worker(new URL("./passes.worker.js", import.meta.url), { type: "module" });
  const from = Date.now();
  const mine = worker;

  const give = (text) => {
    if (worker !== mine) {
      return;
    }
    clearTimeout(watchdog);
    state.running = false;
    worker.terminate();
    worker = null;
    if (text) {
      say(text, "bad");
    }
    opened();
  };

  const watchdog = setTimeout(() => {
    if (worker !== mine) {
      return;
    }
    if (attempt < 2) {
      give("");
      run(attempt + 1);
      return;
    }
    give("The propagation stopped answering twice. Change the window to try it again.");
  }, 20_000);

  worker.addEventListener("error", (event) => {
    event.preventDefault();
    if (attempt < 2) {
      give("");
      run(attempt + 1);
      return;
    }
    give(event.message || "The propagation could not start.");
  });
  worker.addEventListener("messageerror", () => give("The propagation sent back something unreadable."));

  worker.addEventListener("message", (event) => {
    const data = event.data ?? {};
    if (worker !== mine) {
      return;
    }
    if (data.stage === "progress") {
      say(`Propagating… ${data.done} of ${data.total}`);
      opening(0.9 + (0.09 * data.done) / Math.max(1, data.total));
      return;
    }
    clearTimeout(watchdog);
    state.running = false;
    worker.terminate();
    worker = null;

    try {
      if (data.error) {
        say(data.error, "bad");
        opened();
        return;
      }
      state.passes = data.passes ?? [];
      state.from = data.from;
      state.until = data.until;
      state.dropped = schedule(state.passes, { turnaroundS: 120 }).dropped;
      if (!state.passes.some((pass) => pass.id === state.selected)) {
        state.selected = worthSeeing(state.passes);
      }
      if (!state.craft.has(state.focus)) {
        state.focus = chosenCraft()[0]?.id ?? null;
      }
      state.ready = true;
      told();
      opening(1, "Ready");
      opened();
    } catch (error) {
      say(`The passes came back unreadable: ${String(error?.message ?? error)}`, "bad");
      opened();
    }

    draw();
    if (state.queued) {
      state.queued = false;
      run();
    }
  });

  worker.postMessage({
    craft: craft.map((one) => ({ id: one.id, name: one.name, tle: one.tle })),
    stations: stations.map((station) => ({
      id: station.id,
      name: station.name,
      lat: station.lat,
      lon: station.lon,
      altKm: station.altKm,
      mask: station.mask,
    })),
    fromMs: from,
    hours: state.hours,
    stepS: state.hours > 24 ? 40 : 30,
    minPeakDeg: 5,
  });
}

const OPENERS = ["25544", "48274", "20580"];

async function start() {
  opening(0.08, "Reading your ground segment");
  draw();

  const filed = await fetchSites();
  if (filed) {
    state.account = true;
    const held = new Map(state.sites.filter((one) => one.own).map((one) => [one.id, one]));
    for (const one of filed.sites) {
      held.set(one.id, one);
    }
    state.sites = [...STATIONS, ...held.values()];
    if (held.size > filed.sites.length) {
      keepSites();
    } else {
      saveStations(state.sites);
    }
  }

  opening(0.22, "Reading the catalogue");
  try {
    const sets = await catalogueGroup("active");
    opening(0.6, `Reading ${sets.length.toLocaleString()} tracked objects`);
    state.pool = sets.map(shape).filter((one) => Number.isFinite(one.period) && one.period > 0);
    state.pool.sort((a, b) => a.name.localeCompare(b.name));
    state.poolState = "ready";
  } catch {
    state.poolState = "failed";
    stalled("The catalogue could not be reached. Reload to try it again.");
    say("The catalogue could not be reached.", "bad");
    draw();
    return;
  }
  opening(0.78, "Sorting the catalogue");
  takePicks(filed?.picks ?? loadPicks());

  if (!state.stations.size) {
    for (const wanted of OPEN_SITES) {
      if (state.stations.size >= 4) {
        break;
      }
      const site = state.sites.find((one) => one.name.toUpperCase().startsWith(wanted));
      if (site) {
        state.stations.add(site.id);
      }
    }
  }
  if (!state.stations.size) {
    for (const site of state.sites.slice(0, 4)) {
      state.stations.add(site.id);
    }
  }

  if (!state.craft.size) {
    for (const norad of OPENERS) {
      const one = state.pool.find((entry) => entry.noradId === norad);
      if (one) {
        state.craft.add(one.id);
      }
    }
  }
  if (!state.craft.size) {
    for (const one of state.pool.slice(0, 3)) {
      state.craft.add(one.id);
    }
  }
  state.focus ??= [...state.craft][0] ?? null;

  match();
  matchSites();
  opening(0.9, "Propagating the first window");
  draw();
  run();
}

start();
