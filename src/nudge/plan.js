import {
  ACT_ABOVE,
  HARD_BODY_M,
  burnForDrift,
  collisionProbability,
  driftFromBurn,
  missAfterNudge,
} from "../orbital/avoidance.js";

export const TARGETS = [1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9];

export const MIN_LEAD_S = 120;

export function driftForThreshold({
  missVec,
  alongUnit,
  sigmaAlongKm,
  sigmaCrossKm,
  radiusM = HARD_BODY_M,
  threshold = ACT_ABOVE,
  maxDriftM = 50_000,
}) {
  const pcAt = (metres) =>
    collisionProbability(missAfterNudge(missVec, alongUnit, metres), sigmaAlongKm, sigmaCrossKm, radiusM);

  const before = pcAt(0);
  if (before < threshold) {
    return { metres: 0, way: 0, direction: null, before, after: before, missKm: missAfterNudge(missVec, alongUnit, 0), reached: true };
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
    if (!best || hi < Math.abs(best.metres)) {
      best = { metres: way * hi, way };
    }
  }

  if (!best) {
    return { metres: null, way: 0, direction: null, before, after: before, missKm: null, reached: false };
  }

  return {
    metres: best.metres,
    way: best.way,
    direction: best.way > 0 ? "retrograde" : "prograde",
    before,
    after: pcAt(best.metres),
    missKm: missAfterNudge(missVec, alongUnit, best.metres),
    reached: true,
  };
}

export function deadlineSeconds(driftM, budgetMs) {
  if (!(budgetMs > 0) || !Number.isFinite(driftM) || !(Math.abs(driftM) > 0)) {
    return null;
  }
  return Math.abs(driftM) / (3 * budgetMs);
}

export function costCurve({ driftM, leadSeconds, steps = 180, minLeadS = MIN_LEAD_S }) {
  if (!Number.isFinite(driftM) || !(leadSeconds > minLeadS)) {
    return [];
  }
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const lead = leadSeconds - ((leadSeconds - minLeadS) * i) / steps;
    out.push({ leadSeconds: lead, dvMs: burnForDrift(Math.abs(driftM), lead) });
  }
  return out;
}

export function riskCurve({
  missVec,
  alongUnit,
  sigmaAlongKm,
  sigmaCrossKm,
  radiusM = HARD_BODY_M,
  way = 1,
  spendMs,
  leadSeconds,
  steps = 90,
  minLeadS = MIN_LEAD_S,
}) {
  if (!(spendMs > 0) || !(leadSeconds > minLeadS)) {
    return [];
  }
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const lead = leadSeconds - ((leadSeconds - minLeadS) * i) / steps;
    const metres = (way || 1) * driftFromBurn(spendMs, lead);
    out.push({
      leadSeconds: lead,
      pc: collisionProbability(missAfterNudge(missVec, alongUnit, metres), sigmaAlongKm, sigmaCrossKm, radiusM),
    });
  }
  return out;
}

export function planNudge({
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
  const drift = driftForThreshold({ missVec, alongUnit, sigmaAlongKm, sigmaCrossKm, radiusM, threshold, maxDriftM });
  const base = { threshold, leadSeconds, before: drift.before, budgetMs };

  if (!(leadSeconds > 0)) {
    return { ...base, needed: drift.before >= threshold, solved: false, why: "The encounter has already happened." };
  }
  if (!drift.reached) {
    return {
      ...base,
      needed: true,
      solved: false,
      why:
        `No along-track burn brings this under the threshold within ` +
        `${maxDriftM >= 1000 ? `${(maxDriftM / 1000).toFixed(0)} km` : `${Math.round(maxDriftM)} m`} of displacement.`,
    };
  }
  if (drift.metres === 0) {
    return { ...base, needed: false, solved: false, why: "Already below the threshold; nothing to fly." };
  }

  const dvMs = burnForDrift(Math.abs(drift.metres), leadSeconds);
  const cost = costCurve({ driftM: drift.metres, leadSeconds });
  const risk = riskCurve({
    missVec,
    alongUnit,
    sigmaAlongKm,
    sigmaCrossKm,
    radiusM,
    way: drift.way,
    spendMs: dvMs,
    leadSeconds,
  });

  return {
    ...base,
    needed: true,
    solved: true,
    after: drift.after,
    dvMs,
    driftM: Math.abs(drift.metres),
    direction: drift.direction,
    way: drift.way,
    missKm: drift.missKm,
    budgetFraction: budgetMs && budgetMs > 0 ? dvMs / budgetMs : null,
    affordable: budgetMs && budgetMs > 0 ? dvMs <= budgetMs : null,
    deadlineS: deadlineSeconds(drift.metres, budgetMs),
    cost,
    risk,
  };
}

export function ringsFor({ sigmaAlongKm, sigmaCrossKm, radiusM = HARD_BODY_M, before, targets = TARGETS, maxKm = 50 }) {
  const out = [];
  for (const threshold of targets) {
    if (!(before >= threshold)) {
      continue;
    }
    let lo = 0;
    let hi = maxKm;
    if (collisionProbability(hi, sigmaAlongKm, sigmaCrossKm, radiusM) >= threshold) {
      continue;
    }
    for (let step = 0; step < 40; step += 1) {
      const mid = (lo + hi) / 2;
      if (collisionProbability(mid, sigmaAlongKm, sigmaCrossKm, radiusM) >= threshold) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    out.push({ threshold, km: hi });
  }
  return out;
}

export function paneOf({ missVec, alongUnit, way = 1 }) {
  const along = missVec.x * alongUnit.x + missVec.y * alongUnit.y + missVec.z * alongUnit.z;
  const whole = missVec.x ** 2 + missVec.y ** 2 + missVec.z ** 2;
  return { x: -(way || 1) * along, y: Math.sqrt(Math.max(0, whole - along * along)) };
}

export function othersAfter({ others, burnAtMs, dvMs, way }) {
  return others.map((one) => {
    const since = (one.atMs - burnAtMs) / 1000;
    const metres = since > 0 ? (way || 1) * driftFromBurn(dvMs, since) : 0;
    const km = missAfterNudge(one.missVec, one.alongUnit, metres);
    return { ...one, km, pc: collisionProbability(km, one.sigmaAlongKm, one.sigmaCrossKm) };
  });
}

export function heightChangeM(dvMs, speedKms, way) {
  if (!(speedKms > 0)) {
    return null;
  }
  const axisKm = 398600.4418 / speedKms ** 2;
  return (-(way || 1) * 2 * axisKm * dvMs) / speedKms;
}
