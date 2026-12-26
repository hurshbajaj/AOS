import {
  ACT_ABOVE,
  HARD_BODY_M,
  burnForDrift,
  collisionProbability,
  collisionProbabilityFast,
  combinedSigma,
  driftFromBurn,
  missAfterNudge,
  solveNudge,
  tleSigma,
} from "../src/orbital/avoidance.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};

{
  const fresh = tleSigma(0);
  ok("fresh elements still carry their epoch error", Math.abs(fresh.along - 1) < 1e-9, String(fresh.along));
  ok("rather than collapsing to certainty", fresh.cross > 0);

  const week = tleSigma(7);
  ok("a week of age grows the along-track error most", week.along > week.cross, `${week.along.toFixed(1)} vs ${week.cross.toFixed(1)}`);
  ok("and it grows roughly with the age", Math.abs(week.along - Math.hypot(1, 14)) < 1e-9, String(week.along));
  ok("error only ever grows with age", tleSigma(14).along > week.along);
  ok("a negative age is treated as fresh", tleSigma(-5).along === tleSigma(0).along);

  const pair = combinedSigma(0, 0);
  ok("two fresh objects combine to more than one", Math.abs(pair.along - Math.SQRT2) < 1e-9, String(pair.along));
  ok("a stale partner dominates the pair", combinedSigma(0, 10).along > combinedSigma(0, 1).along);
}

{
  const sharp = collisionProbability(1, 0.1, 0.1, HARD_BODY_M);
  const blunt = collisionProbability(1, 5, 5, HARD_BODY_M);
  ok("a probability is a probability", sharp >= 0 && sharp <= 1 && blunt >= 0 && blunt <= 1);

  ok(
    "a dead-centre pass is worse the better it is known",
    collisionProbability(0.02, 0.2, 0.2) > collisionProbability(0.02, 2, 2),
    `${collisionProbability(0.02, 0.2, 0.2).toExponential(1)} vs ${collisionProbability(0.02, 2, 2).toExponential(1)}`,
  );

  const mid = collisionProbability(1, 1, 1);
  ok("very sharp elements put a 1 km miss outside the distribution", sharp < mid, `${sharp.toExponential(1)} vs ${mid.toExponential(1)}`);
  ok("and very vague ones dilute it away", blunt < mid, `${blunt.toExponential(1)} vs ${mid.toExponential(1)}`);
  ok("so a low probability can mean ignorance rather than safety", blunt < mid && collisionProbability(1, 40, 40) < blunt);

  ok(
    "closing the distance raises the risk",
    collisionProbability(0.2, 1, 1) > collisionProbability(2, 1, 1),
    `${collisionProbability(0.2, 1, 1).toExponential(1)} vs ${collisionProbability(2, 1, 1).toExponential(1)}`,
  );
  ok("a far miss is effectively zero", collisionProbability(500, 1, 1) < 1e-12);
  ok("a bigger spacecraft is a bigger target", collisionProbability(1, 1, 1, 40) > collisionProbability(1, 1, 1, 5));
  ok("a point target cannot be hit", collisionProbability(1, 1, 1, 0) === 0);

  const sigma = 1;
  const r = 0.01;
  const closed = ((Math.PI * r * r) / (2 * Math.PI * sigma * sigma)) * Math.exp(-0.5 * (0.5 / sigma) ** 2);
  const found = collisionProbability(0.5, sigma, sigma, r * 1000);
  ok("and it matches the small-target limit", Math.abs(found - closed) / closed < 0.01, `${found.toExponential(3)} vs ${closed.toExponential(3)}`);
}

{
  ok("a burn buys three times dv times lead", driftFromBurn(0.01, 3600) === 3 * 0.01 * 3600);
  ok("and the inverse agrees", Math.abs(burnForDrift(driftFromBurn(0.02, 7200), 7200) - 0.02) < 1e-12);
  ok("flying earlier is cheaper for the same offset", burnForDrift(1000, 7200) < burnForDrift(1000, 3600));
  ok("exactly in proportion to the lead", Math.abs(burnForDrift(1000, 7200) * 2 - burnForDrift(1000, 3600)) < 1e-12);
  ok("no lead time means no manoeuvre", burnForDrift(1000, 0) === Infinity);
}

{
  const miss = { x: 0.5, y: 0, z: 0 };
  const along = { x: 1, y: 0, z: 0 };
  ok("no nudge leaves the miss alone", Math.abs(missAfterNudge(miss, along, 0) - 0.5) < 1e-12);
  ok("nudging into it closes the gap", missAfterNudge(miss, along, 500) < 0.5, String(missAfterNudge(miss, along, 500)));
  ok("far enough through and it opens again", missAfterNudge(miss, along, 1500) > 0.5);
  ok("nudging away opens it immediately", missAfterNudge(miss, along, -500) > 0.5);

  const sideways = { x: 0, y: 2, z: 0 };
  ok("an across-track miss only worsens with along-track motion", missAfterNudge(sideways, along, 400) > 2);
}

{
  const along = { x: 1, y: 0, z: 0 };
  const lead = 6 * 3600;

  const quiet = solveNudge({ missVec: { x: 60, y: 0, z: 0 }, alongUnit: along, sigmaAlongKm: 1, sigmaCrossKm: 1, leadSeconds: lead });
  ok("a comfortable pass needs nothing flown", quiet.needed === false);
  ok("and says so rather than proposing a burn", quiet.solved === false && /below the threshold/.test(quiet.why));

  const risky = { missVec: { x: 0.12, y: 0.05, z: 0 }, alongUnit: along, sigmaAlongKm: 0.3, sigmaCrossKm: 0.3, leadSeconds: lead };
  const before = collisionProbability(Math.hypot(0.12, 0.05), 0.3, 0.3);
  ok("the setup is genuinely over the threshold", before > ACT_ABOVE, before.toExponential(2));

  const fix = solveNudge(risky);
  ok("a risky pass is flagged as needing action", fix.needed === true);
  ok("and solved", fix.solved === true, fix.why ?? "");
  ok("the solution reports the risk it started from", Math.abs(fix.before - before) < 1e-12);
  ok("and lands under the threshold", fix.after < ACT_ABOVE, fix.after.toExponential(2));
  ok("by opening the miss distance", fix.missKm > Math.hypot(0.12, 0.05), `${fix.missKm.toFixed(2)} km`);
  ok("with a burn worth flying", fix.dvMs > 0 && fix.dvMs < 1, `${(fix.dvMs * 100).toFixed(2)} cm/s`);
  const mu = 398600.4418;
  const radius = 6900;
  const speed = Math.sqrt(mu / radius);
  const slide = (dvKms) => {
    let [x, y, vx, vy] = [radius, 0, 0, speed + dvKms];
    const step = 5;
    const pull = (px, py) => {
      const cube = Math.hypot(px, py) ** 3;
      return [(-mu * px) / cube, (-mu * py) / cube];
    };
    const spans = Math.round((4 * 2 * Math.PI * Math.sqrt(radius ** 3 / mu)) / step);
    for (let at = 0; at < spans; at += 1) {
      const [ax, ay] = pull(x, y);
      vx += (ax * step) / 2;
      vy += (ay * step) / 2;
      x += vx * step;
      y += vy * step;
      const [bx, by] = pull(x, y);
      vx += (bx * step) / 2;
      vy += (by * step) / 2;
    }
    return Math.atan2(y, x) * radius;
  };
  const still = slide(0);
  ok("speeding up leaves a craft behind where it would have been", slide(0.001) < still);
  ok("and slowing down puts it ahead", slide(-0.001) > still);
  const ahead = solveNudge({ ...risky, missVec: { x: -0.12, y: 0.05, z: 0 } });
  const behind = solveNudge({ ...risky, missVec: { x: 0.12, y: 0.05, z: 0 } });
  ok("so moving ahead is a retrograde burn", ahead.direction === "retrograde", ahead.direction);
  ok("and dropping back is a prograde one", behind.direction === "prograde", behind.direction);
  ok("named as prograde or retrograde", fix.direction === "prograde" || fix.direction === "retrograde", fix.direction);
  ok("and the displacement it buys is consistent with the burn", Math.abs(driftFromBurn(fix.dvMs, lead) - fix.driftM) < 1e-6);

  const late = solveNudge({ ...risky, leadSeconds: 1800 });
  ok("the same encounter costs more when caught late", late.dvMs > fix.dvMs, `${late.dvMs.toFixed(4)} vs ${fix.dvMs.toFixed(4)} m/s`);
  ok("and the displacement needed is the same either way", Math.abs(late.driftM - fix.driftM) / fix.driftM < 0.02);

  ok("a budget turns the burn into a fraction of it", solveNudge({ ...risky, budgetMs: 20 }).budgetFraction > 0);
  ok("and that fraction is the burn over the budget", Math.abs(solveNudge({ ...risky, budgetMs: 20 }).budgetFraction - fix.dvMs / 20) < 1e-12);
  ok("with no budget there is no fraction to give", fix.budgetFraction === null);

  ok("an encounter already past cannot be flown", solveNudge({ ...risky, leadSeconds: 0 }).solved === false);
  ok("and says why", /already happened/.test(solveNudge({ ...risky, leadSeconds: -10 }).why));

  const hopeless = solveNudge({ ...risky, maxDriftM: 20 });
  ok("an unreachable fix is reported, not faked", hopeless.solved === false && /No along-track burn/.test(hopeless.why), hopeless.why ?? "solved");
}

{
  let worst = 0;
  for (const miss of [0, 0.1, 0.5, 1, 2, 5, 10, 25, 60, 120]) {
    for (const sigma of [1.4, 2.6, 5, 11.5, 25]) {
      const exact = collisionProbability(miss, sigma, sigma * 0.5);
      const quick = collisionProbabilityFast(miss, sigma, sigma * 0.5);
      if (exact > 1e-18) {
        worst = Math.max(worst, Math.abs(exact - quick) / exact);
      }
    }
  }
  ok("the fast form tracks the quadrature across the real range", worst < 0.001, `worst ${(worst * 100).toFixed(4)}%`);

  ok("it is a probability too", collisionProbabilityFast(1, 2, 1) > 0 && collisionProbabilityFast(1, 2, 1) < 1);
  ok("a point target still cannot be hit", collisionProbabilityFast(1, 1, 1, 0) === 0);
  ok("and a far miss still reads as nothing", collisionProbabilityFast(500, 1, 1) < 1e-12);

  const ratio = collisionProbability(0.3, 0.05, 0.05, 100) / collisionProbabilityFast(0.3, 0.05, 0.05, 100);
  ok("and it is the small-target limit, not a free lunch", ratio > 100, `understates by ${ratio.toFixed(0)}x`);
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
