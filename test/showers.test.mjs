import { SHOWERS, activeShower, dayOfYear, radiantDirection, radiantLabel, rateOn, secondsBetween } from "../src/orbital/showers.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};

const on = (month, day) => new Date(Date.UTC(2026, month - 1, day));
const find = (id) => SHOWERS.find((s) => s.id === id);

{
  ok("every shower names a radiant on the sky", SHOWERS.every((s) => s.ra >= 0 && s.ra < 360 && Math.abs(s.dec) <= 90));
  ok("and a rate at its peak", SHOWERS.every((s) => s.zhr > 0));
  ok("the ids are distinct", new Set(SHOWERS.map((s) => s.id)).size === SHOWERS.length);
  ok("January starts at day one", dayOfYear(on(1, 1)) === 1, String(dayOfYear(on(1, 1))));
  ok("and December ends near 365", dayOfYear(on(12, 31)) === 365, String(dayOfYear(on(12, 31))));
}

{
  const perseids = find("perseids");
  ok("a shower peaks at its peak", rateOn(perseids, on(8, 12)) === perseids.zhr, String(rateOn(perseids, on(8, 12))));
  ok("is running either side of it", rateOn(perseids, on(8, 1)) > 0 && rateOn(perseids, on(8, 20)) > 0);
  ok("and is silent out of season", rateOn(perseids, on(3, 1)) === 0);
  ok("climbing towards the peak", rateOn(perseids, on(8, 10)) > rateOn(perseids, on(8, 1)));
  ok("and falling away after it", rateOn(perseids, on(8, 20)) < rateOn(perseids, on(8, 14)));
}

{
  const quads = find("quadrantids");
  ok("a shower spanning new year runs in December", rateOn(quads, on(12, 30)) > 0, String(rateOn(quads, on(12, 30))));
  ok("and still runs in January", rateOn(quads, on(1, 2)) > 0, String(rateOn(quads, on(1, 2))));
  ok("peaking on the right side of midnight", rateOn(quads, on(1, 3)) === quads.zhr);
  ok("and is silent in between seasons", rateOn(quads, on(6, 1)) === 0);
  ok("the window does not wrap the whole year", rateOn(quads, on(1, 20)) === 0, String(rateOn(quads, on(1, 20))));
}

{
  ok("mid-August picks the Perseids", activeShower(on(8, 12))?.id === "perseids", activeShower(on(8, 12))?.id);
  ok("mid-December picks the Geminids", activeShower(on(12, 14))?.id === "geminids", activeShower(on(12, 14))?.id);

  const solstice = activeShower(on(12, 22));
  ok("the Ursid peak picks the Ursids, weak as they are", solstice?.id === "ursids", solstice?.id);
  ok("and reports the rate it is running at", solstice.rate === find("ursids").zhr, String(solstice?.rate));

  ok("a quiet date has no shower at all", activeShower(on(3, 10)) === null);
  ok("which is a fair description of early March", activeShower(on(3, 1)) === null);
}

{
  for (const shower of SHOWERS) {
    const v = radiantDirection(shower);
    const size = Math.hypot(v.x, v.y, v.z);
    if (Math.abs(size - 1) > 1e-9) {
      ok(`${shower.id} radiant is a unit vector`, false, String(size));
    }
  }
  ok("every radiant is a unit vector", true);

  const equinox = radiantDirection({ ra: 0, dec: 0 });
  ok("the equinox is left where it is by the tilt", Math.abs(equinox.x - 1) < 1e-12 && Math.abs(equinox.y) < 1e-12 && Math.abs(equinox.z) < 1e-12);

  const pole = radiantDirection({ ra: 0, dec: 90 });
  ok("the celestial pole tilts by the obliquity", Math.abs((Math.acos(pole.z) * 180) / Math.PI - 23.4393) < 1e-6, String((Math.acos(pole.z) * 180) / Math.PI));

  ok("the Ursid radiant reads as an observer would write it", radiantLabel(find("ursids")) === "14h 28m +75.8°", radiantLabel(find("ursids")));
  ok("and a southern radiant carries its sign", radiantLabel(find("delta-aquariids")).includes("−16.4°"), radiantLabel(find("delta-aquariids")));
}

{
  const mean = (shower, pace) => Array.from({ length: 20000 }, () => secondsBetween(shower, pace)).reduce((sum, gap) => sum + gap, 0) / 20000;
  const busy = mean({ rate: 120 }, 1);
  ok("120 an hour is one every half minute", Math.abs(busy - 30) < 1.5, String(busy));
  const quiet = mean({ rate: 12 }, 1);
  ok("a tenth of the rate waits ten times as long", Math.abs(quiet / busy - 10) < 0.8, String(quiet / busy));
}

{
  let frame = null;
  const pen = new Proxy({}, { get: (_, key) => (key === "createLinearGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.requestAnimationFrame = (step) => {
    frame = step;
  };
  const { Sky } = await import("../src/profile/sky.js");
  const watch = (when) => {
    const sky = new Sky({ clientWidth: 1200, clientHeight: 800, getContext: () => pen }, when);
    const seen = new Set();
    sky.stars = [];
    sky.start();
    const from = sky.last;
    for (let at = 1; at <= 20000; at += 1) {
      frame(from + at * 50);
      sky.meteors.forEach((streak) => seen.add(streak));
    }
    return [...seen];
  };
  ok("the page sky is empty of meteors on a quiet date", watch(on(3, 10)).length === 0);
  const geminids = watch(on(12, 14));
  const lyrids = watch(on(4, 22));
  ok("and busy at the Geminid peak", geminids.length > 150, String(geminids.length));
  ok("a weaker shower shows fewer", lyrids.length > 0 && lyrids.length < geminids.length / 3, `${lyrids.length} against ${geminids.length}`);
  const { ra, dec } = find("geminids");
  const x = (ra / 360) * 1200;
  const y = ((90 - dec) / 180) * 800;
  ok("every streak runs straight away from the radiant", geminids.every((s) => {
    const far = Math.hypot(s.x - x, s.y - y);
    return Math.abs((s.x - x) * s.dx + (s.y - y) * s.dy - far) < 1e-6;
  }));
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
