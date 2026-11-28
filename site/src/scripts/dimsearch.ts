// Búsqueda en las vistas dibujadas al compilar (subte y grafo): no se pueden reacomodar,
// así que se resaltan las historias que coinciden y se atenúa el resto.
import { createSearch, syncQuery } from "./search.js";

type S = { id: string; ageRestricted?: boolean };
let stories: S[] = [], found: Set<string> | null = null, inView = 0;
const ageOk = () => { try { return localStorage.getItem("hi-age-ok") === "1"; } catch { return false; } };
const status = document.getElementById("search-status")!;

const fold = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const visibleBox = () => [...document.querySelectorAll<HTMLElement>(".vscroll")].find((b) => !b.hidden);

function paint() {
  const on = search.active();
  found = on ? new Set(stories.filter((s) => search.match(s)).map((s) => s.id)) : null;
  for (const svg of document.querySelectorAll(".vscroll svg[viewBox]")) svg.classList.toggle("searching", on);
  const here = new Set<string>();
  for (const el of document.querySelectorAll<SVGElement>(".vscroll [data-sid]")) {
    const hit = !!found?.has(el.dataset.sid!);
    el.classList.toggle("hit", hit);
    if (hit) here.add(el.dataset.sid!);
  }
  // una conexión queda encendida solo si coinciden las dos historias
  for (const el of document.querySelectorAll<SVGElement>(".vlinks [data-a]")) el.classList.toggle("hit", !!found && found.has(el.dataset.a!) && found.has(el.dataset.b!));

  // Personas: se resaltan las elegidas en el filtro o las que coinciden con el nombre escrito;
  // si no hay ni lo uno ni lo otro, las que participan en alguna historia que coincide.
  const nodes = [...document.querySelectorAll<SVGElement>(".pnode")];
  const q = fold(search.query), picked = new Set(search.persons);
  const typedName = q.length > 1 ? nodes.filter((n) => fold(n.dataset.name!).includes(q)) : [];
  const named = new Set(picked.size ? nodes.filter((n) => picked.has(n.dataset.person!)) : typedName);
  // con "q" como segundo argumento, match no mira el texto: solo los filtros
  const filtered = typedName.length && !picked.size ? new Set(stories.filter((s) => search.match(s, "q")).map((s) => s.id)) : found;
  const hits = new Set<string>(), hitNames: string[] = [];
  for (const n of nodes) {
    let hit = false;
    if (on) {
      if (picked.size) hit = named.has(n) && filtered!.size > 0;
      else if (named.size) hit = named.has(n) && n.dataset.stories!.split(" ").some((id) => filtered!.has(id));
      else hit = n.dataset.stories!.split(" ").some((id) => filtered!.has(id));
    }
    n.classList.toggle("hit", hit);
    if (hit) { hits.add(n.dataset.person!); hitNames.push(n.dataset.name!); }
  }
  let lines = 0;
  for (const l of document.querySelectorAll<SVGElement>(".plinks [data-a]")) {
    const hit = hits.has(l.dataset.a!) && hits.has(l.dataset.b!);
    l.classList.toggle("hit", hit);
    if (hit) lines++;
  }

  const people = !!visibleBox()?.querySelector(".pnode");
  inView = people ? hits.size : here.size;
  status.hidden = !on || !inView;
  if (!on || !found || !inView) return;
  if (people) {
    const n = hits.size, vids = `${found.size} ${found.size === 1 ? "historia" : "historias"}`;
    const who = n <= 3 ? `: ${hitNames.join(", ")}` : "";
    // cada caso dice qué está contando, para no mezclar personas con historias
    status.textContent = picked.size
      ? `${n === 1 ? "Elegida" : "Elegidas"}${who}. ${picked.size > 1 && search.allPersons ? `Están todas en ${vids}` : `Hay ${vids} con estos filtros`}.`
        + (picked.size > 1 && search.allPersons && n > 1 && !lines ? " No hay línea entre ellas: en esos videos al menos una solo se nombra." : "")
      : typedName.length ? `${n} ${n === 1 ? "persona" : "personas"} con «${search.query}» en el nombre${who}`
      : `${n} ${n === 1 ? "persona participa" : "personas participan"} en alguna de las ${vids} que coinciden${who}`;
  } else {
    const off = found.size - here.size;
    status.textContent = `${here.size} ${here.size === 1 ? "historia resaltada" : "historias resaltadas"} en esta vista${off ? ` · ${off} ${off === 1 ? "no aparece" : "no aparecen"} acá` : ""}`;
  }
}
// Enter lleva hasta el primer resultado del dibujo visible.
function goToFirst() {
  if (!found) return;
  const box = visibleBox();
  const el = box?.querySelector<SVGElement>("[data-sid].hit, .pnode.hit");
  if (!box || !el) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  box.scrollIntoView({ block: "nearest" });
  box.scrollBy({ left: r.left - b.left - b.width / 2, top: r.top - b.top - b.height / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
const search = createSearch({
  cats: JSON.parse(document.getElementById("cats-data")!.textContent!),
  censored: (s: S) => !!s.ageRestricted && !ageOk(),
  onChange: () => { if (stories.length) { paint(); syncQuery(search.query); } },
  onEnter: goToFirst,
  noResults: (n: number) => {
    if (inView) return null;
    const people = !!visibleBox()?.querySelector(".pnode"), q = search.query ? ` para «${search.query}»` : "";
    if (search.persons.length > 1 && search.allPersons && !n) return "No hay ningún video donde estén todas esas personas.";
    if (!n) return `No hay resultados${q}.`;
    return people ? `Hay ${n} ${n === 1 ? "historia" : "historias"}${q}, pero ninguna de las personas del grafo participa.`
      : `Hay ${n} ${n === 1 ? "resultado" : "resultados"}, pero ninguno aparece en esta vista.`;
  },
});
// al cambiar de modo en el grafo se recalcula cuántas se ven
document.addEventListener("hi:mode", () => { if (stories.length) { paint(); search.refreshNotice(); } });
fetch("/data/stories.json").then((r) => r.json()).then((data) => {
  stories = data.stories;
  search.init(data.stories, data.people || []);
}).catch(() => { status.hidden = false; status.textContent = "No se pudo cargar la búsqueda. Recargá la página."; });
