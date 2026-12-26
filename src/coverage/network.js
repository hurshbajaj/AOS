import { coverageSeconds } from "../passes/geometry.js";

export function unionOf(passes) {
  const sorted = [...passes].sort((a, b) => a.rise - b.rise);
  const out = [];
  for (const pass of sorted) {
    const last = out[out.length - 1];
    if (last && pass.rise <= last.until) {
      last.until = Math.max(last.until, pass.set);
    } else {
      out.push({ from: pass.rise, until: pass.set });
    }
  }
  return out;
}

export function depthOf(passes, fromMs, untilMs, slots = 720) {
  const out = new Uint16Array(Math.max(1, slots));
  const span = untilMs - fromMs;
  if (!(span > 0)) {
    return out;
  }
  for (const pass of passes) {
    const first = Math.floor(((pass.rise - fromMs) / span) * out.length);
    const last = Math.ceil(((pass.set - fromMs) / span) * out.length) - 1;
    const from = Math.max(0, first);
    const until = Math.min(out.length - 1, last);
    for (let at = from; at <= until; at += 1) {
      out[at] += 1;
    }
  }
  return out;
}

export function runsOf(depth) {
  const out = [];
  for (let at = 0; at < depth.length; at += 1) {
    const last = out[out.length - 1];
    if (last && last.depth === depth[at]) {
      last.until = at + 1;
    } else {
      out.push({ from: at, until: at + 1, depth: depth[at] });
    }
  }
  return out;
}

export function contributionOf(passes, stationIds, { turnaroundS = 0 } = {}) {
  const whole = coverageSeconds(passes);
  return stationIds
    .map((id) => {
      const mine = passes.filter((pass) => pass.station === id);
      const without = coverageSeconds(passes.filter((pass) => pass.station !== id));
      const coveredS = coverageSeconds(mine);
      return {
        id,
        count: mine.length,
        coveredS,
        uniqueS: Math.max(0, whole - without),
        share: whole > 0 ? coveredS / whole : 0,
        busyS: mine.reduce((sum, pass) => sum + (pass.set - pass.rise) / 1000 + turnaroundS, 0),
      };
    })
    .sort((a, b) => b.uniqueS - a.uniqueS || b.coveredS - a.coveredS);
}

export function gapStats(gaps, windowMs) {
  const spans = gaps.map((gap) => gap.until - gap.from).filter((ms) => ms > 0);
  const blind = spans.reduce((sum, ms) => sum + ms, 0);
  return {
    count: spans.length,
    longestS: spans.length ? Math.max(...spans) / 1000 : 0,
    meanS: spans.length ? blind / spans.length / 1000 : 0,
    blindS: blind / 1000,
    reach: windowMs > 0 ? Math.max(0, Math.min(1, 1 - blind / windowMs)) : 0,
  };
}

export function worstGap(gaps) {
  return gaps.reduce((top, gap) => (!top || gap.until - gap.from > top.until - top.from ? gap : top), null);
}

export function fragileSeconds(depth, fromMs, untilMs) {
  const span = untilMs - fromMs;
  if (!(span > 0) || !depth.length) {
    return 0;
  }
  const slot = span / depth.length / 1000;
  let held = 0;
  for (const value of depth) {
    if (value === 1) {
      held += slot;
    }
  }
  return held;
}
