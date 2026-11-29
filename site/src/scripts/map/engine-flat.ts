// Mapa liviano en 2D, para navegadores sin WebGL o sin aceleración por hardware: Leaflet con las teselas
// de OpenStreetMap (imágenes comunes, sin gráficos 3D). En tema oscuro las teselas se invierten con CSS.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { still, worldWidth, WORLD_CENTER, type Colors, type Engine, type Events, type Pad, type Point } from "./types";

const CELL = 46; // dos puntos más cerca que esto (en píxeles) se agrupan

export function createFlat(el: HTMLElement, events: Events, opts: { dark: boolean; colors: Colors }) {
  let colors = opts.colors, points: Point[] = [], picked: Point | null = null, related: Point[] = [];
  // se redondea hacia arriba (de a cuartos): si quedara más chico, lo repetido saldría del Pacífico
  const worldZoom = () => Math.max(1, Math.ceil(Math.log2(worldWidth(el) / 256) * 4) / 4);
  const home: L.LatLngTuple = [WORLD_CENTER.lat, WORLD_CENTER.lng];
  const map = L.map(el, { zoomControl: false, zoomSnap: 0.25, minZoom: 1, maxZoom: 18, worldCopyJump: true, attributionControl: true }).setView(home, worldZoom());
  map.attributionControl.setPrefix(false);
  // El servicio de teselas de OSM es gratuito y pide mostrar el crédito y no descargar de más.
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
  el.classList.toggle("dark-tiles", opts.dark);
  const under = L.layerGroup().addTo(map), over = L.layerGroup().addTo(map);

  function draw() {
    over.clearLayers();
    const z = map.getZoom();
    // agrupado simple: cada punto se suma al primer grupo que le quede cerca
    const groups: { x: number; y: number; list: Point[] }[] = [];
    for (const p of points) {
      const { x, y } = map.project([p.lat, p.lng], z);
      const g = groups.find((g) => Math.abs(g.x - x) < CELL && Math.abs(g.y - y) < CELL);
      if (g) g.list.push(p);
      else groups.push({ x, y, list: [p] });
    }
    for (const g of groups) {
      const [first] = g.list;
      if (g.list.length === 1) {
        const c = first.r ? "#888888" : colors.cat(first.c);
        L.circleMarker([first.lat, first.lng], { radius: 8, color: first.z ? c : colors.bg, weight: first.z ? 3 : 2, fillColor: c, fillOpacity: first.z ? 0.18 : 1, bubblingMouseEvents: false })
          .on("click", () => events.onPick([first.id])).addTo(over);
        continue;
      }
      const size = g.list.length < 10 ? 30 : g.list.length < 40 ? 40 : 50;
      const at = L.latLng(g.list.reduce((t, p) => t + p.lat, 0) / g.list.length, g.list.reduce((t, p) => t + p.lng, 0) / g.list.length);
      L.marker(at, { icon: L.divIcon({ className: "flat-cluster", html: `<span>${g.list.length}</span>`, iconSize: [size, size] }), title: `${g.list.length} historias`, alt: `${g.list.length} historias` })
        .on("click", () => {
          const same = new Set(g.list.map((p) => `${p.lat},${p.lng}`)).size === 1;
          if (same || map.getZoom() >= 15.5) return events.onPick(g.list.map((p) => p.id));
          events.onBackground();
          const bounds = L.latLngBounds(g.list.map((p) => [p.lat, p.lng]));
          map.flyToBounds(bounds, { padding: [70, 70], maxZoom: Math.max(map.getZoom() + 2, 16), animate: !still(), duration: 0.7 });
        }).addTo(over);
    }
    drawSelection();
  }
  function drawSelection() {
    under.clearLayers();
    if (!picked) return;
    for (const p of related) L.polyline([[picked.lat, picked.lng], [p.lat, p.lng]], { color: colors.accent, weight: 2, dashArray: "6 6", interactive: false }).addTo(under);
    L.circleMarker([picked.lat, picked.lng], { radius: 18, color: "#E08600", weight: 3, fillColor: "#E08600", fillOpacity: 0.22, interactive: false }).addTo(under);
  }
  map.on("zoomend", draw);
  map.on("click", () => events.onBackground());
  // solo cuentan los movimientos de la persona (la página también mueve el mapa al elegir un punto)
  map.on("dragstart", () => events.onUserMove());
  const gone = new AbortController(); // el contenedor se reutiliza: al destruir el mapa se sacan estos avisos
  el.addEventListener("wheel", () => events.onUserMove(), { passive: true, signal: gone.signal });
  el.addEventListener("dblclick", () => events.onUserMove(), { signal: gone.signal });
  el.addEventListener("touchstart", (e) => { if (e.touches.length > 1) events.onUserMove(); }, { passive: true, signal: gone.signal });

  const animate = () => !still();
  const engine: Engine & { argentina: () => void } = {
    kind: "2d",
    setPoints(list) { points = list; draw(); },
    select(from, to) { picked = from; related = to; drawSelection(); },
    zoom: () => map.getZoom(),
    goTo(lat, lng, zoom, pad: Pad) {
      // el centro se corre para que el punto quede en la parte que el panel no tapa
      const center = map.unproject(map.project([lat, lng], zoom).subtract([pad.left / 2, -pad.bottom / 2]), zoom);
      if (animate()) map.flyTo(center, zoom, { duration: 1 });
      else map.setView(center, zoom, { animate: false });
    },
    fit(list) {
      if (!list.length) return;
      if (list.length === 1) return void map.setView([list[0].lat, list[0].lng], 12, { animate: animate() });
      map.fitBounds(L.latLngBounds(list.map((p) => [p.lat, p.lng])), { padding: [50, 50], maxZoom: 13, animate: animate() });
    },
    world: () => void map.setView(home, worldZoom(), { animate: animate() }),
    argentina: () => void map.setView([-38.5, -64], el.clientWidth < 640 ? 3.25 : 4, { animate: animate() }),
    zoomBy: (step) => { events.onUserMove(); map.setZoom(map.getZoom() + step); },
    theme(dark, nextColors) { colors = nextColors; el.classList.toggle("dark-tiles", dark); draw(); },
    resize: () => { map.invalidateSize(); },
    destroy: () => { gone.abort(); map.remove(); },
  };
  return engine;
}
