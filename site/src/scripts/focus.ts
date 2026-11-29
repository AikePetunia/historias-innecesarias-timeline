// Vista completa. Es una clase en la página (styles/stage.css) y no la pantalla completa del navegador,
// que en el iPhone no funciona para esto.
const root = document.documentElement;
const buttons = document.querySelectorAll<HTMLButtonElement>("button[data-focus]");

function set(on: boolean) {
  root.classList.toggle("focus-view", on);
  if (on) scrollTo(0, 0);
  const label = on ? "Salir de vista completa" : "Vista completa";
  buttons.forEach((b) => {
    b.setAttribute("aria-pressed", String(on));
    b.title = label;
    b.querySelector(".focus-label")!.textContent = label;
  });
  // el mapa y el lienzo vuelven a medir el espacio que tienen
  requestAnimationFrame(() => { dispatchEvent(new Event("resize")); document.dispatchEvent(new CustomEvent("hi:focus")); });
}
buttons.forEach((b) => b.addEventListener("click", () => set(!root.classList.contains("focus-view"))));
// Esc primero cierra la ficha, la ventana o los filtros que haya abiertos; recién después sale.
// Se mira antes que los demás (captura), cuando todavía están abiertos.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !root.classList.contains("focus-view") || (e.target as Element).tagName === "INPUT") return;
  const open = [...document.querySelectorAll<HTMLElement>(".gpanel, .mpanel, .vcard, .filters, .brand-more, #panel")].some((el) => !el.hidden && !el.dataset.leaving);
  if (!open) set(false);
}, true);
