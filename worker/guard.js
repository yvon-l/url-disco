// Adapted from github.com/yvon-l/vendorcheck (MIT): also returns the response headers.
// Fetches one page for vendorcheck, safely. Every address, including each
// redirect, must be https on the default port with a public host name; the
// same rules securitytxt uses. Bodies are read only for text, and capped.
import { isCheckable } from "../site/src/domain.js";

export const MAX_BYTES = 768 * 1024;
export const MAX_REDIRECTS = 3;
export const TIMEOUT_MS = 8000;
const UA = "urldisco (+https://urldisco.com)";

export function allowedUrl(raw, base) {
  let u;
  try { u = new URL(raw, base); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.port && u.port !== "443") return null;
  if (u.username || u.password) return null;
  if (!isCheckable(u.hostname)) return null;
  u.hash = "";
  return u;
}

async function readCapped(res, max) {
  if (!res.body) return { body: "", truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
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
  return { body: new TextDecoder("utf-8").decode(bytes), truncated };
}

const READABLE = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i;

// Errors are fixed words, never a message from the network stack.
export async function fetchPage(start, { fetch: doFetch, timeoutMs = TIMEOUT_MS, deadline, maxBytes = MAX_BYTES }) {
  let url = allowedUrl(start);
  if (!url) return { requested: String(start), error: "refused" };
  const requested = url.href;
  const chain = [];
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) return { requested, url: url.href, chain, error: "timeout" };
    let res;
    try {
      res = await doFetch(url.href, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/html, text/plain;q=0.9, */*;q=0.1" },
        signal: AbortSignal.timeout(Math.min(timeoutMs, left)),
      });
    } catch (e) {
      return { requested, url: url.href, chain, error: e && e.name === "TimeoutError" ? "timeout" : "unreachable" };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      const next = allowedUrl(res.headers.get("location"), url);
      try { await res.body?.cancel(); } catch { /* nothing to do */ }
      chain.push({ url: url.href, status: res.status });
      if (!next) return { requested, url: url.href, chain, error: "redirect-refused" };
      url = next;
      continue;
    }
    const contentType = res.headers.get("content-type") || "";
    // Headers as a plain object with lower-case names; repeated headers are
    // already joined with ", " by fetch, as HTTP says to.
    const headers = {};
    for (const [k, v] of res.headers) headers[k.toLowerCase()] = v;
    const out = { requested, url: url.href, chain, status: res.status, contentType, headers };
    if (res.status === 200 && READABLE.test(contentType)) Object.assign(out, await readCapped(res, maxBytes));
    else { try { await res.body?.cancel(); } catch { /* nothing to do */ } }
    return out;
  }
  return { requested, url: url.href, chain, error: "too-many-redirects" };
}
