import { Sky } from "../profile/sky.js";
import { originOf } from "../aperture.js";
import { closeSlit } from "../slit.js";
import { ambient, markHandoff } from "../ambient.js";
import { ROUTES } from "../routes.js";
import { ACT_ABOVE, burnForDrift, collisionProbability } from "../orbital/avoidance.js";
import { driftShare, runSeconds } from "./frame.js";
import { othersAfter, paneOf, planNudge, ringsFor } from "./plan.js";
import { renderCold, renderField, renderPlay, renderSay, renderWhen } from "./view.js";

const $ = (selector) => document.querySelector(selector);

const where = {
  sky: $("[data-sky]"),
  work: $("[data-work]"),
  field: $("[data-field]"),
  say: $("[data-say]"),
  when: $("[data-when]"),
  side: $("[data-side]"),
  globe: $("[data-globe]"),
  play: $("[data-play]"),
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
  loader.addEventListener("transitionend", (event) => {
    if (event.propertyName !== "opacity" || fired) {
      return;
    }
    fired = true;
    settle();
  });
  setTimeout(() => {
    if (!fired) {
      fired = true;
      settle();
    }
  }, 1100);
}

new Sky(where.sky).start();
ambient();

document.body.classList.add("is-waiting");

afterOpening(() => {
  document.body.classList.remove("is-waiting");
  document.body.classList.add("is-arriving");
  setTimeout(() => document.body.classList.remove("is-arriving"), 1600);
});

async function toConsole(node) {
  const y = field?.course ?? originOf(node)?.y ?? innerHeight / 2;
  sessionStorage.setItem("orbital:slit", String(Math.round(y)));
  sessionStorage.setItem("screen:resume", "1");
  markHandoff();
  await closeSlit({ x: originOf(node)?.x, y });
  window.location.href = ROUTES.orbital;
}

where.back.lastChild.textContent = " Console";
where.back.setAttribute("aria-label", "Back to the console");
where.back.addEventListener("click", (event) => toConsole(event.currentTarget));

function defaultTarget(pc) {
  const value = pc ?? 0;
  if (value >= ACT_ABOVE) {
    return ACT_ABOVE;
  }
  const order = value > 0 ? Math.floor(Math.log10(value)) - 1 : -9;
  return 10 ** Math.max(-9, Math.min(-4, order));
}

function held() {
  const raw = sessionStorage.getItem("nudge:encounter");
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.row?.missVec || !parsed.row.alongUnit) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const hand = held();

const state = {
  row: hand?.row ?? null,
  craftName: hand?.craftName ?? hand?.row?.mineName ?? null,
  budgetMs: Number.isFinite(hand?.budgetMs) ? hand.budgetMs : null,
  threshold: Number.isFinite(hand?.threshold) ? hand.threshold : defaultTarget(hand?.row?.pc),
  plan: null,
  rings: [],
  lead: null,
  atMs: hand ? new Date(hand.row.at).getTime() : 0,
  others: (hand?.others ?? []).map((one) => ({
    ...one,
    key: `${one.other}|${one.at}`,
    atMs: new Date(one.at).getTime(),
    beforeKm: one.km,
    before: one.pc ?? 0,
  })),
};

function solve() {
  const { missVec, alongUnit, sigmaAlongKm, sigmaCrossKm } = state.row;
  const before = collisionProbability(Math.hypot(missVec.x, missVec.y, missVec.z), sigmaAlongKm, sigmaCrossKm);
  state.rings = ringsFor({ sigmaAlongKm, sigmaCrossKm, before });
  if (state.rings.length && !state.rings.some((ring) => ring.threshold === state.threshold)) {
    state.threshold = state.rings[0].threshold;
  }
  state.plan = planNudge({
    missVec,
    alongUnit,
    sigmaAlongKm,
    sigmaCrossKm,
    leadSeconds: state.wholeLead,
    threshold: state.threshold,
    budgetMs: state.budgetMs,
  });
  state.lead ??= state.plan.leadSeconds;
}

let field = null;
let words = null;
let when = null;
let play = null;
let orbits = null;

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const REST_MS = 1900;

const show = { ms: 0, playing: !calm, held: false, rest: 0, last: 0, rate: 1, from: Infinity, want: null };

const burnMs = () => state.atMs - state.lead * 1000;

function draw() {
  const { row, plan, rings, budgetMs, atMs } = state;
  words = renderSay(where.say, { row });
  field = renderField(where.field, {
    row,
    plan,
    rings,
    pane: paneOf({ ...row, way: plan.way }),
    sigma: { along: row.sigmaAlongKm, cross: row.sigmaCrossKm },
    limit: where.side.offsetLeft - 44,
    settled: calm || clear,
    onTarget: aim,
  });
  when = renderWhen(where.when, { row, plan, rings, budgetMs, atMs, others: state.others, lead: state.lead, onLead: hold, onHold: grip });
  settle(false);
}

function settle(moving) {
  const { plan, lead, budgetMs, atMs } = state;
  const others = plan.solved
    ? othersAfter({ others: state.others, burnAtMs: burnMs(), dvMs: burnForDrift(plan.driftM, lead), way: plan.way })
    : state.others;
  words.at({ plan, lead, budgetMs, atMs, others, moving });
  when.at(lead);
  when.others(others);
  field.timing({ burnMs: burnMs(), atMs, driftKm: plan.solved ? plan.driftM / 1000 : 0 });
  orbits?.burn(burnMs());
}

function aim(threshold) {
  if (threshold === state.threshold) {
    return;
  }
  state.threshold = threshold;
  solve();
  field.aim(state.plan);
  when.aim(state.plan);
  settle(false);
}

function hold(lead) {
  show.want = lead;
  show.rest = 0;
}

function follow(dt) {
  const gap = show.want - state.lead;
  const there = calm || Math.abs(gap) < state.wholeLead * 0.0004;
  state.lead = there ? show.want : state.lead + gap * (1 - Math.exp(-dt / 95));
  show.ms = burnMs();
  if (there) {
    show.want = null;
  }
  settle(!there || show.held);
}

function grip(held) {
  show.held = held;
  if (!held && show.want === null) {
    settle(false);
  }
}

function toggle() {
  show.playing = !show.playing;
  play.set(show.playing);
}

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(64, now - (show.last || now));
  show.last = now;
  if (show.want !== null) {
    follow(dt);
  } else if (show.playing && !show.held && now >= show.from) {
    if (show.rest > 0) {
      show.rest -= dt;
      if (show.rest <= 0) {
        show.ms = state.atMs - state.wholeLead * 1000;
      }
    } else {
      const from = show.ms;
      show.ms = Math.min(state.atMs, show.ms + dt * show.rate);
      if (from < burnMs() && show.ms >= burnMs()) {
        field.fire();
      }
      if (show.ms >= state.atMs) {
        show.rest = REST_MS;
        field.pass();
      }
    }
  }
  field.fly(driftShare({ clockMs: show.ms, burnMs: burnMs(), atMs: state.atMs }));
  when.clock(show.ms);
  play?.clock(show.ms, state.atMs);
  orbits?.at(show.ms);
  orbits?.frame();
}

async function lift() {
  if (!hand.mineTle || !state.row.otherTle) {
    return;
  }
  try {
    const { Orbits } = await import("./orbit.js");
    orbits = new Orbits(where.globe, { mineTle: hand.mineTle, otherTle: state.row.otherTle, atMs: state.atMs });
    orbits.burn(burnMs());
    show.rate = (state.wholeLead * 1000) / (runSeconds(state.wholeLead, orbits.minutes) * 1000);
  } catch (error) {
    orbits = null;
    where.globe.replaceChildren();
    console.warn(error);
  }
}

let resizing = 0;
addEventListener("resize", () => {
  if (!state.plan) {
    return;
  }
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(() => {
    draw();
    orbits?.resize();
  });
});

function cold(more = {}) {
  where.work.classList.add("is-cold");
  renderCold(where.work, { onBack: (node) => toConsole(node), ...more });
  opening(1, "Ready");
  opened();
}

async function start() {
  if (!state.row) {
    cold();
    return;
  }
  state.wholeLead = (state.atMs - Date.now()) / 1000;
  if (!(state.wholeLead > 0)) {
    cold({ title: "This encounter has passed", note: "Run a fresh conjunction screening in the console." });
    return;
  }

  opening(0.3, "Reading the encounter");
  try {
    solve();
  } catch (error) {
    cold({ title: "The nudge could not be solved", note: String(error?.message ?? error) });
    return;
  }
  opening(0.6, "Reading both orbits");
  play = renderPlay(where.play, { onToggle: toggle });
  play.set(show.playing);
  show.ms = calm ? state.atMs : state.atMs - state.wholeLead * 1000;
  show.rate = state.wholeLead / runSeconds(state.wholeLead, 95);
  await Promise.race([lift(), new Promise((done) => setTimeout(done, 6000))]);
  draw();
  orbits?.resize();
  requestAnimationFrame(tick);
  document.documentElement.style.setProperty("--slit-y", `${Math.round(field.course)}px`);
  opening(1, "Ready");
  const unveil = (delay) => {
    show.from = performance.now() + (calm ? 0 : field.open(delay));
  };
  if (document.documentElement.dataset.slit === undefined) {
    afterOpening(() => unveil(0));
  }
  setTimeout(() => {
    opened();
    if (document.documentElement.dataset.slit !== undefined) {
      unveil(200);
    }
  }, 520);
}

start();
