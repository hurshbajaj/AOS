const STEP = 15;
const TURN = Math.PI * (3 - Math.sqrt(5));
const SHADES = 28;
const LEVELS = 96;
const CREST = 170;
const BAND = 54;
const WAVE_MS = 1300;

export function dotsOf({ x, y, reach, width, height, skip = [] }) {
  const out = [];
  const most = Math.PI * (reach / STEP) ** 2;
  for (let n = 1; n < most; n += 1) {
    const far = STEP * Math.sqrt(n / Math.PI);
    const dx = Math.cos(n * TURN);
    const dy = Math.sin(n * TURN);
    const at = { x: x + dx * far, y: y + dy * far, dx, dy, far };
    if (at.x < -4 || at.y < -4 || at.x > width + 4 || at.y > height + 4) {
      continue;
    }
    if (skip.some((box) => at.x > box.x && at.x < box.x + box.w && at.y > box.y && at.y < box.y + box.h)) {
      continue;
    }
    out.push(at);
  }
  return out;
}

function face(tint) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 20;
  const pen = canvas.getContext("2d");
  pen.fillStyle = tint;
  pen.beginPath();
  pen.arc(10, 10, 9, 0, Math.PI * 2);
  pen.fill();
  return canvas;
}

function hush() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext("2d");
  const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "#000");
  fade.addColorStop(0.55, "rgb(0 0 0 / 0.9)");
  fade.addColorStop(1, "transparent");
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  return canvas;
}

export class Grain {
  constructor({ width, height, x, y, reach, levelAt, tintAt, skip }) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "nudge__grain";
    this.span = reach + CREST;
    this.waves = [];
    this.pen = this.canvas.getContext?.("2d") ?? null;
    if (!this.pen) {
      return;
    }
    this.scale = Math.min(2, globalThis.devicePixelRatio || 1);
    this.width = width;
    this.height = height;
    this.canvas.width = width * this.scale;
    this.canvas.height = height * this.scale;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    const faces = Array.from({ length: SHADES }, (_, at) => face(tintAt((at / (SHADES - 1)) * reach)));
    const levels = Array.from({ length: LEVELS + 2 }, (_, at) => levelAt((at / LEVELS) * reach));
    const levelOf = (far) => {
      const at = Math.min(LEVELS, (far / reach) * LEVELS);
      const low = Math.floor(at);
      return levels[low] + (levels[low + 1] - levels[low]) * (at - low);
    };
    this.dots = dotsOf({ x, y, reach, width, height, skip }).map((dot) => {
      const level = levelOf(dot.far);
      const edge = Math.min(1, (1 - dot.far / reach) * 5);
      return {
        ...dot,
        face: faces[Math.min(SHADES - 1, Math.round((dot.far / reach) * (SHADES - 1)))],
        size: 0.75 + level * 1.35,
        glow: (0.2 + level * 0.5) * edge,
        edge,
      };
    });
    this.hush = hush();
    this.rest = document.createElement("canvas");
    this.rest.width = this.canvas.width;
    this.rest.height = this.canvas.height;
    const pen = this.rest.getContext("2d");
    pen.scale(this.scale, this.scale);
    for (const dot of this.dots) {
      this.#put(pen, dot, 0, 0);
    }
  }

  #put(pen, dot, lift, back) {
    const size = dot.size * (1 + lift * 0.9);
    pen.globalAlpha = Math.min(1, dot.glow + lift * 0.7 * dot.edge);
    pen.drawImage(dot.face, dot.x - dot.dx * back - size, dot.y - dot.dy * back - size, size * 2, size * 2);
  }

  wave(x, y, now) {
    this.waves.push({ x, y, born: now });
  }

  draw({ now, front, craft, quiet, contour }) {
    const { pen } = this;
    if (!pen) {
      return;
    }
    this.waves = this.waves.filter((wave) => now - wave.born < WAVE_MS);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalAlpha = 1;
    pen.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const settled = front >= this.span;
    if (settled) {
      pen.drawImage(this.rest, 0, 0);
    }
    pen.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    const swells = this.waves.map((wave) => {
      const age = Math.max(0, now - wave.born) / WAVE_MS;
      return { ...wave, radius: (1 - (1 - age) ** 2.4) * 420, force: (1 - age) ** 1.4 };
    });
    for (const dot of this.dots) {
      let lift = 0;
      let back = 0;
      if (!settled) {
        const behind = front - dot.far;
        if (behind <= 0) {
          continue;
        }
        const crest = Math.max(0, 1 - behind / CREST);
        lift = crest ** 2;
        back = crest * 16;
      }
      for (const swell of swells) {
        const off = Math.abs(Math.hypot(dot.x - swell.x, dot.y - swell.y) - swell.radius);
        if (off < BAND) {
          lift += (1 - off / BAND) * swell.force * 0.9;
        }
      }
      if (craft && Math.abs(dot.x - craft.x) < 110 && Math.abs(dot.y - craft.y) < 110) {
        lift += Math.max(0, 1 - Math.hypot(dot.x - craft.x, dot.y - craft.y) / 110) ** 2 * 0.8;
      }
      if (contour?.force > 0.01) {
        const off = Math.abs(dot.far - contour.radius);
        if (off < 13) {
          lift += (1 - off / 13) * 0.95 * contour.force;
        }
      }
      if (!settled || lift > 0.01) {
        this.#put(pen, dot, Math.min(1.2, lift), back);
      }
    }
    if (quiet) {
      pen.globalAlpha = 1;
      pen.globalCompositeOperation = "destination-out";
      pen.drawImage(this.hush, quiet.x - quiet.w / 2, quiet.y - quiet.h / 2, quiet.w, quiet.h);
      pen.globalCompositeOperation = "source-over";
    }
  }
}
