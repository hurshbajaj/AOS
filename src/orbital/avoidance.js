
const TAU = Math.PI * 2;

export const ACT_ABOVE = 1e-4;

export const TLE_ERROR = {
  atEpochKm: 1.0,
  alongPerDayKm: 2.0,
  crossPerDayKm: 0.4,
};

export const HARD_BODY_M = 10;

export function tleSigma(ageDays, model = TLE_ERROR) {
  const age = Math.max(0, ageDays ?? 0);
  return {
    along: Math.hypot(model.atEpochKm, model.alongPerDayKm * age),
    cross: Math.hypot(model.atEpochKm, model.crossPerDayKm * age),
  };
}

export function combinedSigma(ageDaysA, ageDaysB, model = TLE_ERROR) {
  const a = tleSigma(ageDaysA, model);
  const b = tleSigma(ageDaysB, model);
  return {
    along: Math.hypot(a.along, b.along),
    cross: Math.hypot(a.cross, b.cross),
  };
}

export function collisionProbability(missKm, sigmaAlongKm, sigmaCrossKm, radiusM = HARD_BODY_M) {
  const sa = Math.max(sigmaAlongKm, 1e-6);
  const sc = Math.max(sigmaCrossKm, 1e-6);
  const r = radiusM / 1000;
  if (!(r > 0) || !Number.isFinite(missKm)) {
    return 0;
  }
  const rings = 32;
  const spokes = 64;
  let total = 0;
  for (let i = 0; i < rings; i += 1) {
    const rho = (r * (i + 0.5)) / rings;
    const dRho = r / rings;
    for (let j = 0; j < spokes; j += 1) {
      const theta = (TAU * (j + 0.5)) / spokes;
      const x = missKm + rho * Math.cos(theta);
      const y = rho * Math.sin(theta);
      const z = (x / sa) ** 2 + (y / sc) ** 2;
      total += (Math.exp(-0.5 * z) / (TAU * sa * sc)) * rho * dRho * (TAU / spokes);
    }
  }
  return Math.min(Math.max(total, 0), 1);
}

export function collisionProbabilityFast(missKm, sigmaAlongKm, sigmaCrossKm, radiusM = HARD_BODY_M) {
  const sa = Math.max(sigmaAlongKm, 1e-6);
  const sc = Math.max(sigmaCrossKm, 1e-6);
  const r = radiusM / 1000;
  if (!(r > 0) || !Number.isFinite(missKm)) {
    return 0;
  }
  const density = Math.exp(-0.5 * (missKm / sa) ** 2) / (TAU * sa * sc);
  return Math.min(Math.max(Math.PI * r * r * density, 0), 1);
}

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a) => Math.sqrt(dot(a, a));

export function missAfterNudge(missVec, alongUnit, metres) {
  const d = metres / 1000;
  return norm({
    x: missVec.x - d * alongUnit.x,
    y: missVec.y - d * alongUnit.y,
    z: missVec.z - d * alongUnit.z,
  });
}

export const driftFromBurn = (dvMs, leadSeconds) => 3 * dvMs * leadSeconds;

export const burnForDrift = (metres, leadSeconds) =>
  leadSeconds > 0 ? metres / (3 * leadSeconds) : Infinity;

export function solveNudge({
  missVec,
  alongUnit,
  sigmaAlongKm,
  sigmaCrossKm,
  radiusM = HARD_BODY_M,
  leadSeconds,
  threshold = ACT_ABOVE,
  budgetMs = null,
  maxDriftM = 50_000,
}) {
  const pcAt = (metres) =>
    collisionProbability(missAfterNudge(missVec, alongUnit, metres), sigmaAlongKm, sigmaCrossKm, radiusM);

  const before = pcAt(0);
  if (!(leadSeconds > 0)) {
    return { needed: before >= threshold, solved: false, why: "The encounter has already happened.", before };
  }
  if (before < threshold) {
    return { needed: false, solved: false, why: "Already below the threshold; nothing to fly.", before };
  }

  let best = null;
  for (const way of [1, -1]) {
    let lo = 0;
    let hi = 1;
    while (hi <= maxDriftM && pcAt(way * hi) >= threshold) {
      lo = hi;
      hi *= 2;
    }
    if (hi > maxDriftM) {
      continue;
    }
    for (let step = 0; step < 48; step += 1) {
      const mid = (lo + hi) / 2;
      if (pcAt(way * mid) >= threshold) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const metres = way * hi;
    const dvMs = burnForDrift(Math.abs(metres), leadSeconds);
    if (!best || dvMs < best.dvMs) {
      best = {
        metres,
        dvMs,
        direction: way > 0 ? "retrograde" : "prograde",
        missKm: missAfterNudge(missVec, alongUnit, metres),
        after: pcAt(metres),
      };
    }
  }

  if (!best) {
    return {
      needed: true,
      solved: false,
      why:
        `No along-track burn brings this under the threshold within ` +
        `${maxDriftM >= 1000 ? `${(maxDriftM / 1000).toFixed(0)} km` : `${Math.round(maxDriftM)} m`} of displacement.`,
      before,
    };
  }

  return {
    needed: true,
    solved: true,
    before,
    after: best.after,
    dvMs: best.dvMs,
    driftM: Math.abs(best.metres),
    direction: best.direction,
    missKm: best.missKm,
    leadSeconds,
    budgetFraction: budgetMs && budgetMs > 0 ? best.dvMs / budgetMs : null,
  };
}

export function asOdds(pc) {
  if (!(pc > 0)) {
    return "no chance";
  }
  const one = 1 / pc;
  if (one >= 9.995e8) {
    return `1 in ${Number((one / 1e9).toPrecision(2)).toLocaleString()} billion`;
  }
  if (one >= 9.995e5) {
    return `1 in ${Number((one / 1e6).toPrecision(2)).toLocaleString()} million`;
  }
  return `1 in ${Number(one.toPrecision(one < 1000 ? 2 : 3)).toLocaleString()}`;
}
