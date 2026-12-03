// URL Disco scoring model UD-2026.1. docs/scoring.md explains it in words;
// if the two disagree, this file is right and the doc is a bug.
//
// The scan (worker/scan.js) only collects facts. Everything that turns facts
// into points lives here, so the page, the chart builder and the tests share it.
import { checkHeaders } from "./headers.js";

export const MODEL = "UD-2026.1";

export const PARTS = [
  { key: "headers", label: "Security headers", max: 50 },
  { key: "redirect", label: "Sends http:// visitors to https://", max: 10 },
  { key: "email", label: "Email can't easily be faked", max: 20 },
  { key: "dnssec", label: "Signed name lookups (DNSSEC)", max: 10 },
  { key: "sectxt", label: "A security.txt that works", max: 10 },
];

const DMARC_POINTS = { reject: 15, quarantine: 10, none: 3 };
const SPF_POINTS = { "-all": 5, "~all": 3 };

// Did we actually hear the site? A block page or an error isn't the site.
export function heard(scan) {
  if (!scan || !scan.page || scan.page.error) return false;
  const s = scan.page.status;
  return typeof s === "number" && s >= 200 && s < 400;
}

export function score(scan) {
  if (!heard(scan)) return { heard: false, total: null, parts: {}, headers: null, verdict: null };
  const headers = checkHeaders(scan.page.headers);
  const dmarc = scan.email && scan.email.dmarc;
  const parts = {
    headers: Math.round(headers.percent / 2),
    redirect: scan.redirect && scan.redirect.toHttps ? 10 : 0,
    email: (DMARC_POINTS[dmarc] || 0) + (SPF_POINTS[scan.email && scan.email.spfAll] || 0),
    dnssec: scan.dns && scan.dns.dnssec ? 10 : 0,
    sectxt: scan.sectxt === "good" ? 10 : scan.sectxt === "work" ? 5 : 0,
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { heard: true, total, parts, headers, verdict: verdictFor(total) };
}

export function verdictFor(total) {
  if (total === null || total === undefined) return null;
  if (total >= 85) return { id: "full", label: "Floor's full" };
  if (total >= 60) return { id: "half", label: "Half a floor" };
  return { id: "empty", label: "Empty floor" };
}

// Rank scanned sites for the chart: highest total first; ties go to the
// stronger headers, then alphabetical so the order never wobbles.
export function rank(entries) {
  return entries
    .map((e) => ({ ...e, result: score(e.scan) }))
    .filter((e) => e.result.heard)
    .sort((a, b) => b.result.total - a.result.total || b.result.headers.percent - a.result.headers.percent || a.domain.localeCompare(b.domain))
    .map((e, i) => ({ ...e, rank: i + 1 }));
}
