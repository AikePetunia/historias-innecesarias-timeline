import { HORIZONTAL, isHorizontal } from "./horizontal.js";
import rough from "roughjs";
import { createSearch, syncQuery, toYear, UNSOLVED, placeKey } from "./search.js";
import { shareHTML, bindShare, sourcesHTML, facesHTML } from "./story-bits.js";

const CATS = {
  crimen: "Crimen", catastrofe: "Catástrofe", politica: "Política", cultura: "Cultura", deporte: "Deporte",
  ciencia: "Ciencia", historia: "Historia", curiosidad: "Curiosidad", otro: "Otro",
};
const MONTHS = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];

const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
const rc = rough.canvas(canvas, { options: { disableMultiStroke: true, disableMultiStrokeFill: true, bowing: 0.6 } });
const panel = document.getElementById("panel");

let STORIES = [], CONNS = [], byId = {}, imgs = {};
let W = 0, H = 0, dpr = 1;
let view = { start: 1930, ppy: 10, offY: 0 };     // primer año visible, píxeles por año, desplazamiento vertical
let PEOPLE = [], spanAnim = null, showLinks = true, selected = null, hits = [], colors = {};
// Hoy, en años decimales: la línea termina acá; no dibujamos el futuro.
const NOW = (() => { const d = new Date(); return d.getFullYear() + d.getMonth() / 12 + (d.getDate() - 1) / 365; })();
let FIRST = 1900;
// Animaciones de una sola vez (nada queda en bucle). Devuelve 0→1 con salida suave desde `t0`.
const STILL = matchMedia("(prefers-reduced-motion: reduce)");
let introAt = 0; // cuándo se cargaron las historias: crecen las barras y los arcos
// al levantarse la portada (Intro.astro) se repite, que es cuando recién se ve
addEventListener("hi:enter", () => { if (introAt) { introAt = performance.now(); redraw(); } });
const progress = (t0, dur, delay = 0) => {
  if (!t0 || STILL.matches) return 1;
  const k = Math.max(0, Math.min(1, (performance.now() - t0 - delay) / dur));
  return 1 - (1 - k) ** 3;
};

// Una conexión es un hecho que une dos historias, con su explicación. El lugar no es una conexión: es un filtro.
const REL = {
  consecuencia: { rank: 3, name: "Una llevó a la otra", w: 2.8, dash: undefined },
  persona:      { rank: 2, name: "Misma persona",       w: 2.2, dash: [10, 6] },
  contexto:     { rank: 1, name: "Mismo momento",       w: 1.8, dash: [3, 6] },
};
const ORIGIN = { dicha: "lo cuentan los videos", deducida: "deducida cruzando datos" };
const relColor = c => c.origin === "dicha" ? colors.accent : colors.inferred;
const edgesOf = id => CONNS.filter(c => c.a === id || c.b === id);
const relatedSet = id => new Set(edgesOf(id).flatMap(c => [c.a, c.b]));
// Para dibujar: las consecuencias llevan flecha de causa a efecto.
const pairs = list => list.map(c => ({ a: c.a, b: c.b, top: c, all: [c], dirs: new Set(c.kind === "consecuencia" ? [c.a + ">" + c.b] : []) }));
function arrowHead(x, y, ang, color) {
  const L = 10, s = 0.45;
  rc.linearPath([[x - L * Math.cos(ang - s), y - L * Math.sin(ang - s)], [x, y], [x - L * Math.cos(ang + s), y - L * Math.sin(ang + s)]],
    { stroke: color, strokeWidth: 2, roughness: 0.3, seed: 3 });
}
function drawPin(x, y, color) {
  // pin de ubicación: gota con un agujero
  ctx.save(); ctx.fillStyle = color; ctx.beginPath();
  ctx.arc(x, y - 3, 4, Math.PI, 0); ctx.lineTo(x, y + 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = colors.bg; ctx.beginPath(); ctx.arc(x, y - 3, 1.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}
function pill(text, x, y, color) {
  ctx.font = `700 14px "Shantell Sans", cursive`;
  const w = ctx.measureText(text).width + 14, h = 22;
  ctx.fillStyle = colors.bg; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, y - h / 2, w, h, 6) : ctx.rect(x - w / 2, y - h / 2, w, h);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 1);
}

// Huecos comprimidos: donde pasan más de GAP años sin historias, la línea se corta y ese tramo ocupa COMP años.
// Así un hecho del año 79 no aplasta a los del siglo XX. La vista trabaja en años "virtuales" (con los huecos comprimidos).
const GAP = 30, COMP = 6;
let BREAKS = [];
function buildBreaks(years) {
  const ys = [...new Set(years.map(Math.floor))].sort((a, b) => a - b);
  BREAKS = [];
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] - ys[i - 1] > GAP) BREAKS.push({ a: ys[i - 1] + 4, b: ys[i] - 3 });
  }
  let shift = 0;
  for (const br of BREAKS) { br.va = br.a - shift; shift += br.b - br.a - COMP; }
}
function v(y) {  // año real → virtual
  let off = 0;
  for (const br of BREAKS) {
    if (y <= br.a) break;
    if (y >= br.b) { off += br.b - br.a - COMP; continue; }
    return br.va + (y - br.a) * COMP / (br.b - br.a);
  }
  return y - off;
}
function vinv(u) {  // virtual → real
  let off = 0;
  for (const br of BREAKS) {
    if (u <= br.va) break;
    if (u >= br.va + COMP) { off += br.b - br.a - COMP; continue; }
    return br.a + (u - br.va) * (br.b - br.a) / COMP;
  }
  return u + off;
}
const sx = y => (v(y) - view.start) * view.ppy;
const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 100000 + 1; };
const thumb = id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const storyUrl = s => `/historia/${s.slug}/`;
const yt = id => `https://www.youtube.com/watch?v=${id}`;
/* ---------- Celular ---------- */
// En pantallas angostas la línea se dibuja distinto: abre en el último siglo, las barras llevan su año y la ficha
// de una historia ocupa la parte de abajo, así que la línea se acomoda en lo que queda arriba.
const flat = () => isHorizontal(); // celular acostado: ancho de sobra y muy poco alto
const phone = () => W <= 640 && !flat();
const small = () => phone() || flat();
/** Hasta dónde llega el dibujo que se ve: todo el lienzo, o hasta la ficha cuando ocupa la parte de abajo. */
const viewH = () => phone() && selected && panelCovers() && panel.dataset.kind === "story" && !panel.classList.contains("wide")
  ? H - panel.offsetHeight - 34 : H;
const knee = () => flat() ? 30 : phone() ? 40 : KNEE;
// Con el celular parado un año se lee como lista: las miniaturas solas no se entienden. Acostado entran las tarjetas con
// su título, salvo en los años muy cargados.
const listByDefault = () => flat() ? periodStories().length > 12 : W > 760 || phone();
function axisY() {
  if (flat()) {
    // con una historia o un año, tarjetas arriba y abajo del eje; en la vista general, barras altas
    const room = H - reserve.top;
    return Math.round(selected || period ? reserve.top + room * (selected ? 0.44 : 0.5) : H * 0.66) + view.offY;
  }
  if (viewH() < H) return Math.round(reserve.top + 110); // lo justo para una tarjeta arriba, y la duración con otra abajo
  // en la vista general del celular las barras crecen hacia arriba: el eje va más abajo
  return Math.round(H * (phone() && !selected && period?.kind !== "year" ? 0.6 : 0.52)) + view.offY;
}

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = v => cs.getPropertyValue(v).trim();
  colors = { bg: g("--bg"), grid: g("--grid"), ink: g("--ink"), muted: g("--muted"), accent: g("--accent"), sel: g("--sel"), inferred: g("--inferred"),
    cat: Object.fromEntries(Object.keys(CATS).map(k => [k, g(`--c-${k}`)])) };
}
// Logo del canal de fondo, muy tenue y fijo en la pantalla (no se mueve con la línea).
const MARKS = {};
function drawMark() {
  const dark = parseInt(colors.bg.slice(1, 3), 16) < 128;
  const src = dark ? "/marca/logo.avif" : "/marca/logo-claro.avif";
  let im = MARKS[src];
  if (!im) { im = MARKS[src] = new Image(); im.onload = () => draw(); im.src = src; }
  if (!im.complete || !im.naturalWidth) return;
  const w = Math.min(W * 0.78, 880, (H * 0.5 * im.naturalWidth) / im.naturalHeight), h = (w * im.naturalHeight) / im.naturalWidth;
  ctx.save(); ctx.globalAlpha = dark ? 0.03 : 0.022;
  ctx.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
  ctx.restore();
}
function alpha(hex, a) {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Cuánto ocupan los paneles flotantes arriba y abajo, para que las tarjetas no queden tapadas.
let reserve = { top: 84, bottom: 118 };
function measureReserve() {
  const tops = [...document.querySelectorAll(".searchbox, .tools, .viewnav")].map(e => e.getBoundingClientRect()).filter(r => r.height && r.top < H / 2);
  const bots = [...document.querySelectorAll(".tools, .hint, .brand")].map(e => e.getBoundingClientRect()).filter(r => r.height && r.top > H / 2);
  let top = Math.max(0, ...tops.map(r => r.bottom));
  // el rótulo del año o la década en foco va debajo de la barra de arriba
  const tag = document.getElementById("period");
  if (tag && !tag.hidden) {
    // acostado comparte el renglón de arriba con el menú y los botones: no suma alto
    if (flat()) { tag.style.top = "8px"; top = Math.max(top, 8 + tag.offsetHeight); }
    else { tag.style.top = `${top + 8}px`; top += 8 + tag.offsetHeight; }
  }
  reserve = { top: top + 12, bottom: viewH() < H ? 4 : H - Math.min(H, ...bots.map(r => r.top)) + 12 };
}
function resize() {
  dpr = window.devicePixelRatio || 1;
  W = canvas.clientWidth; H = canvas.clientHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  measureReserve();
  if (period && !selected) { chip.style.left = `${usableW() / 2}px`; cancelAnimationFrame(anim); Object.assign(view, periodView()); }
  draw();
}

/* ---------- Ticks ---------- */
function tickStep() {
  const steps = [100, 50, 20, 10, 5, 2, 1, 1 / 4, 1 / 12];
  let pick = steps[0];
  for (const s of steps) if (s * view.ppy >= 80) pick = s;
  return pick;
}
function tickLabel(t, step) {
  const y = Math.floor(t + 1e-6), m = Math.round((t - y) * 12);
  if (step >= 1) return String(y);
  return m === 0 ? `ene ${y}` : MONTHS[m];
}

/* ---------- Layout de tarjetas en carriles ---------- */
function cardSize(ppy = view.ppy) {
  // el año va como badge sobre la miniatura, así la tarjeta es más baja y entran más
  if (ppy >= 45 && !flat()) return { full: true, w: 232, img: [212, 119], h: 10 + 119 + 8 + 44 + 18 + 8, gy: 24 };
  if (ppy >= 22) return { full: false, w: 150, img: [134, 75], h: 8 + 75 + 6 + 18 + 6, gy: 18 };
  return { mini: true, w: 108, img: [96, 54], h: 6 + 54 + 6, gy: 14 };
}
// Reparte las tarjetas en carriles arriba y abajo del eje, sin salirse de la pantalla.
// Las que no entran se agrupan en un "+N" sobre la tarjeta más cercana.
// Tramo de tiempo para agrupar cuando no entran las tarjetas: década, año o mes según el zoom.
function bucketSpan() { return view.ppy < 30 ? 10 : view.ppy < 400 ? 1 : 1 / 12; }
const bucketOf = (y, span) => Math.floor(y / span + 1e-9) * span;
const filtering = () => search.active();
const matchFilters = s => search.match(s);

/* ---------- Zona "Sin fecha" ---------- */
// Después de "hoy": una grilla con los videos que no cuentan un hecho con fecha. No es parte de la escala de tiempo.
const ZONE_GAP = 64, COL_GAP = 14;
function undatedList() {
  const pri = selected ? new Set([selected, ...relatedSet(selected)]) : new Set(), f = filtering();
  const order = Object.keys(CATS);
  // con una historia elegida, de la zona solo quedan ella o las que se conectan con ella
  return STORIES.filter(s => !s.start && (selected ? pri.has(s.id) : !f || matchFilters(s)))
    .sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || a.title.localeCompare(b.title));
}
function zoneGrid(cs, n) {
  const ay = axisY(), step = cs.h + cs.gy;
  const room = (space, reserved) => Math.max(1, Math.floor((space - 56 - reserved + cs.gy) / step));
  const up = room(ay, reserve.top), down = room(H - ay, reserve.bottom);
  const lanes = [];
  for (let k = 0; k < Math.max(up, down); k++) {
    if (k < up) lanes.push({ above: true, k });
    if (k < down) lanes.push({ above: false, k });
  }
  const cols = Math.ceil(n / lanes.length);
  return { lanes, step, cols, width: Math.max(0, cols * (cs.w + COL_GAP) - COL_GAP) };
}
const zoneExtent = ppy => { const n = undatedList().length; return n ? ZONE_GAP + zoneGrid(cardSize(ppy), n).width : 0; };
function zoneItems(cs) {
  const list = undatedList();
  if (!list.length) return { items: [], width: 0, count: 0 };
  const g = zoneGrid(cs, list.length), ay = axisY(), x0 = sx(NOW) + ZONE_GAP;
  const items = list.map((s, i) => {
    const lane = g.lanes[i % g.lanes.length], left = x0 + Math.floor(i / g.lanes.length) * (cs.w + COL_GAP);
    return { s, cs, nodate: true, left, x: left + cs.w / 2, above: lane.above,
      y: lane.above ? ay - 56 - lane.k * g.step - cs.h : ay + 56 + lane.k * g.step };
  });
  return { items, width: g.width, count: list.length };
}
function drawZoneAxis(zone, ay) {
  const x0 = sx(NOW) + ZONE_GAP;
  if (!zone.count || x0 > W + 20) return;
  rc.line(x0, ay, x0 + zone.width, ay, { stroke: colors.muted, strokeWidth: 1.2, roughness: 0.5, seed: 13, strokeLineDash: [3, 7] });
  ctx.textAlign = "left"; ctx.fillStyle = colors.ink; ctx.textBaseline = "bottom";
  ctx.font = `700 16px "Shantell Sans", cursive`;
  const x = Math.max(x0, Math.min(16, x0 + zone.width - 260)); // el título acompaña mientras se recorre la zona
  ctx.fillText(selected ? "Sin fecha" : `Sin fecha · ${zone.count}`, x, ay - 10);
  ctx.font = `400 13px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.textBaseline = "top";
  ctx.fillText("temas y repasos sin un hecho fechado", x, ay + 10);
  hits.push({ zone: true, x, y: ay - 34, w: 150, h: 60 });
}
// Lleva la vista a la zona (o a una de sus tarjetas). Al elegir una, se acerca igual que con cualquier otra historia.
function showUndated(id) {
  dropPeriod();
  const list = undatedList();
  if (!list.length) return;
  const ppy = id ? Math.max(view.ppy, FOCUS_PPY) : view.ppy, cs = cardSize(ppy);
  const g = zoneGrid(cs, list.length), i = id ? list.findIndex(s => s.id === id) : -1;
  const px = ZONE_GAP + (i < 0 ? 0 : Math.floor(i / g.lanes.length) * (cs.w + COL_GAP) + cs.w / 2);
  flyTo({ start: v(NOW) + (px - usableW() * (i < 0 ? 0.12 : 0.5)) / ppy, ppy, offY: 0 });
}

/* ---------- Foco en un año o una década ---------- */
// En foco se ve ese tramo entero y solo sus historias; lo de antes y lo de después queda velado a los costados.
let period = null, periodAt = 0; // { a, b, kind: "year" | "decade", parent, back }
const yearIn = (y, p) => y >= p.a && y < p.b;
const inPeriod = (s, p = period) => !!s.start && yearIn(toYear(s.start), p);
const periodStories = (p = period) => STORIES.filter(s => inPeriod(s, p) && (!filtering() || matchFilters(s)))
  .sort((x, y) => toYear(x.start) - toYear(y.start));
const periodName = p => p.kind === "year" ? String(p.a) : `${p.a}–${p.b - 1}`;
const periodPad = () => W < 640 && !flat() ? 14 : flat() ? 56 : 92; // franja de cada lado donde asoma el tiempo vecino
function periodView() {
  const ppy = (usableW() - periodPad() * 2) / (v(period.b) - v(period.a));
  return { start: v(period.a) - periodPad() / ppy, ppy, offY: 0 };
}
const fitPeriod = (animate = true) => flyTo(periodView(), animate);
/** El tramo vecino (del mismo tamaño) que tenga historias, hacia adelante (1) o hacia atrás (-1). */
function neighbour(dir, p = period) {
  const size = p.b - p.a;
  const starts = [...new Set(STORIES.filter(s => s.start && (!filtering() || matchFilters(s))).map(s => bucketOf(toYear(s.start), size)))].sort((x, y) => x - y);
  const a = dir > 0 ? starts.find(x => x > p.a) : starts.reverse().find(x => x < p.a);
  return a === undefined ? null : { a, b: a + size };
}
function enterPeriod(a, b, { list = false } = {}) {
  const kind = b - a > 1 ? "decade" : "year";
  const parent = kind !== "year" ? null : period?.kind === "decade" && yearIn(a, period) ? period : period?.parent && yearIn(a, period.parent) ? period.parent : null;
  const back = period?.back ?? { ...view };
  period = { a, b, kind, parent, back }; periodAt = performance.now(); selected = null;
  if (list === "auto") list = kind === "year" && listByDefault();
  hideHint();
  if (list) openList();
  else { panel.hidden = true; periodChanged(); fitPeriod(); }
  try { history.replaceState(null, "", location.pathname + location.search); } catch {}
}
function stepPeriod(dir) {
  const next = neighbour(dir);
  if (next) enterPeriod(next.a, next.b, { list: !panel.hidden }); else fitPeriod();
}
/** Salir del foco: vuelve a la década de la que se entró o a la vista que había antes. */
function leavePeriod() {
  if (!period) return;
  const { parent, back } = period;
  panel.hidden = true; selected = null;
  if (parent) { period = { ...parent, back }; periodAt = performance.now(); periodChanged(); fitPeriod(); }
  else { period = null; periodChanged(); flyTo(back); }
}
/** Dejar el foco sin mover la vista: la persona pasó a moverse libremente. */
function dropPeriod() {
  if (!period) return;
  period = null; periodChanged(); redraw();
}
const chip = document.getElementById("period");
function periodChanged() {
  chip.hidden = !period || !!selected;
  if (!chip.hidden) {
    chip.dataset.kind = period.kind;
    const n = periodStories().length;
    chip.querySelector("b").textContent = periodName(period);
    chip.querySelector("small").textContent = `${n} ${n === 1 ? "historia" : "historias"}${filtering() ? " con los filtros" : ""}`;
    for (const [id, dir] of [["p-prev", -1], ["p-next", 1]]) {
      const b = document.getElementById(id), to = neighbour(dir);
      b.disabled = !to; b.querySelector("span").textContent = to ? periodName({ ...to, kind: period.kind }) : "";
    }
    document.getElementById("p-list").hidden = !panel.hidden;
  }
  measureReserve();
  // se centra sobre la parte que el panel no tapa
  chip.style.left = `${usableW() / 2}px`;
}
/** Lista del tramo en el panel lateral. */
function openList(list = periodStories()) {
  openGroup(list, periodName(period));
  periodChanged();
  fitPeriod();
}

/* ---------- Reparto de tarjetas ---------- */
const GAP_X = 14;
const KNEE = 56; // hasta acá la guía baja derecha; recién después se inclina hacia su punto en el eje
function lanesFor(cs, ay, extra = 0) {
  const room = (space, reserved) => Math.max(1, Math.floor((space - knee() - reserved + cs.gy) / (cs.h + cs.gy)));
  return { up: room(ay, reserve.top), down: room(viewH() - ay - extra, reserve.bottom) };
}
/**
 * Reparte en carriles arriba y abajo del eje. La guía de cada tarjeta baja derecha hasta el primer carril y ahí se
 * inclina: una tarjeta solo se coloca si esa bajada no pasa por detrás de otra y si conserva el orden de los puntos
 * del eje. Así ninguna guía atraviesa una tarjeta ni se cruza con otra.
 */
function lanePlace(items, { cs, ay, pri, blocked = [], bounds = null, keepIn = null, lower = 0 }) {
  const { up, down } = lanesFor(cs, ay, lower), step = cs.h + cs.gy;
  const lanes = [];
  for (let k = 0; k < Math.max(up, down); k++) {
    if (k < up) lanes.push({ above: true, k, occ: blocked.map(r => [...r]) }); // las barras ocupan arriba
    if (k < down) lanes.push({ above: false, k, occ: [] });
  }
  const sides = { true: [], false: [] };
  const clean = (it, lane, left) => {
    const right = left + cs.w, cx = left + cs.w / 2;
    return sides[lane.above].every(p =>
      (it.x - p.x) * (cx - p.cx) >= 0
      && (lane.k <= p.k || cx < p.left - 3 || cx > p.right + 3)
      && (p.k <= lane.k || p.cx < left - 3 || p.cx > right + 3));
  };
  const rank = i => pri.has(i.s.id) ? 0 : 1;
  const order = [0, 1].flatMap(r => items.filter(i => rank(i) === r));
  const placed = [], overflow = [];
  const shifts = (W < 640 ? [0, 0.55, -0.55] : [0, 0.55, -0.55, 1.1, -1.1]).map(k => k * (cs.w + GAP_X));
  for (const it of order) {
    let lane = null, left = 0;
    // primero en su lugar; si no hay carril libre, se corre un poco al costado
    for (const d of shifts) {
      left = it.x + d - cs.w / 2;
      if (bounds) left = Math.max(bounds[0], Math.min(bounds[1] - cs.w, left));
      // solo para lo que tiene su punto a la vista: al arrastrar, las demás se van con la línea
      if (keepIn && it.x >= 0 && it.x <= keepIn[1]) left = Math.max(keepIn[0], Math.min(keepIn[1] - cs.w, left));
      const right = left + cs.w;
      lane = lanes.find(l => !l.occ.some(([a, b]) => left < b + GAP_X && right > a - GAP_X) && clean(it, l, left));
      if (lane) break;
    }
    if (!lane) { overflow.push(it); continue; }
    lane.occ.push([left, left + cs.w]);
    sides[lane.above].push({ x: it.x, cx: left + cs.w / 2, left, right: left + cs.w, k: lane.k });
    const off = lane.above ? 0 : lower;
    const K = knee();
    Object.assign(it, { cs, above: lane.above, left, more: null, knee: ay + (lane.above ? -K : K + off),
      y: lane.above ? ay - K - lane.k * step - cs.h : ay + K + off + lane.k * step });
    placed.push(it);
  }
  return { placed, overflow };
}

/** Posiciones sin encimarse (separadas al menos `sep`), en orden y lo más cerca posible de las pedidas. */
function spread(wanted, sep, min, max) {
  const blocks = [];
  wanted.forEach((x, i) => {
    let b = { sum: x - i * sep, n: 1 };
    while (blocks.length && blocks.at(-1).sum / blocks.at(-1).n >= b.sum / b.n) { const a = blocks.pop(); b = { sum: a.sum + b.sum, n: a.n + b.n }; }
    blocks.push(b);
  });
  const top = max - (wanted.length - 1) * sep;
  let i = 0;
  return blocks.flatMap(b => Array.from({ length: b.n }, () => Math.max(min, Math.min(top, b.sum / b.n)) + sep * i++));
}

/**
 * Un año en foco: entran todas sus historias, sin barras ni «+N». Se elige la tarjeta más grande con la que entren,
 * en uno o dos carriles por lado alternados (la guía de la de atrás baja por el hueco entre dos de adelante).
 * Si ni así entran (pantallas angostas), van en grilla por orden de fecha, sin guías.
 */
function yearLayout(ay) {
  const list = periodStories(), n = list.length;
  // se calcula para el tamaño final del tramo y, mientras dura el acercamiento, se estira junto con él
  const pad = periodPad(), final = usableW() - pad * 2, now = sx(period.b) - sx(period.a);
  const at = x => sx(period.a) + (x / final) * now;
  const target = s => (v(toYear(s.start)) - v(period.a)) / (v(period.b) - v(period.a)) * final;
  // acostado hay poco alto: antes que salirse de la pantalla, miniaturas más chicas
  const sizes = [cardSize(100), cardSize(30), cardSize(10), ...(flat() ? [{ mini: true, w: 84, img: [74, 42], h: 54, gy: 8 }] : [])];
  for (const cs of sizes) {
    const lanes = lanesFor(cs, ay), G = 18;
    const plan = side => {
      const count = side.list.length;
      if (!count) return true;
      for (let rows = 1; rows <= Math.min(2, side.rows); rows++) {
        const sep = (cs.w + G) / rows;
        if (cs.w + (count - 1) * sep <= final) { side.sep = sep; side.k = rows; return true; }
      }
      return false;
    };
    const top = { above: true, rows: lanes.up, list: [] }, bottom = { above: false, rows: lanes.down, list: [] };
    list.forEach((s, i) => (i % 2 ? bottom : top).list.push(s));
    if (!plan(top) || !plan(bottom)) continue;
    const items = [top, bottom].flatMap(side => {
      if (!side.list.length) return [];
      const xs = spread(side.list.map(target), side.sep, cs.w / 2, final - cs.w / 2);
      return side.list.map((s, i) => {
        const k = i % side.k, mid = at(xs[i]);
        return { s, cs, x: sx(toYear(s.start)), above: side.above, left: mid - cs.w / 2, more: null, knee: ay + (side.above ? -knee() : knee()),
          y: side.above ? ay - knee() - k * (cs.h + cs.gy) - cs.h : ay + knee() + k * (cs.h + cs.gy) };
      });
    });
    return { items, groups: [], span: 1, hidden: 0 };
  }
  const cs = sizes.at(-1), lanes = lanesFor(cs, ay), slots = [];
  for (let k = lanes.up - 1; k >= 0; k--) slots.push({ y: ay - knee() - k * (cs.h + cs.gy) - cs.h, above: true });
  for (let k = 0; k < lanes.down; k++) slots.push({ y: ay + knee() + k * (cs.h + cs.gy), above: false });
  const cols = Math.max(1, Math.floor((final + 8) / (cs.w + 8))), rows = Math.max(slots.length, Math.ceil(n / cols));
  for (let k = slots.length; k < rows; k++) slots.push({ y: slots.at(-1).y + cs.h + 8, above: false });
  const used = Math.ceil(n / cols), first = Math.max(0, Math.min(lanes.up - Math.ceil(used / 2), slots.length - used));
  const width = cols * cs.w + (cols - 1) * 8, x0 = (final - width) / 2;
  const items = list.map((s, i) => {
    const slot = slots[first + Math.floor(i / cols)];
    // acostado no se desplaza hacia abajo: la que no entra queda como punto en el eje (está en la lista)
    const dotOnly = flat() && slot.y + cs.h > viewH();
    return { s, cs, dotOnly, x: sx(toYear(s.start)), above: slot.above, left: at(x0 + (i % cols) * (cs.w + 8) + cs.w / 2) - cs.w / 2, y: slot.y, more: null, noPin: true };
  });
  return { items, groups: [], span: 1, hidden: 0 };
}

function layout(spanBelow) {
  const ay = axisY();
  const pri = selected ? new Set([selected, ...relatedSet(selected)]) : new Set();
  // con filtros o búsqueda, lo que no coincide sale del dibujo: así el filtro despeja de verdad
  const f = filtering();
  const dated = list => list.map(s => ({ s, x: sx(toYear(s.start)) })).sort((a, b) => a.x - b.x);
  // Con una historia elegida solo quedan ella y las conectadas: nada pasa por detrás de sus líneas.
  if (selected) {
    const list = STORIES.filter(s => s.start && pri.has(s.id));
    // no quedan debajo del panel; si con la tarjeta grande no entran todas, se usa una más chica
    const free = usableW() - (panelCovers() && (W > 760 || flat()) ? 30 : phone() ? 10 : 6);
    const sizes = flat() ? (H - reserve.top >= 310 ? [cardSize(30), cardSize(10)] : [cardSize(10)]) : viewH() < H ? [cardSize(10)] : [...(W >= 900 && H >= 640 ? [cardSize(100)] : []), cardSize(30), cardSize(10)];
    let best = null;
    for (const cs of sizes) {
      const { placed, overflow } = lanePlace(dated(list), { cs, ay, pri, lower: spanBelow ? 34 : 0, keepIn: [phone() ? 10 : 6, free] });
      if (!best || overflow.length < best.hidden) best = { cs, items: placed, groups: [], span: 1, hidden: overflow.length };
      if (!overflow.length) break;
    }
    // las que no entren ni así igual se ven en el panel
    return best;
  }
  if (period?.kind === "year") return { cs: cardSize(), ...yearLayout(ay) };
  const cs = flat() && !period ? cardSize(10) : cardSize();
  const all = dated(STORIES.filter(s => s.start && (!f || matchFilters(s)) && (!period || inPeriod(s))));
  const span = period ? 1 : bucketSpan();
  const bounds = period ? [sx(period.a) + 2, sx(period.b) - 2] : null;
  // 1) se intenta poner todo; 2) los tramos donde algo no entró se agrupan en una barra; 3) se reparte de nuevo
  const overview = small() && !period;
  const keepIn = overview ? [4, W - 4] : null, lower = overview ? 26 : 0;
  let { placed, overflow } = lanePlace(all, { cs, ay, pri, bounds, keepIn, lower });
  const dense = new Set(overflow.map(o => bucketOf(toYear(o.s.start), span)));
  const groups = [];
  if (dense.size) {
    const byB = new Map();
    for (const it of all) {
      const b = bucketOf(toYear(it.s.start), span);
      if (dense.has(b)) (byB.get(b) || byB.set(b, []).get(b)).push(it.s);
    }
    for (const [b, list] of byB) groups.push({ a: b, b: b + span, list, x0: sx(b), x1: sx(b + span) });
    ({ placed, overflow } = lanePlace(all.filter(it => !dense.has(bucketOf(toYear(it.s.start), span))), { cs, ay, pri, bounds, keepIn, lower,
      blocked: groups.map(g => { const c = (g.x0 + g.x1) / 2, w = Math.max(10, Math.min(56, g.x1 - g.x0 - 8)); return [c - w / 2 - 6, c + w / 2 + 6]; }) }));
  }
  for (const o of overflow) {
    let best = null;
    for (const p of placed) if (!best || Math.abs(p.x - o.x) < Math.abs(best.x - o.x)) best = p;
    if (best) (best.more ||= []).push(o);
  }
  // en el celular, lo que tiene su fecha fuera de la pantalla no asoma cortado por el borde
  if (overview) placed = placed.filter(p => p.x >= 0 && p.x <= W);
  placed.sort((a, b) => a.x - b.x);
  return { cs, items: placed, groups, span, hidden: overflow.length };
}

// Barra de un tramo agrupado: columna apilada por tema, con la cantidad arriba. Click: acerca a ese tramo.
function drawGroup(g, ay, maxN, span) {
  const w = Math.max(10, Math.min(56, g.x1 - g.x0 - 8)), cx = (g.x0 + g.x1) / 2;
  if (cx + w < -20 || cx - w > W + 20) return;
  const roomH = Math.max(60, ay - reserve.top - 70);
  const h = Math.max(22, roomH * Math.sqrt(g.list.length / maxN)) * Math.max(0.02, progress(introAt, 700));
  const counts = {};
  for (const s of g.list) counts[s.cat] = (counts[s.cat] || 0) + 1;
  let y = ay - 8;
  for (const k of Object.keys(CATS)) {
    if (!counts[k]) continue;
    const sh = h * counts[k] / g.list.length;
    rc.rectangle(cx - w / 2, y - sh, w, sh, { stroke: "none", fill: colors.cat[k], fillStyle: "hachure", hachureGap: 5, fillWeight: 1.6, roughness: 0.6, seed: hash(g.a + k) });
    y -= sh;
  }
  rc.rectangle(cx - w / 2, ay - 8 - h, w, h, { stroke: colors.ink, strokeWidth: 1.4, roughness: 0.5, seed: hash(g.a + "box") });
  ctx.font = `700 ${w > 30 ? 17 : 13}px "Shantell Sans", cursive`; ctx.fillStyle = colors.ink; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
  ctx.fillText(String(g.list.length), cx, ay - 12 - h);
  if (w > 40) {
    ctx.font = `400 12px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted;
    const lab = span >= 10 ? `${g.a}–${String(g.a + 9).slice(2)}` : span >= 1 ? String(g.a) : MONTHS[Math.round((g.a % 1) * 12)] || "";
    ctx.fillText(lab, cx, ay - 32 - h);
  }
  const under = small() && w <= 40 && span >= 1;
  if (under) {
    ctx.save(); ctx.translate(cx, ay + 13); ctx.rotate(-Math.PI / 2);
    ctx.font = `700 12.5px "Shantell Sans", cursive`; ctx.fillStyle = colors.ink; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    ctx.fillText(String(Math.floor(g.a)), 0, 0); ctx.restore();
  }
  hits.push({ group: g, span, more: true, a: g.a, b: g.b - 1e-3, x: cx - w / 2 - 4, y: ay - 40 - h, w: w + 8, h: h + (under ? 88 : 40) });
}

/* ---------- Dibujo ---------- */
function clampText(text, maxW, font, maxLines) {
  ctx.font = font;
  const words = text.split(" "), lines = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (ctx.measureText(t).width <= maxW) cur = t;
    else { lines.push(cur); cur = w; if (lines.length === maxLines) break; }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  const used = lines.join(" ").split(" ").length;
  if (used < words.length || lines.length > maxLines) {
    let last = lines[maxLines - 1] || "";
    while (last && ctx.measureText(last + "…").width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = last.trimEnd() + "…";
  }
  return lines.slice(0, maxLines);
}

function dayLabel(s) {
  const [, m, d] = String(s.start).split("-").map(Number);
  return m ? [s.precision === "dia" && d, MONTHS[m - 1]].filter(Boolean).join(" ") : "";
}

/** Recorrido de la guía de una tarjeta a su punto del eje (vacío si no lleva). Las pruebas lo usan para buscar cruces. */
function guide(it, ay) {
  if (it.nodate || it.noPin) return [];
  const cx = it.left + it.cs.w / 2;
  return [[cx, it.above ? it.y + it.cs.h : it.y], [cx, it.knee], [it.x, ay + (it.above ? -6 : 6)]];
}

function draw() {
  if (!W) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const intro = progress(introAt, 900);
  if (intro < 1) redraw();
  ctx.fillStyle = colors.bg; ctx.fillRect(0, 0, W, H);
  drawMark();
  hits = [];

  // Cuadrícula de puntos
  const g = 24, ox = ((-view.start * view.ppy) % g + g) % g, oy = ((view.offY % g) + g) % g;
  ctx.fillStyle = colors.grid;
  for (let x = ox; x < W; x += g) for (let y = oy; y < H; y += g) ctx.fillRect(x - 1, y - 1, 2, 2);

  const ay = axisY();
  const vEnd = view.start + W / view.ppy;

  // Eje
  const xNow = sx(NOW);
  rc.line(-20, ay, Math.min(W + 20, xNow), ay, { stroke: colors.ink, strokeWidth: 1.5, roughness: 0.65, seed: 11, bowing: 0.4 });
  if (xNow < W + 40) {
    rc.line(xNow, ay - 14, xNow, ay + 14, { stroke: colors.accent, strokeWidth: 2, roughness: 0.3, seed: 12 });
    ctx.font = `700 14px "Shantell Sans", cursive`; ctx.fillStyle = colors.accent; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("hoy", xNow + 8, ay);
  }

  const labelBoxes = [];
  // cortes de la línea donde se comprimió un hueco
  for (const br of BREAKS) {
    const x0 = sx(br.a), x1 = sx(br.b);
    if (x1 < -40 || x0 > W + 40) continue;
    ctx.fillStyle = colors.bg; ctx.fillRect(x0 + 6, ay - 4, x1 - x0 - 12, 8);
    const m = (x0 + x1) / 2;
    for (const d of [-5, 5]) rc.line(m + d - 4, ay + 8, m + d + 4, ay - 8, { stroke: colors.ink, strokeWidth: 1.5, roughness: 0.3, seed: hash(br.a + d) });
    ctx.font = `400 13px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.textAlign = "center"; ctx.textBaseline = "top";
    const label = `≈ ${Math.round(br.b - br.a).toLocaleString("es-AR")} años`;
    const w = ctx.measureText(label).width;
    // con poco lugar, dos cortes seguidos se pisaban; en las barras del celular el año ya va debajo de cada una
    if ((phone() && view.ppy < 45) || labelBoxes.some(([a, b]) => m + w / 2 > a && m - w / 2 < b)) continue;
    ctx.fillText(label, m, ay + 14);
    labelBoxes.push([m - w / 2 - 8, m + w / 2 + 8]);
  }

  // Marcas
  const step = tickStep();
  ctx.font = `400 15px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.textAlign = "center"; ctx.textBaseline = "top";
  const r0 = vinv(view.start), r1 = Math.min(NOW, vinv(vEnd));
  for (let t = Math.ceil(r0 / step) * step; t <= r1; t += step) {
    if (BREAKS.some(br => t > br.a && t < br.b)) { const br = BREAKS.find(br => t > br.a && t < br.b); t = Math.ceil(br.b / step) * step - step; continue; }
    const x = sx(t);
    const big = step < 1 ? Math.abs(t - Math.round(t)) < 1e-6 : Math.round(t) % (step * 5) === 0;
    rc.line(x, ay - (big ? 9 : 5), x, ay + (big ? 9 : 5), { stroke: colors.ink, strokeWidth: big ? 1.6 : 1, roughness: 0.45, seed: hash(t) });
    const lab = tickLabel(t, step), lw = ctx.measureText(lab).width / 2 + 6;
    if (labelBoxes.some(([a, b]) => x + lw > a && x - lw < b)) continue;
    if ((phone() && view.ppy < 45 || flat() && !period && view.ppy <= 4.8) && step >= 1) continue; // ahí los años los rotulan las barras
    labelBoxes.push([x - lw, x + lw]);
    ctx.fillStyle = big ? colors.ink : colors.muted;
    ctx.fillText(lab, x, ay + 14);
  }

  // Cuánto se extiende la historia elegida: hasta su cierre o, con la causa abierta, hasta hoy.
  const chosen = selected && byId[selected];
  const open = !!chosen && !chosen.end && !!UNSOLVED[chosen.status];
  const spanTo = chosen?.start && (chosen.end || open) ? (open ? NOW : Math.min(NOW, toYear(chosen.end))) : null;
  const { items, groups, span } = layout(spanTo !== null);
  const zone = period && !selected ? { items: [], width: 0, count: 0 } : zoneItems(cardSize());
  if (zone.count) drawZoneAxis(zone, ay);
  items.push(...zone.items);
  const maxN = Math.max(1, ...groups.map(g => g.list.length));
  for (const g of groups) drawGroup(g, ay, maxN, span);
  const rel = selected ? relatedSet(selected) : null;
  const vis = s => matchFilters(s) && (!rel || s.id === selected || rel.has(s.id));
  const posOf = Object.fromEntries(items.map(i => [i.s.id, i]));

  // Con una historia elegida, del resto queda solo un punto tenue en el eje, para no perder la referencia.
  if (selected) {
    for (const s of STORIES) {
      if (!s.start || posOf[s.id] || (filtering() && !matchFilters(s))) continue;
      const x = sx(toYear(s.start));
      if (x < -8 || x > W + 8) continue;
      ctx.globalAlpha = 0.3; ctx.fillStyle = colors.cat[s.cat];
      ctx.beginPath(); ctx.arc(x, ay, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // Duración (del hecho al desenlace) de la historia elegida: crece de izquierda a derecha y queda fluyendo.
  const selIt = selected && posOf[selected];
  if (selIt && !selIt.nodate && spanTo !== null) drawSpan(selIt, spanTo, open, ay);

  // Conexiones sin historia elegida. Solo se dibuja lo que se puede seguir con la vista:
  // con las dos puntas en pantalla, el arco entero; con una sola, un tramo corto que sale hacia ese lado;
  // con ninguna, nada (sería una raya sin origen ni destino). Todas siguen en el panel de cada historia.
  if (showLinks && !selected) {
    const seen = x => x > 0 && x < W;
    const stubs = new Set();
    let n = 0;
    for (const p of pairs(CONNS)) {
      const A = posOf[p.a], B = posOf[p.b];
      if (!A || !B || A.nodate || B.nodate) continue;
      const a = A.x, b = B.x, seeA = seen(a), seeB = seen(b);
      if (!seeA && !seeB) continue;
      ctx.globalAlpha = vis(A.s) && vis(B.s) ? 1 : 0.15;
      const r = REL[p.top.kind], col = relColor(p.top);
      const style = { stroke: col, strokeWidth: r.w, roughness: 0.5, seed: hash(p.a + p.b), strokeLineDash: r.dash };
      if (seeA && seeB) {
        const mid = (a + b) / 2;
        const h = (Math.max(14, Math.min(34, Math.abs(b - a) * 0.2 + 12)) + (n++ % 3) * 7) * intro; // alturas distintas para no encimarse
        rc.path(`M${a} ${ay - 5} Q${mid} ${ay - 5 - h * 2} ${b} ${ay - 5}`, style);
        if (p.top.origin === "dicha") {
          const [f, t] = p.dirs.has(p.a + ">" + p.b) ? [a, b] : [b, a];
          arrowHead(t, ay - 5, Math.atan2(h * 2, t - mid), col);
          if (p.dirs.size === 2) arrowHead(f, ay - 5, Math.atan2(h * 2, f - mid), col);
        }
      } else {
        const from = seeA ? a : b, dir = (seeA ? b : a) > from ? 1 : -1;
        const key = Math.round(from) + ":" + dir;
        if (!stubs.has(key)) {
          stubs.add(key);
          rc.path(`M${from} ${ay - 5} Q${from + dir * 14} ${ay - 32} ${from + dir * 48} ${ay - 32}`, style);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  // en foco, las tarjetas aparecen cuando el acercamiento ya casi terminó
  const fade = period && !selected ? progress(periodAt, 280, 300) : 1;
  if (fade < 1) redraw();
  // Primero todas las guías al eje, del color de su tarjeta; las tarjetas van encima y ninguna línea las cruza.
  for (const it of items) {
    const cs = it.cs;
    if (it.nodate || it.noPin || it.left > W + 20 || it.left + cs.w < -20) continue;
    ctx.globalAlpha = (vis(it.s) ? 0.85 : 0.15) * fade;
    rc.linearPath(guide(it, ay),
      { stroke: colors.cat[it.s.cat], strokeWidth: 1.3, roughness: 0.3, seed: hash(it.s.id + "pin") });
    ctx.globalAlpha = 1;
  }

  // Tarjetas
  for (const it of items) {
    const s = it.s, cs = it.cs, col = colors.cat[s.cat];
    if (it.left > W + 20 || it.left + cs.w < -20) { continue; }
    ctx.globalAlpha = (vis(s) ? 1 : 0.15) * fade;
    const top = it.y;
    // punto en el eje (las de la zona "Sin fecha" no tienen)
    if (!it.nodate) rc.circle(it.x, ay, 13, { stroke: colors.ink, strokeWidth: 1.4, fill: col, fillStyle: "solid", roughness: 0.5, seed: hash(s.id + "dot") });
    if (it.dotOnly) { ctx.globalAlpha = 1; continue; }

    if (selected === s.id) {
      rc.rectangle(it.left - 6, top - 6, cs.w + 12, cs.h + 12, { stroke: colors.sel, strokeWidth: 2.5, roughness: 0.4, seed: 5 });
    }
    rc.rectangle(it.left, top, cs.w, cs.h, {
      stroke: s.ghost ? colors.muted : col, strokeWidth: s.ghost ? 1.3 : 1.8, roughness: 0.55, seed: hash(s.id),
      fill: colors.bg, fillStyle: "solid", strokeLineDash: s.ghost ? [6, 5] : undefined,
    });
    if (censored(s)) {
      // restricción de edad: no se muestra nada del contenido, solo el aviso
      rc.rectangle(it.left + 5, top + 5, cs.w - 10, cs.h - 10, { stroke: "none", fill: alpha(colors.muted, 0.3), fillStyle: "hachure", hachureGap: 7, roughness: 0.6, seed: hash(s.id + "veil") });
      ctx.fillStyle = colors.bg; ctx.fillRect(it.left + cs.w / 2 - (cs.mini ? 44 : 64), top + cs.h / 2 - (cs.mini ? 16 : 20), cs.mini ? 88 : 128, cs.mini ? 32 : 40);
      ctx.fillStyle = colors.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = `700 ${cs.mini ? 11 : 14}px "Nunito Sans", sans-serif`;
      ctx.fillText("Restricción", it.left + cs.w / 2, top + cs.h / 2 - (cs.mini ? 6 : 8));
      ctx.fillText("de edad", it.left + cs.w / 2, top + cs.h / 2 + (cs.mini ? 7 : 9));
      ctx.globalAlpha = 1;
      hits.push({ id: s.id, x: it.left, y: top, w: cs.w, h: cs.h, path: guide(it, ay) });
      continue;
    }
    const pad = cs.full ? 10 : cs.mini ? 6 : 8, [iw, ih] = cs.img, ix = it.left + pad, iy = top + pad;
    const im = imgs[s.id];
    if (im && im.complete && im.naturalWidth) {
      ctx.drawImage(im, ix, iy, iw, ih);
      ctx.strokeStyle = colors.ink; ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
    } else {
      rc.rectangle(ix, iy, iw, ih, { stroke: colors.muted, strokeWidth: 1, roughness: 0.7, fill: alpha(colors.muted, 0.35),
        fillStyle: "hachure", hachureGap: 8, seed: hash(s.id + "ph") });
      ctx.font = `400 ${cs.full ? 15 : 13}px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(s.ghost ? "video no incluido" : "sin miniatura", ix + iw / 2, iy + ih / 2);
    }
    if (UNSOLVED[s.status] && !cs.mini) {
      ctx.font = `800 10px "Nunito Sans", sans-serif`;
      const label = UNSOLVED[s.status].toUpperCase(), lw = ctx.measureText(label).width + 10;
      ctx.fillStyle = colors.cat.crimen; ctx.fillRect(ix + 4, iy + ih - 20, lw, 16);
      ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(label, ix + 9, iy + ih - 11.5);
    }

    // año como badge arriba a la izquierda de la miniatura
    {
      const yr = (s.dateText.match(/\d+(?!.*\d)/) || [""])[0]; // el último número del texto es el año
      let lab = cs.full && s.dateText.length <= 14 ? s.dateText : yr;
      // dentro de un año en foco el año ya se sabe: dice el día y el mes (o nada, si no se saben)
      if (period?.kind === "year" && !selected && !it.nodate) lab = dayLabel(s);
      if (lab) {
        ctx.font = `700 ${cs.mini ? 12 : cs.full ? 14 : 13}px "Shantell Sans", cursive`;
        const bw = ctx.measureText(lab).width + 10, bh = cs.mini ? 17 : 20;
        ctx.fillStyle = colors.bg; ctx.fillRect(ix + 3, iy + 3, bw, bh);
        ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.strokeRect(ix + 3.5, iy + 3.5, bw - 1, bh - 1);
        ctx.fillStyle = colors.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(lab, ix + 8, iy + 3 + bh / 2 + 1);
      }
    }
    if (s.film) {
      // cinta de cine en la esquina de la miniatura
      ctx.fillStyle = colors.sel; ctx.fillRect(ix + iw - 34, iy + 4, 30, 16);
      ctx.font = `700 10px "Nunito Sans", sans-serif`; ctx.fillStyle = "#1E1E24"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("CINE", ix + iw - 19, iy + 12.5);
    }
    // textos
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    if (cs.mini) {
      ctx.globalAlpha = 1;
      hits.push({ id: s.id, x: it.left, y: top, w: cs.w, h: cs.h, path: guide(it, ay) });
    const moreVis = it.more ? it.more.filter(o => vis(o.s)) : [];
    if (moreVis.length && !selected && vis(s)) {
      const n = moreVis.length, bx = it.left + cs.w - 2, by = top + 2;
      rc.circle(bx, by, 30, { stroke: colors.ink, strokeWidth: 1.4, fill: colors.accent, fillStyle: "solid", roughness: 0.45, seed: hash(s.id + "more") });
      ctx.font = `700 13px "Shantell Sans", cursive`; ctx.fillStyle = colors.bg; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(`+${n}`, bx, by + 1);
      const ys = [it, ...moreVis].map(i => toYear(i.s.start));
      hits.push({ more: true, a: Math.min(...ys), b: Math.max(...ys), x: bx - 16, y: by - 16, w: 32, h: 32 });
    }
      continue;
    }
    const tFont = `700 ${cs.full ? 16 : 13}px "Shantell Sans", cursive`;
    const lines = clampText(s.title, iw, tFont, cs.full ? 2 : 1);
    ctx.fillStyle = colors.ink; ctx.font = tFont;
    let ty = iy + ih + (cs.full ? 8 : 6);
    for (const l of lines) { ctx.fillText(l, ix, ty); ty += cs.full ? 22 : 20; }
    if (cs.full && lines.length === 1) ty += 22;
    if (cs.full && s.place) {
      ctx.fillStyle = colors.muted; ctx.font = `400 12px "Nunito Sans", sans-serif`;
      drawPin(ix + 5, ty + 8, colors.muted);
      ctx.fillText(clampText(`${s.flag ? s.flag + " " : ""}${s.place}`, iw - 14, ctx.font, 1)[0], ix + 13, ty + 2);
    }
    ctx.globalAlpha = 1;
    hits.push({ id: s.id, x: it.left, y: top, w: cs.w, h: cs.h, path: guide(it, ay) });
    const moreVis = it.more ? it.more.filter(o => vis(o.s)) : [];
    if (moreVis.length && !selected && vis(s)) {
      const n = moreVis.length, bx = it.left + cs.w - 2, by = top + 2;
      rc.circle(bx, by, 30, { stroke: colors.ink, strokeWidth: 1.4, fill: colors.accent, fillStyle: "solid", roughness: 0.45, seed: hash(s.id + "more") });
      ctx.font = `700 13px "Shantell Sans", cursive`; ctx.fillStyle = colors.bg; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(`+${n}`, bx, by + 1);
      const ys = [it, ...moreVis].map(i => toYear(i.s.start));
      hits.push({ more: true, a: Math.min(...ys), b: Math.max(...ys), x: bx - 16, y: by - 16, w: 32, h: 32 });
    }
  }

  // Con una historia elegida: líneas de tarjeta a tarjeta, por encima de todo, con etiqueta del tipo
  if (selected && posOf[selected]) {
    const rects = Object.fromEntries(hits.map(h => [h.id, h]));
    const inside = (pt, r) => r && pt[0] > r.x - 4 && pt[0] < r.x + r.w + 4 && pt[1] > r.y - 4 && pt[1] < r.y + r.h + 4;
    const pills = [];
    // primero se trazan las líneas, de la causa al efecto con la flecha en la punta; después entran las etiquetas
    const grow = progress(spanAnim, 650, 200), label = progress(spanAnim, 250, 850);
    if (grow < 1 || label < 1) redraw();
    pairs(edgesOf(selected)).forEach((p, idx) => {
      const RA = rects[p.a], RB = rects[p.b];
      if (!RA || !RB) return;
      const ca = [RA.x + RA.w / 2, RA.y + RA.h / 2], cb = [RB.x + RB.w / 2, RB.y + RB.h / 2];
      const dx = cb[0] - ca[0], dy = cb[1] - ca[1], len = Math.hypot(dx, dy) || 1;
      const bend = (idx % 2 ? -1 : 1) * Math.min(120, len * 0.25);
      const ctrl = [(ca[0] + cb[0]) / 2 - dy / len * bend, (ca[1] + cb[1]) / 2 + dx / len * bend];
      const at = t => [(1 - t) ** 2 * ca[0] + 2 * (1 - t) * t * ctrl[0] + t * t * cb[0], (1 - t) ** 2 * ca[1] + 2 * (1 - t) * t * ctrl[1] + t * t * cb[1]];
      const pts = [];
      for (let t = 0; t <= 1.0001; t += 0.02) { const q = at(t); if (!inside(q, RA) && !inside(q, RB)) pts.push(q); }
      if (pts.length < 2) return;
      const r = REL[p.top.kind], col = relColor(p.top);
      // la línea pasa "por detrás" de las demás tarjetas: se corta donde cruzaría una
      let run = [];
      const shown = pts.slice(0, Math.ceil(grow * pts.length));
      for (const q of [...shown, null]) {
        if (q && !hits.some(h => h.id && inside(q, h))) { run.push(q); continue; }
        if (run.length > 1) rc.linearPath(run, { stroke: col, strokeWidth: r.w + 0.6, roughness: 0.45, seed: hash(p.a + p.b + "sel"), strokeLineDash: r.dash });
        run = [];
      }
      const ang = (u, v) => Math.atan2(v[1] - u[1], v[0] - u[0]);
      if (grow < 1) {
        const [u, w] = shown.slice(-2);
        if (w && p.dirs.has(p.a + ">" + p.b) && !hits.some(h => h.id && inside(w, h))) arrowHead(...w, ang(u, w), col);
        return;
      }
      if (p.dirs.has(p.a + ">" + p.b)) arrowHead(...pts[pts.length - 1], ang(pts[pts.length - 2], pts[pts.length - 1]), col);
      if (p.dirs.has(p.b + ">" + p.a)) arrowHead(...pts[0], ang(pts[1], pts[0]), col);
      if (small()) return; // no entran sin tapar el dibujo; se leen en la ficha
      // La etiqueta busca un hueco sobre su línea: nunca tapa una tarjeta ni otra etiqueta.
      // Si no hay lugar no se dibuja (la conexión está igual en el panel).
      const text = p.top.title.charAt(0).toUpperCase() + p.top.title.slice(1);
      ctx.font = `700 14px "Shantell Sans", cursive`;
      const w = ctx.measureText(text).width + 18, h = 26, mid = Math.floor(pts.length / 2);
      const free = (x, y) => x - w / 2 > 4 && x + w / 2 < usableW() - 4 && [...hits.filter(r => r.id), ...pills]
        .every(r => x + w / 2 < r.x || x - w / 2 > r.x + r.w || y + h / 2 < r.y || y - h / 2 > r.y + r.h);
      search: for (const off of [0, -20, 20, -40, 40]) {
        for (let k = 0; k < pts.length; k++) {
          const q = pts[mid + (k % 2 ? 1 : -1) * Math.ceil(k / 2)];
          if (q && free(q[0], q[1] + off)) {
            ctx.globalAlpha = label;
            pill(text, q[0], q[1] + off, col);
            ctx.globalAlpha = 1;
            pills.push({ x: q[0] - w / 2, y: q[1] + off - h / 2, w, h });
            break search;
          }
        }
      }
    });
  }

  if (period && !selected) { drawVeil(ay); return; }

  // Indicadores fuera de pantalla
  if (selected) return;
  const left = items.filter(i => !i.nodate && i.x < 0 && vis(i.s)).length, right = items.filter(i => !i.nodate && i.x > W && vis(i.s)).length;
  ctx.font = `400 16px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.textBaseline = "top";
  const sideY = phone() ? ay + 64 : ay + 32;
  if (left && !phone()) { ctx.textAlign = "left"; ctx.fillText(`← ${left} más`, 16, sideY); }
  if (right && !phone()) { ctx.textAlign = "right"; ctx.fillText(`${right} más →`, W - 16, sideY); }
  if (phone() && !filtering() && view.ppy < 8) {
    // abajo de todo, encima de los botones, para no pisar tarjetas
    const y = H - reserve.bottom - 24;
    ctx.textAlign = "center"; ctx.font = `400 14px "Shantell Sans", cursive`;
    const lines = ["Tocá una barra para abrir esa década", ...(sx(FIRST) < 0 ? ["Deslizá, o usá «Ver todo», para lo anterior"] : []), "Con el celular en horizontal se ve mejor"];
    lines.forEach((t, i) => ctx.fillText(t, W / 2, y - (lines.length - 1 - i) * 20));
  }
}

/** Lo de antes y lo de después del tramo en foco: velado, más a medida que se aleja, y con hacia dónde va el tiempo. */
function drawVeil(ay) {
  const edges = [[sx(period.a), 0, -1], [sx(period.b), usableW(), 1]];
  for (const [at, end, dir] of edges) {
    const far = dir < 0 ? 0 : W;
    if ((far - at) * dir <= 0) continue;
    const g = ctx.createLinearGradient(at, 0, end, 0);
    g.addColorStop(0, alpha(colors.bg, 0.45)); g.addColorStop(1, alpha(colors.bg, 0.94));
    ctx.fillStyle = g; ctx.fillRect(Math.min(at, far), 0, Math.abs(far - at), H);
    ctx.save(); ctx.strokeStyle = alpha(colors.muted, 0.55); ctx.lineWidth = 1.5; ctx.setLineDash([5, 7]);
    ctx.beginPath(); ctx.moveTo(at, reserve.top); ctx.lineTo(at, H - reserve.bottom); ctx.stroke(); ctx.restore();
    const to = neighbour(dir);
    if (!to || periodPad() < 60) continue;
    const x = at + dir * periodPad() / 2, y = ay - 26;
    ctx.fillStyle = colors.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `700 22px "Shantell Sans", cursive`; ctx.fillText(dir < 0 ? "←" : "→", x, y - 20);
    ctx.font = `700 ${period.kind === "year" ? 15 : 12}px "Shantell Sans", cursive`; ctx.fillText(periodName({ ...to, kind: period.kind }), x, y);
    ctx.font = `400 12px "Shantell Sans", cursive`; ctx.fillStyle = colors.muted; ctx.fillText(dir < 0 ? "antes" : "después", x, y - 40);
    hits.push({ step: dir, x: x - periodPad() / 2, y: y - 52, w: periodPad(), h: 66 });
  }
}

/** Raya de duración: banda y línea gruesa con flecha, del hecho a su cierre. */
let flowTimer = 0;
function drawSpan(it, to, open, ay) {
  const s = it.s, col = colors.cat[s.cat];
  const e = progress(spanAnim, 900);
  const x0 = it.x, x1 = sx(to), xe = x0 + (x1 - x0) * e, y = ay + 40; // debajo de los años
  ctx.fillStyle = alpha(col, 0.2); ctx.fillRect(x0, y - 9, xe - x0, 18);
  const drop = x => rc.line(x, ay + 7, x, y + 9, { stroke: col, strokeWidth: 1.8, roughness: 0.2, seed: hash(s.id + "drop") });
  drop(x0);
  rc.line(x0, y, xe, y, { stroke: col, strokeWidth: 5, ...(open ? { strokeLineDash: [12, 7] } : {}), roughness: 0.25, seed: hash(s.id + "span") });
  if (xe - x0 > 18) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(xe + 3, y); ctx.lineTo(xe - 14, y - 10); ctx.lineTo(xe - 14, y + 10); ctx.closePath(); ctx.fill();
  }
  if (e < 1) { redraw(); return; }
  drop(x1);
  rc.circle(x1, ay, 15, { stroke: col, strokeWidth: 2.6, roughness: 0.4, seed: hash(s.id + "endring") });
  if (!STILL.matches && x1 - x0 > 30) {
    // marcas que viajan del comienzo al final; unas 30 veces por segundo y solo mientras la historia está elegida
    ctx.save(); ctx.strokeStyle = colors.ink; ctx.globalAlpha = 0.85; ctx.lineWidth = 2; ctx.lineCap = "round";
    ctx.setLineDash([9, 31]); ctx.lineDashOffset = -((performance.now() / 22) % 40);
    ctx.beginPath(); ctx.moveTo(x0 + 4, y); ctx.lineTo(x1 - 18, y); ctx.stroke(); ctx.restore();
    if (!flowTimer) flowTimer = setTimeout(() => { flowTimer = 0; redraw(); }, 33);
  }
  const years = Math.floor(to) - Math.floor(toYear(s.start));
  const what = open ? `${UNSOLVED[s.status].toLowerCase()}: el video no cuenta un cierre` : s.endText || endDate(s);
  let label = years >= 1 ? `${years.toLocaleString("es-AR")} ${years === 1 ? "año" : "años"} · ${what}` : what;
  ctx.font = `700 14px "Shantell Sans", cursive`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  // en el celular el texto entero no entra: se corta, y completo está en la ficha
  if (small()) label = clampText(label, usableW() - 44, ctx.font, 1)[0];
  const w = ctx.measureText(label).width + 18;
  // centrada en el tramo visible, sin salirse de la pantalla ni quedar debajo del panel
  const mid = (Math.max(0, x0) + Math.min(usableW(), x1)) / 2, lx = Math.max(w / 2 + 8, Math.min(usableW() - w / 2 - 8, mid));
  pill(label, lx, y + 25, col);
}

let raf = 0;
const PERF = new URLSearchParams(location.search).has("perf");
const perf = { filter: 0, draw: 0, frames: [], last: 0 };
const redraw = () => { if (!raf) raf = requestAnimationFrame(() => {
  raf = 0; const t0 = performance.now(); draw(); perf.draw = performance.now() - t0;
  if (PERF) { perf.frames.push(t0); while (perf.frames.length && t0 - perf.frames[0] > 1000) perf.frames.shift(); showPerf(); }
}); };
function showPerf() {
  const el = document.getElementById("perf"); el.hidden = false;
  el.textContent = `filtrar ${perf.filter.toFixed(2)} ms · dibujar ${perf.draw.toFixed(1)} ms · ${perf.frames.length} fps\n${STORIES.length} historias · ${devicePixelRatio}x · ${W}×${H}`;
}

/* ---------- Vista ---------- */
const MAX_PPY = 3000;
let MIN_PPY = 2;
const PANEL_W = 460;
const FOCUS_PPY = 48; // acercamiento mínimo al tocar una historia (desde 45 las tarjetas se ven completas)
const panelCovers = () => !panel.hidden && !panel.classList.contains("collapsed");
const usableW = () => !panelCovers() ? W : flat() ? (panel.classList.contains("wide") ? W : W - panel.offsetWidth - 12) : W > 760 ? W - PANEL_W - 12 : W;
const vv = y => v(y);
function clampView(v = view) {
  MIN_PPY = Math.max(0.5, (W - (undatedList().length ? 320 : 160)) / (vv(NOW) - vv(FIRST) + 4));
  v.ppy = Math.min(MAX_PPY, Math.max(MIN_PPY, v.ppy));
  // a los costados se puede llevar "hoy" o la historia más vieja hasta el centro de la pantalla
  const half = usableW() / 2 / v.ppy;
  // a la derecha, además, se puede recorrer toda la zona "Sin fecha"
  const maxStart = Math.max(vv(NOW) - half, vv(NOW) + (zoneExtent(v.ppy) + 40 - usableW()) / v.ppy);
  v.start = Math.max(vv(FIRST) - half, Math.min(maxStart, v.start));
  // arriba y abajo solo un poco: las tarjetas ya se acomodan para entrar en la pantalla
  v.offY = Math.max(-70, Math.min(70, v.offY || 0));
  return v;
}
function zoomAt(factor, cx) {
  dropPeriod();
  // La zona «Sin fecha» no está a escala de tiempo (sus columnas miden lo que una tarjeta): sobre ella, el zoom
  // se ancla en la columna que está bajo el cursor y no en un año, para que no se escape.
  const zx = sx(NOW) + ZONE_GAP, n = undatedList().length;
  let col = null;
  if (n && cx > zx) { const cs = cardSize(); col = (cx - zx) / (cs.w + COL_GAP) * zoneGrid(cs, n).lanes.length; }
  const year = view.start + cx / view.ppy;
  view.ppy = Math.min(MAX_PPY, Math.max(MIN_PPY, view.ppy * factor));
  view.start = year - cx / view.ppy;
  if (col !== null) {
    const cs = cardSize(), px = ZONE_GAP + col / zoneGrid(cs, n).lanes.length * (cs.w + COL_GAP);
    view.start = v(NOW) - (cx - px) / view.ppy;
  }
  clampView();
  redraw();
}
function fitAll(animate = true, recent = false) {
  // `recent` (celular, al abrir): del último siglo a hoy; lo anterior se alcanza deslizando o con «Ver todo»
  const a = v(recent ? Math.max(FIRST, 1910) : FIRST), b = v(NOW), padPx = phone() ? 22 : flat() ? 40 : 110;
  // a la derecha de "hoy" queda a la vista el comienzo de la zona "Sin fecha"
  const padRight = phone() ? 46 : flat() ? 60 : undatedList().length ? Math.max(padPx, Math.min(210, W * 0.3)) : padPx;
  const ppy = (usableW() - padPx - padRight) / (b - a);
  flyTo({ start: a - padPx / ppy, ppy, offY: 0 }, animate);
}
let anim = 0;
function flyTo(target, animate = true) {
  cancelAnimationFrame(anim);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  clampView(target);
  if (!animate || reduce) { Object.assign(view, target); redraw(); return; }
  const from = { ...view }, t0 = performance.now(), dur = 450;
  // interpolar el centro y la escala en log para que el zoom se sienta parejo
  const cFrom = from.start + W / 2 / from.ppy, cTo = target.start + W / 2 / target.ppy;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    view.ppy = Math.exp(Math.log(from.ppy) + (Math.log(target.ppy) - Math.log(from.ppy)) * e);
    const c = cFrom + (cTo - cFrom) * e;
    view.start = c - W / 2 / view.ppy;
    view.offY = from.offY + (target.offY - from.offY) * e;
    draw();
    if (k < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}
function fitYears(a, b) {
  a = v(a); b = v(b);
  const usable = usableW();
  const padPx = phone() ? 64 : flat() ? 90 : 140;
  const ppy = Math.min(400, Math.max(MIN_PPY, (usable - padPx * 2) / Math.max(b - a, 0.5)));
  const c = (a + b) / 2;
  flyTo({ start: c - usable / 2 / ppy, ppy, offY: 0 });
}
function focusStory(id) {
  const s = byId[id];
  if (!s) return;
  select(id); // abre el panel primero, así el encuadre deja libre su espacio
  if (!s.start) { showUndated(id); return; }
  frame(id);
}
/** Encuadra la historia elegida y lo que la acompaña en el espacio que el panel deja libre. */
function frame(id) {
  const s = byId[id];
  if (!s.start) { showUndated(id); return; }
  const years = [s, ...[...relatedSet(id)].map(i => byId[i])].filter(r => r && r.start).map(r => toYear(r.start));
  // si la historia se extiende varios años, entra todo: del hecho hasta su cierre (o hasta hoy si sigue abierta)
  const end = s.end ? Math.min(NOW, toYear(s.end)) : UNSOLVED[s.status] ? NOW : null;
  if (end !== null && Math.floor(end) > Math.floor(toYear(s.start))) years.push(end);
  if (years.length > 1) { fitYears(Math.min(...years), Math.max(...years)); return; }
  if (period && inPeriod(s)) { fitPeriod(); return; } // en foco, se queda en su año
  dropPeriod();
  const ppy = Math.max(view.ppy, FOCUS_PPY), x = v(toYear(s.start));
  const cx = usableW() / 2;
  flyTo({ start: x - cx / ppy, ppy, offY: 0 });
}

/* ---------- Panel ---------- */
function esc(t) { return String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function rowHTML(s) {
  if (censored(s)) return `<button class="row" data-go="${s.id}"><span class="ph age"></span><span><b>Video con restricción de edad</b><small>${s.start ? esc(s.dateText) : "Sin fecha"}</small></span></button>`;
  const media = s.ghost ? `<span class="ph"></span>` : `<img src="${thumb(s.id)}" alt="">`;
  return `<button class="row" data-go="${s.id}">${media}<span><b>${esc(s.title)}</b><small>${s.start ? esc(s.dateText) : "Sin fecha"}</small></span></button>`;
}
function bindRows() {
  panel.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => focusStory(b.dataset.go)));
  panel.querySelector(".close")?.addEventListener("click", closePanel);
}
/* ---------- Panel ampliado ---------- */
// Se abre angosto a la derecha y se puede ampliar. Una historia sin fecha ni conexiones no tiene nada que mostrar
// en la línea, así que ahí se abre ampliado. Si la persona lo cambia, se respeta lo que eligió.
let wideChoice = null;
const handle = document.getElementById("panel-handle");
const moreBtn = document.getElementById("panel-more"), lessBtn = document.getElementById("panel-less");
const panelLevel = () => panel.classList.contains("collapsed") ? 0 : panel.classList.contains("wide") ? 2 : 1;
/** 0: escondido al costado (la historia sigue elegida) · 1: angosto · 2: ampliado (solo para historias) */
function setLevel(level) {
  panel.classList.toggle("collapsed", level === 0);
  panel.classList.toggle("wide", level === 2);
  panel.inert = level === 0;
  const top = panel.dataset.kind === "story" ? 2 : 1;
  handle.dataset.level = level;
  moreBtn.hidden = level >= top; lessBtn.hidden = level === 0;
  moreBtn.title = moreBtn.ariaLabel = level === 0 ? "Mostrar el panel" : "Ampliar el panel";
  lessBtn.title = lessBtn.ariaLabel = level === 2 ? "Achicar el panel" : "Ocultar el panel";
}
function stepPanel(dir) {
  const before = panelLevel(), next = before + dir;
  setLevel(next);
  if (next > 0 && before > 0) wideChoice = next === 2;
  panel.scrollTop = 0;
  // al esconderlo o mostrarlo cambia el lugar libre: la línea se vuelve a encuadrar
  if (!before || !next) {
    periodChanged();
    if (selected) frame(selected); else if (period) fitPeriod(); else redraw();
  }
}
moreBtn.onclick = () => stepPanel(1);
lessBtn.onclick = () => stepPanel(-1);
let facesLoad = null;
const loadFaces = () => (facesLoad ||= fetch("/data/faces.json").then(r => r.json()).catch(() => { facesLoad = null; return {}; }));

function select(id) {
  if (selected !== id) spanAnim = performance.now();
  selected = id;
  periodChanged();
  try { history.replaceState(null, "", "#" + byId[id].slug); } catch {}
  const s = byId[id];
  const conns = edgesOf(id).sort((x, y) => REL[y.kind].rank - REL[x.kind].rank);
  const relHTML = c => {
    const other = byId[c.a === id ? c.b : c.a];
    const arrow = c.kind === "consecuencia" ? (c.a === id ? "Esta historia llevó a" : "Viene de") : "Con";
    const otherName = censored(other) ? "Video con restricción de edad" : other.title;
    return `<details class="rel"><summary>
      <div class="rel-head"><span class="badge ${c.origin === "dicha" ? "said" : "inferred"}">${REL[c.kind].name}</span>
        <span class="origin">${ORIGIN[c.origin]}</span></div>
      <h4>${esc(c.title.charAt(0).toUpperCase() + c.title.slice(1))}</h4>
      <span class="with">${arrow}: ${esc(otherName)}</span></summary>
      <p>${esc(c.why)}</p>
      ${(c.evidence || []).map(e => `<div class="quote"><b>en «${esc(byId[e.in]?.title || "")}»</b>«${esc(e.quote)}»</div>`).join("")}
      ${rowHTML(other)}
    </details>`;
  };
  panel.style.setProperty("--catc", `var(--c-${s.cat})`);
  panel.dataset.kind = "story"; panel.dataset.story = id;
  setLevel(wideChoice ?? (!s.start && !conns.length) ? 2 : 1);
  if (censored(s)) {
    panel.innerHTML = `
      <button class="btn close" aria-label="Cerrar">✕</button>
      <div class="age-only">
        <b>Restricción de edad</b>
        <p>El video contiene restricción de edad. Puede incluir: ${esc((s.ageReasons || ["temas sensibles"]).join(", "))}.</p>
        <button class="age-btn" id="age-one">Mostrar este video, soy mayor de 18</button>
        <button class="link-btn" id="age-all">Mostrar todos los videos con restricción de edad</button>
      </div>`;
    panel.querySelector("#age-one").onclick = () => { ageRevealed.add(s.id); select(s.id); };
    panel.querySelector("#age-all").onclick = () => {
      ageAll = true; try { localStorage.setItem(AGE_KEY, "1"); } catch { /* sin almacenamiento */ }
      select(s.id);
    };
    panel.hidden = false; bindRows(); redraw();
    return;
  }
  const allPeople = [...s.people, ...(s.mentioned || []).map(p => ({ ...p, mention: true }))];
  const tag = (p, i) => `<button class="tag person" data-person="${i}" title="${esc(p.role)}">${esc(p.name)}${p.count > 1 ? `<span class="n">${p.count}</span>` : ""}</button>`;
  const ppl = s.people.map((p, i) => tag(p, i)).join("");
  const mentions = (s.mentioned || []).map((p, i) => tag(p, s.people.length + i)).join("");
  const url = location.origin + storyUrl(s);
  panel.innerHTML = `
    <button class="btn close" aria-label="Cerrar">✕</button>
    <h2>${esc(s.title)}</h2>
    ${s.subtitle && s.subtitle !== s.title ? `<p class="subtitle">${esc(s.subtitle)}</p>` : ""}
    <p class="meta"><span class="cat-dot"></span> ${CATS[s.cat]}${s.bio ? ' <span class="bio-tag">Biografía</span>' : ""}${s.place ? ` <span class="sep-dot">·</span> ${PIN} ${s.flag ? s.flag + " " : ""}${esc(placeLabel(s))}` : ""}</p>
    ${spanHTML(s)}
    <div class="pgrid">
    <div class="pcol pcol-a">
    <div class="media">
      <img src="${thumb(s.id)}" alt="Miniatura del video ${esc(s.title)}">
      <span class="date-chip">${s.start ? esc(s.dateText) : "Sin fecha"}</span>
      ${s.film ? `<span class="film-chip">CINE</span>` : ""}
    </div>
    <div class="actions">
      <a class="video-btn" href="${yt(s.id)}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .5-4.8 31 31 0 0 0-.5-4.8zM9.7 15V9l5.8 3-5.8 3z"/></svg>Video</a>
      <a class="ghost-btn" href="${storyUrl(s)}">Ver detalles</a>
    </div>
    ${shareHTML(s, url)}
    </div>
    <div class="pcol pcol-b">
    <p class="psum">${esc(s.summary)}</p>
    ${s.film ? `<p class="film">Llevada al cine: <b>${esc(s.film)}</b></p>` : ""}
    ${s.verify ? `<span class="flag">a verificar</span><p class="muted">${esc(s.verifyNote || "Sin transcripción todavía.")}</p>` : ""}
    <div class="pfaces"></div>
    ${allPeople.length ? `<details class="people-toggle"><summary>Personas (${allPeople.length})</summary>
      ${ppl ? `<div class="tags">${ppl}</div>` : ""}
      ${mentions ? `<span class="muted small">Mencionadas de pasada</span><div class="tags">${mentions}</div>` : ""}
      <div class="person-card" id="person-card" hidden></div></details>` : ""}
    <details class="people-toggle sources-toggle"><summary>Fuentes (${(s.sources || []).length + 1})</summary>
      ${sourcesHTML(s)}
    </details>
    ${conns.length ? `<div class="conn-list"><h3>Conexiones (${conns.length})</h3>${conns.map(relHTML).join("")}</div>` : ""}
    </div>
    </div>`;
  bindShare(panel);
  loadFaces().then(faces => {
    const box = panel.querySelector(".pfaces");
    if (!box || panel.dataset.story !== id) return; // ya se abrió otra
    box.innerHTML = facesHTML(s, faces);
    box.querySelectorAll("[data-face]").forEach(b => b.onclick = () => {
      const i = +b.dataset.face, list = panel.querySelector("[data-person]")?.closest("details");
      if (list) list.open = true;
      const tagButton = panel.querySelector(`[data-person="${i}"]`);
      if (tagButton) { showPerson(s, allPeople[i], tagButton); panel.querySelector("#person-card").scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    });
  });
  panel.querySelectorAll("[data-person]").forEach(b => b.onclick = () => showPerson(s, allPeople[+b.dataset.person], b));
  panel.hidden = false;
  bindRows();
  if (small()) measureReserve(); // con la ficha puesta cambia el lugar que queda para el dibujo
  redraw();
}
// Ficha de una persona dentro del panel: Wikipedia y los otros videos donde aparece
function showPerson(s, p, btn) {
  const card = panel.querySelector("#person-card");
  panel.querySelectorAll(".person").forEach(b => b.setAttribute("aria-pressed", b === btn));
  const entry = PEOPLE.find(x => x.key === p.key);
  const others = entry ? entry.stories.filter(id => id !== s.id).map(id => byId[id]).filter(Boolean) : [];
  const wiki = `https://es.wikipedia.org/wiki/Especial:Buscar?search=${encodeURIComponent(p.name)}`;
  card.innerHTML = `
    <b>${esc(p.name)}</b><span class="muted">${esc(p.role)}</span>
    <a class="wiki" href="${wiki}" target="_blank" rel="noopener">Ver en Wikipedia ↗</a>
    ${others.length ? `<span class="muted">También aparece en:</span>${others.map(o => {
      const role = [...o.people, ...(o.mentioned || [])].find(x => x.key === p.key)?.role;
      return rowHTML(o).replace("</small>", `${role ? " · " + esc(role) : ""}</small>`);
    }).join("")}
      <button class="link-btn" id="filter-person">Ver solo sus videos en la línea</button>` : ""}`;
  card.hidden = false;
  card.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => focusStory(b.dataset.go)));
  card.querySelector("#filter-person")?.addEventListener("click", () => {
    dropPeriod(); closePanel(); search.setPerson(p.key);
    const ys = entry.stories.map(id => toYear(byId[id]?.start)).filter(Boolean);
    if (ys.length) fitYears(Math.min(...ys), Math.max(...ys)); else showUndated();
  });
}
function openGroup(group, title) {
  selected = null;
  panel.dataset.kind = "list"; delete panel.dataset.story;
  setLevel(1);
  const list = [...group].sort((a, b) => toYear(a.start) - toYear(b.start));
  panel.innerHTML = `
    <button class="btn close" aria-label="Cerrar">✕</button>
    <h2>${title}</h2>
    <p class="muted">${list.length} ${list.length === 1 ? "historia" : "historias"}${filtering() ? " con los filtros puestos" : ""}.</p>
    <div class="index">${list.map(rowHTML).join("")}</div>`;
  panel.hidden = false;
  bindRows();
  redraw();
}
function closePanel() {
  panel.hidden = true; selected = null; canvas.focus();
  periodChanged();
  if (period) fitPeriod(); // al cerrar se vuelve al año o la década en foco
  redraw();
  try { history.replaceState(null, "", location.pathname + location.search); } catch {}
}

/* ---------- Interacción ---------- */
const pointers = new Map();
let drag = null, pinch = null;
const hint = document.getElementById("hint");
const hideHint = () => { hint.style.opacity = 0; };

canvas.addEventListener("pointerdown", e => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, start: view.start, offY: view.offY, moved: false };
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    dropPeriod();
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), ppy: view.ppy, cx: (a.x + b.x) / 2 };
    drag = null;
  }
});
canvas.addEventListener("pointermove", e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    zoomAt((pinch.ppy * d / pinch.d) / view.ppy, (a.x + b.x) / 2);
    hideHint();
    return;
  }
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; canvas.classList.add("dragging"); hideHint(); }
    if (drag.moved) {
      view.start = drag.start - dx / view.ppy;
      view.offY = drag.offY + dy * 0.35;
      clampView();
      redraw();
    }
    return;
  }
  const over = hits.some(h => e.clientX >= h.x && e.clientX <= h.x + h.w && e.clientY >= h.y && e.clientY <= h.y + h.h);
  canvas.classList.toggle("hover", over);
});
// El toque se atiende en el «click» y no al levantar el dedo: si el panel se abría antes, el click del celular caía
// sobre lo que acababa de aparecer debajo del dedo (abría solo una historia de la lista, o el video).
let tap = null;
canvas.addEventListener("click", () => {
  if (!tap) return;
  const { x, y } = tap;
  tap = null;
    const h = [...hits].reverse().find(h => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
    if (h && h.zone) showUndated();
    else if (h && h.step) stepPeriod(h.step);
    // barra de década: foco en la década. Barra de año o de mes: foco en ese año, con su lista al costado
    else if (h && h.group && h.span >= 10) enterPeriod(h.group.a, h.group.a + 10);
    else if (h && h.group) { const y = Math.floor(h.group.a + 1e-6); enterPeriod(y, y + 1, { list: "auto" }); }
    else if (h && h.more) { const y = Math.floor(h.a); if (period) enterPeriod(y, y + 1, { list: "auto" }); else fitYears(h.a, h.b); }
    else if (h) focusStory(h.id);
    else if (!panel.hidden) closePanel();
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  tap = drag && !drag.moved && e.type === "pointerup" ? { x: e.clientX, y: e.clientY } : null;
  if (drag && drag.moved && period && !selected) {
    // en foco, arrastrar de costado pasa al tramo vecino; un arrastre corto vuelve a acomodar el actual
    const dx = e.clientX - drag.x;
    if (e.type === "pointerup" && Math.abs(dx) > Math.min(110, W * 0.22)) stepPeriod(dx < 0 ? 1 : -1); else fitPeriod();
  }
  drag = null; canvas.classList.remove("dragging");
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("wheel", e => {
  e.preventDefault();
  hideHint();
  // algunos navegadores informan la rueda en líneas y no en píxeles; además se limita cada aviso, para que un
  // giro brusco no salte de golpe
  const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? H : 1;
  const dy = e.deltaY * unit, dx = e.deltaX * unit;
  if (e.shiftKey || Math.abs(dx) > Math.abs(dy)) {
    dropPeriod();
    view.start += (dx || dy) / view.ppy; clampView(); redraw();
  } else {
    const limit = e.ctrlKey ? 30 : 80;
    zoomAt(Math.exp(-Math.max(-limit, Math.min(limit, dy)) * (e.ctrlKey ? 0.008 : 0.0014)), e.clientX);
  }
}, { passive: false });
canvas.addEventListener("keydown", e => {
  const k = e.key;
  if (k === "+" || k === "=") zoomAt(1.25, W / 2);
  else if (k === "-") zoomAt(0.8, W / 2);
  else if (period && !selected && (k === "ArrowLeft" || k === "ArrowRight")) stepPeriod(k === "ArrowLeft" ? -1 : 1);
  else if (k === "ArrowLeft") { view.start -= 80 / view.ppy; clampView(); redraw(); }
  else if (k === "ArrowRight") { view.start += 80 / view.ppy; clampView(); redraw(); }
  else if (k === "ArrowUp") { view.offY += 60; redraw(); }
  else if (k === "ArrowDown") { view.offY -= 60; redraw(); }
  else return;
  e.preventDefault();
});
// Esc: primero cierra el panel; después sale del foco
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.target.id === "search") return;
  if (!panel.hidden) closePanel(); else if (period) leavePeriod();
});

document.getElementById("zoom-in").onclick = () => zoomAt(1.4, W / 2);
document.getElementById("zoom-out").onclick = () => zoomAt(1 / 1.4, W / 2);
document.getElementById("fit").onclick = () => { if (!panel.hidden) { panel.hidden = true; selected = null; } dropPeriod(); fitAll(); };
document.getElementById("p-prev").onclick = () => stepPeriod(-1);
document.getElementById("p-next").onclick = () => stepPeriod(1);
document.getElementById("p-list").onclick = () => openList();
document.getElementById("p-close").onclick = () => leavePeriod();
const placeLabel = s => [s.place, s.countryCode === "AR" ? s.region : "", s.country].filter((x, i, a) => x && !a.slice(0, i).some(y => y && y.includes(x))).join(", ");
function endDate(s) {
  const [y, m, d] = String(s.end).split("-");
  return [d && +d, m && MONTHS[+m - 1], +y].filter(Boolean).join(" ");
}
// Cuánto duró el caso, según lo que cuenta el video.
function spanHTML(s) {
  if (!s.start) return "";
  if (!s.end) return UNSOLVED[s.status]
    ? `<p class="span"><b>Desde ${esc(s.dateText)}.</b> El video no cuenta un cierre: al publicarse figuraba como «${UNSOLVED[s.status].toLowerCase()}».</p>`
    : `<p class="span"><b>${esc(s.dateText)}.</b> No hay fecha de cierre cargada.</p>`;
  const days = Math.round((toYear(s.end) - toYear(s.start)) * 365.25);
  const exact = String(s.start).length === 10 && String(s.end).length === 10;
  const years = Math.floor(toYear(s.end)) - Math.floor(toYear(s.start));
  const long = exact && days < 60 ? (days > 1 ? `${days} días` : "") : exact && days < 700 ? `unos ${Math.round(days / 30.4)} meses` : years >= 1 ? `unos ${years} ${years === 1 ? "año" : "años"}` : "";
  return `<p class="span"><b>De ${esc(s.dateText)} a ${esc(endDate(s))}</b>${long ? ` (${long})` : ""}.${s.endText ? ` Cierre: ${esc(s.endText)}.` : ""}</p>`;
}
const PIN = `<svg class="pin" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`;
// Restricción de edad: se muestran censurados hasta que la persona confirme que es mayor de 18.
const AGE_KEY = "hi-age-ok";
let ageAll = false;
try { ageAll = localStorage.getItem(AGE_KEY) === "1"; } catch { /* sin almacenamiento */ }
const ageRevealed = new Set();
const censored = s => s.ageRestricted && !ageAll && !ageRevealed.has(s.id);
// Búsqueda y filtros: módulo compartido con el mapa (search.js).
const LEGEND = () => `<fieldset><legend>Conexiones</legend>
  <label class="check"><input type="checkbox" id="show-links" ${showLinks ? "checked" : ""}> Mostrar conexiones</label>
</fieldset>`;
const search = createSearch({
  cats: CATS, censored,
  extra: { html: LEGEND, bind: el => { el.querySelector("#show-links").onchange = e => { showLinks = e.target.checked; document.getElementById("legend").hidden = !showLinks; redraw(); }; } },
  onChange: () => { const t0 = performance.now(); if (STORIES.length) { syncQuery(search.query); syncSearchBox(); } if (period) periodChanged(); redraw(); perf.filter = performance.now() - t0; },
  onEnter: list => {
    dropPeriod();
    const dated = list.filter(s => s.start), ys = dated.map(s => toYear(s.start));
    if (list.length === 1) focusStory(list[0].id);
    else if (ys.length) fitYears(Math.min(...ys), Math.max(...ys));
    else if (list.length) showUndated();
  },
});

/* ---------- Celular acostado ---------- */
// El buscador es un ícono y se abre al usarlo; queda abierto mientras tenga texto, filtros puestos o el menú de filtros.
const searchBox = document.querySelector(".searchbox"), searchInput = document.getElementById("search");
const filtersMenu = document.getElementById("filters"), searchChips = document.getElementById("sb-chips");
const syncSearchBox = () => searchBox.classList.toggle("open",
  searchBox.contains(document.activeElement) || !filtersMenu.hidden || !!searchInput.value || searchChips.childElementCount > 0);
for (const type of ["focusin", "input"]) searchBox.addEventListener(type, syncSearchBox);
searchBox.addEventListener("focusout", () => setTimeout(syncSearchBox, 150));
new MutationObserver(syncSearchBox).observe(filtersMenu, { attributes: true, attributeFilter: ["hidden"] });
new MutationObserver(syncSearchBox).observe(searchChips, { childList: true });
// al girar el teléfono cambia todo el lugar disponible: se vuelve a encuadrar lo que se estaba mirando
matchMedia(HORIZONTAL).addEventListener("change", () => setTimeout(() => {
  if (!STORIES.length) return;
  resize();
  periodChanged();
  if (selected) frame(selected); else if (period) fitPeriod(false); else if (view.ppy < 12) fitAll(false, small());
}, 80));

/* ---------- Arranque ---------- */
const themeChange = () => { readColors(); redraw(); };
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeChange);
new MutationObserver(themeChange).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
new ResizeObserver(resize).observe(canvas);

async function boot() {
  readColors();
  const data = await fetch("/data/stories.json").then(r => r.json());
  STORIES = data.stories; CONNS = data.connections; PEOPLE = data.people || [];
  byId = Object.fromEntries(STORIES.map(s => [s.id, s]));
  CONNS = CONNS.filter(c => byId[c.a] && byId[c.b]);
  FIRST = Math.floor(Math.min(...STORIES.filter(s => s.start).map(s => toYear(s.start))));
  buildBreaks([...STORIES.filter(s => s.start).map(s => toYear(s.start)), NOW]);
  search.init(STORIES, PEOPLE); // aplica también ?q= y ?persona= de la dirección
  syncSearchBox(); // si ya venía una búsqueda, el buscador no puede quedar plegado
  for (const s of STORIES) if (!s.ghost) { const im = new Image(); im.onload = redraw; im.src = thumb(s.id); imgs[s.id] = im; }
  W = canvas.clientWidth; H = canvas.clientHeight;
  fitAll(false, small());
  introAt = performance.now();
  resize();
  const openFromHash = () => {
    const s = STORIES.find(s => "#" + s.slug === decodeURIComponent(location.hash));
    if (s && s.id !== selected) focusStory(s.id);
  };
  // con ?debug se puede mirar desde afuera qué hay dibujado (para las pruebas automáticas)
  if (new URLSearchParams(location.search).has("debug")) {
    window.__tl = { get view() { return view; }, get hits() { return hits; }, get selected() { return selected; }, get stories() { return STORIES; }, sx: y => sx(y), axisY: () => axisY(), get period() { return period; }, focus: (a, b) => enterPeriod(a, b), go: focusStory, years: (a, b) => fitYears(a, b), at: (ppy, year) => flyTo({ start: v(year) - W / 2 / ppy, ppy, offY: 0 }, false) };
  }
  // Al volver desde otra página («atrás») se repone lo que se estaba viendo: año en foco, historia abierta y encuadre.
  if (restore()) { window.addEventListener("hashchange", openFromHash); return afterBoot(); }
  const year = parseInt(new URLSearchParams(location.search).get("anio"), 10);
  if (year && !location.hash) enterPeriod(year, year + 1, { list: "auto" });
  else if (search.active() && !location.hash) {
    const ys = STORIES.filter(s => matchFilters(s) && s.start).map(s => toYear(s.start));
    if (ys.length) fitYears(Math.min(...ys), Math.max(...ys)); else showUndated();
  }
  openFromHash();
  window.addEventListener("hashchange", openFromHash);
  afterBoot();
}
function afterBoot() {
  document.fonts?.load("700 18px \"Shantell Sans\"").then(redraw).catch(() => {});
  document.fonts?.ready.then(redraw);
}

const STATE_KEY = "hi-linea-estado";
window.addEventListener("pagehide", () => {
  try {
    sessionStorage.setItem(STATE_KEY, JSON.stringify({ view, period, selected, list: !panel.hidden && panel.dataset.kind === "list", wide: wideChoice, scroll: panel.scrollTop, search: location.search }));
  } catch { /* sin almacenamiento */ }
});
function restore() {
  if (performance.getEntriesByType("navigation")[0]?.type !== "back_forward") return false;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(STATE_KEY)); } catch { /* sin almacenamiento */ }
  if (!saved || (saved.selected && !byId[saved.selected])) return false;
  wideChoice = saved.wide;
  period = saved.period; periodAt = 0;
  if (saved.selected) select(saved.selected);
  else if (saved.list && period) openList();
  else periodChanged();
  cancelAnimationFrame(anim);
  Object.assign(view, saved.view);
  panel.scrollTop = saved.scroll || 0;
  redraw();
  return true;
}
boot().catch(err => {
  document.getElementById("hint").textContent = "No se pudieron cargar las historias. Recargá la página.";
  console.error(err);
});
