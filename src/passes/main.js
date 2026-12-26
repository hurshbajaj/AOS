import { Sky } from "../profile/sky.js";
import { closeAperture, openAperture, originOf } from "../aperture.js";
import { ambient, markHandoff } from "../ambient.js";
import { catalogueGroup } from "../orbital/catalogue.js";
import { gapsIn, schedule } from "./geometry.js";
import { BANDS, CIRCULARS, STATIONS, bandOf, checkStation, fetchSites, loadPicks, loadStations, pushPicks, pushSites, savePicks, saveStations } from "./stations.js";
import { renderCraft, renderPasses, renderSky, renderStations, renderSummary, renderTimeline } from "./view.js";

const $ = (selector) => document.querySelector(selector);

const where = {
  sky: $("[data-sky]"),
  stations: $("[data-stations]"),
  craft: $("[data-craft]"),
  summary: $("[data-summary]"),
  timeline: $("[data-timeline]"),
  list: $("[data-list]"),
  detail: $("[data-detail]"),
  status: $("[data-status]"),
  back: $("[data-back]"),
  loader: $("[data-loader]"),
  loaderFill: $("[data-loader-fill]"),
  loaderStatus: $("[data-loader-status]"),
};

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

document.body.classList.add("is-arriving");
const settle = () => document.body.classList.remove("is-arriving");
let settled = setTimeout(settle, 25_000);

let worker = null;

function say(text, tone = "") {
  where.status.textContent = text;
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

function draw() {
  try {
    paint();
  } catch (error) {
    say(`The panel could not be drawn: ${String(error?.message ?? error)}`, "bad");
  }
}

function paint() {
  const chosen = state.sites.filter((station) => state.stations.has(station.id));
  const atSites = where.stations.scrollTop;
  renderStations(where.stations, {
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
  });
  where.stations.scrollTop = atSites;

  const held = where.craft.scrollTop;
  renderCraft(where.craft, {
    craft: state.results,
    chosen: state.craft,
    query: state.query,
    state: state.poolState,
    shown: state.shown,
    total: state.pool.length,
    onToggle: toggleCraft,
    onSearch: search,
    onMore: more,
  });
  where.craft.scrollTop = held;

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
      draw();
    },
    onHours: (hours) => {
      state.hours = hours;
      keepPicks();
      draw();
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
    state.drawn = true;
    clearTimeout(settled);
    settled = setTimeout(settle, 1500);
  }
  const begin = renderSky(where.detail, { pass, station: pass ? siteOf(pass.station) : null, band: state.band, intro });
  if (begin) {
    afterOpening(begin);
  }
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

function run(attempt = 1) {
  if (state.running) {
    state.queued = true;
    return;
  }
  const stations = state.sites.filter((station) => state.stations.has(station.id));
  const craft = state.pool.filter((one) => state.craft.has(one.id));
  if (!stations.length || !craft.length) {
    state.passes = [];
    state.dropped = [];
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
      say(`${state.passes.length} passes in ${state.hours} hours.`, "good");
      opening(1, "Ready");
      opened();
      state.ready = true;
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
