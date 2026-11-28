// Aparecer y desaparecer con un fundido corto. Usa la API de animaciones del navegador,
// así también se anima la salida en los navegadores que no pueden animar `display`.
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Visible y no yéndose. */
export const isOpen = (el) => !el.hidden && !el.dataset.leaving;

export function fadeIn(el) {
  if (isOpen(el)) return;
  el.getAnimations().forEach((a) => a.cancel()); // corta una salida a medio hacer
  delete el.dataset.leaving;
  el.style.pointerEvents = "";
  el.hidden = false;
  if (!reduce()) el.animate([{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }], { duration: 180, easing: "ease-out" });
}

export function fadeOut(el) {
  if (el.hidden || el.dataset.leaving) return;
  if (reduce()) { el.hidden = true; return; }
  el.dataset.leaving = "1";
  el.style.pointerEvents = "none";
  const a = el.animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "0 6px" }], { duration: 180, easing: "ease-in", fill: "forwards" });
  a.onfinish = () => { el.hidden = true; delete el.dataset.leaving; el.style.pointerEvents = ""; a.cancel(); };
}
