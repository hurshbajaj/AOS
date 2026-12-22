import { CLOUDS, DebrisField, extrapolate } from "../src/orbital/debris.js";
import { EARTH_RADIUS_KM, sceneRadius } from "../src/orbital/data.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

{
  const positions = new Float32Array([1, 2, 3, 10, 20, 30]);
  const velocities = new Float32Array([0.5, 0.5, 0.5, -1, -2, -3]);
  const target = new Float32Array(6);

  const written = extrapolate(positions, velocities, 2, target, 2);
  ok("every fragment is written", written === 2, `${written} points`);
  ok("the first steps along its velocity", near(target[0], 2, 1e-6) && near(target[2], 4, 1e-6), `${target[0]}, ${target[2]}`);
  ok("and so does the second, backwards", near(target[3], 8, 1e-6) && near(target[5], 24, 1e-6), `${target[3]}, ${target[5]}`);

  const standing = new Float32Array(6);
  extrapolate(positions, velocities, 0, standing, 2);
  ok("no elapsed time copies the solution untouched", standing.every((value, at) => near(value, positions[at], 1e-6)));
}

{
  const positions = new Float32Array([1, 1, 1, 2, 2, 2, 3, 3, 3]);
  const velocities = new Float32Array(9);
  const small = new Float32Array(3);
  ok("a short target clips rather than overruns", extrapolate(positions, velocities, 1, small, 3) === 1);

  const roomy = new Float32Array(30);
  ok("an overstated count clips to the solution", extrapolate(positions, velocities, 1, roomy, 10) === 3);
  ok("and leaves the rest of the target alone", roomy.slice(9).every((value) => value === 0));
}

{
  const altitudeKm = 500;
  const orbitKm = EARTH_RADIUS_KM + altitudeKm;
  const speedKms = Math.sqrt(398600.4418 / orbitKm);
  const windowS = 8.4;
  const travelledKm = speedKms * windowS;

  const sweep = travelledKm / orbitKm;
  const errorKm = orbitKm * (1 - Math.cos(sweep / 2));

  const errorScene = (errorKm / EARTH_RADIUS_KM) * (sceneRadius(altitudeKm) - 1) / (altitudeKm / EARTH_RADIUS_KM);

  ok("a fragment covers a sane distance between solutions", near(travelledKm, 64, 3), `${travelledKm.toFixed(1)} km`);
  ok("the straight line misses the arc by metres, not kilometres", errorKm < 0.5, `${(errorKm * 1000).toFixed(0)} m`);
  ok("which is far below a pixel in scene units", errorScene < 1e-4, errorScene.toExponential(1));
}

{
  const field = new DebrisField();
  ok("a fresh field is idle", field.state === "idle");
  ok("and is not ready", field.ready === false);
  ok("with nothing tracked", field.total === 0);
  ok("and paints nothing before a solution lands", field.paint("fengyun-1c-debris", 0, new Float32Array(9)) === 0);

  field.clouds = CLOUDS.map((cloud) => ({ ...cloud, ok: true }));
  field.counts = { "fengyun-1c-debris": 1986, "cosmos-2251-debris": 582, "iridium-33-debris": 109 };
  field.dropped = 14;
  field.state = "ready";

  const described = field.describe();
  ok("the total is the sum of the clouds", described.total === 2677, String(described.total));
  ok("every cloud is described", described.clouds.length === 3, `${described.clouds.length} clouds`);
  ok("each one carries the event that made it", described.clouds.every((cloud) => cloud.event.length > 0));
  ok("and the count it actually resolved", described.clouds[0].tracked === field.counts[described.clouds[0].group]);
  ok("fragments with no solution are reported, not hidden", described.dropped === 14);
}

{
  ok("the clouds are the three real fragment events", CLOUDS.length === 3, `${CLOUDS.length} clouds`);
  ok("each names a catalogue group", CLOUDS.every((cloud) => /-debris$/.test(cloud.group)));
  ok("each has its own colour", new Set(CLOUDS.map((cloud) => cloud.colour)).size === 3);
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
