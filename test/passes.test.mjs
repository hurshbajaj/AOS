import {
  EARTH_A_KM,
  LIGHT_KMS,
  compass,
  contactSeconds,
  coverageSeconds,
  dopplerHz,
  findPasses,
  freeSpaceLossDb,
  gapsIn,
  geodeticToEcef,
  lookAngles,
  overlaps,
  schedule,
  trackOf,
} from "../src/passes/geometry.js";
import { BANDS, STATIONS, atmosphericDb, bandOf, gainDb, stationOf } from "../src/passes/stations.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const near = (a, b, slack) => Math.abs(a - b) <= slack;

{
  const equator = geodeticToEcef(0, 0, 0);
  ok("the equatorial radius comes back at the equator", near(equator.x, EARTH_A_KM, 1e-6), equator.x.toFixed(3));
  const pole = geodeticToEcef(90, 0, 0);
  ok("and the polar radius at the pole", near(pole.z, 6356.752, 1e-3), pole.z.toFixed(3));
  ok("the Earth is flattened, not round", pole.z < equator.x);
  const east = geodeticToEcef(0, 90, 0);
  ok("ninety east swings the whole radius onto y", near(east.y, EARTH_A_KM, 1e-6) && near(east.x, 0, 1e-9));
  ok("height is added along the normal", near(geodeticToEcef(0, 0, 10).x - equator.x, 10, 1e-9));
}

{
  const station = { lat: 0, lon: 0, altKm: 0 };
  ok("straight overhead reads ninety degrees",
    near(lookAngles(station, { x: EARTH_A_KM + 500, y: 0, z: 0 }).elevation, 90, 1e-9));
  ok("and the range is the height above the site",
    near(lookAngles(station, { x: EARTH_A_KM + 500, y: 0, z: 0 }).rangeKm, 500, 1e-9));
  ok("north of the site is azimuth zero",
    near(lookAngles(station, { x: EARTH_A_KM + 100, y: 0, z: 400 }).azimuth, 0, 1e-9));
  ok("east of the site is ninety",
    near(lookAngles(station, { x: EARTH_A_KM + 100, y: 400, z: 0 }).azimuth, 90, 1e-9));
  ok("south of the site is one eighty",
    near(lookAngles(station, { x: EARTH_A_KM + 100, y: 0, z: -400 }).azimuth, 180, 1e-9));
  ok("west of the site is two seventy",
    near(lookAngles(station, { x: EARTH_A_KM + 100, y: -400, z: 0 }).azimuth, 270, 1e-9));
  ok("azimuth never comes back negative",
    lookAngles(station, { x: EARTH_A_KM + 100, y: -400, z: -400 }).azimuth >= 0);

  const below = lookAngles(station, { x: -EARTH_A_KM - 500, y: 0, z: 0 });
  ok("something on the far side of the Earth is below the horizon", below.elevation < 0, below.elevation.toFixed(1));

  const polar = { lat: 90, lon: 0, altKm: 0 };
  ok("over the pole the horizon still works",
    near(lookAngles(polar, { x: 0, y: 0, z: 6356.752 + 700 }).elevation, 90, 1e-6));
}

{
  const station = { lat: 0, lon: 0, altKm: 0 };
  const geo = 42164.17;
  const overhead = lookAngles(station, { x: geo, y: 0, z: 0 });
  ok("a geostationary slot overhead sits at the zenith", near(overhead.elevation, 90, 1e-9));
  ok("and the range is the altitude", near(overhead.rangeKm, geo - EARTH_A_KM, 1e-6), overhead.rangeKm.toFixed(0));

  const away = lookAngles(station, { x: geo * Math.cos(Math.PI / 3), y: geo * Math.sin(Math.PI / 3), z: 0 });
  ok("sixty degrees off boresight it is still up, but low", away.elevation > 0 && away.elevation < 40, away.elevation.toFixed(1));
  ok("and due east of the site", near(away.azimuth, 90, 1e-9));
  ok("the slant range is longer than the sub-satellite one", away.rangeKm > overhead.rangeKm, away.rangeKm.toFixed(0));
}

{
  ok("closing on a station raises the carrier", dopplerHz(-7.5, 2.25e9) > 0);
  ok("and opening lowers it", dopplerHz(7.5, 2.25e9) < 0);
  ok("the shift is the classical one",
    near(dopplerHz(-7.5, 2.25e9), (7.5 / LIGHT_KMS) * 2.25e9, 1e-6), dopplerHz(-7.5, 2.25e9).toFixed(1));
  ok("a stationary target has none", dopplerHz(0, 8.2e9) === 0);
  ok("an S-band pass swings tens of kilohertz",
    Math.abs(dopplerHz(-7.5, 2.25e9)) > 50_000 && Math.abs(dopplerHz(-7.5, 2.25e9)) < 60_000,
    Math.round(dopplerHz(-7.5, 2.25e9)).toLocaleString());
}

{
  ok("free space loss is the textbook figure at S-band", near(freeSpaceLossDb(2000, 2.2e9), 165.3, 0.1), freeSpaceLossDb(2000, 2.2e9).toFixed(2));
  ok("and at X-band", near(freeSpaceLossDb(500, 8.2e9), 164.7, 0.1), freeSpaceLossDb(500, 8.2e9).toFixed(2));
  ok("doubling the range costs six decibels",
    near(freeSpaceLossDb(1000, 8.2e9) - freeSpaceLossDb(500, 8.2e9), 6.02, 0.01));
  ok("doubling the frequency costs the same",
    near(freeSpaceLossDb(500, 16.4e9) - freeSpaceLossDb(500, 8.2e9), 6.02, 0.01));
  ok("nothing is lost over no distance", freeSpaceLossDb(0, 8.2e9) === 0);
}

{
  ok("a thirteen metre dish is about fifty eight dBi at X-band", near(gainDb(13, 8.2e9), 58.5, 1), gainDb(13, 8.2e9).toFixed(1));
  ok("four times the area is six more decibels", near(gainDb(26, 8.2e9) - gainDb(13, 8.2e9), 6.02, 0.01));
  ok("no dish, no gain", gainDb(0, 8.2e9) === 0);
  ok("the atmosphere costs more the lower you look",
    atmosphericDb(5, bandOf("x")) > atmosphericDb(90, bandOf("x")));
  ok("and Ka pays far more for it than S", atmosphericDb(10, bandOf("ka")) > 5 * atmosphericDb(10, bandOf("s")));
}

{
  const rise = Date.UTC(2026, 11, 22, 3, 0, 0);
  const set = rise + 600_000;
  const hump = (ms) => {
    if (ms < rise || ms > set) {
      return -20;
    }
    const t = (ms - rise) / (set - rise);
    return 60 * Math.sin(Math.PI * t) - 0.001;
  };

  const found = findPasses(hump, rise - 3600_000, set + 3600_000, { stepS: 30, horizonDeg: 5, minPeakDeg: 5 });
  ok("one hump is one pass", found.length === 1, String(found.length));
  ok("the peak lands in the middle", near(found[0].peak, (rise + set) / 2, 2000), String(found[0].peak - (rise + set) / 2));
  ok("and reaches the height it should", near(found[0].peakElevation, 60, 0.01), found[0].peakElevation.toFixed(3));
  ok("the rise is where it crosses the mask, not where it leaves the ground",
    near(hump(found[0].rise), 5, 0.01), hump(found[0].rise).toFixed(3));
  ok("and the set likewise", near(hump(found[0].set), 5, 0.01), hump(found[0].set).toFixed(3));
  ok("the crossings are found far finer than the step",
    found[0].set - found[0].rise < 600_000 && found[0].set - found[0].rise > 500_000,
    `${Math.round((found[0].set - found[0].rise) / 1000)}s`);

  const shallow = findPasses((ms) => hump(ms) / 20, rise - 3600_000, set + 3600_000, { horizonDeg: 0, minPeakDeg: 5 });
  ok("a pass that never clears the minimum is not offered", shallow.length === 0);

  const already = findPasses(hump, rise + 100_000, set + 3600_000, { horizonDeg: 5, minPeakDeg: 5 });
  ok("a pass already in progress at the start is still found", already.length === 1);
  ok("and it begins at the window edge", already[0].rise === rise + 100_000);

  const cut = findPasses(hump, rise - 3600_000, rise + 300_000, { horizonDeg: 5, minPeakDeg: 5 });
  ok("one running past the end is marked clipped", cut[0]?.clipped === true);
}

{
  const pass = { rise: 1000, set: 2000 };
  const track = trackOf((at) => ({ azimuth: at / 100, elevation: 10, rangeKm: at }), pass, 10);
  ok("a track has one more point than it has steps", track.length === 11);
  ok("it starts at the rise and ends at the set", track[0].at === 1000 && track[10].at === 2000);
  ok("and nothing is invented where the propagator has nothing", trackOf(() => null, pass, 10).length === 0);
}

{
  const at = (h, m) => Date.UTC(2026, 11, 22, h, m, 0);
  const make = (id, station, from, to, peak) => ({ id, station, rise: from, set: to, peakElevation: peak });

  ok("two passes at the same time on the same dish overlap",
    overlaps(make("a", "s1", at(3, 0), at(3, 10), 40), make("b", "s1", at(3, 5), at(3, 15), 30)));
  ok("back to back is not an overlap",
    !overlaps(make("a", "s1", at(3, 0), at(3, 10), 40), make("b", "s1", at(3, 10), at(3, 20), 30)));

  const booked = schedule(
    [
      make("a", "svalbard", at(3, 0), at(3, 10), 40),
      make("b", "svalbard", at(3, 5), at(3, 15), 70),
      make("c", "svalbard", at(4, 0), at(4, 9), 20),
      make("d", "troll", at(3, 2), at(3, 12), 10),
    ],
    { turnaroundS: 0 },
  );
  ok("a clash on one dish costs one of the two", booked.taken.length === 3 && booked.dropped.length === 1,
    `${booked.taken.length} kept, ${booked.dropped.length} dropped`);
  ok("the one that ends first is kept, so the dish is free sooner",
    booked.taken.some((pass) => pass.id === "a") && booked.dropped[0].id === "b");
  ok("and the drop says what it lost to", booked.dropped[0].lostTo === "a");
  ok("another dish at the same moment is not a clash", booked.taken.some((pass) => pass.id === "d"));
  ok("the booking comes back in time order",
    booked.taken.every((pass, at_) => at_ === 0 || booked.taken[at_ - 1].rise <= pass.rise));

  const tight = schedule([make("a", "s1", at(3, 0), at(3, 10), 40), make("b", "s1", at(3, 11), at(3, 20), 30)], {
    turnaroundS: 300,
  });
  ok("a dish that cannot slew in time drops the second", tight.taken.length === 1);
  ok("with enough turnaround it keeps both",
    schedule([make("a", "s1", at(3, 0), at(3, 10), 40), make("b", "s1", at(3, 11), at(3, 20), 30)], { turnaroundS: 30 })
      .taken.length === 2);
}

{
  const at = (h, m) => Date.UTC(2026, 11, 22, h, m, 0);
  const passes = [
    { rise: at(1, 0), set: at(1, 10) },
    { rise: at(2, 0), set: at(2, 8) },
  ];
  ok("contact time is the sum of the passes", contactSeconds(passes) === 1080, String(contactSeconds(passes)));
  const stacked = [
    { rise: at(1, 0), set: at(1, 30) },
    { rise: at(1, 10), set: at(1, 40) },
  ];
  ok("two dishes on the same craft are two antenna hours", contactSeconds(stacked) === 3600);
  ok("but only forty minutes of coverage", coverageSeconds(stacked) === 2400, String(coverageSeconds(stacked)));
  ok("coverage never exceeds the window", coverageSeconds(stacked) <= (at(1, 40) - at(1, 0)) / 1000);
  ok("passes that do not touch simply add up", coverageSeconds(passes) === 1080);
  const gaps = gapsIn(passes, at(0, 0), at(3, 0));
  ok("the gaps are what is left over", gaps.length === 3, String(gaps.length));
  ok("the first runs from the window edge to the first rise", gaps[0].from === at(0, 0) && gaps[0].until === at(1, 0));
  ok("the last runs to the window edge", gaps[2].until === at(3, 0));
  ok("overlapping passes do not open a gap between them",
    gapsIn([{ rise: at(1, 0), set: at(1, 30) }, { rise: at(1, 10), set: at(1, 40) }], at(1, 0), at(1, 40)).length === 0);
}

{
  ok("the register is the whole of what was harvested, not a handful", STATIONS.length > 300, String(STATIONS.length));
  ok("every station has somewhere to be", STATIONS.every((s) => Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180));
  ok("and a usable horizon mask", STATIONS.every((s) => s.mask >= 0 && s.mask <= 45));
  ok("a dish size is carried where one was filed, and left out where it was not",
    STATIONS.some((s) => s.dishM > 0) && STATIONS.every((s) => s.dishM === undefined || s.dishM > 0));
  ok("a filed mask is told apart from the fallback",
    STATIONS.some((s) => s.filedMask) && STATIONS.some((s) => !s.filedMask));
  ok("the ids are distinct", new Set(STATIONS.map((s) => s.id)).size === STATIONS.length);
  ok("every station names the administration that filed it", STATIONS.every((s) => typeof s.place === "string" && s.place));
  ok("more than one administration is in it", new Set(STATIONS.map((s) => s.place)).size > 5);
  ok("the far north is covered", STATIONS.some((s) => s.lat > 60));
  ok("a station comes back by id", stationOf(STATIONS[0].id)?.name === STATIONS[0].name);
  ok("and an unknown one does not", stationOf("nowhere") === null);
  ok("every band names a downlink and an uplink", BANDS.every((b) => b.downHz > 0 && b.upHz > 0));
  ok("the bands run from UHF upward", BANDS[0].downHz < BANDS[BANDS.length - 1].downHz);
  ok("an unknown band falls back rather than failing", bandOf("nope").id === "s");
  ok("the compass reads the quarters", ["N", "E", "S", "W"].every((p, i) => compass(i * 90) === p));
  ok("and rounds to the nearest point", compass(23) === "NNE" && compass(359) === "N");
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
