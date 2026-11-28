import data from "../data/stories.json";

export type Story = (typeof data.stories)[number] & { verify?: boolean; verifyNote?: string; ageRestricted?: boolean };
export type Connection = (typeof data.connections)[number];

export const stories = data.stories as Story[];
export const connections = data.connections as Connection[];
export const counts = data.counts;
export const byId = Object.fromEntries(stories.map((s) => [s.id, s])) as Record<string, Story>;

export const CATS: Record<string, string> = {
  crimen: "Crimen", catastrofe: "Catástrofe", politica: "Política", cultura: "Cultura", deporte: "Deporte",
  ciencia: "Ciencia", historia: "Historia", curiosidad: "Curiosidad", otro: "Otro",
};

export const REL: Record<string, string> = {
  consecuencia: "Una llevó a la otra",
  persona: "Misma persona",
  contexto: "Mismo momento",
};

export const ytUrl = (id: string, t?: string | null) => {
  const base = `https://www.youtube.com/watch?v=${id}`;
  if (!t) return base;
  const secs = t.split(":").map(Number).reduce((acc, n) => acc * 60 + n, 0);
  return `${base}&t=${secs}s`;
};

export const storyUrl = (s: Story) => `/historia/${s.slug}/`;

export const connectionsOf = (id: string) => connections.filter((c) => c.a === id || c.b === id);

export const dateRange = (s: Story) =>
  s.dateText ? s.dateText + (s.endText ? ` → ${s.endText}` : "") : "Sin fecha";

/** Casos que, según su video, siguen sin cerrar. */
export const openCases = {
  impune: stories.filter((s) => s.status === "impune").length,
  sinResolver: stories.filter((s) => s.status === "sin_resolver").length,
  enCurso: stories.filter((s) => s.status === "en_curso").length,
};
export const openTotal = openCases.impune + openCases.sinResolver + openCases.enCurso;

/** Bandera y lugar sin repetir nombres («Argentina, Argentina»). */
export const placeText = (s: Story) => {
  const parts = [s.place, s.country].filter((x, i, a) => x && !a.slice(0, i).some((y) => y?.includes(x)));
  return parts.length ? [s.flag, parts.join(", ")].filter(Boolean).join(" ") : "";
};
