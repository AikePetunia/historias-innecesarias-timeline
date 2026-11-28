// Disposición de grafo por fuerzas (Fruchterman-Reingold), calculada al compilar y determinista.
export type GNode = { id: string; x: number; y: number; w?: number };
export function forceLayout(nodes: GNode[], edges: [string, string][], size = 1000, iters = 400) {
  const n = nodes.length;
  if (!n) return nodes;
  const idx = new Map(nodes.map((d, i) => [d.id, i]));
  const k = Math.sqrt((size * size) / n) * 0.9;
  // arranque determinista: espiral
  nodes.forEach((d, i) => { const a = i * 2.399963, r = (size / 2.4) * Math.sqrt((i + 0.5) / n); d.x = size / 2 + r * Math.cos(a); d.y = size / 2 + r * Math.sin(a); });
  const E = edges.map(([a, b]) => [idx.get(a)!, idx.get(b)!]).filter(([a, b]) => a != null && b != null && a !== b);
  let t = size / 8;
  const dx = new Float64Array(n), dy = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    dx.fill(0); dy.fill(0);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let ex = nodes[i].x - nodes[j].x, ey = nodes[i].y - nodes[j].y;
      let d2 = ex * ex + ey * ey; if (d2 < 0.01) { ex = 0.1; ey = 0.1; d2 = 0.02; }
      const f = (k * k) / d2;
      dx[i] += ex * f; dy[i] += ey * f; dx[j] -= ex * f; dy[j] -= ey * f;
    }
    for (const [a, b] of E) {
      const ex = nodes[a].x - nodes[b].x, ey = nodes[a].y - nodes[b].y, d = Math.hypot(ex, ey) || 0.1;
      const f = d / k;
      dx[a] -= ex * f; dy[a] -= ey * f; dx[b] += ex * f; dy[b] += ey * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] += (size / 2 - nodes[i].x) * 0.02 * k / 10; dy[i] += (size / 2 - nodes[i].y) * 0.02 * k / 10; // gravedad al centro
      const d = Math.hypot(dx[i], dy[i]) || 1, step = Math.min(d, t);
      nodes[i].x += (dx[i] / d) * step; nodes[i].y += (dy[i] / d) * step;
    }
    t *= 0.985;
  }
  // encuadre con margen
  const xs = nodes.map((d) => d.x), ys = nodes.map((d) => d.y);
  const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
  const sc = (size - 160) / Math.max(maxX - minX, maxY - minY, 1);
  nodes.forEach((d) => { d.x = 80 + (d.x - minX) * sc; d.y = 80 + (d.y - minY) * sc; });
  return nodes;
}

/** Caja que ocupa un nodo con su etiqueta: ancho, y cuánto sobresale hacia arriba y hacia abajo de su centro. */
export type Box = { w: number; up: number; down: number };

/** Empuja los nodos hasta que ninguna caja (círculo más etiqueta) pise a otra. */
export function separate(nodes: GNode[], box: (id: string) => Box, iters = 600) {
  for (let it = 0; it < iters; it++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], A = box(a.id), B = box(b.id);
      const dx = b.x - a.x, ox = (A.w + B.w) / 2 - Math.abs(dx);
      if (ox <= 0) continue;
      const oy = Math.min(a.y + A.down, b.y + B.down) - Math.max(a.y - A.up, b.y - B.up);
      if (oy <= 0) continue;
      moved = true;
      // se separan por el lado que menos hay que mover
      if (ox < oy) { const m = (ox / 2 + 0.5) * (dx < 0 ? -1 : 1); a.x -= m; b.x += m; }
      else { const m = (oy / 2 + 0.5) * (b.y + (B.down - B.up) / 2 < a.y + (A.down - A.up) / 2 ? -1 : 1); a.y -= m; b.y += m; }
    }
    if (!moved) break;
  }
  return nodes;
}

/** Rectángulo que ocupan de verdad los nodos, contando sus etiquetas. */
export function bounds(nodes: GNode[], box: (id: string) => Box) {
  return {
    x0: Math.min(...nodes.map((n) => n.x - box(n.id).w / 2)), x1: Math.max(...nodes.map((n) => n.x + box(n.id).w / 2)),
    y0: Math.min(...nodes.map((n) => n.y - box(n.id).up)), y1: Math.max(...nodes.map((n) => n.y + box(n.id).down)),
  };
}

/** Separa el grafo en componentes, dispone cada uno por su cuenta y los acomoda en filas centradas (más grandes primero).
 *  El ancho y el alto devueltos salen de lo que se dibujó, así nada queda fuera del lienzo. */
export function packedLayout(ids: string[], edges: [string, string][], box: (id: string) => Box, unit = 150, aspect = 1.8, gap = 70) {
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [a, b] of edges) { if (adj.has(a) && adj.has(b)) { adj.get(a)!.push(b); adj.get(b)!.push(a); } }
  const seen = new Set<string>(), comps: string[][] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const c: string[] = [], st = [id]; seen.add(id);
    while (st.length) { const v = st.pop()!; c.push(v); for (const w of adj.get(v)!) if (!seen.has(w)) { seen.add(w); st.push(w); } }
    comps.push(c);
  }
  comps.sort((a, b) => b.length - a.length);
  const blocks = comps.map((c) => {
    const size = Math.max(unit * 1.6, unit * Math.sqrt(c.length) * 1.25);
    const set = new Set(c);
    const nodes = forceLayout(c.map((id) => ({ id, x: 0, y: 0 })), edges.filter(([a, b]) => set.has(a) && set.has(b)), size + 160, c.length > 2 ? 400 : 60);
    // si salió más alto que ancho se gira un cuarto de vuelta: las pantallas son apaisadas
    const spread = (v: "x" | "y") => Math.max(...nodes.map((n) => n[v])) - Math.min(...nodes.map((n) => n[v]));
    if (spread("y") > spread("x")) nodes.forEach((n) => { const x = n.x; n.x = n.y; n.y = -x; });
    // los pares quedan en horizontal
    if (c.length === 2) { Object.assign(nodes[0], { x: 0, y: 0 }); Object.assign(nodes[1], { x: unit * 1.35, y: 0 }); }
    // los grupos grandes se estiran a lo ancho: las pantallas son apaisadas
    else if (c.length > 8) nodes.forEach((n) => { n.x *= 1.35; });
    separate(nodes, box);
    const b = bounds(nodes, box);
    return { nodes, b, w: b.x1 - b.x0, h: b.y1 - b.y0 };
  });
  const shelve = (max: number) => {
    const rows: { items: typeof blocks; w: number; h: number }[] = [];
    for (const k of blocks) {
      let row = rows.find((r) => r.w + gap + k.w <= max);
      if (!row) rows.push((row = { items: [], w: -gap, h: 0 }));
      row.items.push(k); row.w += gap + k.w; row.h = Math.max(row.h, k.h);
    }
    return { rows, w: Math.max(...rows.map((r) => r.w)), h: rows.reduce((t, r) => t + r.h + gap, -gap) };
  };
  // el ancho de las filas se elige para que el conjunto quede con la proporción pedida
  let fit = shelve(Math.max(...blocks.map((b) => b.w)));
  for (let max = fit.w + 100; fit.w / fit.h < aspect && max < 20000; max += 100) {
    const next = shelve(max);
    if (next.w / next.h >= fit.w / fit.h) fit = next;
  }
  const { rows, w: inner } = fit;
  const pos: Record<string, { x: number; y: number }> = {};
  let y = gap / 2;
  for (const row of rows) {
    let x = gap / 2 + (inner - row.w) / 2;
    for (const k of row.items) {
      for (const n of k.nodes) pos[n.id] = { x: x + n.x - k.b.x0, y: y + (row.h - k.h) / 2 + n.y - k.b.y0 };
      x += k.w + gap;
    }
    y += row.h + gap;
  }
  return { pos, width: Math.ceil(inner + gap), height: Math.ceil(y - gap / 2) };
}
