// URL Disco's one server route: GET /api/scan?domain=example.com.
// Everything else is the static site in site/, served by Cloudflare.
import { cleanDomain } from "../site/src/domain.js";
import { scan } from "./scan.js";
import { load, refresh, chartFrom } from "./chart.js";
import { anyBadge } from "./badge.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
};
// The one public address. www and the workers.dev address send people here,
// so search engines see a single site.
const HOME = "urldisco.com";
const CACHE_SECONDS = 600;

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, "cache-control": "no-store", ...extra } });
}

export async function handleScan(request, deps = {}) {
  if (request.method !== "GET") return json(405, { ok: false, error: "method" });
  // Our own page, or a person opening the address directly. Never another
  // site's page, so this can't be used as someone else's scanner.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return json(403, { ok: false, error: "forbidden" });
  const url = new URL(request.url);
  const raw = url.searchParams.get("domain") || "";
  const domain = cleanDomain(raw);
  if (!domain) return json(400, { ok: false, error: "bad-domain" });

  // Ten minutes of caching per name, so repeat plays don't knock on the site again.
  const cache = deps.cache === undefined ? (typeof caches !== "undefined" ? caches.default : null) : deps.cache;
  const key = new Request(`https://cache.urldisco.invalid/scan/${domain}`);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return new Response(hit.body, { status: 200, headers: { ...JSON_HEADERS, "cache-control": "no-store" } });
  }
  const result = await scan(domain, deps);
  const res = json(result.ok ? 200 : 400, result);
  if (cache && result.ok) {
    const stored = json(200, result, { "cache-control": `public, max-age=${CACHE_SECONDS}` });
    await cache.put(key, stored);
  }
  return res;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== HOME && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.hostname = HOME; url.protocol = "https:"; url.port = "";
      return new Response(null, { status: 301, headers: { location: url.toString(), "strict-transport-security": JSON_HEADERS["strict-transport-security"] } });
    }
    if (url.pathname === "/api/scan") {
      try { return await handleScan(request); }
      catch { return json(500, { ok: false, error: "internal" }); }
    }
    // Moves the weekly refresh along now instead of waiting for the schedule.
    // Safe to expose: it only ever checks chart sites that are a week stale,
    // so however often it's called, each site still gets one visit a week.
    if (url.pathname === "/api/chart/refresh") {
      try { return json(200, { ok: true, ...(await refresh(env.CHART)) }); }
      catch (e) { return json(500, { ok: false, error: "refresh", detail: String(e && e.message || e).slice(0, 200) }); }
    }
    if (url.pathname === "/api/chart") {
      if (request.method !== "GET") return json(405, { ok: false, error: "method" });
      try {
        const chart = chartFrom(await load(env.CHART));
        return json(200, chart, { "cache-control": "public, max-age=300" });
      } catch { return json(500, { ok: false, error: "internal" }); }
    }
    const badge = url.pathname.match(/^\/badge\/([^/]+)\.svg$/);
    if (badge) {
      if (request.method !== "GET" && request.method !== "HEAD") return json(405, { ok: false, error: "method" });
      let domain = null;
      try { domain = cleanDomain(decodeURIComponent(badge[1])); } catch { /* bad escape */ }
      if (!domain) return json(400, { ok: false, error: "bad-domain" });
      try { return await anyBadge(domain, { chart: chartFrom(await load(env.CHART)), cache: caches.default }); }
      catch { return json(500, { ok: false, error: "internal" }); }
    }
    return env.ASSETS.fetch(request);
  },
  // Every few minutes: re-check up to two chart sites that are a week stale.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(refresh(env.CHART));
  },
};
