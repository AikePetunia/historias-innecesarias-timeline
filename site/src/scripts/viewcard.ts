// Comportamiento común de las vistas: tarjeta flotante al tocar una historia, restricción de edad y zoom del lienzo.
import { fadeIn, fadeOut } from "./fade.js";
type Mini = { id: string; slug: string; t: string; d: string; p: string; f: string; c: string; r: number; ar: string };

const AGE_KEY = "hi-age-ok";
let ageAll = false;
try { ageAll = localStorage.getItem(AGE_KEY) === "1"; } catch { /* sin almacenamiento */ }
const revealed = new Set<string>();
const minis: Record<string, Mini> = JSON.parse(document.getElementById("mini")?.textContent || "{}");
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const censored = (m: Mini) => !!m.r && !ageAll && !revealed.has(m.id);

// Con "mostrar todos" ya aceptado, los textos tapados muestran el título real.
function applyAge() {
  document.querySelectorAll<HTMLElement>("[data-age-title]").forEach((el) => {
    const id = el.closest<HTMLElement>("[data-sid]")?.dataset.sid || el.dataset.ageId || "";
    if (ageAll || revealed.has(id)) el.textContent = el.dataset.ageTitle!;
  });
  document.querySelectorAll<HTMLImageElement>("img[data-age-src]").forEach((im) => {
    const id = im.dataset.ageId || "";
    if (ageAll || revealed.has(id)) { im.src = im.dataset.ageSrc!; im.hidden = false; im.nextElementSibling?.remove(); im.removeAttribute("data-age-src"); }
  });
}
applyAge();

let openedAt = 0;
const card = document.createElement("div");
card.className = "vcard"; card.setAttribute("hidden", ""); card.setAttribute("role", "dialog");
document.body.appendChild(card);

function show(id: string, x: number, y: number) {
  const m = minis[id];
  if (!m) return;
  if (censored(m)) {
    card.innerHTML = `<button class="x" aria-label="Cerrar">✕</button><div class="thumb veil">Restricción de edad</div>
      <span class="meta why">El video contiene restricción de edad. Puede incluir: ${esc(m.ar)}.</span>
      <button class="age-btn" data-one>Mostrar este video, soy mayor de 18</button>
      <button class="link-btn" data-all>Mostrar todos los videos con restricción de edad</button>`;
  } else {
    card.innerHTML = `<button class="x" aria-label="Cerrar">✕</button>
      <img class="thumb" src="https://i.ytimg.com/vi/${m.id}/mqdefault.jpg" alt="" />
      <span class="meta">${esc(m.d)}</span><b>${esc(m.t)}</b><span class="meta place">${esc(m.p)}</span>
      <div class="row"><a href="/historia/${m.slug}/">Ver historia →</a><a href="/#${m.slug}">Ver en la línea</a></div>`;
  }
  fadeIn(card);
  const w = card.offsetWidth, h = card.offsetHeight;
  const small = innerWidth < 640;
  // en escritorio va pegada a la página (se mueve con ella); en el celular es una hoja abajo
  card.style.position = small ? "fixed" : "absolute";
  card.style.left = small ? "12px" : Math.min(innerWidth - w - 12, Math.max(12, x + 14)) + "px";
  card.style.top = small ? "auto" : Math.min(innerHeight - h - 12, Math.max(12, y - h / 2)) + scrollY + "px";
  openedAt = scrollY;
  card.style.bottom = small ? "calc(12px + env(safe-area-inset-bottom, 0px))" : "auto";
  card.querySelector<HTMLButtonElement>(".x")!.onclick = () => fadeOut(card);
  card.querySelector<HTMLButtonElement>("[data-one]")?.addEventListener("click", () => { revealed.add(id); applyAge(); show(id, x, y); });
  card.querySelector<HTMLButtonElement>("[data-all]")?.addEventListener("click", () => {
    ageAll = true; try { localStorage.setItem(AGE_KEY, "1"); } catch { /* */ } applyAge(); show(id, x, y);
  });
}

// Para vistas que dibujan en canvas (el mapa): abren la tarjeta llamando a esta función.
(window as unknown as { hiShowCard: typeof show }).hiShowCard = show;
document.addEventListener("click", (e) => {
  const t = e.target as Element;
  if (card.contains(t) || t.closest(".map-root")) return; // el mapa maneja sus propios clicks
  const el = t.closest<HTMLElement | SVGElement>("[data-sid]");
  if (el && minis[(el as HTMLElement).dataset.sid!]) { e.preventDefault(); show((el as HTMLElement).dataset.sid!, (e as MouseEvent).clientX, (e as MouseEvent).clientY); }
  else fadeOut(card);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") fadeOut(card);
  const el = (e.target as Element).closest?.<HTMLElement>("[data-sid]");
  if (el && minis[el.dataset.sid!] && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); const r = el.getBoundingClientRect(); show(el.dataset.sid!, r.right, r.top + r.height / 2); }
});

// Si se desplaza el dibujo, o la página en el celular, la ventana ya no señala nada: se cierra.
document.querySelectorAll(".vscroll").forEach((el) => el.addEventListener("scroll", () => fadeOut(card), { passive: true }));
addEventListener("scroll", () => { if (card.style.position === "fixed" && Math.abs(scrollY - openedAt) > 40) fadeOut(card); }, { passive: true });

// Zoom del lienzo SVG (grafo y subte). Es suave, queda anclado donde está el cursor y no se puede alejar
// más allá de "entra todo", así el dibujo nunca queda chico y pegado a un costado. Puede haber varios lienzos (uno visible).
type Z = { by: (factor: number) => void; fit: () => void; el: HTMLElement };
const zs: Z[] = [];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const MAX_K = 2.5;
document.querySelectorAll<HTMLElement>(".vscroll").forEach((scroller) => {
  const svg = scroller.querySelector<SVGSVGElement>("svg");
  if (!svg) return;
  const W0 = svg.viewBox.baseVal.width, H0 = svg.viewBox.baseVal.height;
  let k = 1, goal = 1, frame = 0, ready = false;
  let anchor = { wx: 0, wy: 0, px: 0, py: 0 }; // punto del dibujo (w) que tiene que quedar en ese punto del recuadro (p)
  const fitK = () => Math.min(1, scroller.clientWidth / W0, scroller.clientHeight / H0);
  const clamp = (n: number) => Math.max(fitK(), Math.min(MAX_K, n));
  const size = () => { svg.setAttribute("width", String(W0 * k)); svg.setAttribute("height", String(H0 * k)); };
  // margen que deja el centrado cuando el dibujo es más chico que el recuadro (un SVG no tiene offsetLeft)
  const margin = (view: number, drawing: number) => Math.max(0, (view - drawing) / 2);
  const hold = (px: number, py: number) => {
    const r = svg.getBoundingClientRect(), b = scroller.getBoundingClientRect();
    anchor = { px, py, wx: (b.left + scroller.clientLeft + px - r.left) / k, wy: (b.top + scroller.clientTop + py - r.top) / k };
  };
  const set = (next: number) => {
    k = next; size();
    scroller.scrollLeft = anchor.wx * k + margin(scroller.clientWidth, W0 * k) - anchor.px;
    scroller.scrollTop = anchor.wy * k + margin(scroller.clientHeight, H0 * k) - anchor.py;
  };
  const step = () => {
    let next = k * Math.pow(goal / k, 0.28);
    const done = Math.abs(Math.log(goal / next)) < 0.004;
    if (done) next = goal;
    set(next);
    frame = done ? 0 : requestAnimationFrame(step);
  };
  const zoomTo = (n: number, px = scroller.clientWidth / 2, py = scroller.clientHeight / 2) => {
    hold(px, py); goal = clamp(n);
    if (still.matches) set(goal); else if (!frame) frame = requestAnimationFrame(step);
  };
  const by = (factor: number, px?: number, py?: number) => zoomTo((frame ? goal : k) * factor, px, py);
  // Arranca a un tamaño que se pueda leer; "Ver todo" muestra el dibujo entero.
  const init = () => {
    if (ready || !scroller.clientWidth) return;
    ready = true;
    k = goal = clamp(Number(svg.dataset.k0 || 1)); size();
    // data-start="x y": el punto del dibujo que queda en el centro al abrir
    if (svg.dataset.start) {
      const [x, y] = svg.dataset.start.split(" ").map(Number);
      scroller.scrollLeft = x * k - scroller.clientWidth / 2; scroller.scrollTop = y * k - scroller.clientHeight / 2;
    }
    const c = svg.dataset.center || "";
    if (c.includes("x")) scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
    if (c.includes("y")) scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
  };
  init();
  // si arrancó oculto, se arma la primera vez que aparece
  new ResizeObserver(() => { if (!ready) init(); else if (scroller.clientWidth && k < fitK()) { k = goal = fitK(); size(); } }).observe(scroller);
  const local = (x: number, y: number) => { const b = scroller.getBoundingClientRect(); return [x - b.left - scroller.clientLeft, y - b.top - scroller.clientTop] as const; };
  scroller.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // sin Ctrl, la rueda desplaza como siempre
    e.preventDefault();
    // cada paso de rueda cambia como mucho un 16%
    const d = Math.max(-30, Math.min(30, e.deltaY * (e.deltaMode === 1 ? 16 : 1)));
    by(Math.exp(-d * 0.005), ...local(e.clientX, e.clientY));
  }, { passive: false });
  // pellizco con dos dedos
  let pinch: { d: number; k: number } | null = null;
  const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroller.addEventListener("touchstart", (e) => { if (e.touches.length === 2) pinch = { d: spread(e.touches), k }; }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const t = e.touches;
    hold(...local((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2));
    set((goal = clamp((pinch.k * spread(t)) / pinch.d)));
  }, { passive: false });
  scroller.addEventListener("touchend", (e) => { if (e.touches.length < 2) pinch = null; });
  // arrastrar con el mouse para moverse (en touch ya scrollea solo)
  let drag: { x: number; y: number; l: number; t: number; moved: boolean } | null = null;
  scroller.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && e.button === 0) drag = { x: e.clientX, y: e.clientY, l: scroller.scrollLeft, t: scroller.scrollTop, moved: false }; });
  addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) { scroller.classList.add("dragging"); scroller.scrollLeft = drag.l - dx; scroller.scrollTop = drag.t - dy; }
  });
  addEventListener("pointerup", () => {
    if (drag?.moved) {
      // soltar después de arrastrar no es un clic
      const swallow = (ev: Event) => ev.stopPropagation();
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }), 0);
    }
    drag = null; scroller.classList.remove("dragging");
  });
  zs.push({ by, fit: () => zoomTo(fitK()), el: scroller });
});
document.querySelectorAll<HTMLButtonElement>("[data-zoom]").forEach((b) => b.onclick = () => {
  const z = zs.find((z) => !z.el.hidden && z.el.offsetParent);
  if (!z) return;
  if (b.dataset.zoom === "in") z.by(1.25); else if (b.dataset.zoom === "out") z.by(1 / 1.25); else z.fit();
});
