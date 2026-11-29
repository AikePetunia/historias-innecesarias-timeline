// Mapa 3D: MapLibre con las teselas de OpenFreeMap (datos de OpenStreetMap). Claro u oscuro según el tema.
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { still, worldWidth, WORLD_CENTER, type Colors, type Engine, type Events, type Pad, type Point } from "./types";

const STYLE = (dark: boolean) => `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`;
const CATS = ["crimen", "catastrofe", "politica", "cultura", "deporte", "ciencia", "historia", "curiosidad", "otro"];
export const CITY_VIEW = { center: [-58.3816, -34.6037] as [number, number], zoom: 15.6, pitch: 62, bearing: -24 };

export function createGl(el: HTMLElement, events: Events, opts: { dark: boolean; colors: Colors; slow: boolean; onFail: () => void; onRotate: (bearing: number) => void; onPitch: (pitch: number) => void }) {
  let dark = opts.dark, colors = opts.colors, points: Point[] = [], picked: Point | null = null, related: Point[] = [], loaded = false;

  const worldZoom = () => Math.max(-1, Math.log2(worldWidth(el) / 512));
  const WORLD = () => ({ center: [WORLD_CENTER.lng, WORLD_CENTER.lat] as [number, number], zoom: worldZoom(), pitch: 0, bearing: 0 });
  const map = new maplibregl.Map({
    container: el, style: STYLE(dark), ...WORLD(), minZoom: worldZoom() - 0.1, maxPitch: 75,
    attributionControl: { compact: true }, canvasContextAttributes: { antialias: !opts.slow },
  });
  // si el estilo no llega o el navegador pierde el contexto gráfico, se pasa al mapa liviano
  const timeout = window.setTimeout(() => { if (!loaded) opts.onFail(); }, 12000);
  map.getCanvas().addEventListener("webglcontextlost", () => opts.onFail());

  const geo = (list: Point[]): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: list.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lng, p.lat] }, properties: { id: p.id, c: p.c, r: p.r, z: p.z } })),
  });
  const lines = (): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: picked ? related.map((p) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[picked!.lng, picked!.lat], [p.lng, p.lat]] }, properties: {} })) : [],
  });
  const halo = () => geo(picked ? [picked] : []);

  map.on("style.load", () => {
    loaded = true;
    window.clearTimeout(timeout);
    // nombres en español cuando OSM los tiene
    for (const l of map.getStyle().layers) {
      if (l.type === "symbol" && map.getLayoutProperty(l.id, "text-field")) map.setLayoutProperty(l.id, "text-field", ["coalesce", ["get", "name:es"], ["get", "name"]]);
    }
    // Edificios en volumen, con la altura que registra OpenStreetMap. Aparecen al acercarse.
    // Van arriba de calles y manzanas (si no, esas líneas se pintan sobre los techos) y debajo de los nombres.
    const layers = map.getStyle().layers;
    const above = layers[layers.map((l) => l.type !== "symbol").lastIndexOf(true) + 1]?.id;
    const shades = dark ? ["#55595f", "#777c85", "#a2a8b2"] : ["#d9d7d2", "#c6c3bd", "#aeaaa3"];
    map.setLight({ anchor: "viewport", color: "#ffffff", intensity: dark ? 0.5 : 0.35, position: [1.4, 210, 40] });
    map.addLayer({ id: "edificios-3d", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 13.5,
      filter: ["!=", ["get", "hide_3d"], true],
      paint: {
        "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 6], 0, shades[0], 40, shades[1], 160, shades[2]],
        "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13.5, 0, 14.5, ["coalesce", ["get", "render_height"], 6]],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.95,
      } }, above);

    map.addSource("near", { type: "geojson", data: lines() });
    map.addLayer({ id: "near", type: "line", source: "near", paint: { "line-color": colors.accent, "line-width": 2, "line-dasharray": [2, 2] } });
    map.addSource("halo", { type: "geojson", data: halo() });
    map.addLayer({ id: "halo", type: "circle", source: "halo", paint: { "circle-radius": 17, "circle-color": "rgba(224,134,0,0.22)", "circle-stroke-color": "#E08600", "circle-stroke-width": 3 } });
    map.addSource("hist", { type: "geojson", data: geo(points), cluster: true, clusterRadius: 38, clusterMaxZoom: 15 });
    map.addLayer({ id: "clusters", type: "circle", source: "hist", filter: ["has", "point_count"],
      paint: { "circle-color": colors.accent, "circle-opacity": 0.95, "circle-stroke-color": colors.bg, "circle-stroke-width": 2, "circle-radius": ["step", ["get", "point_count"], 14, 10, 19, 40, 25] } });
    map.addLayer({ id: "cluster-n", type: "symbol", source: "hist", filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 13, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true, "text-ignore-placement": true },
      paint: { "text-color": "#010024" } });
    const color = ["case", ["==", ["get", "r"], 1], "#888888", ["match", ["get", "c"], ...CATS.flatMap((c) => [c, colors.cat(c)]), "#888888"]] as unknown as maplibregl.ExpressionSpecification;
    // lugar exacto: punto lleno. Solo ciudad o zona: anillo.
    map.addLayer({ id: "points", type: "circle", source: "hist", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": color,
        "circle-opacity": ["case", ["==", ["get", "z"], 1], 0.18, 1],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 6, 10, 9],
        "circle-stroke-color": ["case", ["==", ["get", "z"], 1], color, colors.bg],
        "circle-stroke-width": ["case", ["==", ["get", "z"], 1], 3, 2],
      } });
  });

  // Los manejadores van una sola vez, fuera de "style.load": si no, cada cambio de tema los duplicaría.
  const source = () => map.getSource("hist") as maplibregl.GeoJSONSource | undefined;
  map.on("click", async (e) => {
    const ids = ["points", "clusters"].filter((l) => map.getLayer(l));
    const box: [maplibregl.PointLike, maplibregl.PointLike] = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
    const f = ids.length ? map.queryRenderedFeatures(box, { layers: ids })[0] : undefined;
    if (!f) return events.onBackground();
    if (f.layer.id === "points") return events.onPick([f.properties.id]);
    const src = source()!, center = (f.geometry as GeoJSON.Point).coordinates as [number, number];
    const next = await src.getClusterExpansionZoom(f.properties.cluster_id);
    const leaves = await src.getClusterLeaves(f.properties.cluster_id, 100, 0);
    const coords = leaves.map((l) => (l.geometry as GeoJSON.Point).coordinates.join());
    // si todas están en el mismo punto, acercar no las separa: se muestra la lista
    if (new Set(coords).size === 1 || next > 15) events.onPick(leaves.map((l) => l.properties!.id));
    else { events.onBackground(); map[still() || opts.slow ? "jumpTo" : "easeTo"]({ center, zoom: next + 0.2 }); }
  });
  for (const l of ["points", "clusters"]) {
    map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
  }
  map.on("movestart", (e) => { if ((e as { originalEvent?: Event }).originalEvent) events.onUserMove(); });
  // el zoom con rueda no siempre avisa que fue la persona: se escucha directo sobre el mapa (se va con el mapa al destruirlo)
  const surface = map.getCanvasContainer();
  surface.addEventListener("wheel", () => events.onUserMove(), { passive: true });
  surface.addEventListener("dblclick", () => events.onUserMove());
  surface.addEventListener("touchstart", (e) => { if (e.touches.length > 1) events.onUserMove(); }, { passive: true });
  map.on("rotate", () => opts.onRotate(map.getBearing()));
  map.on("pitchend", () => opts.onPitch(map.getPitch()));
  map.on("resize", () => map.setMinZoom(worldZoom() - 0.1));

  const set = (id: string, data: GeoJSON.FeatureCollection) => (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);
  const move = (to: maplibregl.CameraOptions & { offset?: [number, number] }) => {
    if (still() || opts.slow) map.jumpTo(to);
    else map.flyTo({ ...to, duration: 1400, essential: true });
  };

  const engine: Engine & { map: maplibregl.Map; north: () => void; tilt: () => void; city: () => void; argentina: () => void } = {
    kind: "3d", map,
    setPoints(list) { points = list; set("hist", geo(list)); },
    select(from, to) { picked = from; related = to; set("near", lines()); set("halo", halo()); },
    zoom: () => map.getZoom(),
    goTo(lat, lng, zoom, pad: Pad) {
      const offset: [number, number] = [pad.left / 2, -pad.bottom / 2];
      if (still() || opts.slow) { map.jumpTo({ center: [lng, lat], zoom }); map.panBy([-offset[0], -offset[1]], { duration: 0 }); }
      else map.flyTo({ center: [lng, lat], zoom, offset, duration: 1400, essential: true });
    },
    fit(list) {
      if (!list.length) return;
      if (list.length === 1) return move({ center: [list[0].lng, list[0].lat], zoom: 12 });
      const b = list.reduce((acc, p) => acc.extend([p.lng, p.lat]), new maplibregl.LngLatBounds([list[0].lng, list[0].lat], [list[0].lng, list[0].lat]));
      map.fitBounds(b, { padding: Math.min(110, el.clientWidth / 6), maxZoom: 13, pitch: 0, bearing: 0, duration: still() || opts.slow ? 0 : 1000 });
    },
    world: () => move(WORLD()),
    argentina: () => move({ center: [-64, -38.5], zoom: Math.max(map.getMinZoom(), el.clientWidth < 640 ? 2.6 : 3.4), pitch: 0, bearing: 0 }),
    city: () => move(CITY_VIEW),
    north: () => map.easeTo({ bearing: 0 }),
    tilt: () => { const on = map.getPitch() < 20; map.easeTo({ pitch: on ? 60 : 0, bearing: on ? -20 : 0 }); },
    zoomBy: (step) => { events.onUserMove(); map.easeTo({ zoom: map.getZoom() + step, duration: still() || opts.slow ? 0 : 300 }); },
    theme(nextDark, nextColors) {
      colors = nextColors;
      if (nextDark === dark) return;
      dark = nextDark;
      map.setStyle(STYLE(dark), { diff: false }); // "style.load" vuelve a poner las capas propias
    },
    resize: () => map.resize(),
    destroy() { window.clearTimeout(timeout); map.remove(); },
  };
  return engine;
}
