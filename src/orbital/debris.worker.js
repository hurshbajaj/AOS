import { sceneRadius } from "./data.js";
import { geodetic } from "./world.js";

const SATELLITE = "https://esm.sh/satellite.js@5.0.0";

const STEP_MS = 10_000;

let sgp4 = null;

const load = async () => {
  if (!sgp4) {
    sgp4 = await import(SATELLITE);
  }
  return sgp4;
};

const groups = new Map();

function sceneAt(satrec, when, { propagate, gstime, eciToGeodetic }) {
  const state = propagate(satrec, when);
  if (!state?.position) {
    return null;
  }
  const geo = eciToGeodetic(state.position, gstime(when));
  if (!Number.isFinite(geo.height) || !Number.isFinite(geo.latitude) || !Number.isFinite(geo.longitude)) {
    return null;
  }
  const latitude = (geo.latitude * 180) / Math.PI;
  const longitude = (((geo.longitude * 180) / Math.PI + 540) % 360) - 180;
  return geodetic(latitude, longitude, sceneRadius(geo.height));
}

function prepare(objects, { twoline2satrec, propagate, gstime, eciToGeodetic }) {
  const now = new Date();
  const byGroup = new Map();
  let dropped = 0;

  for (const object of objects) {
    const satrec = twoline2satrec(object.tle[0], object.tle[1]);
    if (!satrec || satrec.error) {
      dropped += 1;
      continue;
    }
    if (!sceneAt(satrec, now, { propagate, gstime, eciToGeodetic })) {
      dropped += 1;
      continue;
    }
    let bucket = byGroup.get(object.group);
    if (!bucket) {
      bucket = [];
      byGroup.set(object.group, bucket);
    }
    bucket.push({ satrec, name: object.name });
  }

  groups.clear();
  for (const [group, members] of byGroup) {
    groups.set(group, {
      members,
      positions: new Float32Array(members.length * 3),
      velocities: new Float32Array(members.length * 3),
      fresh: new Uint8Array(members.length),
    });
  }
  return dropped;
}

function step(when) {
  const library = sgp4;
  const at = new Date(when);
  const ahead = new Date(when + STEP_MS);
  const perSecond = STEP_MS / 1000;
  const out = {};
  let stale = 0;

  for (const [group, held] of groups) {
    const { members, positions, velocities, fresh } = held;
    for (let index = 0; index < members.length; index += 1) {
      const here = sceneAt(members[index].satrec, at, library);
      if (!here) {
        if (fresh[index]) {
          stale += 1;
        }
        continue;
      }
      const next = sceneAt(members[index].satrec, ahead, library);
      const base = index * 3;
      positions[base] = here.x;
      positions[base + 1] = here.y;
      positions[base + 2] = here.z;
      if (next) {
        velocities[base] = (next.x - here.x) / perSecond;
        velocities[base + 1] = (next.y - here.y) / perSecond;
        velocities[base + 2] = (next.z - here.z) / perSecond;
      } else {
        velocities[base] = 0;
        velocities[base + 1] = 0;
        velocities[base + 2] = 0;
      }
      fresh[index] = 1;
    }
    out[group] = {
      positions: positions.slice(),
      velocities: velocities.slice(),
      count: members.length,
    };
  }
  return { groups: out, stale };
}

self.addEventListener("message", async (event) => {
  const message = event.data ?? {};
  try {
    const library = await load();

    if (message.kind === "load") {
      const dropped = prepare(message.objects ?? [], library);
      self.postMessage({
        kind: "loaded",
        dropped,
        counts: Object.fromEntries([...groups].map(([group, held]) => [group, held.members.length])),
        names: Object.fromEntries([...groups].map(([group, held]) => [group, held.members.map((m) => m.name)])),
      });
      return;
    }

    if (message.kind === "at") {
      const { groups: painted, stale } = step(message.when);
      const transfer = [];
      for (const part of Object.values(painted)) {
        transfer.push(part.positions.buffer, part.velocities.buffer);
      }
      self.postMessage({ kind: "frame", simTime: message.simTime, groups: painted, stale }, transfer);
      return;
    }
  } catch (error) {
    self.postMessage({ kind: "failed", why: String(error?.message ?? error) });
  }
});
