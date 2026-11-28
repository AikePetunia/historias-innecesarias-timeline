// Datos compartidos por las vistas alternativas (subte, grafo, mapa, hoy, personas).
import data from "../data/stories.json";
import { stories, connections, byId, storyUrl, placeText, type Story } from "./data";

export const people = (data.people ?? []) as { key: string; name: string; stories: string[] }[];

/** Año decimal (para ordenar y ubicar). */
export const yearOf = (d?: string | null) => {
  if (!d) return null;
  const [y, m, dd] = String(d).split("-").map(Number);
  return y + ((m || 6.5) - 1) / 12 + ((dd || 15) - 1) / 365;
};

// Las conexiones ya llegan revisadas (data/connections_rejected.json).
export const keptConnections = connections.filter((c) => byId[c.a] && byId[c.b]);

/** Datos mínimos de una historia para la tarjeta flotante de las vistas. */
export const mini = (s: Story) => ({
  id: s.id, slug: s.slug, t: s.title, d: (s.dateText || "Sin fecha") + (s.bio && !s.ageRestricted ? " · Biografía" : ""), p: placeText(s),
  f: "", c: s.cat, r: s.ageRestricted ? 1 : 0, ar: s.ageRestricted ? (s.ageReasons ?? ["temas sensibles"]).join(", ") : "",
});
export const miniJSON = (list: Story[]) => JSON.stringify(Object.fromEntries(list.map((s) => [s.id, mini(s)]))).replace(/</g, "\\u003c");

/** Nombre visible: las de restricción de edad no muestran el título hasta que la persona confirma. */
export const safeTitle = (s: Story) => (s.ageRestricted ? "Restricción de edad" : s.title);

import info from "../data/people_info.json";
type Info = { page: string; desc: string; src: string; author: string; license: string; info: string; extract?: string };
export const personInfo = (key: string): Info | undefined => (info as Record<string, Info>)[key];

/** Quién es: la descripción de Wikipedia; si no tiene artículo, su papel en una de las historias. */
export const whoIs = (p: { key: string; stories: string[] }): { text: string; fromStory?: string } => {
  const d = personInfo(p.key)?.desc;
  if (d) return { text: d.charAt(0).toUpperCase() + d.slice(1) };
  const list = p.stories.map((id) => byId[id]).filter((s) => s && !s.ageRestricted);
  for (const field of ["people", "mentioned"] as const) {
    for (const s of list) {
      const role = ((s[field] ?? []) as { key?: string; role?: string }[]).find((x) => x.key === p.key)?.role;
      if (role) return { text: role.charAt(0).toUpperCase() + role.slice(1).replace(/\.$/, ""), fromStory: s.title };
    }
  }
  return { text: "" };
};

export const personSlug = (key: string) => key;
export const personUrl = (key: string) => `/persona/${personSlug(key)}/`;
export { stories, byId, storyUrl };
