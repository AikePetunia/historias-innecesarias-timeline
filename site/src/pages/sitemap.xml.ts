import type { APIRoute } from "astro";
import { stories, storyUrl, byId } from "../lib/data";
import { people, personUrl } from "../lib/views";

// Las páginas con restricción de edad no van: están marcadas noindex.
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL("http://localhost:4321");
  const persons = people.filter((p) => { const l = p.stories.map((id) => byId[id]).filter(Boolean); return l.length >= 2 && l.some((s) => !s.ageRestricted); });
  const urls = ["/", "/historias/", "/subte/", "/grafo/", "/mapa/", "/hoy/", "/personas/", "/datos/", "/acerca/",
    ...stories.filter((s) => !s.ageRestricted).map(storyUrl), ...persons.map((p) => personUrl(p.key))];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${new URL(u, base)}</loc></url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
