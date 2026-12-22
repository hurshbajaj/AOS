import { readFileSync, writeFileSync } from "node:fs";

const SOURCE = process.argv[2];
const TARGET = process.argv[3] ?? "src/data/stations.js";

if (!SOURCE) {
  console.error("usage: node scripts/stations-module.mjs <harvest.json> [target]");
  process.exit(1);
}

const harvest = JSON.parse(readFileSync(SOURCE, "utf8"));

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "site";

const seen = new Set();
const stations = [];

for (const row of harvest.stations) {
  if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon) || Math.abs(row.lat) > 90 || Math.abs(row.lon) > 180) {
    continue;
  }
  const id = `itu-${slug(row.name)}-${Math.abs(Math.round(row.lat * 100))}${Math.abs(Math.round(row.lon * 100))}`;
  if (seen.has(id)) {
    continue;
  }
  seen.add(id);
  const station = {
    id,
    name: row.name,
    place: row.adm ?? "—",
    lat: row.lat,
    lon: row.lon,
    altKm: Math.max(0, Number(row.altKm) || 0),
    mask: row.mask === null || row.mask === undefined ? 5 : Math.min(45, Math.max(0, Math.round(row.mask * 10) / 10)),
    filedMask: row.mask !== null && row.mask !== undefined,
  };
  if (row.dishM) {
    station.dishM = Math.round(row.dishM * 100) / 100;
  }
  if (row.networks?.length) {
    station.networks = row.networks.slice(0, 6);
  }
  stations.push(station);
}

stations.sort((a, b) => a.name.localeCompare(b.name));

const body = stations.map((one) => `  ${JSON.stringify(one)},`).join("\n");
const text = `export const CIRCULARS = ${JSON.stringify(harvest.circulars)};

export default [
${body}
];
`;

writeFileSync(TARGET, text);
console.error(`${stations.length} sites written to ${TARGET}`);
