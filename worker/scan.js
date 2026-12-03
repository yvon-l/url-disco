// Collects the public facts URL Disco plays. Facts only: points and music are
// worked out from these in site/src/score.js and site/src/music.js.
//
// Every request goes to a fixed place on the named host: its home page over
// https (redirects re-checked by guard.js), its home page over http (to see
// whether it sends people to https), its security.txt, and DNS over HTTPS at
// Cloudflare. Nothing is stored or logged.
import { isCheckable } from "../site/src/domain.js";
import { HEADER_RULES } from "../site/src/headers.js";
import { createResolver } from "../site/src/dns.js";
import { getDmarc, effectivePolicy } from "../site/src/dmarc.js";
import { check as checkSecurityTxt } from "../site/src/sectxt-check.js";
import { fetchPage } from "./guard.js";
import { fetchSecurityTxt } from "./sectxt-fetch.js";

export const MODEL_FACTS = 1;
const PAGE_MS = 12000;
const HTTP_MS = 6000;
const UA = "urldisco (+https://urldisco.com)";
const KEEP = new Set([...HEADER_RULES.map((r) => r.header), "cross-origin-opener-policy", "cross-origin-resource-policy", "cross-origin-embedder-policy"]);

// The home page over https. Tries www. once if the bare name doesn't answer.
async function page(domain, doFetch) {
  const t0 = Date.now();
  let r = await fetchPage(`https://${domain}/`, { fetch: doFetch, deadline: t0 + PAGE_MS, maxBytes: 1 });
  if (r.error && (r.error === "unreachable" || r.error === "timeout") && !domain.startsWith("www.")) {
    const r2 = await fetchPage(`https://www.${domain}/`, { fetch: doFetch, deadline: Date.now() + PAGE_MS, maxBytes: 1 });
    if (!r2.error) r = r2;
  }
  const ms = Date.now() - t0;
  const headers = {};
  for (const [k, v] of Object.entries(r.headers || {})) if (KEEP.has(k)) headers[k] = String(v).slice(0, 4000);
  return { status: r.status ?? null, url: r.url || null, hops: (r.chain || []).length, ms, headers, error: r.error || null };
}

// Does http:// send visitors to https://? Follows up to three http hops on
// public names; any jump to https counts.
async function redirect(domain, doFetch) {
  let url = new URL(`http://${domain}/`);
  for (let hop = 0; hop < 3; hop++) {
    let res;
    try {
      res = await doFetch(url.href, { method: "GET", redirect: "manual", headers: { "user-agent": UA }, signal: AbortSignal.timeout(HTTP_MS) });
    } catch {
      return { toHttps: false, error: "unreachable" };
    }
    try { await res.body?.cancel(); } catch { /* nothing to do */ }
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) return { toHttps: false };
    let next;
    try { next = new URL(loc, url); } catch { return { toHttps: false }; }
    if (next.protocol === "https:") return { toHttps: true };
    if (next.protocol !== "http:" || !isCheckable(next.hostname) || (next.port && next.port !== "80")) return { toHttps: false };
    url = next;
  }
  return { toHttps: false };
}

// DNSSEC: Cloudflare's resolver sets AD when it validated a signed answer.
async function dnsFacts(domain, doFetch) {
  try {
    const res = await doFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=A&do=1`, {
      headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(6000),
    });
    const j = await res.json();
    const answers = Array.isArray(j.Answer) ? j.Answer : [];
    return { dnssec: j.AD === true, aliases: answers.filter((a) => a.type === 5).length, found: answers.some((a) => a.type === 1) };
  } catch {
    return { dnssec: false, aliases: 0, found: false, error: "lookup" };
  }
}

async function emailFacts(domain, doFetch) {
  const dns = createResolver({ fetchImpl: doFetch });
  const [d, spf] = await Promise.all([getDmarc(dns, domain), dns.txt(domain)]);
  const records = (spf.values || []).filter((v) => /^v=spf1(\s|$)/i.test(v.trim()));
  let spfAll = null;
  if (records.length === 1) {
    const m = /(?:^|\s)([+?~-]?)all(?:\s|$)/i.exec(records[0]);
    if (m) spfAll = (m[1] || "+") + "all";
  } else if (records.length > 1) spfAll = "multiple";
  return { dmarc: effectivePolicy(d), dmarcPct: d && d.parsed ? d.parsed.pct : null, spfAll };
}

async function sectxtFacts(domain, doFetch) {
  try {
    const r = await fetchSecurityTxt(domain, { fetch: doFetch });
    if (!r.ok) return { verdict: "unreachable" };
    const c = checkSecurityTxt(r);
    return { verdict: c.verdict, label: c.label };
  } catch {
    return { verdict: "unreachable" };
  }
}

export async function scan(domain, { fetch: doFetch = fetch, now = new Date() } = {}) {
  if (!isCheckable(domain)) return { ok: false, error: "bad-domain" };
  const [p, r, d, e, s] = await Promise.all([
    page(domain, doFetch), redirect(domain, doFetch), dnsFacts(domain, doFetch), emailFacts(domain, doFetch), sectxtFacts(domain, doFetch),
  ]);
  return { ok: true, facts: MODEL_FACTS, domain, scannedAt: now.toISOString(), page: p, redirect: r, dns: d, email: e, sectxt: s.verdict, sectxtLabel: s.label || null };
}
