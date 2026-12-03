// Copied from github.com/yvon-l/securitytxt (MIT). Keep the two in step.
// Fetches a domain's security.txt for the page, which can't read another site's
// files itself (browsers block that unless the site allows it).
//
// It can only ever fetch two paths, /.well-known/security.txt and the legacy
// /security.txt, over https, on a public host name, so it can't be used as a
// general proxy. Redirects are followed by hand, at most MAX_REDIRECTS, and each
// one is checked the same way. At most MAX_BYTES of a file are read. Nothing is
// stored or logged.
import { isCheckable } from "../site/src/domain.js";

export const PATHS = ["/.well-known/security.txt", "/security.txt"];
export const MAX_BYTES = 32 * 1024;
export const MAX_REDIRECTS = 3;
export const TIMEOUT_MS = 8000;
// However many redirects, one path never takes longer than this in all.
export const TOTAL_MS = 15000;
const UA = "urldisco (+https://urldisco.com)";

// A redirect target we're willing to follow: https, the default port, a public name.
export function allowedUrl(raw, base) {
  let u;
  try { u = new URL(raw, base); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.port && u.port !== "443") return null;
  if (u.username || u.password) return null;
  if (!isCheckable(u.hostname)) return null;
  return u;
}

async function readCapped(res) {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > MAX_BYTES) {
      chunks.push(value.subarray(0, MAX_BYTES - size));
      size = MAX_BYTES;
      truncated = true;
      try { await reader.cancel(); } catch { /* nothing to do */ }
      break;
    }
    chunks.push(value);
    size += value.length;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  let text;
  let utf8 = true;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { utf8 = false; text = new TextDecoder("utf-8").decode(bytes); }
  return { text, truncated, utf8 };
}

// Fetch one path, following redirects. Errors are fixed words, never a message
// from the network stack.
async function fetchOne(start, doFetch, timeoutMs, totalMs) {
  const chain = [];
  let url = start;
  const deadline = Date.now() + totalMs;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) return { url: url.href, chain, error: "timeout" };
    let res;
    try {
      res = await doFetch(url.href, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/plain, */*;q=0.1" },
        signal: AbortSignal.timeout(Math.min(timeoutMs, left)),
      });
    } catch (e) {
      return { url: url.href, chain, error: e && e.name === "TimeoutError" ? "timeout" : "unreachable" };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      const next = allowedUrl(res.headers.get("location"), url);
      try { await res.body?.cancel(); } catch { /* nothing to do */ }
      chain.push({ url: url.href, status: res.status });
      if (!next) return { url: url.href, chain, error: "redirect-refused" };
      url = next;
      continue;
    }
    const out = {
      url: url.href,
      chain,
      status: res.status,
      contentType: res.headers.get("content-type") || "",
    };
    if (res.status === 200) Object.assign(out, await readCapped(res));
    else { try { await res.body?.cancel(); } catch { /* nothing to do */ } }
    return out;
  }
  return { url: url.href, chain, error: "too-many-redirects" };
}

export async function fetchSecurityTxt(domain, { fetch: doFetch = fetch, timeoutMs = TIMEOUT_MS, totalMs = TOTAL_MS } = {}) {
  if (!isCheckable(domain)) return { ok: false, error: "bad-domain" };
  const attempts = await Promise.all(PATHS.map((p) => fetchOne(new URL(`https://${domain}${p}`), doFetch, timeoutMs, totalMs)));
  return { ok: true, domain, attempts };
}
