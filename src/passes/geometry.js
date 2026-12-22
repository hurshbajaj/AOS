export const EARTH_A_KM = 6378.137;
export const EARTH_F = 1 / 298.257223563;
export const EARTH_E2 = EARTH_F * (2 - EARTH_F);
export const LIGHT_KMS = 299792.458;

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export function geodeticToEcef(latDeg, lonDeg, altKm = 0) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const sin = Math.sin(lat);
  const cos = Math.cos(lat);
  const n = EARTH_A_KM / Math.sqrt(1 - EARTH_E2 * sin * sin);
  return {
    x: (n + altKm) * cos * Math.cos(lon),
    y: (n + altKm) * cos * Math.sin(lon),
    z: (n * (1 - EARTH_E2) + altKm) * sin,
  };
}

export function lookAngles(station, satEcef) {
  const lat = station.lat * DEG;
  const lon = station.lon * DEG;
  const base = station.ecef ?? geodeticToEcef(station.lat, station.lon, station.altKm ?? 0);
  const dx = satEcef.x - base.x;
  const dy = satEcef.y - base.y;
  const dz = satEcef.z - base.z;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  const south = sinLat * cosLon * dx + sinLat * sinLon * dy - cosLat * dz;
  const east = -sinLon * dx + cosLon * dy;
  const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;

  const rangeKm = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const elevation = rangeKm > 0 ? Math.asin(Math.max(-1, Math.min(1, up / rangeKm))) / DEG : 0;
  let azimuth = Math.atan2(east, -south) / DEG;
  if (azimuth < 0) {
    azimuth += 360;
  }
  return { azimuth, elevation, rangeKm };
}

export const dopplerHz = (rangeRateKms, carrierHz) => (-rangeRateKms / LIGHT_KMS) * carrierHz;

export const compass = (azimuth) =>
  ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][
    Math.round((((azimuth % 360) + 360) % 360) / 22.5) % 16
  ];

export function freeSpaceLossDb(rangeKm, carrierHz) {
  if (!(rangeKm > 0) || !(carrierHz > 0)) {
    return 0;
  }
  return 20 * Math.log10((2 * TAU * rangeKm * carrierHz) / LIGHT_KMS);
}

export function findPasses(elevationAt, fromMs, untilMs, { stepS = 20, horizonDeg = 0, minPeakDeg = 5 } = {}) {
  const step = stepS * 1000;
  const out = [];

  const cross = (lo, hi) => {
    let a = lo;
    let b = hi;
    for (let i = 0; i < 40; i += 1) {
      const mid = (a + b) / 2;
      if ((elevationAt(mid) >= horizonDeg) === (elevationAt(a) >= horizonDeg)) {
        a = mid;
      } else {
        b = mid;
      }
    }
    return (a + b) / 2;
  };

  const peak = (lo, hi) => {
    const phi = (Math.sqrt(5) - 1) / 2;
    let a = lo;
    let b = hi;
    let c = b - phi * (b - a);
    let d = a + phi * (b - a);
    for (let i = 0; i < 48 && b - a > 250; i += 1) {
      if (elevationAt(c) > elevationAt(d)) {
        b = d;
      } else {
        a = c;
      }
      c = b - phi * (b - a);
      d = a + phi * (b - a);
    }
    return (a + b) / 2;
  };

  let previous = elevationAt(fromMs);
  let rise = previous >= horizonDeg ? fromMs : null;

  for (let at = fromMs + step; at <= untilMs; at += step) {
    const now = elevationAt(at);
    if (previous < horizonDeg && now >= horizonDeg) {
      rise = cross(at - step, at);
    } else if (previous >= horizonDeg && now < horizonDeg && rise !== null) {
      const set = cross(at - step, at);
      const top = peak(rise, set);
      out.push({ rise, set, peak: top, peakElevation: elevationAt(top) });
      rise = null;
    }
    previous = now;
  }

  if (rise !== null) {
    const top = peak(rise, untilMs);
    out.push({ rise, set: untilMs, peak: top, peakElevation: elevationAt(top), clipped: true });
  }

  return out.filter((pass) => pass.peakElevation >= minPeakDeg);
}

export function trackOf(sample, pass, points = 48) {
  const out = [];
  for (let i = 0; i <= points; i += 1) {
    const at = pass.rise + ((pass.set - pass.rise) * i) / points;
    const look = sample(at);
    if (look) {
      out.push({ at, ...look });
    }
  }
  return out;
}

export function overlaps(a, b) {
  return a.rise < b.set && b.rise < a.set;
}

export function schedule(passes, { turnaroundS = 120 } = {}) {
  const byStation = new Map();
  for (const pass of passes) {
    if (!byStation.has(pass.station)) {
      byStation.set(pass.station, []);
    }
    byStation.get(pass.station).push(pass);
  }

  const taken = [];
  const dropped = [];
  for (const [, list] of byStation) {
    const sorted = [...list].sort((a, b) => a.set - b.set || b.peakElevation - a.peakElevation);
    const held = [];
    for (const pass of sorted) {
      const clash = held.find((other) => pass.rise < other.set + turnaroundS * 1000 && other.rise < pass.set);
      if (clash) {
        dropped.push({ ...pass, lostTo: clash.id });
      } else {
        held.push(pass);
      }
    }
    taken.push(...held);
  }

  taken.sort((a, b) => a.rise - b.rise);
  dropped.sort((a, b) => a.rise - b.rise);
  return { taken, dropped };
}

export function contactSeconds(passes) {
  return passes.reduce((sum, pass) => sum + (pass.set - pass.rise) / 1000, 0);
}

export function coverageSeconds(passes) {
  const sorted = [...passes].sort((a, b) => a.rise - b.rise);
  let total = 0;
  let edge = -Infinity;
  for (const pass of sorted) {
    const from = Math.max(pass.rise, edge);
    if (pass.set > from) {
      total += pass.set - from;
      edge = pass.set;
    }
  }
  return total / 1000;
}

export function gapsIn(passes, fromMs, untilMs) {
  const sorted = [...passes].sort((a, b) => a.rise - b.rise);
  const out = [];
  let edge = fromMs;
  for (const pass of sorted) {
    if (pass.rise > edge) {
      out.push({ from: edge, until: pass.rise });
    }
    edge = Math.max(edge, pass.set);
  }
  if (edge < untilMs) {
    out.push({ from: edge, until: untilMs });
  }
  return out;
}
