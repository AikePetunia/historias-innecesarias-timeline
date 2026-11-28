// Modos del grafo y persona elegida. El estado vive en la dirección (#conexiones, #personas/carlos-menem),
// así "atrás" del navegador funciona y al volver de otra página se recupera lo que se estaba mirando.
// Sin nada en la dirección se abre en Personas.
import { fadeIn, fadeOut } from "./fade.js";

type Person = { name: string; who: string; src: string; n: number; total: number; ini: string; near: [string, string[]][] };
type Video = { t: string; slug: string; d: string; r: number; roles: Record<string, string> };
const data: { people: Record<string, Person>; stories: Record<string, Video> } = JSON.parse(document.getElementById("g-people")!.textContent!);
const people = data.people;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const $ = (id: string) => document.getElementById(id)!;
const panel = $("g-panel"), boxP = $("g-p"), svgP = boxP.querySelector("svg")!;
const buttons = document.querySelectorAll<HTMLButtonElement>("[data-mode]");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ageOk = () => { try { return localStorage.getItem("hi-age-ok") === "1"; } catch { return false; } };
let shown: string | null = null;
let openPair: string | null = null; // con quién mostrar el detalle abierto

const read = () => {
  const [m, key] = location.hash.slice(1).split("/");
  const mode = m === "conexiones" ? "c" : "p";
  return { mode, sel: mode === "p" && key && people[key] ? key : null };
};

// En qué video coinciden y qué hace cada una en él: es todo lo que une a esas dos personas.
function why(a: string, b: string, id: string) {
  const v = data.stories[id];
  if (v.r && !ageOk()) return `<div class="gwhy"><a href="/historia/${v.slug}/">Video con restricción de edad</a><p>Abrilo para ver el aviso.</p></div>`;
  const line = (k: string) => `<p><b>${esc(people[k].name)}:</b> ${esc(v.roles[k] || "participa en el video")}</p>`;
  return `<div class="gwhy"><a href="/historia/${v.slug}/">«${esc(v.t)}»${v.d ? ` · ${esc(v.d)}` : ""}</a>${line(a)}${line(b)}</div>`;
}

function renderPanel(key: string, first: string | null) {
  const p = people[key];
  // primero la pareja pedida; si no, la más fuerte que se pueda leer (no una tapada por restricción de edad)
  const readable = ([, ids]: [string, string[]]) => ids.some((id) => ageOk() || !data.stories[id].r);
  const near = [...p.near].sort((x, y) => Number(y[0] === first) - Number(x[0] === first) || Number(readable(y)) - Number(readable(x)));
  panel.innerHTML = `
    <button type="button" class="gback">← Volver al grafo completo</button>
    <div class="ghead-p">
      <span class="face" aria-hidden="true">${esc(p.ini)}${p.src ? `<img src="${esc(p.src)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>
      <h2>${esc(p.name)}</h2>
    </div>
    ${p.who ? `<p>${esc(p.who)}</p>` : ""}
    <div class="gacts">
      <a class="gmain" href="/persona/${key}/?desde=grafo">Ver sus ${p.total} historias</a>
      <a class="galt" href="/?persona=${encodeURIComponent(key)}">Ver en la línea</a>
    </div>
    <h3>¿Qué los une? Coincide con ${near.length} ${near.length === 1 ? "persona" : "personas"}</h3>
    <p class="gnote">Participan en el mismo video. Esto es lo que hace cada una en él.</p>
    ${near.map(([k, ids], i) => `<details class="gpair" name="gpair" data-with="${k}"${i === 0 ? " open" : ""}>
      <summary><span>${esc(people[k].name)}</span><small>${ids.length} ${ids.length === 1 ? "video" : "videos"}</small></summary>
      ${[...ids].sort((a, b) => data.stories[a].r - data.stories[b].r).map((id) => why(key, k, id)).join("")}
      <button type="button" class="ggo" data-pick="${k}">Ver a ${esc(people[k].name)} en el grafo</button>
    </details>`).join("")}`;
  panel.querySelector(".gback")!.addEventListener("click", () => unpick());
  panel.querySelectorAll<HTMLElement>("[data-pick]").forEach((b) => b.addEventListener("click", () => pick(b.dataset.pick!)));
  panel.scrollTop = 0;
}

// Lleva la persona elegida a la parte del grafo que la ficha deja libre.
function center(key: string) {
  const node = boxP.querySelector<SVGGElement>(`[data-person="${key}"] .ring`);
  if (!node) return;
  const r = node.getBoundingClientRect(), b = boxP.getBoundingClientRect(), small = innerWidth <= 640;
  const tx = small ? b.width / 2 : (panel.offsetWidth + 10 + b.width) / 2;
  const ty = small ? (b.height - panel.offsetHeight) / 2 : b.height / 2;
  boxP.scrollBy({ left: r.left + r.width / 2 - b.left - tx, top: r.top + r.height / 2 - b.top - ty, behavior: reduce ? "auto" : "smooth" });
}

function render() {
  const { mode, sel } = read();
  buttons.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
  const changed = boxP.hidden === (mode === "p");
  $("g-c").hidden = mode !== "c"; boxP.hidden = mode !== "p";
  $("g-desc-c").hidden = mode !== "c"; $("g-desc-p").hidden = mode !== "p";
  document.querySelectorAll<HTMLElement>("[data-only]").forEach((e) => (e.hidden = e.dataset.only !== mode));
  const input = document.getElementById("search") as HTMLInputElement;
  input.placeholder = mode === "p" ? "Buscar una persona, título o año" : "Buscar por título o año";
  input.setAttribute("aria-label", input.placeholder);

  const near = new Set(sel ? [sel, ...people[sel].near.map(([k]) => k)] : []);
  svgP.classList.toggle("picking", !!sel);
  svgP.querySelectorAll<SVGGElement>(".pnode").forEach((n) => {
    n.classList.toggle("on", near.has(n.dataset.person!));
    n.classList.toggle("me", n.dataset.person === sel);
    n.setAttribute("aria-pressed", String(n.dataset.person === sel));
  });
  svgP.querySelectorAll<SVGLineElement>(".plinks line, .phits line").forEach((l) => l.classList.toggle("on", !!sel && (l.dataset.a === sel || l.dataset.b === sel)));
  if (sel && sel !== shown) {
    // al pasar de una persona a otra vecina, queda abierto qué une a esas dos
    renderPanel(sel, openPair ?? shown);
    fadeIn(panel);
    // si el dibujo recién aparece, primero se arma y después se centra
    setTimeout(() => center(sel), changed ? 80 : 0);
  } else if (sel) fadeIn(panel);
  else fadeOut(panel);
  openPair = null;
  shown = sel;
  document.dispatchEvent(new CustomEvent("hi:mode"));
}

function go(hash: string, push = false, state: unknown = history.state) {
  const url = location.pathname + location.search + hash;
  if (push) history.pushState(state, "", url); else history.replaceState(state, "", url);
  render();
}
// La primera elección suma un paso al historial; cambiar de persona lo reemplaza.
function pick(key: string, other: string | null = null) {
  openPair = other;
  // tocar una línea de la persona ya elegida solo abre ese detalle
  if (key === read().sel) {
    const d = panel.querySelector<HTMLDetailsElement>(`.gpair[data-with="${other}"]`);
    if (d) { d.open = true; d.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" }); }
    openPair = null;
    return;
  }
  if (read().sel) go(`#personas/${key}`);
  else go(`#personas/${key}`, true, { picked: true });
  panel.querySelector<HTMLElement>(".gback")?.focus({ preventScroll: true });
}
function unpick() {
  if (history.state?.picked) history.back();
  else go("#personas", false, null);
}

buttons.forEach((b) => (b.onclick = () => go(b.dataset.mode === "p" ? "#personas" : "#conexiones", false, null)));
boxP.addEventListener("click", (e) => {
  const t = e.target as Element, node = t.closest<SVGGElement>(".pnode"), line = t.closest<SVGLineElement>(".phits line");
  if (node) pick(node.dataset.person!);
  else if (line) {
    const { sel } = read(), a = line.dataset.a!, b = line.dataset.b!;
    if (sel === b) pick(b, a); else pick(a, b);
  } else if (read().sel) unpick();
});
boxP.addEventListener("keydown", (e) => {
  const node = (e.target as Element).closest<SVGGElement>(".pnode");
  if (node && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(node.dataset.person!); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && read().sel && (e.target as Element).tagName !== "INPUT") unpick(); });
addEventListener("popstate", render);
addEventListener("hashchange", render);
render();
