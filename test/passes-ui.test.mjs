import { install, textOf } from "./dom-shim.mjs";

install();

const { altitudeOf, bend, nearestOnTrack, orient, renderCraft, renderSky, renderStations, renderSummary, shellOf, wedgeOf } = await import("../src/passes/view.js");
const { flush } = await import("./dom-shim.mjs");
const { STATIONS, checkStation, loadStations, saveStations } = await import("../src/passes/stations.js");

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};
const near = (a, b, slack) => Math.abs(a - b) <= slack;
const words = (node) => textOf(node).join(" ");
const flat = (node) => textOf(node).join("");

const find = (node, className, out = []) => {
  for (const child of node.children ?? []) {
    if (child.classList?.contains?.(className)) {
      out.push(child);
    }
    find(child, className, out);
  }
  return out;
};

{
  const points = [
    [0, 0],
    [100, 0],
    [100, 100],
  ];
  const track = [
    { at: 1000, azimuth: 10, elevation: 0, rangeKm: 2000, rangeRateKms: -5 },
    { at: 2000, azimuth: 50, elevation: 40, rangeKm: 1000, rangeRateKms: 0 },
    { at: 3000, azimuth: 90, elevation: 0, rangeKm: 2000, rangeRateKms: 5 },
  ];

  const start = nearestOnTrack(points, track, 0, 0);
  ok("the cursor at the first point reads the first sample", start.at === 1000 && start.elevation === 0);

  const middle = nearestOnTrack(points, track, 50, 30);
  ok("a cursor off the line snaps onto it", near(middle.x, 50, 1e-9) && near(middle.y, 0, 1e-9));
  ok("and halfway along a leg reads halfway between samples", near(middle.at, 1500, 1) && near(middle.elevation, 20, 1e-9),
    `${middle.at} ${middle.elevation}`);
  ok("range is interpolated too, not snapped", near(middle.rangeKm, 1500, 1e-9), String(middle.rangeKm));
  ok("so is range rate", near(middle.rangeRateKms, -2.5, 1e-9), String(middle.rangeRateKms));

  ok("the reported gap is the real distance to the line", near(middle.gap, 30, 1e-9), String(middle.gap));

  const second = nearestOnTrack(points, track, 130, 50);
  ok("the nearest leg wins, not the first one", near(second.x, 100, 1e-9) && near(second.y, 50, 1e-9));
  ok("and it reads from that leg's samples", near(second.at, 2500, 1), String(second.at));

  const end = nearestOnTrack(points, track, 400, 400);
  ok("past the end it clamps to the last point", near(end.x, 100, 1e-9) && near(end.y, 100, 1e-9));

  ok("a track with one point has no leg to project onto", nearestOnTrack([[0, 0]], [track[0]], 5, 5) === null);
}

{
  const wrap = [
    [0, 0],
    [100, 0],
  ];
  const across = [
    { at: 0, azimuth: 350, elevation: 10, rangeKm: 1000, rangeRateKms: 0 },
    { at: 1000, azimuth: 10, elevation: 10, rangeKm: 1000, rangeRateKms: 0 },
  ];
  const mid = nearestOnTrack(wrap, across, 50, 0);
  ok("an azimuth crossing north goes the short way round", near(mid.azimuth, 0, 1e-9), String(mid.azimuth));
  ok("and never comes back negative", mid.azimuth >= 0);

  const back = nearestOnTrack(
    wrap,
    [
      { at: 0, azimuth: 10, elevation: 10, rangeKm: 1000, rangeRateKms: 0 },
      { at: 1000, azimuth: 350, elevation: 10, rangeKm: 1000, rangeRateKms: 0 },
    ],
    50,
    0,
  );
  ok("the same holds going the other way", near(back.azimuth, 0, 1e-9), String(back.azimuth));
}

{
  const good = checkStation({ name: "Rooftop", place: "New Delhi", lat: "28.61", lon: "77.21", altKm: "0.22", mask: "10", dishM: "2.4" });
  ok("a complete site passes", good.ok);
  ok("and the numbers come through as numbers", good.station.lat === 28.61 && good.station.dishM === 2.4);
  ok("it is marked as the operator's own", good.station.own === true && good.station.operator === "Your own");
  ok("the id is derived from the name and the position", good.station.id === "own-rooftop-28617721", good.station.id);

  const bare = checkStation({ name: "Shed", lat: "51.5", lon: "-0.1" });
  ok("height, mask and dish have sensible defaults", bare.ok && bare.station.altKm === 0 && bare.station.mask === 5 && bare.station.dishM === 3);
  ok("and the place falls back to the coordinates", bare.station.place === "51.50, -0.10", bare.station.place);

  ok("a site needs a name", Boolean(checkStation({ lat: 0, lon: 0 }).errors.name));
  ok("latitude is bounded", Boolean(checkStation({ name: "x", lat: 91, lon: 0 }).errors.lat));
  ok("so is longitude", Boolean(checkStation({ name: "x", lat: 0, lon: 181 }).errors.lon));
  ok("a mask below the horizon is refused", Boolean(checkStation({ name: "x", lat: 0, lon: 0, mask: -1 }).errors.mask));
  ok("and an absurd dish", Boolean(checkStation({ name: "x", lat: 0, lon: 0, dishM: 400 }).errors.dishM));
  ok("text where a number belongs is caught", Boolean(checkStation({ name: "x", lat: "north", lon: 0 }).errors.lat));
  ok("a failed check hands back no station", checkStation({ name: "", lat: 0, lon: 0 }).station === undefined);
}

{
  const held = new Map();
  globalThis.localStorage = {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => held.set(key, String(value)),
    removeItem: (key) => held.delete(key),
  };

  ok("nothing stored is no sites", loadStations().length === 0);

  const mine = checkStation({ name: "Rooftop", lat: 28.61, lon: 77.21 }).station;
  saveStations([...STATIONS, mine]);
  const back = loadStations();
  ok("only the operator's own sites are kept", back.length === 1 && back[0].name === "Rooftop", String(back.length));
  ok("and they come back whole", back[0].lat === 28.61 && back[0].own === true);

  held.set("aos:passes:stations", "not json at all");
  ok("a corrupt store is not a crash", loadStations().length === 0);

  held.set("aos:passes:stations", JSON.stringify([{ name: "", lat: 999 }]));
  ok("nor is a store full of nonsense", loadStations().length === 0);

  delete globalThis.localStorage;
}

{
  const sites = [
    { id: "a", name: "GOLDSTONE CA", place: "USA", lat: 35.34, lon: -116.87, altKm: 0.95, mask: 5, filedMask: false },
    { id: "b", name: "NY-ALESUND", place: "NOR", lat: 78.94, lon: 11.85, altKm: 0.04, mask: 10, filedMask: true, dishM: 13 },
    { id: "c", name: "SKA116", place: "AFS", lat: -30.74, lon: 21.46, altKm: 1, mask: 5, filedMask: true, dishM: 15 },
  ];
  const mine = checkStation({ name: "Rooftop", lat: 28.61, lon: 77.21 }).station;
  let toggled = null;
  let dropped = null;
  let searched = null;
  let asked = 0;
  const draw = (over = {}) => {
    const node = document.createElement("div");
    renderStations(node, {
      stations: [...sites, mine],
      chosen: new Set(["a"]),
      counts: new Map([["a", 4]]),
      query: "",
      shown: 60,
      total: 548,
      adding: false,
      draft: {},
      errors: {},
      onToggle: (id) => {
        toggled = id;
      },
      onDrop: (id) => {
        dropped = id;
      },
      onAdd: () => {},
      onOpenForm: () => {},
      onSearch: (value) => {
        searched = value;
      },
      onMore: () => {
        asked += 1;
      },
      ...over,
    });
    return node;
  };

  const root = draw();
  ok("every site gets a row", find(root, "range__station").length === 4);
  ok("the chosen one is marked", find(root, "is-on").length === 1);
  ok("only the operator's own site can be removed", find(root, "range__drop").length === 1);
  ok("a dish is shown where one was filed and skipped where it was not",
    words(root).includes("NOR · 13 m · 10° mask") && words(root).includes("USA · 5° mask"), words(root));
  ok("the register is counted in the search box",
    find(root, "range__find-input")[0].placeholder === "Search 548 filed sites",
    find(root, "range__find-input")[0].placeholder);

  find(root, "range__drop")[0]._on.click[0]({});
  ok("removing it reports which", dropped === mine.id);
  find(root, "range__station-hit")[0]._on.click[0]({});
  ok("picking a site reports which", toggled === "a");
  const box = find(root, "range__find-input")[0];
  box.value = "gold";
  box._on.input[0]({});
  ok("typing reaches the search", searched === "gold");

  const paged = draw({ shown: 2 });
  ok("only a page of the register is drawn", find(paged, "range__station").length === 2);
  ok("and the rest are offered", words(paged).includes("2 more"), words(paged));
  find(paged, "range__more")[0]._on.click[0]({});
  ok("asking for more reports it", asked === 1);

  const grouped = draw({ stations: [{ ...mine, picked: true }, ...sites] });
  ok("a site added here is grouped apart from the register", find(grouped, "range__band").length === 2);
  ok("a group is marked by a drawing rather than a repeated word",
    find(grouped, "range__band-mark").every((node) => node._html?.includes("<svg")));
  ok("and the heading carries what is unique about that group",
    words(grouped).includes("1 booked · 1 administrations") && words(grouped).includes("3 filed · 3 administrations"),
    words(grouped));
  ok("the group name is still readable to anyone who cannot see the drawing",
    find(grouped, "range__band-mark")[0]._attr["aria-label"] === "Chosen");
  ok("nothing found says so", flat(draw({ stations: [], query: "zzz" })).includes("No filed site goes by that."));

  const open = draw({
    adding: true,
    draft: { name: "Shed" },
    errors: { lat: "Latitude runs from -90 to 90." },
  });
  ok("the form opens with a field for each thing a site needs", find(open, "range__field").length === 7);
  ok("a draft value is kept while the form is open", find(open, "range__input")[0].value === "Shed");
  ok("and the error is shown against its own field", find(open, "is-bad").length === 1);
  ok("the message itself is on screen, one letter at a time", flat(open).includes("Latitude runs from -90 to 90."));
  const message = "Latitude runs from -90 to 90.";
  ok("the message is written letter by letter, the way the profile writes its own",
    find(open, "ink").length === message.length, `${find(open, "ink").length} of ${message.length}`);
  ok("and the run ends on a letter, not a trailing space",
    find(open, "ink").slice(-1)[0].textContent === ".", find(open, "ink").slice(-1)[0].textContent);
  let added = null;
  const form = open.children.find((node) => node.tagName === "FORM");
  form._on.submit[0]({ preventDefault() {} });
  ok("submitting hands back the whole draft",
    (() => {
      const node = draw({ adding: true, draft: { name: "Shed" }, errors: {}, onAdd: (fields) => { added = fields; } });
      node.children.find((one) => one.tagName === "FORM")._on.submit[0]({ preventDefault() {} });
      return added?.name === "Shed";
    })());
}

{
  const craft = [
    { id: "a", noradId: "00001", name: "STARLINK-1", inclination: 53.2, period: 5600 },
    { id: "b", noradId: "00002", name: "GPS BIIF-1", inclination: 55, period: 43000 },
    { id: "c", noradId: "00003", name: "INTELSAT 22", inclination: 0.1, period: 86160 },
  ];
  ok("a low orbit is low Earth", shellOf(93) === "Low Earth");
  ok("a navigation orbit is medium Earth", shellOf(718) === "Medium Earth");
  ok("and a day-long one is geosynchronous", shellOf(1436) === "Geosynchronous and beyond");

  const root = document.createElement("div");
  let searched = null;
  let asked = 0;
  const draw = (over = {}) => {
    const node = document.createElement("div");
    renderCraft(node, {
      craft,
      chosen: new Set(),
      query: "",
      state: "ready",
      shown: 60,
      total: 15744,
      onToggle: () => {},
      onSearch: (value) => {
        searched = value;
      },
      onMore: () => {
        asked += 1;
      },
      ...over,
    });
    return node;
  };

  renderCraft(root, {
    craft,
    chosen: new Set(["a"]),
    query: "",
    state: "ready",
    shown: 60,
    total: 15744,
    onToggle: () => {},
    onSearch: (value) => {
      searched = value;
    },
    onMore: () => {},
  });
  ok("the whole catalogue is counted in the head", words(root).includes("15,744 tracked"), words(root));
  ok("the list groups by shell", find(root, "range__band").length === 3);
  ok("each shell says how many there are, how long they take and how high they fly",
    words(root).includes("1 · 93 min · 438 km up") && words(root).includes("1 · 11.9 h · 20,150 km up"),
    find(root, "range__band-note").map((node) => node.textContent).join(" | "));
  ok("altitude follows from the period", Math.round(altitudeOf(5580)) === 421, String(Math.round(altitudeOf(5580))));
  ok("and a sidereal day gives the geostationary height",
    Math.abs(altitudeOf(86164) - 35786) < 1, altitudeOf(86164).toFixed(0));
  ok("every row carries its catalogue number", words(root).includes("53.2° · 93 min · 00001"), words(root));
  const box = find(root, "range__find-input")[0];
  box.value = "iss";
  box._on.input[0]({});
  ok("typing reaches the search", searched === "iss");
  ok("nothing is offered for adding elements here", find(root, "range__add").length === 0);

  const paged = draw({ shown: 2 });
  ok("only a page is drawn", find(paged, "range__craft").length === 2);
  ok("and the rest are offered", words(paged).includes("1 more"), words(paged));
  find(paged, "range__more")[0]._on.click[0]({});
  ok("asking for more reports it", asked === 1);
  ok("a full page offers nothing more", find(draw({ shown: 60 }), "range__more").length === 0);

  const chosen = draw({ chosen: new Set(["b"]), craft: [{ ...craft[1], picked: true }, craft[0], craft[2]] });
  ok("a chosen craft is grouped apart so it cannot scroll away",
    find(chosen, "range__band-mark")[0]._attr["aria-label"] === "Chosen");
  ok("and the heading counts it against the limit", words(chosen).includes("1 of 10 picked"), words(chosen));

  ok("while the catalogue loads it says so", flat(draw({ state: "loading" })).includes("Reading the catalogue."));
  ok("and a failure says to reload", flat(draw({ state: "failed" })).includes("could not be reached"));
  ok("no hit says nothing goes by that",
    flat(draw({ craft: [], query: "zzzz" })).includes("Nothing tracked goes by that name or number."));
}

{
  const BANDS = (await import("../src/passes/stations.js")).BANDS;
  const track = Array.from({ length: 41 }, (_, i) => ({
    at: 1e12 + i * 1000,
    azimuth: 138 + i * 0.025,
    elevation: 6.9 + i * 0.002,
    rangeKm: 40900,
    rangeRateKms: 0.04,
  }));
  const pass = {
    craftName: "GEO", stationName: "S", rise: track[0].at, set: track[40].at, peak: track[20].at,
    peakElevation: 7, riseAzimuth: 138, setAzimuth: 139, peakAzimuth: 138,
    minRangeKm: 40857, maxRangeKm: 41098, closingKms: 0.04, openingKms: 0.05, track,
  };
  const root = document.createElement("div");
  renderSky(root, { pass, station: { name: "S", dishM: 13 }, band: BANDS[1] });
  const hold = root.children.find((node) => node.classList.contains("range__sky-hold"));
  const plot = hold.children.find((node) => node.classList.contains("range__sky"));
  const cross = plot.children.find((node) => node.classList.contains("range__cross"));
  const read = hold.children.find((node) => node.classList.contains("range__read"));
  plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 260, height: 260, right: 260, bottom: 260 });

  ok("the readout stays out of the way until the pointer arrives", read.hidden === true);
  plot._on.pointerenter[0]({});
  const probe = (x, y) => {
    plot._on.pointermove[0]({ clientX: x, clientY: y });
    flush();
    return {
      x: cross.children[1]._attr.x1,
      y: cross.children[0]._attr.y1,
      text: textOf(read).join(" | "),
    };
  };

  const one = probe(80, 80);
  ok("the crosshair sits exactly under the pointer", one.x === 80 && one.y === 80, `${one.x},${one.y}`);
  ok("and it lights up", cross.classList.contains("is-lit"));
  ok("the readout names the direction being looked at", one.text.startsWith("NW 315° · 32.1° up"), one.text);

  const two = probe(170, 110);
  ok("moving the pointer moves the crosshair, even over a track that does not move",
    two.x === 170 && two.y === 110, `${two.x},${two.y}`);
  ok("and the direction changes with it", two.text.startsWith("ENE 63°"), two.text);

  ok("the centre of the plot is the zenith, where no direction applies", probe(130, 130).text.startsWith("overhead · 90.0° up"));
  ok("the rim is the horizon", probe(130, 20).text.includes("0.0° up"));

  const out = probe(255, 255);
  ok("past the horizon the crosshair is pulled back to it",
    Math.round(Math.hypot(out.x - 130, out.y - 130)) === 110, String(Math.hypot(out.x - 130, out.y - 130)));
  ok("and still reads zero elevation", out.text.includes("0.0° up"));

  ok("the track figures ride on one line under it", out.text.includes("40,900 km") && read.children.length === 2, String(read.children.length));

  plot._on.pointerleave[0]({});
  ok("leaving puts it away", read.hidden === true && !cross.classList.contains("is-lit"));
}

{
  ok("no turn draws nothing", wedgeOf(130, 130, 260, 0) === "");
  ok("a quarter turn starts due north", wedgeOf(130, 130, 260, 90).includes("L130 -130"));
  ok("and ends due east", wedgeOf(130, 130, 260, 90).includes("390.00 130.00"));
  ok("under a half turn takes the short way round", wedgeOf(130, 130, 260, 90).includes("0 0 1"));
  ok("over a half turn takes the long way", wedgeOf(130, 130, 260, 270).includes("0 1 1"));
  ok("a full turn is a closed circle with no seam",
    wedgeOf(130, 130, 260, 360) === "M-130 130A260 260 0 1 1 390 130A260 260 0 1 1 -130 130Z");
  ok("past a full turn is still the full circle", wedgeOf(130, 130, 260, 400) === wedgeOf(130, 130, 260, 360));
  ok("a negative turn draws nothing", wedgeOf(130, 130, 260, -10) === "");
}

{
  const from = [[0, 0], [50, 0], [100, 0]];
  const to = [[0, 100], [50, 100], [100, 100]];
  const near = (a, b) => Math.abs(a - b) < 1e-6;

  ok("at the start the curve is exactly where it was",
    bend(from, to, 0).every(([x, y], at) => near(x, from[at][0]) && near(y, from[at][1])));
  ok("at the end it is exactly where it is going",
    bend(from, to, 1).every(([x, y], at) => near(x, to[at][0]) && near(y, to[at][1])));

  const half = bend(from, to, 0.5);
  ok("the leading point is further along than the trailing one", half[0][1] > half[2][1],
    `${half[0][1].toFixed(1)} vs ${half[2][1].toFixed(1)}`);
  const lag = half[0][1] - half[2][1];
  ok("so it flows across rather than sliding as one piece", lag > 8, lag.toFixed(1));
  ok("but not so far that it reads as rubber", lag < 35, lag.toFixed(1));
  const sideways = (p, at) => {
    const dx = to[at][0] - from[at][0];
    const dy = to[at][1] - from[at][1];
    const span = Math.hypot(dx, dy) || 1;
    return ((p[at][0] - from[at][0]) * -dy + (p[at][1] - from[at][1]) * dx) / span;
  };
  const offs = half.map((_, at) => sideways(half, at)).filter((v) => Math.abs(v) > 0.01);
  ok("the whole run bows the same way, so it reads as one curve and not an S",
    new Set(offs.map(Math.sign)).size === 1, offs.map((v) => v.toFixed(1)).join(", "));
  ok("and the bow is a lean, not a swing", Math.max(...offs.map(Math.abs)) < 20,
    Math.max(...offs.map(Math.abs)).toFixed(1));
  ok("while a point that has arrived sits on its mark", near(bend(from, to, 1)[1][0], 50));

  const rising = [[20, 40], [60, 20], [100, 40]];
  const setting = [[100, 45], [60, 25], [20, 45]];
  const travel = (a, b) => a.reduce((sum, [x, y], at) => sum + Math.hypot(b[at][0] - x, b[at][1] - y), 0);
  ok("a pass running the other way is turned round before it is tweened",
    travel(orient(rising, setting), setting) < travel(rising, setting) / 5,
    `${travel(orient(rising, setting), setting).toFixed(0)} against ${travel(rising, setting).toFixed(0)}`);
  ok("so the curve does not shear across the plot",
    bend(rising, setting, 0.5).every(([x]) => x > 10 && x < 110));
  ok("and it still lands exactly where it is going",
    bend(rising, setting, 1).every(([x, y], at) => near(x, setting[at][0]) && near(y, setting[at][1])));
  ok("one running the same way is left alone", orient(rising, rising)[0][0] === rising[0][0]);

  const short = bend([[0, 0], [10, 0]], [[0, 10], [5, 10], [10, 10]], 1);
  ok("tracks of different lengths still land on the longer one", short.length === 3);
  ok("and land on it exactly", short.every(([x, y], at) => near(y, 10) && near(x, [0, 5, 10][at])));
}

{
  const MINUTE = 60_000;
  const T0 = Date.UTC(2026, 11, 25, 0, 0, 0);
  const UNTIL = T0 + 24 * 60 * MINUTE;
  const node = document.createElement("div");
  renderSummary(node, {
    passes: [{ id: "p1", rise: T0, set: T0 + 10 * MINUTE, closingKms: -6, openingKms: 6, peakElevation: 40 }],
    dropped: [],
    gaps: [],
    stations: [{ id: "s1", name: "METSAHOVI" }],
    from: T0,
    until: UNTIL,
    band: { id: "s", name: "S", downHz: 2.2e9 },
    bands: [{ id: "s", name: "S" }, { id: "x", name: "X" }],
    hours: 24,
    onBand: () => {},
    onHours: () => {},
  });

  const groups = find(node, "range__segmented");
  ok("the window and band controls are still there", groups.length === 2);
  ok("the pass count is still reported", flat(node).includes("Passes"));
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
