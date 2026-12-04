// The Top 40, kept fresh by Cloudflare itself. A scheduled run every few
// minutes re-checks the two sites whose saves are oldest, but only once a
// site's last check is a week old, so each site gets one polite visit a week.
// Everything lives in one KV value: { scans: { domain: scan }, prev, updated }.
// prev keeps each site's rank and score from just before its last re-check,
// which is what the chart's weekly ups and downs are measured against.
import sitesFile from "../data/sites.json" with { type: "json" };
import { rank, MODEL } from "../site/src/score.js";
import { scan } from "./scan.js";

export const KEY = "chart-v1";
export const PER_RUN = 2; // keeps each run under Cloudflare's subrequest limit
export const WEEK = 7 * 24 * 60 * 60 * 1000;
export const SITES = sitesFile.sites;

export async function load(kv) {
  const raw = await kv.get(KEY);
  if (!raw) return { scans: {}, prev: {}, updated: null };
  try { const st = JSON.parse(raw); st.prev ||= {}; return st; } catch { return { scans: {}, prev: {}, updated: null }; }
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
  // Remember where each site stood before this check, for the weekly movement.
  const before = new Map(chartFrom(state, sites).entries.map((e) => [e.domain, e]));
  todo.forEach((s, i) => {
    if (!(results[i] && results[i].ok)) return;
    if (state.scans[s.domain]) {
      const b = before.get(s.domain);
      state.prev[s.domain] = { rank: b ? b.rank : null, total: b ? b.total : null, at: state.scans[s.domain].scannedAt };
    }
    state.scans[s.domain] = results[i];
  });
  // Drop anything no longer on the list.
  const keep = new Set(sites.map((s) => s.domain));
  for (const d of Object.keys(state.scans)) if (!keep.has(d)) delete state.scans[d];
  for (const d of Object.keys(state.prev)) if (!keep.has(d)) delete state.prev[d];
  state.updated = new Date(now).toISOString();
  await kv.put(KEY, JSON.stringify(state));
  return { scanned: todo.map((s) => s.domain) };
}

// The chart as the page wants it.
export function chartFrom(state, sites = SITES) {
  const entries = sites.filter((s) => state.scans[s.domain]).map((s) => ({ ...s, scan: state.scans[s.domain] }));
  const prev = state.prev || {};
  const ranked = rank(entries).map((e) => ({
    rank: e.rank, name: e.name, domain: e.domain, country: e.country, region: e.region, category: e.category,
    total: e.result.total, verdict: e.result.verdict.id, scan: e.scan,
    move: moveOf(e.rank, prev[e.domain]),
  }));
  // Every site on the list, charting or not, for the "who we check" page.
  const byDomain = new Map(ranked.map((e) => [e.domain, e]));
  const all = sites.map((s) => {
    const scan = state.scans[s.domain];
    const hit = byDomain.get(s.domain);
    return {
      name: s.name, domain: s.domain, country: s.country, region: s.region, category: s.category,
      checkedOn: scan ? scan.scannedAt.slice(0, 10) : null,
      heard: !!hit, rank: hit ? hit.rank : null, total: hit ? hit.total : null, verdict: hit ? hit.verdict : null,
      reason: scan && !hit ? (scan.page.error || (scan.page.status ? `answered ${scan.page.status}` : "no answer")) : null,
    };
  });
  const dates = entries.map((e) => e.scan.scannedAt).sort();
  // Last week's Top 40 that aren't in it now.
  const dropped = sites
    .filter((s) => prev[s.domain] && prev[s.domain].rank && prev[s.domain].rank <= TOP)
    .filter((s) => { const hit = byDomain.get(s.domain); return !hit || hit.rank > TOP; })
    .map((s) => ({ name: s.name, domain: s.domain, was: prev[s.domain].rank }));
  return {
    model: MODEL,
    scannedOn: dates.length ? dates[dates.length - 1].slice(0, 10) : null,
    firstScannedOn: dates.length ? dates[0].slice(0, 10) : null,
    listed: sites.length, checked: entries.length, heard: ranked.length,
    entries: ranked,
    sites: all,
    moves: { tracked: Object.keys(prev).length > 0, dropped },
  };
}

export const TOP = 40;

// How a site moved since its last check: up or down by n, a new entry to the
// Top 40, or null when there's nothing to compare yet.
export function moveOf(rankNow, before) {
  if (!before) return null;
  if (rankNow <= TOP && (!before.rank || before.rank > TOP)) return { kind: "new" };
  if (!before.rank) return null;
  const by = before.rank - rankNow;
  return { kind: by > 0 ? "up" : by < 0 ? "down" : "same", by: Math.abs(by), was: before.rank };
}
