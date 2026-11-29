// Partes de una historia que se ven igual en el panel de la línea y en su página: compartir, fuentes y caras.
// Devuelven HTML, así sirven tanto al armar las páginas como en el navegador.
import "../styles/story-bits.css";

export const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Casos sin cerrar. El estado es el que contaba el video cuando se publicó: puede haber cambiado.
const OPEN = {
  sin_resolver: { label: "Sin resolver", says: "sigue sin resolverse" },
  impune: { label: "Impune", says: "sigue impune" },
  en_curso: { label: "En curso", says: "todavía no se cerró" },
};
export const openCase = s => OPEN[s.status] || null;

/* ---------- Compartir ---------- */
const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${d}</svg>`;
const stroke = 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"';
export const ICON = {
  share: svg(`<circle cx="18" cy="5" r="2.6" ${stroke}/><circle cx="6" cy="12" r="2.6" ${stroke}/><circle cx="18" cy="19" r="2.6" ${stroke}/><path d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4" ${stroke}/>`),
  whatsapp: svg(`<path d="M3.5 20.5 5 16.3A8.5 8.5 0 1 1 8 19.1z" ${stroke}/><path d="M9 8.4c-.9 1-.6 2.7.9 4.5s3.2 2.8 4.8 2.7c.9-.1 1.4-.8 1.4-1.4l-2.1-1-1 .9c-1.2-.5-2.200-1.5-2.8-2.7l.8-1-1-2.2c-.3-.1-.7-.1-1 .2z" fill="currentColor"/>`),
  x: svg(`<path d="M4 4h4.4L20 20h-4.400z" ${stroke}/><path d="M19.6 4 13 11.3M4.4 20l6.600-7.3" ${stroke}/>`),
  facebook: svg(`<circle cx="12" cy="12" r="9" ${stroke}/><path d="M13.400 20.8v-7h2.300l.4-2.700h-2.700V9.500c0-.8.4-1.4 1.600-1.400h1.200V5.800a9 9 0 0 0-1.9-.2c-1.9 0-3.1 1.200-3.1 3.200v2.3H9v2.700h2.200v7" fill="currentColor"/>`),
  telegram: svg(`<path d="M21 4 3 11.200l5.600 2.100L11 20l3-4 4.600 3.400z" ${stroke}/><path d="m8.600 13.300 8-5.8-5.6 7.400" ${stroke}/>`),
  link: svg(`<path d="M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1.200 1.2M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1.2-1.200" ${stroke}/>`),
};

const shareText = s => {
  const open = openCase(s);
  return open ? `${s.title}: según el video de Historias Innecesarias, el caso ${open.says}. Que no se olvide.` : s.title;
};

/** Bloque para compartir. En un caso sin cerrar es el recordatorio, con el estado a la vista. */
export function shareHTML(s, url) {
  const open = openCase(s), text = shareText(s);
  const u = encodeURIComponent(url), t = encodeURIComponent(text);
  const net = (id, name, href) => `<a class="sh-btn sh-${id}" href="${href}" target="_blank" rel="noopener">${ICON[id]}<span>${name}</span></a>`;
  return `<div class="sharebox${open ? " is-open" : ""}">
    ${open
      ? `<p class="sh-head">${ICON.share}<b>${open.label}: pide justicia</b></p>
         <p class="sh-why">${s.statusNote ? esc(s.statusNote) + " " : ""}Compartilo para recordar que este caso ${open.says}.</p>`
      : `<p class="sh-head">${ICON.share}<b>Compartir</b></p>`}
    <div class="sh-row">
      ${net("whatsapp", "WhatsApp", `https://wa.me/?text=${encodeURIComponent(text + " " + url)}`)}
      ${net("x", "X", `https://x.com/intent/post?text=${t}&url=${u}`)}
      ${net("facebook", "Facebook", `https://www.facebook.com/sharer/sharer.php?u=${u}`)}
      ${net("telegram", "Telegram", `https://t.me/share/url?url=${u}&text=${t}`)}
      <button type="button" class="sh-btn" data-sh-copy="${esc(url)}">${ICON.link}<span>Copiar link</span></button>
      <button type="button" class="sh-btn" data-sh-native="${esc(url)}" data-sh-text="${esc(text)}" data-sh-title="${esc(s.title)}" hidden>${ICON.share}<span>Más…</span></button>
    </div>
  </div>`;
}

export function bindShare(root = document) {
  root.querySelectorAll("[data-sh-copy]").forEach(b => b.onclick = async () => {
    const label = b.querySelector("span");
    try { await navigator.clipboard.writeText(b.dataset.shCopy); label.textContent = "¡Copiado!"; } catch { label.textContent = b.dataset.shCopy; }
  });
  // el menú de compartir del sistema (en el celular incluye Instagram y las demás apps)
  root.querySelectorAll("[data-sh-native]").forEach(b => {
    if (!navigator.share) return;
    b.hidden = false;
    b.onclick = () => navigator.share({ title: b.dataset.shTitle, text: b.dataset.shText, url: b.dataset.shNative }).catch(() => {});
  });
}

/* ---------- Fuentes ---------- */
const shortPath = url => {
  try {
    const { pathname } = new URL(url);
    const last = decodeURIComponent(pathname.replace(/\/+$/, "").split("/").pop() || "").replace(/\.(html?|php|aspx)$/i, "").replace(/[-_+]+/g, " ");
    return /[a-záéíóúñ]{4}/i.test(last) ? last.slice(0, 80) : "";
  } catch { return ""; }
};
export function sourcesHTML(s) {
  const list = s.sources || [];
  const items = list.map(src => {
    const video = /(^|\.)youtube\.com$|^youtu\.be$/.test(src.site);
    const name = src.title || (video ? "Video en YouTube" : shortPath(src.url));
    return `<li><a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(name || src.site)}</a>${name ? ` <small>${esc(video ? "YouTube" : src.site)}</small>` : ""}</li>`;
  }).join("");
  const note = list.length ? ""
    : s.sourcesRead ? "La descripción del video no tiene links a fuentes. Puede mencionarlas dentro del video."
    : "No se pudieron extraer las fuentes de este video. Pueden estar en su descripción en YouTube o en el propio video.";
  return `<ul class="sources">
      <li><a href="https://www.youtube.com/watch?v=${esc(s.id)}" target="_blank" rel="noopener">El video, en YouTube</a>${list.length ? " <small>su descripción trae estos links</small>" : ""}</li>
      ${items}
    </ul>${note ? `<p class="src-note">${note}</p>` : ""}`;
}

/* ---------- Caras ---------- */
export const initials = name => String(name).split(" ").filter(w => /^\p{Lu}/u.test(w)).slice(0, 2).map(w => w[0]).join("");
/**
 * Quienes participan y tienen foto libre. faces: { clave: { src, author, license, info } }.
 * Devuelve "" si nadie tiene foto: no se muestran siluetas vacías.
 */
export function facesHTML(s, faces) {
  const withPhoto = (s.people || []).map((p, i) => ({ ...p, i, face: faces[p.key] })).filter(p => p.face?.src);
  if (!withPhoto.length) return "";
  const rest = s.people.length - withPhoto.length;
  return `<section class="facesbox" aria-label="Quiénes participaron">
    <h3>Quiénes participaron</h3>
    <ul>${withPhoto.map(p => `<li><button type="button" data-face="${p.i}">
      <span class="fc"><i>${esc(initials(p.name))}</i><img src="${esc(p.face.src)}" alt="Foto de ${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>
      <b>${esc(p.name)}</b><small>${esc(p.role)}</small></button></li>`).join("")}</ul>
    ${rest ? `<p class="fc-rest">${rest === 1 ? "Hay 1 persona más" : `Hay ${rest} personas más`} sin foto libre confirmada.</p>` : ""}
    <details class="fc-credits"><summary>Créditos de las fotos (Wikimedia Commons)</summary>
      <ul>${withPhoto.map(p => `<li><a href="${esc(p.face.info)}" target="_blank" rel="noopener">${esc(p.name)}</a>: ${esc(p.face.author || "autor sin indicar")} · ${esc(p.face.license)}</li>`).join("")}</ul>
    </details>
  </section>`;
}
