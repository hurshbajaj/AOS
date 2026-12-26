const EARTH_KM = 6378.137;
const RAD = Math.PI / 180;

export const toScene = ({ x, y, z }) => ({ x: x / EARTH_KM, y: z / EARTH_KM, z: -y / EARTH_KM });

export function sunward(ms) {
  const days = ms / 86_400_000 + 2440587.5 - 2451545;
  const mean = (357.528 + 0.9856003 * days) * RAD;
  const along = (280.46 + 0.9856474 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * RAD;
  const tilt = 23.439 * RAD;
  return { x: Math.cos(along), y: Math.sin(tilt) * Math.sin(along), z: -Math.cos(tilt) * Math.sin(along) };
}

export function driftShare({ clockMs, burnMs, atMs }) {
  if (clockMs <= burnMs) {
    return 0;
  }
  return atMs > burnMs ? Math.min(1, (clockMs - burnMs) / (atMs - burnMs)) : 1;
}

export const runSeconds = (leadSeconds, periodMinutes) =>
  Math.max(12, Math.min(42, (leadSeconds / 60 / Math.max(1, periodMinutes || 95)) * 3.4));
