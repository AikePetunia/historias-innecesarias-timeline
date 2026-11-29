// Vista "mapa": elige el motor (3D o 2D liviano), maneja la búsqueda y muestra el panel de la historia tocada.
import { createSearch, syncQuery } from "../search.js";
import { fadeIn, fadeOut, isOpen } from "../fade.js";
import { distance, far, knownPlaces } from "./near";
import type { Colors, Engine, Events, Pad, Point } from "./types";

const $ = (id: string) => document.getElementById(id)!;
const points: Point[] = JSON.parse($("map-data").textContent!);
const byId = Object.fromEntries(points.map((p) => [p.id, p]));
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// --- restricción de edad
const AGE_KEY = "hi-age-ok";
const revealed = new Set<string>();
const ageAll = () => { try { return localStorage.getItem(AGE_KEY) === "1"; } catch { return false; } };
const hidden = (p: Point) => !!p.r && !ageAll() && !revealed.has(p.id);
const title = (p: Point) => (hidden(p) ? "Video con restricción de edad" : p.t);

// --- tema: el mapa sigue al de la página
const system = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : system.matches; };
const colors = (): Colors => {
  const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
  return { cat: (c) => v(`--c-${c}`) || "#888888", accent: v("--accent"), bg: v("--bg"), ink: v("--ink") };
};

// --- motor
type Extra = { argentina: () => void; north?: () => void; tilt?: () => void; city?: () => void };
let engine: (Engine & Extra) | null = null;
let shown = points; // los que pasan la búsqueda
let current: Point | null = null;

// ¿Puede el navegador dibujar el mapa 3D? "no": sin WebGL. "lento": WebGL por software (sin aceleración por hardware).
function webgl(): "ok" | "lento" | "no" {
  const get = (o?: WebGLContextAttributes) => {
    const c = document.createElement("canvas");
    return (c.getContext("webgl2", o) || c.getContext("webgl", o)) as WebGLRenderingContext | null;
  };
  try {
    const gl = get();
    if (!gl) return "no";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu) || !get({ failIfMajorPerformanceCaveat: true });
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return software ? "lento" : "ok";
  } catch { return "no"; }
}

const events: Events = {
  onPick: (ids) => openPanel(ids),
  onBackground: () => closePanel(),
  onUserMove: () => closePanel(),
};

function setNotice(why: "no" | "lento" | "fallo" | "elegido" | null) {
  const box = $("m-light");
  box.hidden = !why;
  if (!why) return;
  $("m-light-why").textContent = why === "no" ? "Tu navegador no tiene WebGL, así que ves el mapa liviano en 2D."
    : why === "lento" ? "Tu navegador no tiene aceleración por hardware, así que ves el mapa liviano en 2D."
    : why === "fallo" ? "El mapa 3D no pudo cargar, así que ves el mapa liviano en 2D."
    : "Estás viendo el mapa liviano en 2D.";
  $("m-try3d").hidden = why === "no";
}

let starting = 0;
async function start(kind: "3d" | "2d", why: Parameters<typeof setNotice>[0], slow = false) {
  const turn = ++starting;
  closePanel();
  engine?.destroy();
  engine = null;
  const gl = $("m-gl"), flat = $("m-flat");
  // cada motor arranca en un contenedor limpio
  for (const el of [gl, flat]) { el.replaceChildren(); el.className = "mcanvas"; el.removeAttribute("style"); }
  gl.hidden = kind !== "3d"; flat.hidden = kind !== "2d";
  document.querySelectorAll<HTMLElement>("[data-only3d]").forEach((e) => (e.hidden = kind !== "3d"));
  setNotice(why);
  const fail = () => { if (turn === starting) start("2d", "fallo"); };
  try {
    if (kind === "3d") {
      const { createGl } = await import("./engine-gl");
      if (turn !== starting) return;
      engine = createGl(gl, events, {
        dark: isDark(), colors: colors(), slow, onFail: fail,
        onRotate: (b) => ($("m-needle").style.transform = `rotate(${-b}deg)`),
        onPitch: (p) => $("m-tilt").setAttribute("aria-pressed", String(p >= 20)),
      });
    } else {
      const { createFlat } = await import("./engine-flat");
      if (turn !== starting) return;
      engine = createFlat(flat, events, { dark: isDark(), colors: colors() });
    }
  } catch (err) {
    console.error(err);
    if (kind === "3d") return fail();
    $("m-broken").hidden = false;
    return;
  }
  engine!.setPoints(shown);
  $("m-stage").dataset.engine = kind;
}

function autostart() {
  const forced = new URLSearchParams(location.search).get("mapa");
  const support = webgl();
  if (forced === "2d") return start("2d", "elegido");
  if (support === "no") return start("2d", "no");
  if (support === "lento" && forced !== "3d") return start("2d", "lento");
  return start("3d", null, support === "lento");
}
$("m-try3d").addEventListener("click", () => start("3d", null, webgl() === "lento"));

// --- panel de la historia tocada. Va dentro del recuadro (no flota sobre la página) y se cierra al mover el mapa.
const panel = $("m-panel");
let list: string[] = []; // cuando hay varias historias en el mismo punto

const row = (p: Point, note: string) =>
  `<li><button type="button" data-open="${p.id}"><i style="background:var(--c-${p.c})"></i><span><b>${esc(title(p))}</b><small>${esc([p.d || "Sin fecha", note].filter(Boolean).join(" · "))}</small></span></button></li>`;

function nearby(p: Point) {
  const others = points.filter((o) => o.id !== p.id).map((o) => ({ o, km: distance(p, o) })).sort((a, b) => a.km - b.km);
  const same = others.filter((x) => x.o.c === p.c).slice(0, 2);
  const rest = others.filter((x) => !same.includes(x)).slice(0, 3);
  return { same, rest };
}

// Solo se habla de "cerca" si de verdad hay algo a pocos kilómetros; si no, se dice cuál es la ciudad conocida más próxima.
function known(p: Point) {
  const list = knownPlaces(p);
  if (list[0].km > 25) return `<h3>Ciudad conocida más cercana</h3><ul class="known"><li><span><b>${esc(list[0].name)}</b>, ${esc(far(list[0].km, true))}</span></li></ul>`;
  const line = (k: (typeof list)[number]) => (k.km < 0.05 ? `Junto a <b>${esc(k.name)}</b>` : `<b>${esc(k.name.charAt(0).toUpperCase() + k.name.slice(1))}</b>, ${esc(far(k.km, true))}`);
  return `<h3>Lugares conocidos cerca</h3><ul class="known">${list.map((k) => `<li><span>${line(k)}</span></li>`).join("")}</ul>`;
}

function detail(p: Point) {
  const { same, rest } = nearby(p);
  const rows = (items: ReturnType<typeof nearby>["same"]) => `<ul>${items.map((x) => row(x.o, far(x.km, !!(p.z || x.o.z)))).join("")}</ul>`;
  const theme = $("m-cats").querySelector(`[data-cat="${p.c}"]`)?.textContent?.trim() ?? "este tema";
  // miniatura chica al lado del título: lo cercano tiene que verse sin scrollear el panel, también en el celular
  return `<div class="mtop">
      ${hidden(p) ? `<div class="veil">+18</div>` : `<img class="thumb" src="https://i.ytimg.com/vi/${p.id}/mqdefault.jpg" alt="" />`}
      <div><p class="when">${esc(p.d || "Sin fecha")}</p><h2>${hidden(p) ? "Restricción de edad" : esc(p.t)}</h2><p class="where">${esc(p.p)}</p></div>
    </div>
    ${hidden(p) ? `<p>El video contiene restricción de edad. Puede incluir: ${esc(p.ar)}.</p>
      <button type="button" class="mmain" data-age>Mostrar este video, soy mayor de 18</button>` : ""}
    <p class="precision ${p.z ? "zone" : ""}">${p.z ? "Solo se sabe la ciudad o la zona: el punto es aproximado." : "Punto del lugar (aproximado)."}</p>
    ${hidden(p) ? "" : `<div class="acts"><a class="mmain" href="/historia/${p.slug}/">Ver historia</a><a class="malt" href="/#${p.slug}">Ver en la línea</a></div>`}
    ${known(p)}
    ${same.length ? `<h3>Del mismo tema (${esc(theme)}), lo más cercano</h3>${rows(same)}` : ""}
    <h3>Otros hechos cerca</h3>${rows(rest)}`;
}

// lo que el panel tapa, para centrar el punto en la parte libre
const pad = (): Pad => (innerWidth <= 640 ? { left: 0, bottom: panel.offsetHeight } : { left: panel.offsetWidth + 10, bottom: 0 });

function show(p: Point, fromList: boolean) {
  current = p;
  panel.innerHTML = `<div class="mbar">${fromList ? `<button type="button" class="back" data-back>← Las ${list.length} de este lugar</button>` : "<span></span>"}<button type="button" class="x" aria-label="Cerrar">✕</button></div>${detail(p)}`;
  panel.scrollTop = 0;
  fadeIn(panel);
  const { same, rest } = nearby(p);
  engine?.select(p, [...same, ...rest].map((x) => x.o));
  // al elegir un punto el mapa se acerca (sin alejar si ya se estaba más cerca)
  engine?.goTo(p.lat, p.lng, Math.max(engine.zoom(), p.z ? 11.5 : 14.5), pad());
}

function showList() {
  const items = list.map((id) => byId[id]);
  const places = new Set(items.map((p) => p.p));
  current = null;
  panel.innerHTML = `<div class="mbar"><span></span><button type="button" class="x" aria-label="Cerrar">✕</button></div>
    <h2>${items.length} historias en este lugar</h2>${places.size === 1 ? `<p class="where">${esc(items[0].p)}</p>` : ""}
    <ul>${items.map((p) => row(p, places.size === 1 ? "" : p.p)).join("")}</ul>`;
  panel.scrollTop = 0;
  fadeIn(panel);
  engine?.select(items[0], []);
  engine?.goTo(items[0].lat, items[0].lng, Math.max(engine.zoom(), items[0].z ? 11 : 14), pad());
}

function openPanel(ids: string[]) {
  list = ids.filter((id) => byId[id]);
  if (list.length === 1) show(byId[list[0]], false);
  else if (list.length) showList();
}
function closePanel() {
  if (!isOpen(panel)) return;
  fadeOut(panel);
  current = null;
  engine?.select(null, []);
}
panel.addEventListener("click", (e) => {
  const t = (e.target as Element).closest<HTMLElement>("button");
  if (!t) return;
  if (t.classList.contains("x")) closePanel();
  else if (t.dataset.open) { const p = byId[t.dataset.open]; if (!list.includes(p.id)) list = [p.id]; show(p, list.length > 1); }
  else if (t.hasAttribute("data-back")) showList();
  else if (t.hasAttribute("data-age") && current) { revealed.add(current.id); show(current, list.length > 1); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (e.target as Element).tagName !== "INPUT") closePanel(); });

// --- botones
$("m-reset").addEventListener("click", () => { closePanel(); engine?.world(); });
$("m-ar").addEventListener("click", () => { closePanel(); engine?.argentina(); });
$("m-city").addEventListener("click", () => { closePanel(); engine?.city?.(); });
$("m-tilt").addEventListener("click", () => engine?.tilt?.());
$("m-compass").addEventListener("click", () => engine?.north?.());
$("m-in").addEventListener("click", () => engine?.zoomBy(1));
$("m-out").addEventListener("click", () => engine?.zoomBy(-1));

// --- búsqueda y filtros (el mismo módulo que las otras vistas)
type S = { id: string; ageRestricted?: boolean };
let stories: S[] = [];
let matched: S[] | null = null;
const status = $("search-status");
function apply() {
  matched = search.active() ? stories.filter((s) => search.match(s)) : null;
  const ids = matched && new Set(matched.map((s) => s.id));
  shown = ids ? points.filter((p) => ids.has(p.id)) : points;
  closePanel();
  engine?.setPoints(shown);
  status.hidden = !matched || !shown.length;
  if (matched && shown.length) {
    const off = matched.length - shown.length;
    status.textContent = `${shown.length} en el mapa${off ? ` · ${off} sin ubicación precisa: no aparecen` : ""}`;
  }
}
const search = createSearch({
  cats: JSON.parse($("cats-data").textContent!),
  censored: (s: S) => !!(s.ageRestricted && !ageAll()),
  onChange: () => { if (stories.length) { apply(); syncQuery(search.query); } },
  onEnter: () => { if (matched) engine?.fit(shown); },
  noResults: (n: number) => (shown.length && n ? null : !n ? "No hay resultados." : `Hay ${n} ${n === 1 ? "resultado" : "resultados"}, pero sin ubicación precisa en el mapa.`),
});
fetch("/data/stories.json").then((r) => r.json()).then((data) => {
  stories = data.stories;
  search.init(data.stories, data.people || []);
}).catch(() => { status.hidden = false; status.textContent = "No se pudo cargar la búsqueda. Recargá la página."; });

// --- tema y tamaño
const retheme = () => engine?.theme(isDark(), colors());
new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
system.addEventListener("change", retheme);
new ResizeObserver(() => engine?.resize()).observe($("m-stage"));

// --- modos: mapa o cartograma por provincia
const modes = document.querySelectorAll<HTMLButtonElement>("[data-mmode]");
function setMode(m: string) {
  modes.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mmode === m)));
  document.querySelectorAll<HTMLElement>("[data-only-m]").forEach((e) => (e.hidden = e.dataset.onlyM !== m));
  if (m === "map") { if (!engine && !starting) autostart(); else engine?.resize(); }
  else closePanel();
}
modes.forEach((b) => (b.onclick = () => {
  setMode(b.dataset.mmode!);
  history.replaceState(history.state, "", location.pathname + location.search + (b.dataset.mmode === "prov" ? "#provincias" : ""));
  if (b.dataset.mmode === "map") document.querySelectorAll<HTMLElement>(".place-sec").forEach((s) => (s.hidden = true));
}));

// Muestra solo la sección del lugar elegido (por el #), así la página no es una lista eterna.
function route(scroll: boolean) {
  const id = decodeURIComponent(location.hash.slice(1));
  const prov = id === "provincias" || id.startsWith("p-") || id.startsWith("w-");
  setMode(prov ? "prov" : "map");
  let section: HTMLElement | null = null;
  document.querySelectorAll<HTMLElement>(".place-sec").forEach((s) => { s.hidden = s.id !== id; if (!s.hidden) section = s; });
  document.querySelectorAll(".tile, .countries a").forEach((a) => a.toggleAttribute("aria-current", a.getAttribute("href") === "#" + id));
  if (scroll) (section as HTMLElement | null)?.scrollIntoView({ block: "start" });
}
addEventListener("hashchange", () => route(true));
route(false);
