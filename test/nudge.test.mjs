import { ACT_ABOVE, collisionProbability, driftFromBurn, missAfterNudge } from "../src/orbital/avoidance.js";
import { MIN_LEAD_S, TARGETS, costCurve, deadlineSeconds, driftForThreshold, heightChangeM, othersAfter, planNudge, riskCurve } from "../src/nudge/plan.js";
import { driftShare, runSeconds, sunward, toScene } from "../src/nudge/frame.js";

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};

const along = { x: 1, y: 0, z: 0 };
const close = { x: 0.04, y: 0.02, z: 0 };
const sigma = { sigmaAlongKm: 0.6, sigmaCrossKm: 0.25 };

{
  const tight = driftForThreshold({ missVec: close, alongUnit: along, ...sigma, threshold: 1e-6 });
  ok("a dangerous pass needs a real displacement", tight.reached && Math.abs(tight.metres) > 0, `${tight.metres?.toFixed(0)} m`);
  ok("and it names which way to burn", tight.direction === "prograde" || tight.direction === "retrograde", String(tight.direction));
  ok("the starting chance is above the line it has to clear", tight.before > 1e-6, tight.before.toExponential(1));
  ok("the displaced chance lands under it", tight.after <= 1e-6 * 1.0001, tight.after.toExponential(1));

  const looser = driftForThreshold({ missVec: close, alongUnit: along, ...sigma, threshold: 1e-4 });
  ok("a looser line is cheaper to clear", Math.abs(looser.metres) < Math.abs(tight.metres), `${looser.metres.toFixed(0)} vs ${tight.metres.toFixed(0)} m`);

  const sitting = driftForThreshold({ missVec: { x: 40, y: 0, z: 0 }, alongUnit: along, ...sigma, threshold: 1e-6 });
  ok("a pass already under the line asks for nothing", sitting.metres === 0 && sitting.reached);

  const smeared = { sigmaAlongKm: 500, sigmaCrossKm: 500 };
  const hopeless = driftForThreshold({ missVec: close, alongUnit: along, ...smeared, threshold: 1e-12 });
  ok("a line no displacement can reach is reported, not faked", !hopeless.reached && hopeless.metres === null);
}

{
  const drift = 900;
  ok("burning a day out costs a tenth of burning 2.4 hours out", Math.abs(deadlineSeconds(drift, 1) - drift / 3) < 1e-9);
  ok("no budget means no deadline", deadlineSeconds(drift, null) === null);
  ok("and neither does a craft with nothing left", deadlineSeconds(drift, 0) === null);

  const curve = costCurve({ driftM: drift, leadSeconds: 86_400 });
  ok("the cost curve spans the whole warning", curve.length > 2 && Math.abs(curve[0].leadSeconds - 86_400) < 1);
  ok("it ends at the floor, not at the encounter", Math.abs(curve[curve.length - 1].leadSeconds - MIN_LEAD_S) < 1);
  ok("burning later always costs more", curve.every((point, at) => at === 0 || point.dvMs > curve[at - 1].dvMs));
  ok("and the cost is the drift over three times the lead", Math.abs(curve[0].dvMs - drift / (3 * 86_400)) < 1e-12);
  ok("the far end is the dearest burn of all", curve[curve.length - 1].dvMs === Math.max(...curve.map((point) => point.dvMs)));

  ok("a lead shorter than the floor has no curve to draw", costCurve({ driftM: drift, leadSeconds: 30 }).length === 0);
}

{
  const spend = 0.004;
  const away = driftForThreshold({ missVec: close, alongUnit: along, ...sigma, threshold: 1e-6 }).way;
  const risk = riskCurve({ missVec: close, alongUnit: along, ...sigma, way: away, spendMs: spend, leadSeconds: 86_400 });
  ok("the risk curve covers the window", risk.length > 2);
  ok("waiting with a fixed burn only ever raises the chance", risk.every((point, at) => at === 0 || point.pc >= risk[at - 1].pc - 1e-18));

  const wrong = riskCurve({ missVec: close, alongUnit: along, ...sigma, way: -away, spendMs: spend, leadSeconds: 86_400 });
  ok(
    "and burning the other way walks into it before it walks out",
    wrong.some((point, at) => at > 0 && point.pc < wrong[at - 1].pc),
    "which is why the solver tries both",
  );

  const early = risk[0];
  const late = risk[risk.length - 1];
  const plain = collisionProbability(missAfterNudge(close, along, 0), sigma.sigmaAlongKm, sigma.sigmaCrossKm);
  ok("burning early is worth a good deal of it", early.pc < late.pc / 3, `${early.pc.toExponential(1)} vs ${late.pc.toExponential(1)}`);
  ok("and the latest burn is barely better than nothing", Math.abs(late.pc - plain) < plain * 0.02, `${late.pc.toExponential(1)} vs ${plain.toExponential(1)}`);

  const byHand = collisionProbability(missAfterNudge(close, along, away * driftFromBurn(spend, early.leadSeconds)), sigma.sigmaAlongKm, sigma.sigmaCrossKm);
  ok("and each point is the probability at that displacement", Math.abs(early.pc - byHand) < 1e-18);

  ok("spending nothing leaves nothing to plot", riskCurve({ missVec: close, alongUnit: along, ...sigma, spendMs: 0, leadSeconds: 86_400 }).length === 0);
}

{
  const plan = planNudge({ missVec: close, alongUnit: along, ...sigma, leadSeconds: 86_400, threshold: 1e-6, budgetMs: 1.5 });
  ok("a solved plan carries both curves", plan.solved && plan.cost.length > 2 && plan.risk.length > 2);
  ok("the burn it recommends sits on the cost curve", Math.abs(plan.dvMs - plan.cost[0].dvMs) < 1e-12, plan.dvMs.toExponential(2));
  ok("flying it at full lead lands on the threshold", plan.risk[0].pc <= 1e-6 * 1.0001, plan.risk[0].pc.toExponential(1));
  ok("it costs a sliver of a 1.5 m/s budget", plan.budgetFraction < 0.01 && plan.affordable === true, `${(plan.budgetFraction * 100).toFixed(3)}%`);
  ok("and the deadline is well inside the warning", plan.deadlineS > 0 && plan.deadlineS < plan.leadSeconds);
  ok("the sweep spans from the threshold up to doing nothing", plan.risk[0].pc < plan.before / 100 && Math.abs(plan.risk[plan.risk.length - 1].pc - plan.before) < plan.before * 0.02);

  const skint = planNudge({ missVec: close, alongUnit: along, ...sigma, leadSeconds: 600, threshold: 1e-9, budgetMs: 1e-6 });
  ok("a craft that cannot afford the burn is told so", skint.solved && skint.affordable === false);

  const past = planNudge({ missVec: close, alongUnit: along, ...sigma, leadSeconds: 0, threshold: 1e-6 });
  ok("an encounter already behind us is not planned", !past.solved && /already happened/.test(past.why));

  const quiet = planNudge({ missVec: { x: 40, y: 0, z: 0 }, alongUnit: along, ...sigma, leadSeconds: 86_400, threshold: 1e-6 });
  ok("a pass under the line needs no manoeuvre", !quiet.solved && !quiet.needed);

  const stuck = planNudge({ missVec: close, alongUnit: along, sigmaAlongKm: 500, sigmaCrossKm: 500, leadSeconds: 86_400, threshold: 1e-12 });
  ok("an unreachable line gives a reason, not a burn", !stuck.solved && stuck.needed && /displacement/.test(stuck.why));
}

{
  ok("the offered lines run from the acting threshold down", TARGETS[0] === ACT_ABOVE && TARGETS[TARGETS.length - 1] === 1e-9);
  ok("and each is a decade tighter than the last", TARGETS.every((value, at) => at === 0 || value < TARGETS[at - 1]));
}

{
  const one = { name: "x", missVec: { x: 3, y: 0, z: 0 }, alongUnit: along, ...sigma };
  const list = othersAfter({ others: [{ ...one, atMs: 1_000_000 }, { ...one, atMs: 11_000_000 }], burnAtMs: 1_000_000, dvMs: 0.05, way: 1 });
  ok("a pass before the burn is left as it was", list[0].km === 3);
  ok("one after it moves by the drift gained since", Math.abs(list[1].km - (3 - driftFromBurn(0.05, 10_000) / 1000)) < 1e-9, list[1].km.toFixed(3));
  ok("and its chance follows the new distance", list[1].pc > list[0].pc);

  const speed = Math.sqrt(398600.4418 / 6900);
  ok("ten centimetres a second lowers a low orbit by about 180 m", Math.abs(heightChangeM(0.1, speed, 1) + 181.6) < 1, String(heightChangeM(0.1, speed, 1)));
  ok("and the other way raises it by the same", heightChangeM(0.1, speed, -1) === -heightChangeM(0.1, speed, 1));
  ok("no speed on file means no figure", heightChangeM(0.1, null, 1) === null);
}

{
  ok("nothing drifts before the burn", driftShare({ clockMs: 5, burnMs: 10, atMs: 20 }) === 0);
  ok("half the wait is half the drift", driftShare({ clockMs: 15, burnMs: 10, atMs: 20 }) === 0.5);
  ok("and all of it by closest approach", driftShare({ clockMs: 25, burnMs: 10, atMs: 20 }) === 1);
  ok("a replay is never a blur or a wait", runSeconds(600, 95) === 12 && runSeconds(9e5, 95) === 42);
  const pole = toScene({ x: 0, y: 0, z: 6378.137 });
  ok("north is up", Math.abs(pole.y - 1) < 1e-12);
  const june = sunward(Date.UTC(2026, 5, 21, 12));
  const march = sunward(Date.UTC(2026, 2, 20, 15));
  ok("the sun stands over the tropic in June", Math.abs(Math.asin(june.y) * 57.29578 - 23.44) < 0.05, (Math.asin(june.y) * 57.29578).toFixed(2));
  ok("and over the equator in March", Math.abs(Math.asin(march.y) * 57.29578) < 0.1);
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
