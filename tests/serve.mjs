// Local preview: serves site/ with the _headers rules and answers /api/scan.
//   node tests/serve.mjs [port]      CHART=/path/chart.json to answer /api/chart
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handleScan } from "../worker/index.js";

const root = new URL("../site/", import.meta.url).pathname;
const port = Number(process.argv[2] || 8791);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain" };
const headers = Object.fromEntries((await readFile(join(root, "_headers"), "utf8")).split("\n").slice(1).filter((l) => l.trim()).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/api/chart" && process.env.CHART) { res.writeHead(200, { "content-type": "application/json" }); res.end(await readFile(process.env.CHART)); return; }
  const badge = url.pathname.match(/^\/badge\/([^/]+)\.svg$/);
  if (badge && process.env.CHART) {
    const { badgeResponse } = await import("../worker/badge.js");
    const r = badgeResponse(JSON.parse(await readFile(process.env.CHART, "utf8")), decodeURIComponent(badge[1]));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text()); return;
  }
  if (url.pathname === "/api/scan") {
    const r = await handleScan(new Request(url, { headers: req.headers }), { cache: null });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text()); return;
  }
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  if (p.endsWith("/")) p += "index.html";
  try {
    const file = p === "/data/chart.json" && process.env.CHART ? process.env.CHART : join(root, p);
    const body = await readFile(file);
    res.writeHead(200, { ...headers, "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(body);
  } catch { res.writeHead(404, headers); res.end("not found"); }
}).listen(port, () => console.log(`http://localhost:${port}`));
