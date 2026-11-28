import type { APIRoute } from "astro";
import { stories, connections, counts, byId, storyUrl, CATS, REL } from "../lib/data";

// Resumen en texto plano para modelos de lenguaje y buscadores de IA (formato llms.txt).
export const build = (site: URL | undefined, full: boolean) => {
  const base = site ?? new URL("http://localhost:4321");
  const abs = (p: string) => new URL(p, base).toString();
  const pub = stories.filter((s) => !s.ageRestricted);
  const dated = pub.filter((s) => s.start).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const undated = pub.filter((s) => !s.start);
  const line = (s: (typeof stories)[number]) =>
    `- [${s.title}](${abs(storyUrl(s))}): ${s.dateText || "sin fecha"}${s.place ? `, ${[s.place, s.country].filter(Boolean).join(", ")}` : ""}. ${CATS[s.cat] ?? s.cat}.${full ? " " + s.summary : ""}`;
  const conns = connections.filter((c) => byId[c.a] && byId[c.b] && !byId[c.a].ageRestricted && !byId[c.b].ageRestricted);
  const body = `# Historias Innecesarias, en el tiempo

> Línea del tiempo hecha por fans (no oficial) de las historias del canal de YouTube "Historias Innecesarias", ordenadas por la fecha en que pasaron los hechos y no por la fecha de subida del video. Incluye ${counts.included} de ${counts.channel} videos del canal, con las conexiones entre historias.

- No incluye los ${counts.membersOnly} videos exclusivos para miembros, ni curiosidades de menos de 4 minutos, ni actualizaciones del canal.
- Las fechas, lugares y personas se extrajeron automáticamente de los subtítulos de cada video y todavía no tienen revisión humana completa: ante una duda, la fuente es el video.
- Una conexión es un hecho concreto que une dos historias (la misma persona con un papel en ambas, una que llevó a la otra, o el mismo momento). Compartir un lugar no es una conexión.
- Los videos y su contenido pertenecen a su creador.

## Páginas

- [Línea del tiempo](${abs("/")}): vista interactiva con zoom, filtros y búsqueda por título o año.
- [Todas las historias](${abs("/historias/")}): listado en orden cronológico.
- [Subte](${abs("/subte/")}): cada tema es una línea, cada década una zona y las conexiones son combinaciones.
- [Grafo](${abs("/grafo/")}): historias unidas por conexiones, y personas que aparecen en varias historias.
- [Mapa](${abs("/mapa/")}): historias por provincia argentina y por país.
- [Un día como hoy](${abs("/hoy/")}): historias que pasaron en la fecha de hoy.
- [Personas](${abs("/personas/")}): personas que aparecen en más de una historia, cada una con su página.
- [Más información](${abs("/acerca/")}): el canal y sus redes, qué incluye el sitio, de dónde salen los datos y el código fuente.
- [Datos entre videos](${abs("/datos/")}): cifras sobre las conexiones, las historias más conectadas y las cadenas.
- [Versión completa de este archivo](${abs("/llms-full.txt")}): igual, con el resumen de cada historia y las conexiones.

## Historias en orden cronológico

${dated.map(line).join("\n")}
${undated.length ? `\n## Sin fecha\n\n${undated.map(line).join("\n")}\n` : ""}
${full ? `## Conexiones

${conns.map((c) => `- ${byId[c.a].title} / ${byId[c.b].title} (${REL[c.kind] ?? c.kind}): ${c.why}`).join("\n")}
` : ""}`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};

export const GET: APIRoute = ({ site }) => build(site, false);
