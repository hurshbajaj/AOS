import { asOdds, burnForDrift, collisionProbability } from "../orbital/avoidance.js";
import { Grain } from "./grain.js";
import { heightChangeM } from "./plan.js";

const NS = "http://www.w3.org/2000/svg";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  return node;
};

const ink = (node, text) => {
  node.replaceChildren();
  [...String(text)].forEach((letter, index) => {
    const glyph = el("span", "ink", letter);
    glyph.style.setProperty("--i", String(index));
    node.append(glyph);
  });
  return node;
};

export const asDv = (ms) => {
  if (!Number.isFinite(ms)) {
    return "—";
  }
  const size = Math.abs(ms);
  if (size < 0.01) {
    return `${(ms * 1000).toFixed(1)} mm/s`;
  }
  if (size < 1) {
    return `${(ms * 100).toFixed(2)} cm/s`;
  }
  return `${ms.toFixed(2)} m/s`;
};

export const spell = (seconds) => {
  const minutes = Math.max(0, Math.round(seconds / 60));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  }
  return `${Math.floor(hours / 24)}d ${String(hours % 24).padStart(2, "0")}h`;
};

export const shortOdds = (pc) => asOdds(pc).replace(" million", "M").replace(" billion", "B").replace(/,000$/, "K");

const clock = (ms) =>
  new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const clockAt = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

const HEAT = [
  [1e-4, [255, 92, 92]],
  [1e-5, [255, 141, 107]],
  [1e-6, [255, 176, 103]],
  [1e-7, [216, 195, 127]],
  [1e-8, [127, 216, 166]],
  [1e-9, [102, 190, 214]],
];

export function heat(pc) {
  const at = Math.max(-9, Math.min(-4, Math.log10(Math.max(pc, 1e-12))));
  const step = Math.min(HEAT.length - 2, Math.floor(-4 - at));
  const mix = -4 - at - step;
  const [from, to] = [HEAT[step][1], HEAT[step + 1][1]];
  return from.map((value, index) => Math.round(value + (to[index] - value) * mix));
}

const rgb = (parts, alpha = 1) => `rgb(${parts.join(" ")} / ${alpha})`;

const shareOf = (dvMs, budgetMs, cheapestMs) =>
  budgetMs > 0 ? dvMs / budgetMs : dvMs / Math.max(cheapestMs, 1e-12) / 400;

export function costTint(dvMs, budgetMs, cheapestMs) {
  const share = shareOf(dvMs, budgetMs, cheapestMs);
  if (share >= 1) {
    return "rgb(255 107 107)";
  }
  const at = Math.max(0, Math.min(1, (Math.log10(Math.max(share, 1e-9)) + 2) / 2));
  const stops = [[102, 190, 214], [127, 216, 166], [255, 176, 103], [255, 120, 100]];
  const step = Math.min(2, Math.floor(at * 3));
  const mix = at * 3 - step;
  return rgb(stops[step].map((value, index) => Math.round(value + (stops[step + 1][index] - value) * mix)));
}

export function strain(dvMs, budgetMs, cheapestMs) {
  const share = shareOf(dvMs, budgetMs, cheapestMs);
  if (share > 1) {
    return "bad";
  }
  return share > 0.1 ? "warn" : "good";
}

export function frameOf({ limit, height, rings, pane, driftKm }) {
  const reach = Math.max(1, ...rings.map((ring) => ring.km), Math.hypot(pane.x + driftKm, pane.y));
  return { scale: (limit * 0.6) / reach, cx: limit * 0.38, cy: height * 0.58 };
}

const place = (frame, x, y) => ({ x: frame.cx + x * frame.scale, y: frame.cy - y * frame.scale });
const soft = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
const TURN_MS = 620;

const glide = (from, to) => {
  const born = performance.now();
  return () => from + (to - from) * soft((performance.now() - born) / TURN_MS);
};

const ARRIVE_MS = 1900;
const HOUR = 3_600_000;

export function stopsOf({ burnMs, atMs, px }) {
  const span = atMs - burnMs;
  const step = [0.25, 0.5, 1, 2, 3, 6, 12, 24].map((hours) => hours * HOUR).find((one) => (one / span) * px >= 88);
  if (!step || !(span > 0)) {
    return [];
  }
  const shift = new Date(atMs).getTimezoneOffset() * 60_000;
  const out = [];
  for (let ms = Math.ceil((burnMs - shift) / step) * step + shift; ms < atMs; ms += step) {
    const share = (ms - burnMs) / span;
    if (share * px > 44 && (1 - share) * px > 44) {
      out.push({ ms, share });
    }
  }
  return out;
}

export function tapeOf({ from, to }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const [ux, uy] = length ? [dx / length, dy / length] : [1, 0];
  const side = ux < 0 ? -1 : 1;
  const [nx, ny] = [-uy * side, ux * side];
  const near = 14;
  const far = length - 20;
  if (far - near < 12) {
    return { d: "", length, nx, ny };
  }
  const at = (along) => `${(from.x + ux * along).toFixed(1)} ${(from.y + uy * along).toFixed(1)}`;
  const d = `M${at(near)}L${at(far)}`;
  return { d, length, nx, ny };
}

export function renderField(root, { row, plan, rings, pane, sigma, limit, settled = true, onTarget }) {
  root.replaceChildren();
  const width = Math.max(640, root.clientWidth || 0);
  const height = Math.max(320, root.clientHeight || 0);
  const frame = frameOf({ limit: limit || width * 0.7, height, rings, pane, driftKm: plan.solved ? plan.driftM / 1000 : 0 });
  const outer = rings.at(-1)?.km ?? Math.max(sigma.along * 3, row.km * 1.5);
  const chanceAt = (km) => collisionProbability(Math.hypot(pane.x + km, pane.y), sigma.along, sigma.cross);

  const plot = svg("svg", { class: "nudge__plot", width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  const defs = svg("defs");
  const glow = svg("radialGradient", { id: "nudge-heat", gradientUnits: "userSpaceOnUse", cx: frame.cx, cy: frame.cy, r: outer * frame.scale });
  for (let step = 0; step <= 16; step += 1) {
    const at = step / 16;
    const pc = collisionProbability(at * outer, sigma.along, sigma.cross);
    glow.append(svg("stop", { offset: at, "stop-color": rgb(heat(pc)), "stop-opacity": (0.62 * (1 - at) ** 1.35 + 0.02).toFixed(3) }));
  }
  const spanKm = Math.max(outer, 1);
  const start = place(frame, pane.x, pane.y);
  const trail = svg("linearGradient", { id: "nudge-trail", gradientUnits: "userSpaceOnUse", x1: start.x, x2: start.x + spanKm * frame.scale, y1: 0, y2: 0 });
  for (let step = 0; step <= 12; step += 1) {
    trail.append(svg("stop", { offset: step / 12, "stop-color": rgb(heat(chanceAt((spanKm * step) / 12))) }));
  }
  defs.append(glow, trail);
  const ground = svg("svg", { class: "nudge__plot", width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  const warmth = svg("circle", { class: "nudge__heat", cx: frame.cx, cy: frame.cy, r: outer * frame.scale, fill: "url(#nudge-heat)" });
  ground.append(defs, warmth);

  const marks = [];
  for (const ring of rings) {
    const tint = rgb(heat(ring.threshold));
    const shape = { cx: frame.cx, cy: frame.cy, r: ring.km * frame.scale };
    const seen = svg("circle", { class: "nudge__ring", ...shape });
    seen.style.stroke = tint;
    const grab = svg("circle", { class: "nudge__ring-grab", ...shape });
    const lift = Math.min(frame.cy * 0.3, 96);
    const lean = Math.asin(Math.min(1, lift / shape.r));
    seen.setAttribute("pathLength", "1");
    seen.setAttribute("transform", `rotate(${((lean * 180) / Math.PI).toFixed(2)} ${shape.cx} ${shape.cy})`);
    const on = (angle) => `${(shape.cx + Math.cos(angle) * shape.r).toFixed(2)} ${(shape.cy + Math.sin(angle) * shape.r).toFixed(2)}`;
    const id = `nudge-ring-${marks.length}`;
    defs.append(svg("path", { id, d: `M${on(lean - 19 / shape.r)}A${shape.r} ${shape.r} 0 0 0 ${on(lean - 100 / shape.r)}` }));
    const far = svg("text", { class: "nudge__ring-km", dy: -6 });
    const along = svg("textPath", { href: `#${id}` });
    along.textContent = `${ring.km.toFixed(1)} km`;
    far.append(along);
    far.style.fill = tint;
    const price = svg("text", { class: "nudge__ring-km nudge__ring-price", dy: 15 });
    const worth = svg("textPath", { href: `#${id}` });
    price.append(worth);
    price.style.fill = tint;
    const chip = el("button", "nudge__chip", shortOdds(ring.threshold));
    chip.type = "button";
    chip.style.left = `${frame.cx + Math.sqrt(Math.max(0, shape.r ** 2 - lift ** 2))}px`;
    chip.style.top = `${frame.cy + lift}px`;
    chip.style.setProperty("--tint", tint);
    chip.setAttribute("aria-label", `Bring the chance to ${asOdds(ring.threshold)}`);
    const light = (lit) => {
      far.classList.toggle("is-lit", lit);
      price.classList.toggle("is-lit", lit);
      seen.classList.toggle("is-lit", lit);
      chip.classList.toggle("is-lit", lit);
    };
    for (const node of [grab, chip]) {
      node.addEventListener("pointerenter", () => light(true));
      node.addEventListener("pointerleave", () => light(false));
      node.addEventListener("click", () => onTarget(ring.threshold));
    }
    plot.append(seen, far, price, grab);
    marks.push({ ring, seen, chip, far, price, worth, r: shape.r, born: null, drawn: settled });
  }

  const threat = place(frame, 0, 0);
  const ripple = svg("circle", { class: "nudge__ripple", cx: start.x, cy: start.y, r: 26 });
  const cross = svg("path", { class: "nudge__threat", d: `M${threat.x - 6} ${threat.y - 6}l12 12m0-12l-12 12` });
  plot.append(ripple, cross);

  const doubtKm = Math.max(sigma.along, sigma.cross);
  const doubt = svg("g", { class: "nudge__doubt" });
  const doubtR = doubtKm * frame.scale;
  const doubtText = svg("text", { x: threat.x, y: threat.y + doubtR + 15, "text-anchor": "middle" });
  doubtText.textContent = `Position error ±${doubtKm.toFixed(1)} km`;
  doubt.append(svg("circle", { cx: threat.x, cy: threat.y, r: doubtR }), doubtText);

  const rows = [26, 64, 92, 122].map((up) => threat.y - up);
  const row0 = rows.find((y) => y < start.y - 52 || y > start.y + 36) ?? rows[0];
  const gaps = svg("g", { class: "nudge__gaps" });
  marks.slice(1).forEach((mark, at) => {
    const within = marks[at];
    const cross = (r) => threat.x + Math.sqrt(Math.max(0, r ** 2 - (threat.y - row0) ** 2));
    const [left, right] = [cross(within.r) + 5, cross(mark.r) - 5];
    if (right - left < 44) {
      return;
    }
    const text = svg("text", { x: (left + right) / 2, y: row0 - 7, "text-anchor": "middle" });
    text.textContent = `${(mark.ring.km - within.ring.km).toFixed(1)} km`;
    gaps.append(svg("path", { d: `M${left} ${row0 - 4}v8M${left} ${row0}H${right}M${right} ${row0 - 4}v8` }), text);
  });
  plot.append(doubt, gaps);
  const reach = outer * frame.scale * 1.08;
  const grain = new Grain({
    width,
    height,
    x: threat.x,
    y: threat.y,
    reach,
    levelAt: (far) => Math.max(0, Math.min(1, (Math.log10(Math.max(collisionProbability(far / frame.scale, sigma.along, sigma.cross), 1e-12)) + 9) / 5)),
    tintAt: (far) => rgb(heat(collisionProbability(far / frame.scale, sigma.along, sigma.cross))),
    skip: [
      { x: threat.x - 22 - row.name.length * 6.8, y: threat.y - 10, w: row.name.length * 6.8 + 38, h: 20 },
    ],
  });

  const label = (className, at, text) => {
    const node = el("span", `nudge__tag ${className}`, text);
    node.style.left = `${at.x}px`;
    node.style.top = `${at.y}px`;
    return node;
  };

  let flight = null;
  const mineTag = label("nudge__tag--craft", { x: 0, y: 0 }, row.mineName);
  if (plan.solved) {
    const course = svg("rect", { class: "nudge__reach", x: start.x, y: start.y - 0.75, height: 1.5, fill: "url(#nudge-trail)" });
    const path = svg("rect", { class: "nudge__path", x: start.x, y: start.y - 1.75, height: 3.5, rx: 1.75, fill: "url(#nudge-trail)" });
    const goal = svg("circle", { class: "nudge__goal", cy: start.y, r: 11 });
    const craft = svg("g", { class: "nudge__craft" });
    craft.append(svg("circle", { class: "nudge__craft-halo", r: 15 }), svg("circle", { class: "nudge__craft-dot", r: 6 }));
    plot.append(
      svg("line", { class: "nudge__course", x1: start.x, x2: limit || width, y1: start.y, y2: start.y }),
      course,
      path,
      svg("circle", { class: "nudge__start", cx: start.x, cy: start.y, r: 4 }),
      goal,
      craft,
    );
    flight = { course, path, goal, craft };
  } else {
    plot.append(svg("circle", { class: "nudge__craft-dot", cx: start.x, cy: start.y, r: 6 }));
    mineTag.style.transform = `translate(${start.x + 14}px, ${start.y - 20}px)`;
  }

  const theirTag = label("nudge__tag--threat", threat, row.name);
  const tape = svg("path", { class: "nudge__tape", d: "" });
  plot.insertBefore(tape, cross);
  const reading = el("div", "nudge__reading");
  const readingKm = el("span", "nudge__reading-km");
  const readingOdds = el("span", "nudge__reading-odds");
  reading.append(readingKm, readingOdds);
  const extras = [tape, reading, doubt, gaps];
  const above = threat.y - start.y < 78;
  if (flight) {
    const still = label("nudge__tag--still", { x: start.x - 12, y: start.y }, "No burn");
    const heading = label("nudge__tag--heading", { x: (limit || width) - 4, y: start.y - 12 }, plan.way > 0 ? "Ahead" : "Behind");
    extras.push(still, heading);
  }
  let stops = [];
  const stopLayer = svg("g", { class: "nudge__stops" });
  if (flight) {
    plot.insertBefore(stopLayer, flight.goal);
    extras.push(stopLayer);
  }
  root.append(ground, grain.canvas, plot, ...marks.map((one) => one.chip), theirTag, mineTag, ...extras.filter((node) => ![tape, stopLayer, doubt, gaps].includes(node)));

  const contour = svg("circle", { class: "nudge__contour", cx: threat.x, cy: threat.y, r: 0 });
  plot.insertBefore(contour, cross);
  const probe = el("div", "nudge__probe");
  const probeKm = el("span");
  const probeOdds = el("span");
  probe.append(probeKm, probeOdds);
  root.append(probe);
  const feel = { radius: 0, force: 0, on: false };
  const point = (event) => {
    const box = root.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const radius = Math.hypot(x - threat.x, y - threat.y);
    feel.on = !arriving && radius > 14 && radius < reach && y < height - 90 && !event.target.closest?.(".nudge__chip");
    probe.classList.toggle("is-on", feel.on);
    contour.classList.toggle("is-on", feel.on);
    if (!feel.on) {
      return;
    }
    feel.radius = radius;
    const odds = collisionProbability(radius / frame.scale, sigma.along, sigma.cross);
    contour.setAttribute("r", radius.toFixed(1));
    contour.style.stroke = rgb(heat(odds));
    probeKm.textContent = `${(radius / frame.scale).toFixed(2)} km`;
    probeOdds.textContent = shortOdds(odds);
    probeOdds.style.color = rgb(heat(odds));
    probe.style.transform = `translate(${(x + 14).toFixed(1)}px, ${(y - 14).toFixed(1)}px) translateY(-100%)`;
  };
  root.onpointermove = point;
  root.onpointerleave = () => {
    feel.on = false;
    probe.classList.remove("is-on");
    contour.classList.remove("is-on");
  };

  let opensAt = settled ? -Infinity : Infinity;
  const show = (mark, share) => {
    if (share >= 1) {
      mark.drawn = true;
      mark.seen.setAttribute("stroke-dasharray", "none");
    } else {
      mark.seen.setAttribute("stroke-dasharray", `${(share / 2).toFixed(4)} ${(1 - share).toFixed(4)} ${(share / 2).toFixed(4)}`);
    }
    mark.seen.style.visibility = share > 0 ? "" : "hidden";
  };
  const veil = (hidden) => {
    for (const { chip, far, price } of marks) {
      price.classList.toggle("is-hidden", hidden);
      chip.classList.toggle("is-hidden", hidden);
      far.classList.toggle("is-hidden", hidden);
    }
    for (const node of [cross, theirTag, mineTag, flight?.goal, ...extras].filter(Boolean)) {
      node.classList.toggle("is-hidden", hidden);
    }
  };
  if (!settled) {
    marks.forEach((mark) => show(mark, 0));
    veil(true);
    warmth.style.opacity = "0";
  }
  let arriving = !settled;

  const arrive = (now) => {
    const t = Math.min(1, Math.max(0, (now - opensAt) / ARRIVE_MS));
    const front = (1 - (1 - t) ** 2.2) * grain.span;
    if (!arriving || t <= 0) {
      return { front, stretch: arriving ? 0 : 1 };
    }
    warmth.style.opacity = soft(t * 1.3).toFixed(3);
    for (const node of [cross, theirTag, mineTag, flight?.goal, ...extras].filter(Boolean)) {
      node.classList.remove("is-hidden");
    }
    for (const mark of marks) {
      if (mark.born === null && front >= mark.r) {
        mark.born = now;
      }
      if (mark.born !== null && !mark.drawn) {
        show(mark, soft((now - mark.born) / 900));
        mark.chip.classList.remove("is-hidden");
        mark.far.classList.remove("is-hidden");
        mark.price.classList.remove("is-hidden");
      }
    }
    if (t >= 1 && marks.every((mark) => mark.drawn)) {
      arriving = false;
    }
    return { front, stretch: soft((t - 0.08) / 0.8) };
  };

  let driftNow = () => (plan.solved ? plan.driftM / 1000 : 0);
  const choose = (threshold) => {
    for (const { ring, seen, chip, far, price } of marks) {
      const on = ring.threshold === threshold;
      seen.classList.toggle("is-on", on);
      far.classList.toggle("is-on", on);
      price.classList.toggle("is-spent", on);
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-pressed", String(on));
    }
    if (flight) {
      flight.goal.style.stroke = rgb(heat(threshold));
      flight.craft.style.color = rgb(heat(threshold));
      ripple.style.stroke = rgb(heat(threshold));
    }
  };
  choose(plan.threshold);

  const beat = (node, name) => {
    node.classList.remove(name);
    void node.getBoundingClientRect();
    node.classList.add(name);
  };

  return {
    aim(next) {
      driftNow = glide(driftNow(), next.driftM / 1000);
      choose(next.threshold);
    },
    open(delay = 0) {
      if (arriving && opensAt === Infinity) {
        opensAt = performance.now() + delay;
      }
      return delay + ARRIVE_MS;
    },
    course: start.y,
    timing({ burnMs, atMs, driftKm }) {
      for (const { ring, worth } of marks) {
        const push = Math.sqrt(Math.max(0, ring.km ** 2 - pane.y ** 2)) - pane.x;
        const words = asDv(burnForDrift(push * 1000, (atMs - burnMs) / 1000));
        if (worth.textContent !== words) {
          worth.textContent = words;
        }
      }
      const next = stopsOf({ burnMs, atMs, px: driftKm * frame.scale });
      if (next.length !== stops.length || next.some((one, at) => one.ms !== stops[at].ms)) {
        stops = next.map((one) => {
          const dot = svg("circle", { class: "nudge__stop", cy: start.y, r: 2.5 });
          const text = svg("text", { class: "nudge__stop-text", y: start.y + (above ? -12 : 20), "text-anchor": "middle" });
          text.textContent = clockAt(one.ms);
          return { ...one, dot, text };
        });
        stopLayer.replaceChildren(...stops.flatMap((one) => [one.dot, one.text]));
      } else {
        stops.forEach((one, at) => {
          one.share = next[at].share;
        });
      }
    },
    fly(share) {
      const now = performance.now();
      const { front, stretch } = arrive(now);
      const whole = driftNow() * frame.scale * stretch;
      const craft = { x: start.x + (flight ? whole * share : 0), y: start.y };
      const line = tapeOf({ from: threat, to: craft });
      tape.setAttribute("d", line.d);
      const km = Math.hypot(craft.x - threat.x, craft.y - threat.y) / frame.scale;
      const odds = collisionProbability(km, sigma.along, sigma.cross);
      const middle = { x: (threat.x + craft.x) / 2 + line.nx * 16, y: (threat.y + craft.y) / 2 + line.ny * 16 };
      const said = `${km.toFixed(2)} km`;
      if (readingKm.textContent !== said) {
        readingKm.textContent = said;
        readingOdds.textContent = shortOdds(odds);
        readingOdds.style.color = rgb(heat(odds));
      }
      reading.style.transform = `translate(${middle.x.toFixed(1)}px, ${middle.y.toFixed(1)}px) translate(${((line.nx - 1) * 50).toFixed(1)}%, ${((line.ny - 1) * 50).toFixed(1)}%)`;
      feel.force += ((feel.on ? 1 : 0) - feel.force) * 0.16;
      grain.draw({
        contour: feel,
        now,
        front,
        craft,
        quiet: arriving ? null : { x: middle.x + line.nx * 40, y: middle.y + line.ny * 18, w: 150, h: 74 },
      });
      for (const stop of stops) {
        const x = (start.x + whole * stop.share).toFixed(1);
        stop.dot.setAttribute("cx", x);
        stop.text.setAttribute("x", x);
        const done = share >= stop.share;
        stop.dot.classList.toggle("is-done", done);
        stop.text.classList.toggle("is-done", done);
      }
      if (!flight) {
        return;
      }
      const gone = whole * share;
      flight.course.setAttribute("width", whole.toFixed(2));
      flight.path.setAttribute("width", gone.toFixed(2));
      flight.goal.setAttribute("cx", (start.x + whole).toFixed(2));
      ripple.setAttribute("cx", (start.x + whole).toFixed(2));
      flight.craft.setAttribute("transform", `translate(${(start.x + gone).toFixed(2)} ${start.y})`);
      mineTag.style.transform = `translate(${(start.x + gone).toFixed(2)}px, ${start.y}px) translate(-50%, -34px)`;
    },
    fire() {
      if (flight) {
        beat(flight.craft, "is-firing");
      }
    },
    pass() {
      grain.wave(start.x + driftNow() * frame.scale, start.y, performance.now());
      beat(ripple, "is-passing");
    },
  };
}

export function renderSay(root, { row }) {
  root.replaceChildren();
  const pair = el("h2", "nudge__pair");
  pair.append(el("span", null, row.mineName), el("span", "nudge__pair-with", "↔"), el("span", null, row.name));
  const figure = el("p", "nudge__figure");
  const ledger = el("dl", "nudge__ledger");
  root.append(pair, figure, ledger);

  const lines = new Map();
  const put = (key, parts, moving) => {
    let line = lines.get(key);
    if (!line) {
      const holder = el("div", "nudge__line");
      const value = el("dd");
      holder.append(el("dt", null, key), value);
      ledger.append(holder);
      line = { value, was: null };
      lines.set(key, line);
    }
    const text = parts.map((part) => part[0]).join("|");
    if (line.was === text) {
      return;
    }
    const before = line.was?.split("|") ?? [];
    line.was = text;
    line.value.replaceChildren(
      ...parts.map(([words, tone], at) => {
        const node = el("span", tone ? `is-${tone}` : "");
        if (moving || before[at] === words) {
          node.textContent = words;
          return node;
        }
        return ink(node, words);
      }),
    );
  };

  let headline = null;
  return {
    at({ plan, lead, budgetMs, atMs, others, moving = false }) {
      const arrow = ["→", "quiet"];
      if (!plan.solved) {
        ink(figure, plan.needed ? "Out of reach" : "No burn");
        root.dataset.tone = plan.needed ? "bad" : "good";
        put("Chance", [[asOdds(plan.before), plan.needed ? "was" : "now"]]);
        put("Miss", [[`${row.km.toFixed(2)} km`]]);
        put("Closest", [[clock(atMs)]]);
        return;
      }
      const dv = burnForDrift(plan.driftM, lead);
      const share = budgetMs > 0 ? dv / budgetMs : null;
      const tone = strain(dv, budgetMs, plan.dvMs);
      root.dataset.tone = tone;
      if (headline !== asDv(dv)) {
        headline = asDv(dv);
        if (moving) {
          figure.textContent = headline;
        } else {
          ink(figure, headline);
        }
      }
      put("Chance", [[asOdds(plan.before), "was"], arrow, [asOdds(plan.after), "now"]], moving);
      put("Miss", [[`${row.km.toFixed(2)} km`, "was"], arrow, [`${plan.missKm.toFixed(2)} km`, "now"]], moving);
      put("Direction", [[plan.direction === "prograde" ? "Prograde" : "Retrograde"]], moving);
      const rise = heightChangeM(dv, row.speedKms, plan.way);
      if (rise !== null) {
        const size = Math.abs(rise);
        put("Orbit", [[`${rise < 0 ? "−" : "+"}${size >= 1000 ? `${(size / 1000).toFixed(1)} km` : `${size.toFixed(size < 10 ? 1 : 0)} m`}`]], moving);
      }
      if (share !== null) {
        const part = share * 100;
        put("Fuel", [[part < 0.01 ? "under 0.01%" : `${part.toFixed(part < 10 ? 2 : 0)}%`, tone === "good" ? "" : tone]], moving);
      }
      if (others.length) {
        const near = others.reduce((low, one) => (one.km < low.km ? one : low));
        put("Next closest", [[near.name], [`${near.km.toFixed(2)} km`, near.pc >= plan.threshold ? "warn" : ""]], moving);
      }
    },
  };
}

const STRIP = { top: 34, foot: 26 };

export function renderWhen(root, { row, plan, rings, budgetMs, atMs, others, lead, onLead, onHold }) {
  root.replaceChildren();
  if (!plan.solved || plan.cost.length < 2) {
    return { at() {}, aim() {}, clock() {}, others() {} };
  }
  const width = Math.max(480, root.clientWidth || 0);
  const height = Math.max(120, root.clientHeight || 0);
  const floor = height - STRIP.foot;
  const maxLead = plan.cost[0].leadSeconds;
  const minLead = plan.cost.at(-1).leadSeconds;
  const toX = (seconds) => ((maxLead - seconds) / (maxLead - minLead)) * width;
  const lead0 = plan.cost.map((point) => point.leadSeconds);

  const least = Math.min(plan.driftM, ...rings.slice(0, 1).map((ring) => ring.km * 1000));
  const most = Math.max(plan.driftM, ...rings.map((ring) => ring.km * 1000));
  const low = Math.log10(burnForDrift(least, maxLead)) - 0.25;
  const high = Math.log10(burnForDrift(most, minLead));
  const toY = (dv) => floor - ((Math.log10(dv) - low) / Math.max(0.1, high - low)) * (floor - STRIP.top);

  const plot = svg("svg", { class: "nudge__cost", width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  const defs = svg("defs");
  const across = svg("linearGradient", { id: "nudge-cost", gradientUnits: "userSpaceOnUse", x1: 0, x2: width, y1: 0, y2: 0 });
  const stops = plan.cost
    .filter((_, index) => index % 6 === 0 || index > plan.cost.length - 12)
    .map((point) => {
      const node = svg("stop", { offset: (toX(point.leadSeconds) / width).toFixed(4) });
      across.append(node);
      return { node, seconds: point.leadSeconds };
    });
  const down = svg("linearGradient", { id: "nudge-fade", x1: 0, x2: 0, y1: 0, y2: 1 });
  down.append(svg("stop", { offset: 0, "stop-color": "#fff", "stop-opacity": 0.75 }), svg("stop", { offset: 1, "stop-color": "#fff", "stop-opacity": 0.12 }));
  const mask = svg("mask", { id: "nudge-mask", maskUnits: "userSpaceOnUse", x: 0, y: 0, width, height });
  mask.append(svg("rect", { x: 0, y: 0, width, height, fill: "url(#nudge-fade)" }));
  defs.append(across, down, mask);
  const area = svg("path", { class: "nudge__cost-area", fill: "url(#nudge-cost)", mask: "url(#nudge-mask)" });
  const line = svg("path", { class: "nudge__cost-line", stroke: "url(#nudge-cost)" });
  plot.append(defs, area, line, svg("line", { class: "nudge__cost-floor", x1: 0, x2: width, y1: floor, y2: floor }));

  if (budgetMs > 0 && Math.log10(budgetMs) < high && Math.log10(budgetMs) > low) {
    const y = toY(budgetMs);
    const words = svg("text", { class: "nudge__cost-text", x: 14, y: y + 15 });
    words.textContent = `Fuel left, ${asDv(budgetMs)}`;
    plot.append(svg("line", { class: "nudge__cost-limit", x1: 0, x2: width, y1: y, y2: y }), words);
  }

  const hours = maxLead / 3600;
  const step = hours > 36 ? 12 : hours > 14 ? 3 : hours > 5 ? 2 : 1;
  for (let mark = step; mark < hours; mark += step) {
    const x = toX(mark * 3600);
    if (x < 70 || x > width - 200) {
      continue;
    }
    plot.append(svg("line", { class: "nudge__cost-tick", x1: x, x2: x, y1: floor, y2: floor + 5 }));
    const text = svg("text", { class: "nudge__cost-text", x, y: height - 5, "text-anchor": "middle" });
    text.textContent = `−${mark}h`;
    plot.append(text);
  }
  for (const [x, anchor, words] of [[0, "start", "Now"], [width, "end", `Closest approach, ${clock(row.at)}`]]) {
    const text = svg("text", { class: "nudge__cost-text is-end", x, y: height - 5, "text-anchor": anchor });
    text.textContent = words;
    plot.append(text);
  }

  const played = svg("line", { class: "nudge__played", y1: floor, y2: floor, x1: 0, x2: 0 });
  const cursor = svg("line", { class: "nudge__cursor", y1: STRIP.top, y2: floor });
  plot.append(played, cursor);

  const beads = others
    .filter((one) => one.atMs > atMs - maxLead * 1000 && one.atMs < atMs - minLead * 1000)
    .map((one) => {
      const x = toX((atMs - one.atMs) / 1000);
      const node = svg("circle", { class: "nudge__bead", cx: x, cy: floor, r: 4.5 });
      plot.append(node);
      return { key: one.key, x, node, now: one };
    });

  const stem = svg("line", { class: "nudge__stem", y1: STRIP.top - 6, y2: floor });
  const knob = svg("circle", { class: "nudge__knob", r: 4.5 });
  plot.append(stem, knob);
  const flag = el("span", "nudge__flag");
  const slide = el("input", "nudge__slide");
  slide.type = "range";
  slide.min = "0";
  slide.max = "1000";
  slide.step = "1";
  slide.setAttribute("aria-label", "When to burn");
  const tip = el("div", "nudge__tip");
  tip.hidden = true;
  root.append(plot, flag, slide, tip);

  let driftM = () => plan.driftM;
  let settled = null;
  const trace = () => {
    const drift = driftM();
    if (drift === settled) {
      return false;
    }
    settled = drift;
    const d = lead0
      .map((seconds, index) => `${index ? "L" : "M"}${toX(seconds).toFixed(1)} ${toY(burnForDrift(drift, seconds)).toFixed(1)}`)
      .join("");
    line.setAttribute("d", d);
    area.setAttribute("d", `${d}L${width} ${floor}L0 ${floor}Z`);
    for (const { node, seconds } of stops) {
      node.setAttribute("stop-color", costTint(burnForDrift(drift, seconds), budgetMs, plan.dvMs));
    }
    return true;
  };

  const leadAt = (value) => maxLead - (value / 1000) * (maxLead - minLead);
  slide.value = String(Math.round(((maxLead - lead) / (maxLead - minLead)) * 1000));
  slide.addEventListener("input", () => {
    onLead(leadAt(Number(slide.value)));
    onHold(false);
  });

  let box = null;
  const seek = (event) => {
    const share = Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
    slide.value = String(Math.round(share * 1000));
    onLead(leadAt(share * 1000));
  };
  const look = (event) => {
    const area = root.getBoundingClientRect();
    const left = event.clientX - area.left;
    const near = event.clientY - area.top > floor - 34 ? beads.reduce((best, bead) => (!best || Math.abs(bead.x - left) < Math.abs(best.x - left) ? bead : best), null) : null;
    const hit = near && Math.abs(near.x - left) < 12 ? near : null;
    beads.forEach((bead) => bead.node.classList.toggle("is-lit", bead === hit));
    tip.hidden = !hit;
    if (!hit) {
      return;
    }
    const { now } = hit;
    tip.replaceChildren(el("span", "nudge__tip-name", now.name), el("span", "nudge__tip-when", clockAt(now.atMs)));
    const gap = el("span", "nudge__tip-gap");
    gap.append(
      el("span", null, `${now.beforeKm.toFixed(2)} km`),
      ...(Math.abs(now.km - now.beforeKm) >= 0.005 ? [el("span", "is-quiet", "→"), el("span", null, `${now.km.toFixed(2)} km`)] : []),
    );
    tip.append(gap);
    const flip = left > width - 190;
    tip.style.left = flip ? "auto" : `${left + 14}px`;
    tip.style.right = flip ? `${width - left + 14}px` : "auto";
    tip.style.top = `${event.clientY - area.top - 58}px`;
  };
  slide.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    slide.focus({ preventScroll: true });
    box = root.getBoundingClientRect();
    slide.setPointerCapture?.(event.pointerId);
    root.classList.add("is-held");
    tip.hidden = true;
    onHold(true);
    seek(event);
  });
  slide.addEventListener("pointermove", (event) => (root.classList.contains("is-held") ? seek(event) : look(event)));
  slide.addEventListener("pointerleave", () => {
    tip.hidden = true;
    beads.forEach((bead) => bead.node.classList.remove("is-lit"));
  });
  for (const type of ["pointerup", "pointercancel"]) {
    slide.addEventListener(type, () => {
      if (root.classList.contains("is-held")) {
        root.classList.remove("is-held");
        onHold(false);
      }
    });
  }

  let held = lead;
  const seat = () => {
    const dv = burnForDrift(driftM(), held);
    const x = toX(held);
    stem.setAttribute("x1", x);
    stem.setAttribute("x2", x);
    knob.setAttribute("cx", x);
    knob.setAttribute("cy", toY(dv));
  };

  return {
    at(seconds) {
      held = seconds;
      trace();
      seat();
      const x = toX(seconds);
      flag.textContent = seconds >= maxLead - 30 ? "Burn now" : `Burn ${clockAt(atMs - seconds * 1000)}, in ${spell(maxLead - seconds)}`;
      flag.classList.toggle("is-flipped", x > width - 170);
      flag.style.left = `${x}px`;
    },
    aim(next) {
      driftM = glide(driftM(), next.driftM);
    },
    clock(ms) {
      if (trace()) {
        seat();
      }
      const x = Math.max(0, Math.min(width, toX((atMs - ms) / 1000)));
      cursor.setAttribute("x1", x);
      cursor.setAttribute("x2", x);
      played.setAttribute("x2", x);
    },
    others(list) {
      const byKey = new Map(list.map((one) => [one.key, one]));
      for (const bead of beads) {
        bead.now = byKey.get(bead.key) ?? bead.now;
        bead.node.style.fill = rgb(heat(bead.now.pc));
      }
    },
  };
}

export function renderPlay(root, { onToggle }) {
  root.replaceChildren();
  const button = el("button", "nudge__play");
  button.type = "button";
  const mark = svg("svg", { viewBox: "0 0 12 12", "aria-hidden": "true" });
  const shape = svg("path", {});
  mark.append(shape);
  button.append(mark);
  button.addEventListener("click", onToggle);
  const when = el("span", "nudge__clock");
  const left = el("span", "nudge__clock-left");
  root.append(button, when, left);
  return {
    set(playing) {
      shape.setAttribute("d", playing ? "M3 2h2.2v8H3zM6.8 2H9v8H6.8z" : "M3.2 1.8 10 6l-6.8 4.2z");
      button.setAttribute("aria-label", playing ? "Pause" : "Play");
    },
    clock(ms, atMs) {
      const now = clock(ms);
      if (when.textContent !== now) {
        when.textContent = now;
        left.textContent = `−${spell(Math.max(0, (atMs - ms) / 1000))}`;
      }
    },
  };
}

export function renderCold(root, { onBack, title = "No encounter in hand", note = "Run a conjunction screening in the console, pick an encounter, and plan the nudge from there." }) {
  root.replaceChildren();
  const box = el("div", "nudge__cold");
  box.append(el("h2", "nudge__cold-title", title));
  box.append(el("p", "nudge__cold-note", note));
  const go = el("button", "nudge__cold-go", "Open the console");
  go.type = "button";
  go.addEventListener("click", (event) => onBack(event.currentTarget));
  box.append(go);
  root.append(box);
}
