
const RAD = Math.PI / 180;

export const OBLIQUITY = 23.4393;

export const SHOWERS = [
  { id: "quadrantids", name: "Quadrantids", ra: 230, dec: 49.5, zhr: 110, from: [12, 28], peak: [1, 3], to: [1, 12] },
  { id: "lyrids", name: "Lyrids", ra: 271, dec: 33.6, zhr: 18, from: [4, 16], peak: [4, 22], to: [4, 25] },
  { id: "eta-aquariids", name: "Eta Aquariids", ra: 338, dec: -1, zhr: 50, from: [4, 19], peak: [5, 6], to: [5, 28] },
  { id: "delta-aquariids", name: "Southern Delta Aquariids", ra: 340, dec: -16.4, zhr: 25, from: [7, 12], peak: [7, 30], to: [8, 23] },
  { id: "perseids", name: "Perseids", ra: 48, dec: 58, zhr: 100, from: [7, 17], peak: [8, 12], to: [8, 24] },
  { id: "orionids", name: "Orionids", ra: 95, dec: 15.6, zhr: 20, from: [10, 2], peak: [10, 21], to: [11, 7] },
  { id: "leonids", name: "Leonids", ra: 152, dec: 21.6, zhr: 15, from: [11, 6], peak: [11, 17], to: [11, 30] },
  { id: "geminids", name: "Geminids", ra: 112, dec: 32.5, zhr: 150, from: [12, 4], peak: [12, 14], to: [12, 17] },
  { id: "ursids", name: "Ursids", ra: 217, dec: 75.8, zhr: 10, from: [12, 17], peak: [12, 22], to: [12, 26] },
];

const YEAR = 365.25;

const CUMULATIVE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

export const dayOf = ([month, day]) => CUMULATIVE[month - 1] + day;

export function dayOfYear(date) {
  return dayOf([date.getUTCMonth() + 1, date.getUTCDate()]);
}

const forward = (a, b) => (((a - b) % YEAR) + YEAR) % YEAR;

export function rateOn(shower, date) {
  const today = dayOfYear(date);
  const opens = dayOf(shower.from);
  const span = forward(dayOf(shower.to), opens);
  const here = forward(today, opens);
  if (span <= 0 || here > span) {
    return 0;
  }
  const peak = forward(dayOf(shower.peak), opens);
  const climb = here <= peak ? here / Math.max(peak, 1e-6) : 1 - (here - peak) / Math.max(span - peak, 1e-6);
  return Math.max(0, Math.min(1, climb)) * shower.zhr;
}

export function activeShower(date = new Date()) {
  let best = null;
  let strongest = 0;
  for (const shower of SHOWERS) {
    const rate = rateOn(shower, date);
    if (rate > strongest) {
      strongest = rate;
      best = { ...shower, rate };
    }
  }
  return best;
}

export function secondsBetween(shower, pace) {
  return -Math.log(1 - Math.random()) * (3600 / (shower.rate * pace));
}

export function radiantDirection(shower) {
  const ra = shower.ra * RAD;
  const dec = shower.dec * RAD;
  const e = OBLIQUITY * RAD;
  const x = Math.cos(dec) * Math.cos(ra);
  const y = Math.cos(dec) * Math.sin(ra);
  const z = Math.sin(dec);
  return { x, y: y * Math.cos(e) + z * Math.sin(e), z: -y * Math.sin(e) + z * Math.cos(e) };
}

export function radiantLabel(shower) {
  const hours = shower.ra / 15;
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  const sign = shower.dec < 0 ? "−" : "+";
  return `${h}h ${String(m).padStart(2, "0")}m ${sign}${Math.abs(shower.dec).toFixed(1)}°`;
}
