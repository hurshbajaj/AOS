const CLOCK_M = 1.1;
const EPHEMERIS_M = 0.8;
const TROPOSPHERE_M = 0.2;
const MULTIPATH_M = 0.2;
const RECEIVER_M = 0.1;
const QUIET_IONOSPHERE_M = 7.0;

export function userRangeErrorM(kp = 0) {
  const level = Math.min(9, Math.max(0, Number.isFinite(kp) ? kp : 0));
  const ionosphere = QUIET_IONOSPHERE_M * (1 + 0.15 * level);
  return Math.sqrt(
    CLOCK_M * CLOCK_M +
      EPHEMERIS_M * EPHEMERIS_M +
      TROPOSPHERE_M * TROPOSPHERE_M +
      MULTIPATH_M * MULTIPATH_M +
      RECEIVER_M * RECEIVER_M +
      ionosphere * ionosphere,
  );
}

function invert4(matrix) {
  const a = matrix.map((row) => row.slice());
  const b = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  for (let col = 0; col < 4; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 4; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(a[pivot][col]) < 1e-12) {
      return null;
    }
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const scale = 1 / a[col][col];
    for (let k = 0; k < 4; k += 1) {
      a[col][k] *= scale;
      b[col][k] *= scale;
    }
    for (let row = 0; row < 4; row += 1) {
      if (row === col) {
        continue;
      }
      const factor = a[row][col];
      if (factor === 0) {
        continue;
      }
      for (let k = 0; k < 4; k += 1) {
        a[row][k] -= factor * a[col][k];
        b[row][k] -= factor * b[col][k];
      }
    }
  }
  return b;
}

export function positionDilution(sightlines) {
  if (!sightlines || sightlines.length < 4) {
    return null;
  }
  const normal = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (const line of sightlines) {
    const length = Math.hypot(line.x, line.y, line.z);
    if (!(length > 0)) {
      return null;
    }
    const row = [line.x / length, line.y / length, line.z / length, 1];
    for (let i = 0; i < 4; i += 1) {
      for (let j = 0; j < 4; j += 1) {
        normal[i][j] += row[i] * row[j];
      }
    }
  }
  const inverse = invert4(normal);
  if (!inverse) {
    return null;
  }
  const trace = inverse[0][0] + inverse[1][1] + inverse[2][2];
  return trace > 0 && Number.isFinite(trace) ? Math.sqrt(trace) : null;
}

export function navErrorM(stations, links, kp = 0) {
  const uere = userRangeErrorM(kp);
  const errors = [];
  for (const station of stations) {
    if (!station.online) {
      continue;
    }
    const sightlines = [];
    for (const link of links) {
      if (link.kind !== "nav" || link.b !== station) {
        continue;
      }
      const p = link.a.position;
      sightlines.push({ x: p.x - station.position.x, y: p.y - station.position.y, z: p.z - station.position.z });
    }
    const pdop = positionDilution(sightlines);
    if (pdop !== null) {
      errors.push(pdop * uere);
    }
  }
  if (!errors.length) {
    return null;
  }
  return errors.reduce((sum, value) => sum + value, 0) / errors.length;
}
