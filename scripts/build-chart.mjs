// Builds site/data/chart.json from data/sites.json and the raw scans in
// data/scans/<domain>.json (each one exactly what /api/scan returned).
//   node scripts/build-chart.mjs
// Only sites we actually heard are ranked; the rest are counted, not shown.
import { readFile, writeFile, readdir } from "node:fs/promises";
import { rank, MODEL } from "../site/src/score.js";

const root = new URL("../", import.meta.url);
const { sites } = JSON.parse(await readFile(new URL("data/sites.json", root), "utf8"));
const files = new Set(await readdir(new URL("data/scans/", root)));

const entries = [];
let latest = "";
for (const s of sites) {
  const f = `${s.domain}.json`;
  if (!files.has(f)) continue;
  const scan = JSON.parse(await readFile(new URL(`data/scans/${f}`, root), "utf8"));
  if (!scan.ok) continue;
  if (scan.scannedAt > latest) latest = scan.scannedAt;
  entries.push({ ...s, scan });
}
const ranked = rank(entries).map((e) => ({
  rank: e.rank, name: e.name, domain: e.domain, country: e.country, region: e.region,
  total: e.result.total, verdict: e.result.verdict.id, scan: e.scan,
}));
const out = { model: MODEL, scannedOn: latest.slice(0, 10), checked: entries.length, heard: ranked.length, entries: ranked.slice(0, 80) };
await writeFile(new URL("site/data/chart.json", root), JSON.stringify(out) + "\n");
console.log(`checked ${entries.length}, heard ${ranked.length}, top: ${ranked.slice(0, 5).map((e) => `${e.domain} ${e.total}`).join(", ")}`);
