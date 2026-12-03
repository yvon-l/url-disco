// Security header checks, ported from HeaderCheck's scoring model SCM-2026.1
// (github.com/yvon-l/headercheck, docs/scoring-models.md, MIT). Same rules and
// weights, so a site gets the same verdict on its headers in both tools.

export function cspDirectives(csp) {
  return String(csp || "")
    .split(/[;,]/) // ";" separates directives, "," separates repeated policies
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
    .map((d) => d.split(/\s+/)[0]);
}

function hstsValid(v) {
  const m = /max-age\s*=\s*"?(\d+)"?/i.exec(String(v || ""));
  return !!m && Number(m[1]) > 0;
}

function xfoValid(v) {
  const t = String(v || "").trim().toLowerCase();
  return t === "deny" || t === "sameorigin";
}

function referrerValid(v) {
  // Browsers use the last policy they recognise in a comma-separated list.
  const tokens = String(v || "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return false;
  const last = tokens[tokens.length - 1];
  return last !== "unsafe-url" && last !== "no-referrer-when-downgrade";
}

// key: our short name. header: what HeaderCheck looks at.
export const HEADER_RULES = [
  { key: "csp", header: "content-security-policy", label: "Content-Security-Policy", weight: 4, critical: true,
    pass: (v) => !!String(v || "").trim(),
    note: (v) => {
      const d = cspDirectives(v);
      return d.includes("script-src") || d.includes("default-src") ? null : "Sent, but it doesn't restrict scripts (no script-src or default-src).";
    } },
  { key: "hsts", header: "strict-transport-security", label: "Strict-Transport-Security", weight: 4, critical: true, pass: hstsValid },
  { key: "frame", header: "x-frame-options", label: "X-Frame-Options or frame-ancestors", weight: 3,
    pass: (v, h) => xfoValid(v) || cspDirectives(h["content-security-policy"]).includes("frame-ancestors"),
    sent: (v, h) => !!v || cspDirectives(h["content-security-policy"]).includes("frame-ancestors") },
  { key: "nosniff", header: "x-content-type-options", label: "X-Content-Type-Options", weight: 1,
    pass: (v) => String(v || "").trim().toLowerCase() === "nosniff" },
  { key: "referrer", header: "referrer-policy", label: "Referrer-Policy", weight: 1, pass: referrerValid },
  { key: "permissions", header: "permissions-policy", label: "Permissions-Policy", weight: 1, pass: (v) => !!String(v || "").trim() },
];
export const TOTAL_WEIGHT = HEADER_RULES.reduce((s, r) => s + r.weight, 0); // 14

// Each header is ok, weak (sent, but its value protects nothing) or missing.
export function checkHeaders(headers) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[String(k).toLowerCase()] = String(v);
  const states = {};
  const notes = {};
  let okWeight = 0;
  let criticalFailing = 0;
  for (const r of HEADER_RULES) {
    const v = h[r.header];
    const ok = r.pass(v, h);
    const sent = r.sent ? r.sent(v, h) : v !== undefined && String(v).trim() !== "";
    states[r.key] = ok ? "ok" : sent ? "weak" : "missing";
    if (ok) okWeight += r.weight;
    else if (r.critical) criticalFailing++;
    const n = ok && r.note ? r.note(v) : null;
    if (n) notes[r.key] = n;
  }
  const percent = Math.round((okWeight / TOTAL_WEIGHT) * 100);
  return { states, notes, percent, grade: gradeFor(percent, criticalFailing) };
}

// HeaderCheck's grade, including its critical-header caps.
export function gradeFor(percent, criticalFailing) {
  if (criticalFailing >= 2) return "F";
  const grade = percent >= 85 ? "A" : percent >= 70 ? "B" : percent >= 55 ? "C" : percent >= 40 ? "D" : "F";
  if (criticalFailing === 1 && grade !== "F") return "D";
  return grade;
}
