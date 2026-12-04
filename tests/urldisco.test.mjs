import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHeaders, gradeFor, TOTAL_WEIGHT } from "../site/src/headers.js";
import { score, rank, heard, verdictFor } from "../site/src/score.js";
import { knobsFor, remixScan, fixesFor } from "../site/src/fixes.js";
import { scan } from "../worker/scan.js";
import { handleScan } from "../worker/index.js";

const GOOD_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=()",
};

function facts(over = {}) {
  return {
    ok: true, domain: "example.com", scannedAt: "2026-12-03T00:00:00.000Z",
    page: { status: 200, ms: 120, hops: 0, headers: { ...GOOD_HEADERS }, error: null },
    redirect: { toHttps: true }, dns: { dnssec: true, aliases: 0 },
    email: { dmarc: "reject", spfAll: "-all" }, sectxt: "good", sectxtLabel: "Set up correctly",
    ...over,
  };
}

test("headers follow HeaderCheck SCM-2026.1", () => {
  assert.equal(TOTAL_WEIGHT, 14);
  const all = checkHeaders(GOOD_HEADERS);
  assert.equal(all.percent, 100);
  assert.equal(all.grade, "A");
  assert.equal(all.states.frame, "ok", "frame-ancestors in the CSP counts");
  const weak = checkHeaders({ "strict-transport-security": "max-age=0", "x-frame-options": "ALLOWALL" });
  assert.equal(weak.states.hsts, "weak");
  assert.equal(weak.states.frame, "weak");
  assert.equal(weak.states.csp, "missing");
  assert.equal(weak.percent, 0);
  assert.equal(checkHeaders({ "referrer-policy": "no-referrer, unsafe-url" }).states.referrer, "weak", "the last policy wins");
  assert.equal(checkHeaders({ "Content-Security-Policy": "upgrade-insecure-requests" }).notes.csp.includes("doesn't restrict scripts"), true);
  assert.equal(gradeFor(95, 2), "F");
  assert.equal(gradeFor(95, 1), "D");
  assert.equal(gradeFor(30, 1), "F");
});

test("a perfect site scores 100 and fills the floor", () => {
  const r = score(facts());
  assert.equal(r.total, 100);
  assert.equal(r.verdict.id, "full");
});

test("each part adds up as documented", () => {
  const r = score(facts({ redirect: { toHttps: false }, dns: { dnssec: false, aliases: 1 }, email: { dmarc: "none", spfAll: "~all" }, sectxt: "missing" }));
  assert.deepEqual(r.parts, { headers: 50, redirect: 0, email: 6, dnssec: 0, sectxt: 0 });
  assert.equal(r.total, 56);
  assert.equal(r.verdict.id, "empty");
  assert.equal(score(facts({ email: { dmarc: "quarantine", spfAll: null }, sectxt: "work" })).parts.email, 10);
  assert.equal(verdictFor(85).id, "full");
  assert.equal(verdictFor(60).id, "half");
});

test("a block page or an error is never scored", () => {
  for (const page of [{ status: 403, headers: {} }, { status: 503, headers: {} }, { error: "timeout", headers: {} }, { status: null, headers: {} }]) {
    const s = facts({ page });
    assert.equal(heard(s), false);
    assert.equal(score(s).total, null);
  }
});

test("the chart ranks only what it heard, best first, with stable ties", () => {
  const entries = [
    { domain: "b.com", scan: facts({ domain: "b.com" }) },
    { domain: "a.com", scan: facts({ domain: "a.com" }) },
    { domain: "c.com", scan: facts({ domain: "c.com", sectxt: "missing" }) },
    { domain: "d.com", scan: facts({ domain: "d.com", page: { status: 403, headers: {} } }) },
  ];
  const r = rank(entries);
  assert.deepEqual(r.map((e) => e.domain), ["a.com", "b.com", "c.com"]);
  assert.deepEqual(r.map((e) => e.rank), [1, 2, 3]);
});

test("the remix booth only offers what's missing, and its fixes are the safe versions", () => {
  const s = facts({ page: { status: 200, ms: 100, headers: {} }, redirect: { toHttps: false }, dns: { dnssec: false }, email: { dmarc: null, spfAll: null }, sectxt: "missing" });
  const r = score(s);
  const ids = knobsFor(s, r.headers.states).map((k) => k.id);
  assert.deepEqual(ids.sort(), ["csp", "dnssec", "email", "frame", "hsts", "nosniff", "permissions", "redirect", "referrer", "sectxt"].sort());
  assert.equal(score(remixScan(s, ids)).total, 100);
  assert.equal(score(s).total, 0, "remixing leaves the real scan alone");
  const { lines } = fixesFor("example.com", ids);
  assert.ok(lines.some((l) => l.startsWith("Content-Security-Policy-Report-Only:")), "CSP starts in report-only mode");
  assert.ok(lines.some((l) => l === "Strict-Transport-Security: max-age=31536000"), "HSTS without includeSubDomains");
  assert.ok(lines.some((l) => l.includes('"v=DMARC1; p=none;')), "DMARC starts at p=none");
  assert.deepEqual(knobsFor(facts(), score(facts()).headers.states), []);
});

// A fake internet for the scanner.
function fakeFetch(routes, seen = []) {
  return async (url, opts = {}) => {
    seen.push(url);
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") {
      const name = u.searchParams.get("name"), type = u.searchParams.get("type");
      const body = routes.dns?.(name, type) || { Status: 3, Answer: [] };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/dns-json" } });
    }
    const r = routes[url];
    if (!r) throw new TypeError("network");
    return new Response(r.body ?? "", { status: r.status ?? 200, headers: r.headers ?? {} });
  };
}

test("the scanner collects facts from the right places only", async () => {
  const seen = [];
  const doFetch = fakeFetch({
    "https://shop.com/": { status: 200, headers: { "content-type": "text/html", ...GOOD_HEADERS, "set-cookie": "secret=1" } },
    "http://shop.com/": { status: 301, headers: { location: "https://shop.com/" } },
    "https://shop.com/.well-known/security.txt": { status: 404 },
    "https://shop.com/security.txt": { status: 404 },
    dns: (name, type) => {
      if (name === "shop.com" && type === "A") return { Status: 0, AD: true, Answer: [{ type: 1, data: "203.0.113.1" }] };
      if (name === "_dmarc.shop.com" && type === "TXT") return { Status: 0, Answer: [{ type: 16, data: '"v=DMARC1; p=quarantine"' }] };
      if (name === "shop.com" && type === "TXT") return { Status: 0, Answer: [{ type: 16, data: '"v=spf1 include:_spf.google.com ~all"' }] };
      return { Status: 3, Answer: [] };
    },
  }, seen);
  const s = await scan("shop.com", { fetch: doFetch, now: new Date("2026-12-03T00:00:00Z") });
  assert.equal(s.ok, true);
  assert.equal(s.page.status, 200);
  assert.equal(s.page.headers["set-cookie"], undefined, "only security headers are kept");
  assert.equal(s.redirect.toHttps, true);
  assert.equal(s.dns.dnssec, true);
  assert.equal(s.email.dmarc, "quarantine");
  assert.equal(s.email.spfAll, "~all");
  assert.equal(s.sectxt, "missing");
  for (const url of seen) {
    const u = new URL(url);
    assert.ok(u.hostname === "shop.com" || u.hostname === "www.shop.com" || u.hostname === "cloudflare-dns.com", `unexpected request to ${url}`);
  }
  assert.equal(score(s).total, 50 + 10 + 13 + 10 + 0);
});

test("the scanner never follows a redirect into a private network", async () => {
  const doFetch = fakeFetch({
    "https://evil.com/": { status: 302, headers: { location: "https://localhost/" } },
    "http://evil.com/": { status: 302, headers: { location: "http://10.0.0.1/" } },
    "https://evil.com/.well-known/security.txt": { status: 302, headers: { location: "https://169.254.169.254/" } },
    "https://evil.com/security.txt": { status: 404 },
  });
  const s = await scan("evil.com", { fetch: doFetch });
  assert.equal(s.page.error, "redirect-refused");
  assert.equal(s.redirect.toHttps, false);
  assert.equal(heard(s), false);
});

test("the API refuses other sites' pages and bad names", async () => {
  const cross = await handleScan(new Request("https://urldisco.com/api/scan?domain=example.com", { headers: { "sec-fetch-site": "cross-site" } }), { cache: null });
  assert.equal(cross.status, 403);
  for (const d of ["localhost", "10.0.0.1", "foo.internal", "a.b.c.nip.io", "", "x".repeat(300) + ".com"]) {
    const r = await handleScan(new Request(`https://urldisco.com/api/scan?domain=${encodeURIComponent(d)}`), { cache: null });
    assert.equal(r.status, 400, d);
  }
  const post = await handleScan(new Request("https://urldisco.com/api/scan?domain=example.com", { method: "POST" }), { cache: null });
  assert.equal(post.status, 405);
});

test("the chart refresh visits each site at most once a week, two at a time", async () => {
  const { refresh, due, chartFrom, load, WEEK } = await import("../worker/chart.js");
  const store = new Map();
  const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
  const sites = [1, 2, 3, 4, 5].map((i) => ({ name: `S${i}`, domain: `s${i}.com`, country: "US", region: "US" }));
  const ok = (url) => {
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") return new Response(JSON.stringify({ Status: 0, AD: true, Answer: [{ type: 1, data: "203.0.113.9" }] }));
    if (u.protocol === "http:") return new Response("", { status: 301, headers: { location: `https://${u.hostname}/` } });
    if (u.pathname === "/") return new Response("", { headers: { "content-type": "text/html", ...GOOD_HEADERS } });
    return new Response("", { status: 404 });
  };
  const t0 = Date.parse("2026-12-03T00:00:00Z");
  let r = await refresh(kv, { now: t0, fetch: async (u) => ok(u), sites });
  assert.equal(r.scanned.length, 2);
  r = await refresh(kv, { now: t0 + 30000, fetch: async (u) => ok(u), sites });
  assert.deepEqual(r.scanned, ["s3.com", "s4.com"]);
  r = await refresh(kv, { now: t0 + 60000, fetch: async (u) => ok(u), sites });
  assert.deepEqual(r.scanned, ["s5.com"]);
  r = await refresh(kv, { now: t0 + 120000, fetch: async (u) => ok(u), sites });
  assert.deepEqual(r.scanned, [], "nothing again within the week");
  assert.equal(due(await load(kv), t0 + WEEK + 1, sites).length, 2);
  const chart = chartFrom(await load(kv), sites);
  assert.equal(chart.checked, 5);
  assert.equal(chart.entries[0].rank, 1);
  assert.equal(chart.entries.length, 5);
  assert.equal(chart.sites.length, 5, "every listed site is on the list page");
  assert.ok(chart.sites.every((x) => x.heard && x.checkedOn === "2026-12-03"));
  const later = chartFrom(await load(kv), [...sites, { name: "New", domain: "new.com", country: "DE", region: "EU", category: "ai" }]);
  assert.deepEqual(later.sites.find((x) => x.domain === "new.com"), { name: "New", domain: "new.com", country: "DE", region: "EU", category: "ai", checkedOn: null, heard: false, rank: null, total: null, verdict: null, reason: null });
});

test("the chart tracks weekly moves once sites are re-checked", async () => {
  const { refresh, chartFrom, load, WEEK, moveOf } = await import("../worker/chart.js");
  const store = new Map();
  const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
  const sites = [1, 2].map((i) => ({ name: `S${i}`, domain: `s${i}.com`, country: "US", region: "NA", category: "tech" }));
  // s1 sends every header the first week and none the second, so it falls.
  let week = 1;
  const fake = async (url) => {
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") return new Response(JSON.stringify({ Status: 0, AD: true, Answer: [{ type: 1, data: "203.0.113.9" }] }));
    if (u.protocol === "http:") return new Response("", { status: 301, headers: { location: `https://${u.hostname}/` } });
    if (u.pathname === "/") return new Response("", { headers: { "content-type": "text/html", ...((u.hostname === "s1.com") === (week === 1) ? GOOD_HEADERS : {}) } });
    return new Response("", { status: 404 });
  };
  const t0 = Date.parse("2026-12-03T00:00:00Z");
  await refresh(kv, { now: t0, fetch: fake, sites });
  let chart = chartFrom(await load(kv), sites);
  assert.equal(chart.moves.tracked, false, "nothing to compare in week one");
  assert.equal(chart.entries[0].domain, "s1.com");
  assert.equal(chart.entries[0].move, null);
  week = 2;
  await refresh(kv, { now: t0 + WEEK, fetch: fake, sites });
  chart = chartFrom(await load(kv), sites);
  assert.equal(chart.moves.tracked, true);
  assert.equal(chart.entries[0].domain, "s2.com");
  assert.deepEqual(chart.entries[0].move, { kind: "up", by: 1, was: 2 });
  assert.deepEqual(chart.entries[1].move, { kind: "down", by: 1, was: 1 });
  assert.deepEqual(moveOf(12, { rank: 55 }), { kind: "new" });
  assert.deepEqual(moveOf(12, { rank: null }), { kind: "new" });
  assert.deepEqual(moveOf(50, { rank: null }), null);
});

test("badges use the chart for listed sites and a day-cached check for any other", async () => {
  const { anyBadge, badgeSvg } = await import("../worker/badge.js");
  const chart = { entries: [{ domain: "a.com", total: 92, rank: 3 }], sites: [{ domain: "a.com" }, { domain: "b.com" }] };
  let checks = 0;
  const check = async (d) => { checks++; return d === "mine.dev" ? facts({ domain: d }) : { ok: true, page: { status: 403, headers: {} } }; };
  const store = new Map();
  const cache = { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } };
  const a = await anyBadge("a.com", { chart, cache, check });
  assert.equal(checks, 0, "listed sites never set off a check");
  assert.match(a.headers.get("content-type"), /image\/svg\+xml/);
  assert.equal(a.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.match(await a.text(), /Floor&#39;s full · 92\/100/);
  const mine = await anyBadge("mine.dev", { chart, cache, check });
  assert.equal(checks, 1);
  assert.match(mine.headers.get("cache-control"), /max-age=86400/);
  assert.match(await mine.text(), /\/100/);
  await anyBadge("mine.dev", { chart, cache, check });
  assert.equal(checks, 1, "the second view comes from the cache");
  assert.match(await (await anyBadge("blocked.com", { chart, cache, check })).text(), /Couldn&#39;t check/);
  assert.doesNotMatch(badgeSvg({ total: 50, rank: 90 }), /<script/);
});

test("every listed site has a type, a region and a public name", async () => {
  const { SITES } = await import("../worker/chart.js");
  const { isCheckable } = await import("../site/src/domain.js");
  const seen = new Set();
  for (const s of SITES) {
    assert.ok(isCheckable(s.domain), s.domain);
    assert.ok(!seen.has(s.domain), `duplicate ${s.domain}`); seen.add(s.domain);
    assert.ok(["finance", "shopping", "travel", "tech", "ai", "security", "privacy", "news", "brand"].includes(s.category), s.domain);
    assert.ok(["NA", "EU"].includes(s.region), s.domain);
  }
});
