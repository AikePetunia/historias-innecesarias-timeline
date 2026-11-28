import data from "../../data/stories.json";

// Versión liviana de los datos para la línea del tiempo (sin dudas ni datos internos).
export function GET() {
  const stories = data.stories.map(({ doubts, facts, reviewed, videoTitle, ...s }) => s);
  return new Response(JSON.stringify({ counts: data.counts, stories, connections: data.connections, people: data.people }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
