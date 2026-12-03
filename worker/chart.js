// The Top 40, kept fresh by Cloudflare itself. A scheduled run every few
// minutes re-checks the three sites whose saves are oldest, but only once a
// site's last check is a week old, so each site gets one polite visit a week.
// Everything lives in one KV value: { scans: { domain: scan }, updated }.
import sitesFile from "../data/sites.json" with { type: "json" };
import { rank, MODEL } from "../site/src/score.js";
import { scan } from "./scan.js";

export const KEY = "chart-v1";
export const PER_RUN = 3; // keeps each run under Cloudflare's subrequest limit
export const WEEK = 7 * 24 * 60 * 60 * 1000;
export const SITES = sitesFile.sites;

export async function load(kv) {
  const raw = await kv.get(KEY);
  if (!raw) return { scans: {}, updated: null };
  try { return JSON.parse(raw); } catch { return { scans: {}, updated: null }; }
}

// Which sites are due: never checked first, then the oldest, if a week old.
export function due(state, now, sites = SITES, n = PER_RUN) {
  return sites
    .map((s) => ({ s, at: state.scans[s.domain] ? Date.parse(state.scans[s.domain].scannedAt) : 0 }))
    .filter((x) => now - x.at >= WEEK)
    .sort((a, b) => a.at - b.at)
    .slice(0, n)
    .map((x) => x.s);
}

export async function refresh(kv, { now = Date.now(), fetch: doFetch = fetch, sites = SITES } = {}) {
  const state = await load(kv);
  const todo = due(state, now, sites);
  if (!todo.length) return { scanned: [] };
  const results = await Promise.all(todo.map((s) => scan(s.domain, { fetch: doFetch, now: new Date(now) }).catch(() => null)));
  todo.forEach((s, i) => { if (results[i] && results[i].ok) state.scans[s.domain] = results[i]; });
  // Drop anything no longer on the list.
  const keep = new Set(sites.map((s) => s.domain));
  for (const d of Object.keys(state.scans)) if (!keep.has(d)) delete state.scans[d];
  state.updated = new Date(now).toISOString();
  await kv.put(KEY, JSON.stringify(state));
  return { scanned: todo.map((s) => s.domain) };
}

// The chart as the page wants it.
export function chartFrom(state, sites = SITES) {
  const entries = sites.filter((s) => state.scans[s.domain]).map((s) => ({ ...s, scan: state.scans[s.domain] }));
  const ranked = rank(entries).map((e) => ({
    rank: e.rank, name: e.name, domain: e.domain, country: e.country, region: e.region,
    total: e.result.total, verdict: e.result.verdict.id, scan: e.scan,
  }));
  const dates = entries.map((e) => e.scan.scannedAt).sort();
  return {
    model: MODEL,
    scannedOn: dates.length ? dates[dates.length - 1].slice(0, 10) : null,
    firstScannedOn: dates.length ? dates[0].slice(0, 10) : null,
    listed: sites.length, checked: entries.length, heard: ranked.length,
    entries: ranked,
  };
}
