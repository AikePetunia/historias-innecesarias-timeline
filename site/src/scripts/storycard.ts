// Tarjeta de historia (Datos, Personas y Hoy). Al tocarla, las acciones aparecen dentro de la misma tarjeta:
// no hay ventana flotante, así que no cambia de tamaño ni queda suelta al scrollear.
// Sin JavaScript, la tarjeta es un link a la página de la historia.
const AGE_KEY = "hi-age-ok";
const revealed = new Set<string>();
const ageAll = () => { try { return localStorage.getItem(AGE_KEY) === "1"; } catch { return false; } };
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function close(li: HTMLElement, focus = false) {
  li.classList.remove("open");
  const sheet = li.querySelector<HTMLElement>(".sheet:not(.closing)");
  if (sheet) {
    // se desvanece y recién ahí se saca; sin animación (movimiento reducido) se va al instante
    sheet.classList.add("closing");
    sheet.setAttribute("inert", "");
    Promise.allSettled(sheet.getAnimations().map((a) => a.finished)).then(() => sheet.remove());
  }
  const face = li.querySelector<HTMLElement>(".face")!;
  face.removeAttribute("inert");
  if (focus) face.focus();
}
const closeAll = () => document.querySelectorAll<HTMLElement>(".scard.open").forEach((li) => close(li));

function open(li: HTMLElement) {
  closeAll();
  const d = li.dataset, hidden = d.r === "1" && !ageAll() && !revealed.has(d.card!);
  const sheet = document.createElement("div");
  sheet.className = "sheet";
  sheet.innerHTML = `<button type="button" class="sheet-x" aria-label="Cerrar">✕</button>` + (hidden
    ? `<b>Restricción de edad</b><span>Puede incluir: ${esc(d.ar || "temas sensibles")}.</span>
       <button type="button" class="sheet-main" data-one>Mostrar, soy mayor de 18</button>`
    : `<span class="y">${esc(d.date || "Sin fecha")}</span><b>${esc(d.title || "")}</b>${d.place ? `<span>${esc(d.place)}</span>` : ""}
       <a class="sheet-main" href="/historia/${d.slug}/">Ver historia</a><a class="sheet-alt" href="/#${d.slug}">Ver en la línea</a>`);
  li.appendChild(sheet);
  li.classList.add("open");
  li.querySelector(".face")!.setAttribute("inert", "");
  sheet.querySelector(".sheet-x")!.addEventListener("click", () => close(li, true));
  sheet.querySelector("[data-one]")?.addEventListener("click", (e) => { e.stopPropagation(); revealed.add(d.card!); reveal(li); open(li); });
  sheet.querySelector<HTMLElement>(".sheet-main")?.focus({ preventScroll: true });
}
// muestra la miniatura y el título reales de una tarjeta tapada
function reveal(li: HTMLElement) {
  const im = li.querySelector<HTMLImageElement>("img[data-age-src]");
  if (im) { im.src = im.dataset.ageSrc!; im.hidden = false; im.nextElementSibling?.remove(); im.removeAttribute("data-age-src"); }
  const t = li.querySelector<HTMLElement>(".face b");
  if (t && li.dataset.title) t.textContent = li.dataset.title;
}
if (ageAll()) document.querySelectorAll<HTMLElement>('.scard[data-r="1"]').forEach(reveal);

document.addEventListener("click", (e) => {
  const t = e.target as Element;
  if (t.closest(".sheet")) return;
  const face = t.closest<HTMLAnchorElement>(".scard > .face");
  // con Ctrl, Cmd o clic del medio se abre la página, como cualquier link
  if (face && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); open(face.parentElement as HTMLElement); }
  else closeAll();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll<HTMLElement>(".scard.open").forEach((li) => close(li, true)); });
