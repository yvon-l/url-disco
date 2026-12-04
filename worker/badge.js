// A small badge site owners can put on their own pages:
//   GET /badge/example.com.svg
// Only for sites on our weekly list, drawn from the chart we already keep, so
// a badge never sets off a new check and nothing anyone looks up is stored.
import { verdictFor } from "../site/src/score.js";

const COLORS = { full: "#c6f35a", half: "#ffc83d", empty: "#ff6b4a" };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Rough text width for an 11px sans-serif label, so the pill fits its words.
const width = (s) => Math.ceil([...s].reduce((w, c) => w + (/[il.,:'|]/.test(c) ? 3.2 : /[mwMW]/.test(c) ? 9.4 : /[A-Z0-9]/.test(c) ? 7.4 : 6.3), 0));

export function badgeSvg(entry) {
  const left = "URL Disco";
  const v = entry ? verdictFor(entry.total) : null;
  const right = v ? `${v.label} · ${entry.total}/100` : "Not on the chart";
  const color = v ? COLORS[v.id] : "#a9a1c9";
  const lw = width(left) + 22, rw = width(right) + 20, w = lw + rw;
  const title = v ? `URL Disco: ${v.label}, ${entry.total} out of 100${entry.rank <= 40 ? `, #${entry.rank} in the Top 40` : ""}` : "URL Disco: not on the chart";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="22" viewBox="0 0 ${w} 22" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<rect width="${w}" height="22" rx="11" fill="#0c0816"/>
<rect x="${lw}" width="${rw}" height="22" rx="11" fill="${color}"/>
<rect x="${lw}" width="11" height="22" fill="${color}"/>
<rect x="0.5" y="0.5" width="${w - 1}" height="21" rx="10.5" fill="none" stroke="#ff3fa4" stroke-opacity=".7"/>
<g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" font-weight="700">
<text x="11" y="15" fill="#ff3fa4">${esc(left)}</text>
<text x="${lw + 10}" y="15" fill="#1a0410">${esc(right)}</text>
</g>
</svg>`;
}

export function badgeResponse(chart, domain) {
  const entry = chart.entries.find((e) => e.domain === domain) || null;
  const listed = chart.sites.some((s) => s.domain === domain);
  return new Response(badgeSvg(entry), {
    status: listed ? 200 : 404,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      "cross-origin-resource-policy": "cross-origin",
      "x-content-type-options": "nosniff",
    },
  });
}
