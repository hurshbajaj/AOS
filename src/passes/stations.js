import REGISTER, { CIRCULARS } from "../data/stations.js";

export const STATIONS = REGISTER;

export { CIRCULARS };

export const BANDS = [
  { id: "uhf", name: "UHF", downHz: 437e6, upHz: 437e6, rainDb: 0 },
  { id: "s", name: "S-band", downHz: 2.25e9, upHz: 2.05e9, rainDb: 0.3 },
  { id: "x", name: "X-band", downHz: 8.2e9, upHz: 7.2e9, rainDb: 1.6 },
  { id: "ka", name: "Ka-band", downHz: 26e9, upHz: 28e9, rainDb: 7.5 },
];

export const stationOf = (id) => STATIONS.find((station) => station.id === id) ?? null;

export const bandOf = (id) => BANDS.find((band) => band.id === id) ?? BANDS[1];

export function gainDb(dishM, carrierHz, efficiency = 0.6) {
  if (!(dishM > 0) || !(carrierHz > 0)) {
    return 0;
  }
  const wavelength = 299792458 / carrierHz;
  return 10 * Math.log10(efficiency * ((Math.PI * dishM) / wavelength) ** 2);
}

export function atmosphericDb(elevationDeg, band) {
  const elevation = Math.max(1, elevationDeg);
  const slant = 1 / Math.sin((elevation * Math.PI) / 180);
  const zenith = { uhf: 0.03, s: 0.04, x: 0.08, ka: 0.6 }[band.id] ?? 0.08;
  return zenith * slant;
}

const STORE = "aos:passes:stations";
const PICKS = "aos:passes:picks";

export function checkStation(fields) {
  const errors = {};
  const name = String(fields.name ?? "").trim().slice(0, 40);
  const place = String(fields.place ?? "").trim().slice(0, 60);
  const lat = Number(fields.lat);
  const lon = Number(fields.lon);
  const altKm = fields.altKm === "" || fields.altKm === undefined ? 0 : Number(fields.altKm);
  const mask = fields.mask === "" || fields.mask === undefined ? 5 : Number(fields.mask);
  const dishM = fields.dishM === "" || fields.dishM === undefined ? 3 : Number(fields.dishM);

  if (!name) {
    errors.name = "A name is needed.";
  }
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) {
    errors.lat = "Latitude runs from -90 to 90.";
  }
  if (!Number.isFinite(lon) || Math.abs(lon) > 180) {
    errors.lon = "Longitude runs from -180 to 180.";
  }
  if (!Number.isFinite(altKm) || altKm < -0.5 || altKm > 9) {
    errors.altKm = "Height above sea level, in kilometres.";
  }
  if (!Number.isFinite(mask) || mask < 0 || mask > 45) {
    errors.mask = "A horizon mask of 0 to 45 degrees.";
  }
  if (!Number.isFinite(dishM) || dishM <= 0 || dishM > 100) {
    errors.dishM = "Dish diameter in metres.";
  }
  if (Object.keys(errors).length) {
    return { ok: false, errors };
  }
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "station";
  return {
    ok: true,
    errors,
    station: {
      id: `own-${slug}-${Math.abs(Math.round(lat * 100))}${Math.abs(Math.round(lon * 100))}`,
      name,
      place: place || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
      lat,
      lon,
      altKm,
      mask,
      dishM,
      operator: "Your own",
      own: true,
    },
  };
}

export async function fetchSites() {
  try {
    const response = await fetch("/api/profile/sites", { credentials: "same-origin" });
    if (!response.ok) {
      return null;
    }
    const { sites, picks } = await response.json();
    return {
      sites: Array.isArray(sites) ? sites.filter((one) => checkStation(one).ok).map((one) => ({ ...one, own: true })) : [],
      picks: checkPicks(picks),
    };
  } catch {
    return null;
  }
}

async function push(body) {
  try {
    const response = await fetch("/api/profile/sites", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export const pushSites = (stations) => push({ sites: stations.filter((one) => one.own) });

export const pushPicks = (picks) => push({ picks });

export function checkPicks(picks) {
  if (!Array.isArray(picks?.stations) || !Array.isArray(picks.craft)) {
    return null;
  }
  return picks;
}

export function loadPicks() {
  try {
    return checkPicks(JSON.parse(localStorage.getItem(PICKS)));
  } catch {
    return null;
  }
}

export function savePicks(picks) {
  try {
    localStorage.setItem(PICKS, JSON.stringify(picks));
  } catch {
  }
}

export function loadStations() {
  try {
    const held = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(held) ? held.filter((one) => checkStation(one).ok).map((one) => ({ ...one, own: true })) : [];
  } catch {
    return [];
  }
}

export function saveStations(stations) {
  try {
    localStorage.setItem(STORE, JSON.stringify(stations.filter((one) => one.own)));
  } catch {
  }
}
