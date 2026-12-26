const MS = 620;
const EASE = "cubic-bezier(0.65, 0, 0.2, 1)";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function build(y) {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  Object.assign(root.style, { position: "fixed", inset: "0", zIndex: "500", overflow: "hidden" });
  const plate = (style) => {
    const node = document.createElement("div");
    Object.assign(node.style, { position: "absolute", left: "0", right: "0", background: "#000", ...style });
    root.append(node);
    return node;
  };
  const upper = plate({ top: "0", height: `${y}px` });
  const lower = plate({ top: `${y}px`, bottom: "0" });
  const line = plate({ top: `${y}px`, height: "1px", background: "rgb(255 255 255 / 0.16)" });
  document.body.append(root);
  addEventListener("pageshow", (event) => event.persisted && root.remove(), { once: true });
  return { root, upper, lower, line };
}

const settle = (moves) =>
  Promise.race([
    Promise.all(moves.map((move) => move.finished.catch(() => {}))),
    new Promise((done) => setTimeout(done, MS + 500)),
  ]);

export async function closeSlit({ x = innerWidth / 2, y = innerHeight / 2 } = {}) {
  const { upper, lower, line } = build(y);
  if (calm()) {
    return;
  }
  const timing = { duration: MS, easing: EASE, fill: "both" };
  line.style.transformOrigin = `${x}px 0`;
  await settle([
    line.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { ...timing, duration: MS * 0.7 }),
    upper.animate([{ transform: "translateY(-100%)" }, { transform: "none" }], timing),
    lower.animate([{ transform: "translateY(100%)" }, { transform: "none" }], timing),
  ]);
}
