import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODULE = `${ROOT}src/data/stations.js`;
const VENV = `${ROOT}data/itu/venv`;
const SHELVES = ["ific10", "ific91"];
const WINDOW = Number(process.env.ITU_WINDOW ?? 180);
const AHEAD = 10;

const say = (text) => console.error(`[itu] ${text}`);

async function python() {
  if (!existsSync(`${VENV}/bin/python`)) {
    say("building the reader");
    await mkdir(`${ROOT}data/itu`, { recursive: true });
    execFileSync("python3", ["-m", "venv", VENV], { stdio: "inherit" });
    execFileSync(`${VENV}/bin/pip`, ["-q", "install", "access-parser"], { stdio: "inherit" });
  }
  return `${VENV}/bin/python`;
}

async function published(number) {
  for (const shelf of SHELVES) {
    try {
      const response = await fetch(`https://www.itu.int/sns/${shelf}/ific${number}.zip`, { method: "HEAD" });
      if (response.ok) {
        return true;
      }
    } catch {
    }
  }
  return false;
}

async function main() {
  const held = existsSync(MODULE) ? await import(MODULE) : { default: [], CIRCULARS: [0, 0] };
  const last = held.CIRCULARS?.[1] ?? 0;

  let newest = last;
  for (let next = last + 1; next <= last + AHEAD; next += 1) {
    if (!(await published(next))) {
      break;
    }
    newest = next;
  }

  if (newest <= last) {
    say(`nothing newer than circular ${last}`);
    return;
  }

  say(`circulars ${last + 1} to ${newest}`);
  const run = spawnSync(await python(), [`${ROOT}scripts/itu-stations.py`, String(last + 1), String(newest)], {
    maxBuffer: 256 * 1024 * 1024,
    encoding: "utf8",
  });
  if (run.status !== 0) {
    say(`the harvest failed: ${run.stderr?.trim().split("\n").slice(-1)[0] ?? "no output"}`);
    process.exitCode = 1;
    return;
  }

  const fresh = JSON.parse(run.stdout).stations;
  const floor = newest - WINDOW;
  const kept = new Map();
  for (const one of held.default ?? []) {
    if ((one.circular ?? last) > floor) {
      kept.set(one.id, one);
    }
  }

  const slug = (text) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "site";

  let added = 0;
  for (const row of fresh) {
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon) || Math.abs(row.lat) > 90 || Math.abs(row.lon) > 180) {
      continue;
    }
    const id = `itu-${slug(row.name)}-${Math.abs(Math.round(row.lat * 100))}${Math.abs(Math.round(row.lon * 100))}`;
    const station = {
      id,
      name: row.name,
      place: row.adm ?? "—",
      lat: row.lat,
      lon: row.lon,
      altKm: Math.max(0, Number(row.altKm) || 0),
      mask: row.mask === null || row.mask === undefined ? 5 : Math.min(45, Math.max(0, Math.round(row.mask * 10) / 10)),
      filedMask: row.mask !== null && row.mask !== undefined,
      circular: row.circular ?? newest,
    };
    if (row.dishM) {
      station.dishM = Math.round(row.dishM * 100) / 100;
    }
    if (row.networks?.length) {
      station.networks = row.networks.slice(0, 6);
    }
    if (!kept.has(id)) {
      added += 1;
    }
    kept.set(id, station);
  }

  const stations = [...kept.values()].sort((a, b) => a.name.localeCompare(b.name));
  const oldest = stations.reduce((low, one) => Math.min(low, one.circular ?? newest), newest);
  const body = stations.map((one) => `  ${JSON.stringify(one)},`).join("\n");
  writeFileSync(
    MODULE,
    `export const CIRCULARS = [${oldest},${newest}];
export const REFRESHED = ${JSON.stringify(new Date().toISOString())};

export default [
${body}
];
`,
  );
  say(`${stations.length} sites, ${added} new, window back to circular ${oldest}`);
}

main();
