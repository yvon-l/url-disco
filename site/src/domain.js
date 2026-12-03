// Copied from github.com/yvon-l/securitytxt (MIT). Keep the two in step.
// Which names may be checked. Shared by the page (to tidy what was typed) and
// the fetch function (which refuses anything else), so the two never disagree.

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
// Names that are never on the public internet.
const PRIVATE_SUFFIXES = ["localhost", "local", "localdomain", "internal", "intranet", "lan", "home", "corp", "svc", "home.arpa", "arpa", "test", "example", "invalid", "onion"];

// Services that answer any name with the address written inside it
// (10.0.0.1.nip.io resolves to 10.0.0.1), so they're a way to point at a
// private network.
const WILDCARD_DNS = ["nip.io", "sslip.io", "xip.io", "localtest.me", "lvh.me", "traefik.me", "localhost.direct", "vcap.me", "lacolhost.com"];
// An IPv4 address written into a name, with dots or dashes (10.0.0.1, 10-0-0-1).
const EMBEDDED_IP = /(^|[.-])(25[0-5]|2[0-4]\d|1?\d?\d)([.-])(25[0-5]|2[0-4]\d|1?\d?\d)\3(25[0-5]|2[0-4]\d|1?\d?\d)\3(25[0-5]|2[0-4]\d|1?\d?\d)([.-]|$)/;

// Turn what someone typed or pasted ("https://Example.com/path", "example.com.")
// into a bare lower-case host name, or null if it isn't one we can check.
export function cleanDomain(input) {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  if (!s || s.length > 300) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0];
  if (s.includes("@")) return null;
  if (s.includes(":")) return null; // a port, or an IPv6 address
  s = s.replace(/\.$/, "");
  // A name with accents (bücher.de) is looked up in DNS as punycode (xn--bcher-kva.de).
  if (/[^\x00-\x7f]/.test(s)) {
    if (/[\s\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(s)) return null;
    try { s = new URL(`https://${s}/`).hostname; } catch { return null; }
  }
  return isCheckable(s) ? s : null;
}

// A public DNS name: at least two labels, letters/digits/hyphens (punycode
// allowed), no IP address, nothing that only exists on a private network.
export function isCheckable(host) {
  if (typeof host !== "string" || host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => LABEL.test(l))) return false;
  const tld = labels[labels.length - 1];
  if (/^[0-9]+$/.test(tld)) return false; // an IPv4 address, or something like it
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld)) return false;
  for (const suffix of [...PRIVATE_SUFFIXES, ...WILDCARD_DNS]) {
    if (host === suffix || host.endsWith("." + suffix)) return false;
  }
  if (EMBEDDED_IP.test(host)) return false;
  return true;
}
