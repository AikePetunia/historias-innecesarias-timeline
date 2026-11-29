import info from "../../data/people_info.json";

// Fotos libres de las personas (con autor y licencia), para el panel de la línea del tiempo.
export function GET() {
  const faces = Object.fromEntries(Object.entries(info as Record<string, { src: string; author: string; license: string; info: string }>)
    .filter(([, v]) => v.src)
    .map(([k, v]) => [k, { src: v.src, author: v.author, license: v.license, info: v.info }]));
  return new Response(JSON.stringify(faces), { headers: { "Content-Type": "application/json; charset=utf-8" } });
}
