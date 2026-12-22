import { DEBRIS_CLOUDS, fetchDebris } from "./catalogue.js";

const MIN_INTERVAL_MS = 140;

export const CLOUDS = DEBRIS_CLOUDS;

export function extrapolate(positions, velocities, ahead, target, count) {
  const span = Math.min(count * 3, positions.length, velocities.length, target.length);
  if (ahead === 0) {
    target.set(positions.subarray(0, span));
    return span / 3;
  }
  for (let at = 0; at < span; at += 1) {
    target[at] = positions[at] + velocities[at] * ahead;
  }
  return span / 3;
}

export class DebrisField {
  #worker = null;
  #inflight = false;
  #askedAt = 0;
  #base = null;

  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange;
    this.state = "idle";
    this.trouble = null;
    this.clouds = [];
    this.counts = {};
    this.names = {};
    this.dropped = 0;
    this.stale = 0;
  }

  get total() {
    return Object.values(this.counts).reduce((sum, count) => sum + count, 0);
  }

  get ready() {
    return this.state === "ready";
  }

  describe() {
    return {
      state: this.state,
      total: this.total,
      stale: this.stale,
      dropped: this.dropped,
      trouble: this.trouble,
      clouds: this.clouds.map((cloud) => ({
        label: cloud.label,
        event: cloud.event,
        colour: cloud.colour,
        group: cloud.group,
        tracked: this.counts[cloud.group] ?? 0,
        reachable: cloud.ok,
      })),
    };
  }

  async load() {
    if (this.state === "loading" || this.state === "ready") {
      return this.state;
    }
    this.state = "loading";
    this.onChange();

    let fetched;
    try {
      fetched = await fetchDebris();
    } catch (error) {
      return this.#give(`The debris catalogues could not be reached: ${error.message}`);
    }

    this.clouds = fetched.clouds;
    if (!fetched.objects.length) {
      return this.#give("No debris elements came back from the catalogue.");
    }

    try {
      this.#worker = new Worker(new URL("./debris.worker.js", import.meta.url), { type: "module" });
    } catch (error) {
      return this.#give(`The debris worker would not start: ${error.message}`);
    }

    const loaded = await new Promise((settle) => {
      const done = (result) => {
        clearTimeout(timer);
        this.#worker?.removeEventListener("message", onMessage);
        this.#worker?.removeEventListener("error", onError);
        settle(result);
      };
      const onMessage = (event) => {
        const message = event.data ?? {};
        if (message.kind === "loaded") {
          done(message);
        } else if (message.kind === "failed") {
          done({ why: message.why });
        }
      };
      const onError = (event) => done({ why: event.message || "the worker would not start" });
      const timer = setTimeout(() => done({ why: "the worker did not answer within 30 seconds" }), 30_000);

      this.#worker.addEventListener("message", onMessage);
      this.#worker.addEventListener("error", onError);
      this.#worker.postMessage({ kind: "load", objects: fetched.objects });
    });

    if (loaded.why) {
      return this.#give(`The debris worker failed: ${loaded.why}`);
    }
    const result = loaded;

    this.counts = result.counts ?? {};
    this.names = result.names ?? {};
    this.dropped = result.dropped ?? 0;
    if (!this.total) {
      return this.#give("Every debris element was unusable.");
    }

    this.#worker.addEventListener("message", (event) => {
      const message = event.data ?? {};
      if (message.kind === "frame") {
        this.#inflight = false;
        this.#base = { simTime: message.simTime, groups: message.groups };
        this.stale = message.stale ?? 0;
      } else if (message.kind === "failed") {
        this.#give(message.why);
      }
    });

    this.state = "ready";
    this.onChange();
    return this.state;
  }

  #give(why) {
    this.trouble = why;
    this.state = "failed";
    this.stop();
    this.onChange();
    return this.state;
  }

  follow(world) {
    if (!this.#worker || this.state !== "ready" || this.#inflight) {
      return;
    }
    const now = performance.now();
    if (now - this.#askedAt < MIN_INTERVAL_MS) {
      return;
    }
    this.#askedAt = now;
    this.#inflight = true;
    this.#worker.postMessage({ kind: "at", when: world.at().getTime(), simTime: world.time });
  }

  count(group) {
    return this.#base?.groups[group]?.count ?? 0;
  }

  paint(group, simTime, target) {
    const held = this.#base?.groups[group];
    if (!held) {
      return 0;
    }
    const { positions, velocities, count } = held;
    return extrapolate(positions, velocities, simTime - this.#base.simTime, target, count);
  }

  stop() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#inflight = false;
  }
}
