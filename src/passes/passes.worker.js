import { findPasses, geodeticToEcef, lookAngles, trackOf } from "./geometry.js";

const SATELLITE = "https://esm.sh/satellite.js@5.0.0";
let sgp4 = null;

const load = async () => {
  if (!sgp4) {
    sgp4 = await import(SATELLITE);
  }
  return sgp4;
};

self.addEventListener("message", async (event) => {
  const { craft = [], stations = [], fromMs, hours = 24, stepS = 30, minPeakDeg = 5 } = event.data ?? {};
  try {
    const { twoline2satrec, propagate, gstime, eciToEcf } = await load();
    const untilMs = fromMs + hours * 3600 * 1000;
    const step = stepS * 1000;
    const frames = Math.floor((untilMs - fromMs) / step) + 1;

    const sites = stations.map((station) => ({
      ...station,
      ecef: geodeticToEcef(station.lat, station.lon, station.altKm ?? 0),
    }));

    const out = [];
    let done = 0;

    for (const one of craft) {
      const satrec = twoline2satrec(one.tle[0], one.tle[1]);
      if (!satrec || satrec.error) {
        done += 1;
        self.postMessage({ stage: "progress", done, total: craft.length });
        continue;
      }

      const ecefAt = (ms) => {
        const when = new Date(ms);
        const state = propagate(satrec, when);
        if (!state?.position) {
          return null;
        }
        return eciToEcf(state.position, gstime(when));
      };

      const grid = new Array(frames);
      for (let i = 0; i < frames; i += 1) {
        grid[i] = ecefAt(fromMs + i * step);
      }

      for (const station of sites) {
        const horizon = station.mask ?? 5;
        const elevationAt = (ms) => {
          const slot = (ms - fromMs) / step;
          const whole = Math.round(slot);
          const cached = Math.abs(slot - whole) < 1e-9 ? grid[whole] : null;
          const ecef = cached ?? ecefAt(ms);
          return ecef ? lookAngles(station, ecef).elevation : -90;
        };
        const sample = (ms) => {
          const ecef = ecefAt(ms);
          if (!ecef) {
            return null;
          }
          const look = lookAngles(station, ecef);
          const ahead = ecefAt(ms + 1000);
          return { ...look, rangeRateKms: ahead ? lookAngles(station, ahead).rangeKm - look.rangeKm : 0 };
        };

        for (const pass of findPasses(elevationAt, fromMs, untilMs, { stepS, horizonDeg: horizon, minPeakDeg })) {
          const track = trackOf(sample, pass, 40);
          if (!track.length) {
            continue;
          }
          const top = sample(pass.peak);
          out.push({
            id: `${one.id}@${station.id}@${Math.round(pass.rise / 1000)}`,
            craft: one.id,
            craftName: one.name,
            station: station.id,
            stationName: station.name,
            rise: pass.rise,
            set: pass.set,
            peak: pass.peak,
            peakElevation: pass.peakElevation,
            clipped: Boolean(pass.clipped),
            continuous: pass.rise <= fromMs && pass.set >= untilMs,
            riseAzimuth: track[0].azimuth,
            setAzimuth: track[track.length - 1].azimuth,
            peakAzimuth: top?.azimuth ?? 0,
            minRangeKm: Math.min(...track.map((point) => point.rangeKm)),
            maxRangeKm: Math.max(...track.map((point) => point.rangeKm)),
            closingKms: Math.min(...track.map((point) => point.rangeRateKms)),
            openingKms: Math.max(...track.map((point) => point.rangeRateKms)),
            track,
          });
        }
      }

      done += 1;
      self.postMessage({ stage: "progress", done, total: craft.length });
    }

    out.sort((a, b) => a.rise - b.rise);
    self.postMessage({ stage: "done", passes: out, from: fromMs, until: untilMs });
  } catch (error) {
    self.postMessage({ stage: "done", error: String(error?.message ?? error) });
  }
});
