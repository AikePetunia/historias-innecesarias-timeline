import type { APIRoute } from "astro";

// Abierto a buscadores y a buscadores de IA: la idea es que la línea del tiempo se encuentre.
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL("http://localhost:4321");
  // versión preliminar: no se indexa nada
  if (process.env.PREVIEW === "1") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const body = `User-agent: *
Allow: /

# Buscadores y asistentes de IA (OpenAI, Anthropic, Perplexity, Google, Apple, Common Crawl)
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: CCBot
Allow: /

Sitemap: ${new URL("/sitemap.xml", base)}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
