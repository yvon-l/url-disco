// Copied from github.com/yvon-l/securitytxt (MIT). Keep the two in step.
// Turns what the fetch found into findings and a verdict in plain words.
// Every rule here comes from RFC 9116; nothing is guessed by a model.
import { parse, valuesOf } from "./sectxt-parse.js";

export const STATUS_LABEL = { good: "OK", work: "Fix", broken: "Broken", risk: "Expired", info: "Note", missing: "Missing" };
export const DAY = 24 * 60 * 60 * 1000;
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const LANG_TAG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
const EMAILISH = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

// A file is "found" only if it's a 200 that looks like security.txt. Many sites
// answer every path with their home page, which isn't a security.txt.
export function looksFound(a) {
  if (!a || a.error || a.status !== 200 || typeof a.text !== "string") return false;
  const t = a.text.trimStart();
  if (!t) return false;
  if (/^text\/html/i.test(a.contentType || "") || t.startsWith("<")) return false;
  const p = parse(a.text);
  if (p.signed || p.fields.some((f) => f.known)) return true;
  // A file whose only fields are badly written ("Contact : ...") is still a
  // security.txt, just a broken one.
  return /^\s*(contact|expires|canonical|policy|encryption|acknowledgments|hiring|preferred-languages|csaf)\s*:/im.test(a.text);
}

export function parseExpires(value) {
  const m = RFC3339.exec(value || "");
  if (!m) return null;
  const [, y, mo, d, h, mi, sec] = m.map(Number);
  // Date.parse quietly turns 30 February into 2 March, so check the parts.
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (mo < 1 || mo > 12 || d < 1 || d > days || h > 23 || mi > 59 || sec > 59) return null;
  const t = Date.parse(value.toUpperCase());
  return Number.isNaN(t) ? null : new Date(t);
}

// Two web addresses that differ only in letter case of the host, default port and the like are the same.
function sameUrl(a, b) {
  try { return new URL(a).href === new URL(b).href; } catch { return false; }
}

function scheme(value) {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(value || "");
  return m ? m[1].toLowerCase() : null;
}

function isWebOrUri(value) {
  // new URL() accepts "https:/x"; a link in security.txt must be written out in full.
  if (/^https?:/i.test(value) && !/^https?:\/\/[^/\s]/i.test(value)) return false;
  try { new URL(value); return true; } catch { return false; }
}

function whatHappened(a) {
  if (!a) return "wasn't tried";
  if (a.error === "timeout") return "didn't answer in time";
  if (a.error === "unreachable") return "couldn't be reached";
  if (a.error === "redirect-refused") return "redirected somewhere that isn't a public https address, so it wasn't followed";
  if (a.error === "too-many-redirects") return "redirected too many times";
  if (a.status === 200) return "answered with a web page, not a security.txt file";
  if (a.status === 404) return "answered 404, not found";
  if (a.status >= 500) return `answered with a server error (${a.status})`;
  return `answered ${a.status}`;
}

function sameHost(a, b) {
  try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; }
}

export function check(result, now = new Date()) {
  const [wk, legacy] = result.attempts || [];
  const domain = result.domain;
  const findings = [];
  const add = (status, title, detail, extra = {}) => findings.push({ status, title, detail, ...extra });

  const wkFound = looksFound(wk);
  const legacyFound = looksFound(legacy);
  // Neither address answered at all: there's no telling whether a file exists.
  const noAnswer = (a) => !a || a.error === "timeout" || a.error === "unreachable";
  if (!wkFound && !legacyFound && noAnswer(wk) && noAnswer(legacy)) {
    add("info", "Neither address answered", `https://${domain}/.well-known/security.txt ${whatHappened(wk)}. The old location, /security.txt, ${whatHappened(legacy)}. Open https://${domain}/.well-known/security.txt in your own browser to look.`);
    return { domain, verdict: "unreachable", label: "Couldn't reach this site", line: "The site didn't answer, so there's no way to tell whether it has a security.txt. Some sites don't answer requests from cloud services.", findings, file: null, parsed: null };
  }
  if (!wkFound && !legacyFound) {
    add("missing", "No security.txt found", `https://${domain}/.well-known/security.txt ${whatHappened(wk)}. The old location, /security.txt, ${whatHappened(legacy)}.`);
    return { domain, verdict: "missing", label: "No security.txt yet", line: "Researchers who find a problem have no listed way to tell you. You can write one below in a couple of minutes.", findings, file: null, parsed: null };
  }

  const file = wkFound ? wk : legacy;
  const parsed = parse(file.text);
  const fetchedFrom = file.chain.length ? file.chain[0].url : file.url;

  // Where it lives.
  if (wkFound) add("good", "In the right place", `Found at ${wk.url}.`);
  else add("work", "Only at the old location", `Found at ${legacy.url}, but the standard place is /.well-known/security.txt. Put it there, and make /security.txt redirect to it.`);
  if (wkFound && legacyFound && legacy.text.trim() !== wk.text.trim() && !legacy.chain.length) {
    add("work", "A second, different copy at /security.txt", "Two files that disagree confuse people. Make /security.txt redirect to /.well-known/security.txt.");
  }
  if (file.chain.length) {
    const other = !sameHost(file.url, `https://${domain}/`);
    add("info", other ? "Served from another domain" : "Reached through a redirect",
      `${fetchedFrom} redirects to ${file.url}.${other ? " That's allowed, but check that domain is yours. A researcher can't tell a takeover from a move." : ""}`);
  }

  // How it's served.
  const ct = (file.contentType || "").toLowerCase();
  if (!ct.startsWith("text/plain")) add("work", "Not served as plain text", `The server says it's ${ct || "nothing"}. It should be served as text/plain; charset=utf-8.`);
  else if (!/charset\s*=\s*"?utf-8"?/.test(ct)) add("work", "No charset in the content type", "Served as text/plain without charset=utf-8. Add the charset so the file is always read as UTF-8.", { tidy: true });
  if (file.utf8 === false) add("broken", "Not valid UTF-8", "The file has bytes that aren't UTF-8. Save it as UTF-8.");
  if (file.truncated) add("work", "Very large file", "It's over 32 KB, so only the first 32 KB were read. A security.txt should be a few lines.");

  // Lines that aren't fields.
  for (const p of parsed.problems) {
    if (p.kind === "not-a-field") {
      const hint = /^\s/.test(p.text) ? " It starts with a space, which isn't allowed." : /^[^:\s]+\s+:/.test(p.text) ? " There's a space before the colon, which isn't allowed." : "";
      add("broken", `Line ${p.line} isn't a field`, `Each line must be "Name: value", a comment starting with #, or empty.${hint} Line ${p.line} reads: ${p.text}`);
    }
    if (p.kind === "signature-incomplete") add("broken", "The signature is cut off", "The file starts as a signed message, but the signature block is missing or incomplete.");
  }

  // Contact: required, at least once.
  const contacts = valuesOf(parsed, "contact");
  if (!contacts.length) add("broken", "No Contact", "Contact is required. Give an email address (mailto:), a phone number (tel:) or a web page (https://) for reports.");
  for (const c of contacts) {
    const s = scheme(c.value);
    if (/\s/.test(c.value)) add("broken", "Contact has a space in it", `"${c.value}" can't contain spaces. In a phone number, use - between groups of digits; in a link, %20.`, { line: c.line });
    else if (s === "mailto" && EMAILISH.test(c.value.slice(7))) add("good", "Contact", c.value, { line: c.line });
    else if ((s === "tel" && /^tel:\+?[0-9][0-9().-]*$/i.test(c.value)) || (s === "https" && isWebOrUri(c.value))) add("good", "Contact", c.value, { line: c.line });
    else if (s === "http") add("broken", "Contact page isn't https", `${c.value} must start with https://.`, { line: c.line });
    else if (!s && EMAILISH.test(c.value)) add("broken", "Contact is missing mailto:", `Write it as mailto:${c.value}.`, { line: c.line });
    else add("broken", "Contact isn't a usable address", `"${c.value}" isn't a mailto:, tel: or https:// address.`, { line: c.line });
  }

  // Expires: required, exactly once.
  const expires = valuesOf(parsed, "expires");
  let expired = false;
  if (!expires.length) add("broken", "No Expires", "Expires is required. It's the date after which the file should be treated as out of date, for example 2027-11-01T00:00:00Z.");
  if (expires.length > 1) add("broken", "Expires appears more than once", "Keep exactly one Expires line.", { line: expires[1].line });
  if (expires.length) {
    const when = parseExpires(expires[0].value);
    if (!when) add("broken", "Expires isn't a valid date", `"${expires[0].value}" should look like 2027-11-01T00:00:00Z.`, { line: expires[0].line });
    else {
      const days = Math.floor((when - now) / DAY);
      const date = when.toISOString().slice(0, 10);
      if (when <= now) { expired = true; add("risk", "Expired", `It expired on ${date}. The standard says to treat an expired file as out of date, so researchers may ignore it. Update Expires (and anything else that changed).`, { line: expires[0].line }); }
      else if (days > 366) add("work", "Expires is more than a year away", `It's set to ${date}. The standard recommends less than a year, so the file gets looked at regularly.`, { line: expires[0].line, tidy: true });
      // Many sites renew automatically every month, so a few weeks left is normal.
      else if (days < 7) add("work", "Expires soon", `It expires on ${date}, in ${days === 0 ? "less than a day" : `${days} day${days === 1 ? "" : "s"}`}. Update it before then.`, { line: expires[0].line });
      else add("good", "Expires", `${date}, in ${days} days.`, { line: expires[0].line });
    }
  }

  // Canonical: optional, but if present must list where the file was fetched.
  const canonicals = valuesOf(parsed, "canonical");
  for (const c of canonicals) {
    if (scheme(c.value) !== "https") add("broken", "Canonical isn't https", `${c.value} must start with https://.`, { line: c.line });
  }
  if (canonicals.length) {
    const listed = canonicals.some((c) => sameUrl(c.value, fetchedFrom) || sameUrl(c.value, file.url));
    if (listed) add("good", "Canonical", "Lists the address the file was found at.");
    else add("work", "Canonical doesn't list this address", `It lists ${canonicals.map((c) => c.value).join(", ")}, not ${fetchedFrom}. The standard says not to trust a file whose Canonical doesn't match. Was it copied from another site?`);
  }

  // Link fields: each must be a URI, and https if it's a web page.
  for (const key of ["policy", "acknowledgments", "hiring", "csaf"]) {
    for (const f of valuesOf(parsed, key)) {
      const s = scheme(f.value);
      if (s === "https" && isWebOrUri(f.value) && !/\s/.test(f.value)) add("info", f.name, f.value, { line: f.line });
      else add("broken", `${f.name} isn't an https link`, `"${f.value}" must be a full https:// address.`, { line: f.line });
    }
  }
  for (const f of valuesOf(parsed, "encryption")) {
    if (/BEGIN PGP PUBLIC KEY/i.test(f.value)) add("broken", "Encryption holds a key, not a link", "Put the key on a web page (or in DNS) and link to it here.", { line: f.line });
    else if (["https", "dns", "openpgp4fpr"].includes(scheme(f.value)) && isWebOrUri(f.value)) add("info", "Encryption", f.value, { line: f.line });
    else add("broken", "Encryption isn't a usable link", `"${f.value}" should be an https://, dns: or openpgp4fpr: address.`, { line: f.line });
  }

  // Preferred-Languages: at most once, a comma-separated list of language tags.
  const langs = valuesOf(parsed, "preferred-languages");
  if (langs.length > 1) add("broken", "Preferred-Languages appears more than once", "Keep one line, with the languages separated by commas.", { line: langs[1].line });
  if (langs.length) {
    const tags = langs[0].value.split(",").map((t) => t.trim());
    const bad = tags.filter((t) => !LANG_TAG.test(t));
    if (bad.length) add("broken", "Preferred-Languages has a value that isn't a language tag", `${bad.join(", ")}. Use tags such as en, nl, fr.`, { line: langs[0].line });
    else add("info", "Preferred-Languages", tags.join(", "), { line: langs[0].line });
  }

  for (const f of parsed.fields.filter((x) => !x.known)) {
    add("info", `${f.name} isn't a standard field`, "Tools that read security.txt will ignore it. That's allowed.", { line: f.line });
  }

  // Optional extras worth knowing about.
  if (!valuesOf(parsed, "policy").length) add("info", "No Policy", "You could add a link to a page that says how you handle reports and what researchers may test. It's optional.", { tidy: true });
  if (parsed.signed && parsed.signatureComplete) add("info", "Signed", "It's signed with OpenPGP. This page doesn't check the signature; you can with gpg --verify.");
  else if (!parsed.signed) add("info", "Not signed", canonicals.length ? "Signing is optional." : "Signing is optional. If you sign it, also add a Canonical line.", { tidy: true });

  const broken = findings.some((f) => f.status === "broken");
  const work = findings.some((f) => f.status === "work" && !f.tidy);
  const tidy = findings.some((f) => f.status === "work" && f.tidy);
  let verdict, label, line;
  if (broken) { verdict = "risk"; label = "Not valid yet"; line = "The file is there, but tools that read security.txt will reject it until the problems below are fixed."; }
  else if (expired) { verdict = "risk"; label = "Out of date"; line = "The file is valid but has expired, so researchers may treat it as stale."; }
  else if (work) { verdict = "work"; label = "Works, with gaps"; line = "Researchers can reach you, but a few things should be fixed."; }
  else { verdict = "good"; label = "Set up correctly"; line = tidy ? "Researchers know how to reach you. There's a small thing or two worth tidying." : "Researchers know how to reach you, and the file follows the standard."; }

  return { domain, verdict, label, line, findings, file, parsed };
}
