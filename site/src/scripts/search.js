// Búsqueda y filtros, los mismos en la línea, el índice, el mapa, el subte y el grafo.
// Usa los elementos #search, #sb-chips, #search-n, #filters-btn, #filters, #filters-body y #filters-count.
import { fadeIn, fadeOut, isOpen } from "./fade.js";
import "../styles/facets.css";

export const toYear = s => { if (!s) return null; const [y, m, d] = String(s).split("-").map(Number); return y + ((m || 6.5) - 1) / 12 + ((d || 15) - 1) / 365; };
export const UNSOLVED = { sin_resolver: "Sin resolver", impune: "Impune", en_curso: "En curso" };
export const placeKey = s => s.countryCode === "AR" ? s.region : s.country;
// Décadas: "pre" agrupa todo lo anterior a 1900 (son pocas historias).
const decadeOf = s => { if (!s.start) return null; const y = Math.floor(toYear(s.start)); return y < 1900 ? "pre" : String(Math.floor(y / 10) * 10); };
const decadeLabel = d => d === "pre" ? "Antes de 1900" : `${d}–${String(+d + 9).slice(2)}`;
const fold = t => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ ]+/g, " ");
const keysOf = s => s._keys ??= new Set([...s.people, ...(s.mentioned || [])].map(p => p.key).filter(Boolean));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// La búsqueda queda en la dirección y pasa entre la línea del tiempo, el mapa y el índice.
export function syncQuery(q) {
  const url = new URL(location.href);
  if (q) url.searchParams.set("q", q); else url.searchParams.delete("q");
  history.replaceState(history.state, "", url);
  document.querySelectorAll(".viewnav a").forEach(a => {
    if (["linea", "indice", "mapa", "subte", "grafo"].includes(a.dataset.view)) a.setAttribute("href", a.pathname + (q ? "?q=" + encodeURIComponent(q) : ""));
  });
}

/**
 * censored(s): historia tapada por restricción de edad (no se encuentra por texto).
 * onChange(): se llama cada vez que cambia algo. onEnter(): Enter en la caja (encuadrar resultados).
 * noResults(count): texto del aviso cuando la búsqueda no deja nada para ver (o null). Por defecto avisa si count es 0.
 * extra: { html(), bind(el) } para agregar opciones propias de una vista al final del panel.
 */
export function createSearch({ cats: CATS, censored, onChange, onEnter, extra, noResults }) {
  const $ = id => document.getElementById(id);
  const input = $("search"), pop = $("filters"), popBtn = $("filters-btn");
  const cats = new Set(), decades = new Set(), persons = new Set(), regions = new Set();
  let film = false, bio = false, unsolved = false, undated = true, qTest = null;
  let allPersons = true; // con varias personas: que estén todas en el mismo video (true) o cualquiera de ellas
  const typed = { person: "", region: "" }; // lo escrito en cada buscador de filtros
  // recorridos sugeridos que ofrece una vista: { id, label, test, group }. Se combinan (tienen que cumplirse todos);
  // los de un mismo grupo se contradicen entre sí, así que elegir uno saca al otro
  const picks = new Map();
  let STORIES = [], PEOPLE = [];

  // Año ("1994"), rango ("1990-1999"), década ("los 90", "90s"), "biografía" o texto del título.
  function parseQuery(q) {
    q = fold(q).trim().replace(/\s+/g, " ");
    if (!q) return null;
    // Por año de inicio del hecho: "1994" trae lo que pasó en 1994, no todo lo que seguía abierto.
    const years = (a, b) => s => { const y = s.start ? Math.floor(toYear(s.start)) : null; return y != null && y >= a && y <= b; };
    let m;
    if ((m = q.match(/^(\d{3,4})$/))) return years(+m[1], +m[1]);
    if ((m = q.match(/^(\d{3,4}) ?(?:a|al|hasta)? ?(\d{3,4})$/))) return years(Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2]));
    if ((m = q.match(/^(?:los |decada del? |anos )?(\d0)s?$/))) { const d = +m[1], b = d >= 30 ? 1900 + d : 2000 + d; return years(b, b + 9); }
    if ((m = q.match(/^(\d{4})s$/))) return years(+m[1], +m[1] + 9);
    if (/^biografias?$/.test(q)) return s => !!s.bio;
    const words = q.split(" ");
    return s => { if (censored(s)) return false; const h = s._fold ??= fold(s.title + " " + (s.subtitle || "")); return words.every(w => h.includes(w)); };
  }
  function match(s, skip) {
    return (skip === "q" || !qTest || qTest(s))
      && (skip === "undated" || undated || !!s.start)
      && [...picks.values()].every(p => (p.group && skip === "group:" + p.group) || p.test(s))
      && (skip === "decade" || !decades.size || decades.has(decadeOf(s)))
      && (skip === "cat" || !cats.size || cats.has(s.cat))
      && (skip === "region" || !regions.size || regions.has(placeKey(s)))
      && (skip === "unsolved" || !unsolved || !!UNSOLVED[s.status])
      && (skip === "bio" || !bio || !!s.bio)
      && (skip === "film" || !film || !!s.film)
      && (skip === "person" || !persons.size || [...persons][allPersons ? "every" : "some"](k => keysOf(s).has(k)));
  }
  const count = () => cats.size + decades.size + persons.size + regions.size + [film, bio, unsolved, !undated].filter(Boolean).length + picks.size;
  const active = () => !!qTest || count() > 0;
  // Cuántas historias quedarían al sumar cada opción, con el resto de los filtros puestos.
  const countWith = (skip, test) => STORIES.reduce((n, s) => n + (match(s, skip) && test(s) ? 1 : 0), 0);
  // Cuenta de cada opción de una faceta en una sola pasada.
  function tally(skip, keys) { const m = new Map(); for (const s of STORIES) if (match(s, skip)) for (const k of keys(s)) m.set(k, (m.get(k) || 0) + 1); return m; }

  const places = () => {
    const m = new Map();
    for (const s of STORIES) {
      const k = placeKey(s);
      if (k && !m.has(k)) m.set(k, `${s.flag ? s.flag + " " : ""}${k}`);
    }
    return m;
  };
  const personName = k => PEOPLE.find(p => p.key === k)?.name || k;
  const facets = {
    person: {
      title: "Personas", hint: "Escribí un nombre", set: persons, label: personName,
      // con "todas en el mismo video", los números dicen con cuántos videos quedaría al sumar esa persona
      options: () => {
        const n = tally(persons.size && allPersons ? null : "person", keysOf);
        return PEOPLE.map(p => ({ key: p.key, label: p.name, n: n.get(p.key) || 0 }));
      },
    },
    region: {
      title: "Lugar", hint: "Escribí una provincia o un país", set: regions, label: k => places().get(k) || k,
      options: () => {
        const n = tally("region", s => [placeKey(s)]);
        return [...places()].map(([key, label]) => ({ key, label, n: n.get(key) || 0 }));
      },
    },
  };
  const MAX_SHOWN = 8;
  function optionsHTML(name) {
    const f = facets[name], q = fold(typed[name]).trim();
    let list = f.options().filter(o => !f.set.has(o.key) && (q ? fold(o.label).includes(q) : o.n > 0));
    list.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
    const more = list.length - MAX_SHOWN;
    if (!list.length) return `<p class="facet-none">${q ? `No hay ${name === "person" ? "personas" : "lugares"} con «${esc(typed[name].trim())}».` : "No quedan opciones con estos filtros."}</p>`;
    return list.slice(0, MAX_SHOWN).map(o => `<button type="button" class="facet-opt" data-pick="${esc(o.key)}" ${o.n ? "" : "disabled"}><span>${esc(o.label)}</span><small>${o.n}</small></button>`).join("")
      + (more > 0 ? `<p class="facet-none">Hay ${more} más: escribí para encontrarlas.</p>` : "");
  }
  function facetHTML(name) {
    const f = facets[name];
    return `<fieldset class="facet" data-facet="${name}"><legend><label for="facet-${name}">${f.title}</label></legend>
      ${f.set.size ? `<div class="facet-sel">${[...f.set].map(k => `<button type="button" class="facet-tag" data-drop="${esc(k)}" aria-label="Quitar ${esc(f.label(k))}">${esc(f.label(k))} <b aria-hidden="true">✕</b></button>`).join("")}</div>` : ""}
      ${name === "person" && persons.size > 1 ? `<div class="facet-mode" role="radiogroup" aria-label="Cómo combinar las personas">
        <button type="button" role="radio" aria-checked="${allPersons}" data-mode-all="1">Todas en el mismo video</button>
        <button type="button" role="radio" aria-checked="${!allPersons}" data-mode-all="0">Cualquiera de ellas</button></div>` : ""}
      <input class="facet-q" id="facet-${name}" type="text" placeholder="${f.hint}" value="${esc(typed[name])}" autocomplete="off" spellcheck="false" />
      <div class="facet-list">${optionsHTML(name)}</div>
    </fieldset>`;
  }
  function bindFacet(el, name) {
    const f = facets[name], box = el.querySelector(`[data-facet="${name}"]`);
    if (!box) return;
    const input = box.querySelector(".facet-q"), list = box.querySelector(".facet-list");
    const choose = key => {
      const again = matchMedia("(pointer: fine)").matches; // en el celular no se vuelve a abrir el teclado
      f.set.add(key); typed[name] = ""; apply();
      if (again) $(`facet-${name}`)?.focus({ preventScroll: true });
    };
    const bindOptions = () => list.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => choose(b.dataset.pick));
    // al escribir solo se redibuja la lista, para no perder el cursor
    input.addEventListener("input", () => { typed[name] = input.value; list.innerHTML = optionsHTML(name); bindOptions(); });
    input.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const first = list.querySelector("[data-pick]:not([disabled])");
      if (first) choose(first.dataset.pick);
    });
    bindOptions();
    box.querySelectorAll("[data-drop]").forEach(b => b.onclick = () => { f.set.delete(b.dataset.drop); apply(); });
    box.querySelectorAll("[data-mode-all]").forEach(b => b.onclick = () => { allPersons = b.dataset.modeAll === "1"; apply(); });
  }
  function renderFilters() {
    const el = $("filters-body");
    const present = Object.keys(CATS).filter(k => STORIES.some(s => s.cat === k));
    const nDecade = tally("decade", s => [decadeOf(s)]);
    const allDecades = [...new Set(STORIES.map(decadeOf).filter(Boolean))].sort((a, b) => (a === "pre" ? -1 : b === "pre" ? 1 : a - b));
    const chip = (attrs, pressed, label, n, swatch) =>
      `<button class="chip" ${attrs} aria-pressed="${pressed}" ${n === 0 && !pressed ? "disabled" : ""}>${swatch || ""}${label}<span class="n">${n}</span></button>`;
    el.innerHTML = `
      <fieldset><legend>Tema</legend><div class="chips">
        ${present.map(k => chip(`data-cat="${k}"`, cats.has(k), CATS[k], countWith("cat", s => s.cat === k), `<span class="sw" style="background:var(--c-${k})"></span>`)).join("")}
      </div></fieldset>
      <fieldset><legend>Década</legend><div class="chips">
        ${allDecades.map(d => chip(`data-decade="${d}"`, decades.has(d), decadeLabel(d), nDecade.get(d) || 0)).join("")}
      </div>
      <label class="check"><input type="checkbox" data-undated ${undated ? "checked" : ""}> Mostrar videos sin fecha (${countWith("undated", s => !s.start)})</label>
      </fieldset>
      <fieldset><legend>Dato particular</legend><div class="chips">
        ${chip(`data-bio`, bio, "Biografía", countWith("bio", s => !!s.bio))}
        ${chip(`data-film`, film, "Llevada al cine", countWith("film", s => !!s.film), `<span class="cine">CINE</span>`)}
        ${chip(`data-unsolved`, unsolved, "Casos sin justicia", countWith("unsolved", s => !!UNSOLVED[s.status]), `<span class="unsolved-sw"></span>`)}
      </div></fieldset>
      ${PEOPLE.length ? facetHTML("person") : ""}
      ${facetHTML("region")}
      ${extra?.html() ?? ""}
      <div class="filters-foot"><span>${STORIES.filter(s => match(s)).length} historias</span><button class="link-btn" id="clear-filters">Limpiar filtros</button></div>`;
    const toggle = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));
    el.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { toggle(cats, b.dataset.cat); apply(); });
    el.querySelectorAll("[data-decade]").forEach(b => b.onclick = () => { toggle(decades, b.dataset.decade); apply(); });
    el.querySelector("[data-undated]").onchange = e => { undated = e.target.checked; apply(); };
    el.querySelector("[data-bio]").onclick = () => { bio = !bio; apply(); };
    el.querySelector("[data-film]").onclick = () => { film = !film; apply(); };
    el.querySelector("[data-unsolved]").onclick = () => { unsolved = !unsolved; apply(); };
    bindFacet(el, "person");
    bindFacet(el, "region");
    el.querySelector("#clear-filters").onclick = () => { resetFilters(); apply(); };
    extra?.bind(el);
    const badge = $("filters-count");
    badge.textContent = count(); badge.hidden = !count();
  }
  function renderChips() {
    const box = $("sb-chips"), list = [];
    picks.forEach(p => list.push([p.label, () => picks.delete(p.id)]));
    cats.forEach(k => list.push([CATS[k], () => cats.delete(k)]));
    [...decades].sort().forEach(d => list.push([decadeLabel(d), () => decades.delete(d)]));
    if (!undated) list.push(["Sin fecha: ocultos", () => { undated = true; }]);
    if (bio) list.push(["Biografía", () => { bio = false; }]);
    if (film) list.push(["Llevada al cine", () => { film = false; }]);
    if (unsolved) list.push(["Sin justicia", () => { unsolved = false; }]);
    persons.forEach(k => list.push([personName(k), () => persons.delete(k)]));
    regions.forEach(k => list.push([k, () => regions.delete(k)]));
    box.innerHTML = list.map(([l], i) => `<button class="sb-chip" data-i="${i}" aria-label="Quitar filtro ${esc(l)}"><span>${esc(l)}</span><b>✕</b></button>`).join("");
    box.querySelectorAll(".sb-chip").forEach(b => b.onclick = () => { list[+b.dataset.i][1](); apply(); });
    const n = $("search-n"), found = active() ? STORIES.filter(s => match(s)).length : 0;
    n.hidden = !active(); if (active()) n.textContent = `${found} ${found === 1 ? "historia" : "historias"}`;
  }
  function resetFilters() { cats.clear(); decades.clear(); persons.clear(); regions.clear(); typed.person = typed.region = ""; allPersons = true; picks.clear(); film = bio = unsolved = false; undated = true; }
  // Botón ✕ de la barra (donde exista): borra el texto y los filtros.
  const clearBtn = $("search-clear");
  function clearAll() {
    input.value = ""; qTest = null; resetFilters();
    // que al recargar no vuelvan los filtros que venían en la dirección
    const url = new URL(location.href);
    url.searchParams.delete("persona"); url.searchParams.delete("sinjusticia");
    history.replaceState(history.state, "", url);
    apply(); input.focus();
  }
  clearBtn?.addEventListener("click", clearAll);

  // Aviso cuando no queda nada para ver. Es el mismo en todas las vistas.
  const notice = document.createElement("div");
  notice.className = "noresults"; notice.hidden = true; notice.setAttribute("role", "status");
  notice.innerHTML = `<span></span><button type="button">Borrar búsqueda</button>`;
  notice.querySelector("button").onclick = clearAll;
  document.body.appendChild(notice);
  let wait = 0;
  function refreshNotice() {
    clearTimeout(wait);
    const found = STORIES.filter(s => match(s)).length;
    const msg = !active() || !STORIES.length ? null
      : noResults ? noResults(found)
      : found ? null : (persons.size > 1 && allPersons ? "No hay ningún video donde estén todas esas personas." : `No hay resultados${input.value.trim() ? ` para «${input.value.trim()}»` : " con esos filtros"}.`);
    if (!msg) return fadeOut(notice);
    // se espera un momento para que no parpadee mientras se escribe
    wait = setTimeout(() => { notice.querySelector("span").textContent = msg; fadeIn(notice); }, 350);
  }
  function apply() {
    const scroll = pop.scrollTop;
    renderFilters(); renderChips(); if (clearBtn) clearBtn.hidden = !input.value && !active(); onChange(); refreshNotice();
    pop.scrollTop = scroll;
  }

  input.addEventListener("input", () => { qTest = parseQuery(input.value); apply(); });
  input.addEventListener("keydown", e => {
    if (e.key === "Escape") { input.value = ""; qTest = null; apply(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault(); input.blur();
    onEnter(STORIES.filter(s => match(s)));
  });
  const showPop = on => { (on ? fadeIn : fadeOut)(pop); popBtn.setAttribute("aria-expanded", String(on)); };
  popBtn.onclick = () => showPop(!isOpen(pop));
  document.addEventListener("pointerdown", e => { if (isOpen(pop) && !pop.contains(e.target) && !popBtn.contains(e.target)) showPop(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") showPop(false); });

  return {
    match, active, refreshNotice,
    get persons() { return [...persons]; },
    get allPersons() { return allPersons; },
    setPerson(key) { persons.clear(); persons.add(key); apply(); },
    /** Los recorridos puestos, por id. */
    get picks() { return [...picks.keys()]; },
    /** Pone o saca recorridos sugeridos. Se combinan entre sí y con el resto de los filtros. */
    togglePick(...list) {
      for (const p of list) {
        if (picks.delete(p.id)) continue;
        if (p.group) for (const other of [...picks.values()]) if (other.group === p.group) picks.delete(other.id);
        picks.set(p.id, p);
      }
      apply();
    },
    /** Cuántas historias quedarían al sumar ese recorrido a lo que ya está puesto. */
    countPick: p => countWith(p.group ? "group:" + p.group : null, p.test),
    get query() { return input.value.trim(); },
    // Carga los datos y aplica lo que venga en la dirección (?q=1994, ?persona=carlos-menem).
    init(stories, people, params = new URLSearchParams(location.search)) {
      STORIES = stories; PEOPLE = people;
      const q = params.get("q"), wanted = (params.get("persona") || "").split(",");
      if (q) { input.value = q; qTest = parseQuery(q); }
      for (const k of wanted) if (PEOPLE.some(x => x.key === k)) persons.add(k);
      if (params.get("sinjusticia") === "1") unsolved = true;
      apply();
    },
  };
}
