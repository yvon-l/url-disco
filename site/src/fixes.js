// What the remix booth can switch on, how that changes the scan, and the safe
// first step a site owner would take for each. Every fix starts in its safest
// form; the notes say what to watch for.
import { HEADER_RULES } from "./headers.js";
import { BAND } from "./music.js";

const HEADER_FIX = {
  hsts: { name: "Always encrypted", what: "Browsers never use an unencrypted connection to the site again.",
    line: "Strict-Transport-Security: max-age=31536000", pass: ["strict-transport-security", "max-age=31536000"],
    safe: "Add includeSubDomains later, only once every subdomain works over https." },
  csp: { name: "Content rules", what: "Blocks scripts an attacker sneaks into the page.",
    line: "Content-Security-Policy-Report-Only: default-src 'self'", pass: ["content-security-policy", "default-src 'self'"],
    safe: "Starts in report-only mode, so it blocks nothing yet. Adjust it for the scripts, fonts and images the site really uses, then rename it Content-Security-Policy. Only the enforced version counts." },
  frame: { name: "No hidden framing", what: "Stops the site being shown inside a trick page.",
    line: "Content-Security-Policy: frame-ancestors 'self'", pass: ["x-frame-options", "SAMEORIGIN"],
    safe: "Lets only your own pages frame the site. Use 'none' if nothing ever needs to." },
  nosniff: { name: "No type guessing", what: "Stops a file pretending to be something else.",
    line: "X-Content-Type-Options: nosniff", pass: ["x-content-type-options", "nosniff"], safe: "Safe for almost every site." },
  referrer: { name: "Referrer limits", what: "Keeps full page addresses from leaking to other sites.",
    line: "Referrer-Policy: strict-origin-when-cross-origin", pass: ["referrer-policy", "strict-origin-when-cross-origin"], safe: "Safe for almost every site." },
  permissions: { name: "Device limits", what: "Nothing on the page can ask for camera, mic or location.",
    line: "Permissions-Policy: camera=(), microphone=(), geolocation=()", pass: ["permissions-policy", "camera=()"],
    safe: "Leave out any feature the site really uses, such as location on a store finder." },
};

// The knobs a given scan needs: only what's actually missing.
export function knobsFor(scan, states) {
  const k = [];
  for (const r of HEADER_RULES) if (states[r.key] !== "ok") k.push({ id: r.key, name: HEADER_FIX[r.key].name, sub: `${BAND[r.key].inst}. ${HEADER_FIX[r.key].what}` });
  if (!scan.redirect.toHttps) k.push({ id: "redirect", name: "Lock the side door", sub: "The violins come back in tune. Sends anyone who types http:// to the encrypted site." });
  if (scan.email.dmarc !== "reject") k.push({ id: "email", name: "Stop impersonators", sub: "The backing singer comes in tune. Mail servers refuse email that fakes your domain." });
  if (!scan.dns.dnssec) k.push({ id: "dnssec", name: "Sign the name lookups", sub: "Strings join the intro. Nobody can quietly swap your site's address." });
  if (scan.sectxt !== "good") k.push({ id: "sectxt", name: "Leave a note for the band", sub: "The singers come back for an encore. Researchers who find a problem know how to reach you." });
  return k;
}

// A copy of the scan as if the chosen fixes were in place.
export function remixScan(scan, chosen) {
  const s = structuredClone(scan);
  for (const id of chosen) {
    if (HEADER_FIX[id]) { const [h, v] = HEADER_FIX[id].pass; s.page.headers[h] = v; }
    if (id === "redirect") s.redirect.toHttps = true;
    if (id === "email") { s.email.dmarc = "reject"; s.email.spfAll = "-all"; }
    if (id === "dnssec") s.dns.dnssec = true;
    if (id === "sectxt") s.sectxt = "good";
  }
  return s;
}

// The lines and notes for the chosen fixes.
export function fixesFor(domain, chosen) {
  const lines = [];
  const notes = [];
  for (const id of chosen) {
    const f = HEADER_FIX[id];
    if (f) { lines.push(f.line); notes.push([f.name, f.safe]); }
  }
  if (chosen.includes("redirect")) notes.push(["Side door", "Redirect every http:// request to https://. Most hosts and CDNs have a single switch for this, often called Always Use HTTPS."]);
  if (chosen.includes("email")) {
    lines.push(`_dmarc.${domain}  TXT  "v=DMARC1; p=none; rua=mailto:dmarc@${domain}"`);
    notes.push(["Impersonators", `Start with p=none and read the reports for a few weeks, then move to quarantine and finally reject. Use a reporting address someone reads. mailcheck.kimberly-wood.com writes the exact records from what ${domain} has today.`]);
  }
  if (chosen.includes("dnssec")) notes.push(["Name lookups", "Turn on DNSSEC at your DNS host, then add the DS record it gives you at your registrar. Many hosts do both in one click."]);
  if (chosen.includes("sectxt")) notes.push(["Note for the band", "Publish /.well-known/security.txt with a Contact and an Expires date. securitytxt.kimberly-wood.com writes one in a couple of minutes."]);
  return { lines, notes };
}
