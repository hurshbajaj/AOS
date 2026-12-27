import { activeShower, secondsBetween } from "../orbital/showers.js";

const STARS = 2600;
const DRIFT = 0.0045;
const METEORS = { pace: 6, life: 1100, length: [90, 260], speed: [0.5, 0.95] };

const rand = (low, high) => low + Math.random() * (high - low);

export class Sky {
  constructor(canvas, when = new Date()) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.stars = [];
    this.meteors = [];
    this.shower = activeShower(when);
    this.next = this.#gap();
    this.last = 0;
    this.offset = 0;
    this.still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.#size();
    window.addEventListener("resize", () => this.#size(), { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !this.still) {
        this.last = performance.now();
      }
    });
  }

  #size() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.width = width;
    this.height = height;

    this.stars = Array.from({ length: STARS }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: rand(0.25, 1.15),
      a: rand(0.18, 0.85),
      speed: rand(0.0004, 0.0013),
      phase: Math.random() * Math.PI * 2,
    }));
    this.draw(0);
  }

  #gap() {
    return this.shower ? secondsBetween(this.shower, METEORS.pace) * 1000 : Infinity;
  }

  #spawn() {
    const x = rand(0, this.width);
    const y = rand(0, this.height * 0.8);
    const away = Math.atan2(y - ((90 - this.shower.dec) / 180) * this.height, x - (this.shower.ra / 360) * this.width);
    return {
      x,
      y,
      dx: Math.cos(away),
      dy: Math.sin(away),
      length: rand(...METEORS.length),
      speed: rand(...METEORS.speed),
      age: 0,
    };
  }

  draw(elapsed) {
    const { context: c, width, height } = this;
    c.clearRect(0, 0, width, height);

    for (const star of this.stars) {
      const y = (star.y + this.offset) % (height + 2);
      const twinkle = this.still ? 1 : 0.72 + 0.28 * Math.sin(star.phase + elapsed * star.speed);
      c.globalAlpha = Math.min(1, star.a * twinkle);
      c.beginPath();
      c.arc(star.x, y, star.r, 0, Math.PI * 2);
      c.fillStyle = "#fff";
      c.fill();
    }

    c.globalAlpha = 1;
    c.lineCap = "round";
    for (const streak of this.meteors) {
      const life = streak.age / METEORS.life;
      const travelled = streak.age * streak.speed;
      const hx = streak.x + streak.dx * travelled;
      const hy = streak.y + streak.dy * travelled;
      const tx = hx - streak.dx * streak.length;
      const ty = hy - streak.dy * streak.length;
      const fade = life < 0.12 ? life / 0.12 : 1 - (life - 0.12) / 0.88;
      const gradient = c.createLinearGradient(tx, ty, hx, hy);
      gradient.addColorStop(0, "rgba(255,255,255,0)");
      gradient.addColorStop(1, `rgba(255,255,255,${Math.max(0, fade) * 0.85})`);
      c.strokeStyle = gradient;
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(tx, ty);
      c.lineTo(hx, hy);
      c.stroke();
    }
  }

  start() {
    if (this.still) {
      this.draw(0);
      return;
    }
    this.last = performance.now();
    const step = (now) => {
      requestAnimationFrame(step);
      if (document.hidden) {
        return;
      }
      const delta = Math.min(now - this.last, 50);
      this.last = now;

      this.offset = (this.offset + delta * DRIFT) % (this.height + 2);
      this.next -= delta;
      if (this.next <= 0) {
        this.meteors.push(this.#spawn());
        this.next = this.#gap();
      }
      for (const streak of this.meteors) {
        streak.age += delta;
      }
      this.meteors = this.meteors.filter((streak) => streak.age < METEORS.life);

      this.draw(now);
    };
    requestAnimationFrame(step);
  }
}
