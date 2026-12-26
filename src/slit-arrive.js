(() => {
  const { key, land } = document.currentScript.dataset;
  const y = Number(sessionStorage.getItem(key));
  sessionStorage.removeItem(key);
  if (!(y > 0)) {
    return;
  }
  if (land === undefined) {
    document.documentElement.dataset.slit = "";
    document.documentElement.style.setProperty("--slit-y", `${y}px`);
    return;
  }
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }
  const track = document.querySelector(".loader__track");
  const box = track.getBoundingClientRect();
  track.animate(
    [{ transform: `translateY(${y - box.top}px) scaleX(${innerWidth / box.width})` }, { transform: "none" }],
    { duration: 640, easing: "cubic-bezier(0.65, 0, 0.2, 1)" },
  );
  for (const node of document.querySelectorAll(".loader__mark, .loader__status")) {
    node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: 420, easing: "ease-out", fill: "backwards" });
  }
})();
