// Copied from github.com/yvon-l/securitytxt (MIT). Keep the two in step.
// Reads a security.txt file into its fields, as RFC 9116 describes it.
// It only reads; check.js decides what's right or wrong.

// RFC 9116 fields, plus CSAF (registered with IANA by OASIS).
export const KNOWN = {
  acknowledgments: "Acknowledgments",
  canonical: "Canonical",
  contact: "Contact",
  csaf: "CSAF",
  encryption: "Encryption",
  expires: "Expires",
  hiring: "Hiring",
  policy: "Policy",
  "preferred-languages": "Preferred-Languages",
};

// A field name is printable ASCII except the colon (RFC 5322, field-name).
const FIELD = /^([!-9;-~]+):[ \t]*(.*?)[ \t]*$/;
const BEGIN_SIGNED = "-----BEGIN PGP SIGNED MESSAGE-----";
const BEGIN_SIG = "-----BEGIN PGP SIGNATURE-----";
const END_SIG = "-----END PGP SIGNATURE-----";

export function parse(text) {
  const out = { signed: false, signatureComplete: false, fields: [], problems: [], bom: false, empty: false };
  if (typeof text !== "string") text = "";
  if (text.charCodeAt(0) === 0xfeff) { out.bom = true; text = text.slice(1); }
  const lines = text.split(/\r\n|\n|\r/);
  if (!text.trim()) { out.empty = true; return out; }

  let start = 0;
  let end = lines.length;
  let dashEscaped = false;
  const first = lines.findIndex((l) => l.trim() !== "");
  if (lines[first].trim() === BEGIN_SIGNED) {
    out.signed = true;
    dashEscaped = true;
    // Armor headers ("Hash: SHA256") run up to the first empty line.
    let i = first + 1;
    while (i < lines.length && lines[i].trim() !== "") i++;
    start = i + 1;
    const sig = lines.indexOf(BEGIN_SIG, start);
    if (sig === -1) {
      out.problems.push({ line: first + 1, kind: "signature-incomplete" });
    } else {
      end = sig;
      out.signatureComplete = lines.slice(sig + 1).some((l) => l.trim() === END_SIG);
      if (!out.signatureComplete) out.problems.push({ line: sig + 1, kind: "signature-incomplete" });
    }
  }

  for (let i = start; i < end; i++) {
    let line = lines[i];
    if (dashEscaped && line.startsWith("- ")) line = line.slice(2);
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const m = FIELD.exec(line);
    if (!m) {
      out.problems.push({ line: i + 1, kind: "not-a-field", text: line.slice(0, 120) });
      continue;
    }
    const key = m[1].toLowerCase();
    out.fields.push({ key, name: KNOWN[key] || m[1], value: m[2], line: i + 1, known: key in KNOWN });
  }
  return out;
}

export function valuesOf(parsed, key) {
  return parsed.fields.filter((f) => f.key === key);
}
