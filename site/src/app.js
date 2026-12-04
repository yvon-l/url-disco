// Wires the page together. Facts come from /api/scan (or the chart file);
// points from score.js; sound from music.js. Anything a site sent us is put on
// the page as text, never as HTML.
import { cleanDomain } from "./domain.js";
import { score } from "./score.js";
import { HEADER_RULES } from "./headers.js";
import { BAND, ROWS, TRACKS, STYLES, play, hush, now, level, resume, loadBand, setStyle, getStyle } from "./music.js";
import { drawRecord } from "./record.js";
import { knobsFor, remixScan, fixesFor } from "./fixes.js";

const $ = (id) => document.getElementById(id);
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}

let chart = null;
let current = null; // { scan, result, song }
let chosen = [];
let copyText = "";
let angle = 0;
let raf = 0;
let live = { sections: null, active: null, step: -1, prog: 0, level: 0, song: null };

function songOf(scan, result) {
  return {
    name: scan.domain, total: result.total, verdict: result.verdict ? result.verdict.id : "empty",
    ms: scan.page.ms, aliases: scan.dns.aliases, dnssec: scan.dns.dnssec, redirect: scan.redirect.toHttps,
    dmarc: scan.email.dmarc, spfAll: scan.email.spfAll, states: result.headers.states, sectxt: scan.sectxt,
  };
}

// ---------- the record ----------
const cv = $("record");
const redraw = () => { if (current) drawRecord(cv, live.song || current.song, { angle, prog: live.prog, level: live.level }); };
new ResizeObserver(redraw).observe(cv);

// ---------- now playing ----------
const DMARC_WORDS = { reject: "refuses fakes (reject)", quarantine: "sends fakes to spam (quarantine)", none: "watches but doesn't stop fakes (none)" };
function trackLine(id, scan, result) {
  switch (id) {
    case "dns": return `${scan.dns.aliases ? `${scan.dns.aliases} alias${scan.dns.aliases > 1 ? "es" : ""} to follow, ` : ""}${scan.dns.dnssec ? "signed with DNSSEC" : "not signed (no DNSSEC)"}`;
    case "trip": return `Answered in ${scan.page.ms.toLocaleString("en-US")} ms from our server`;
    case "shake": return `Trusted https${scan.redirect.toHttps ? ", and http:// redirects to it" : ", but http:// doesn't redirect to it"}`;
    case "mail": return scan.email.dmarc ? `Email ${DMARC_WORDS[scan.email.dmarc]}` : "No DMARC, so anyone can fake its email";
    case "headers": return `${ROWS.filter((k) => result.headers.states[k] === "ok").length} of ${ROWS.length} protections, header grade ${result.headers.grade}`;
    case "home": return "The page arrives";
    case "encore": return scan.sectxtLabel ? `security.txt: ${scan.sectxtLabel}` : "No security.txt found";
    default: return "";
  }
}

function showNowPlaying(entry, note) {
  const { scan, result } = entry;
  $("songTitle").textContent = scan.domain;
  const meta = $("meta"); meta.textContent = "";
  meta.append(el("span", { class: `tag ${result.verdict.id}`, text: `${result.verdict.label} · ${result.total}/100` }));
  $("sampleNote").textContent = note;
  const list = $("tracks"); list.textContent = "";
  TRACKS.forEach((t, i) => list.append(el("li", { id: `tr-${t.id}` },
    el("span", { class: "tn", text: String(i + 1) }),
    el("span", {}, el("span", { class: "tt", text: t.t }), el("span", { class: "ts", text: trackLine(t.id, scan, result) })),
    el("span", { class: "td", id: `td-${t.id}` }))));
  buildFloor(result.headers.states);
  buildScore(result);
}

function buildScore(result) {
  const box = $("parts"); box.textContent = "";
  const labels = { headers: "Security headers", redirect: "http:// goes to https://", email: "Email can't easily be faked", dnssec: "Signed name lookups", sectxt: "security.txt" };
  const max = { headers: 50, redirect: 10, email: 20, dnssec: 10, sectxt: 10 };
  for (const k of Object.keys(max)) {
    const fill = el("div", { class: "pfill" });
    fill.style.width = `${(result.parts[k] / max[k]) * 100}%`;
    box.append(el("div", { class: "prow" }, el("span", { text: labels[k] }), el("div", { class: "ptrack" }, fill), el("span", { class: "pnum", text: `${result.parts[k]}/${max[k]}` })));
  }
}

// ---------- the dance floor ----------
let tiles = [];
function buildFloor(states) {
  const floor = $("floor"); floor.textContent = ""; tiles = [];
  for (const r of HEADER_RULES) {
    const st = states[r.key];
    const row = el("div", { class: `frow ${st}` },
      el("div", { class: "flabel" }, el("b", { text: `${r.label}${st === "missing" ? " (missing)" : st === "weak" ? " (weak)" : ""}` }), el("span", { text: BAND[r.key].inst })),
      el("div", { class: "tiles" }, Array.from({ length: 16 }, (_, s) => el("div", { class: `tile${s % 4 === 0 ? " beat" : ""}` }))));
    row.style.setProperty("--c", BAND[r.key].col);
    floor.append(row);
    tiles.push([...row.querySelectorAll(".tile")]);
  }
}
function lightFloor(states, s) {
  HEADER_RULES.forEach((r, i) => tiles[i]?.forEach((tile, j) => {
    tile.classList.toggle("now", j === s);
    tile.classList.toggle("lit", s >= 0 && j === s && states[r.key] === "ok" && BAND[r.key].steps.includes(s));
  }));
}

// ---------- remix booth ----------
function buildBooth() {
  const { scan, result } = current;
  const knobs = $("knobs"); knobs.textContent = "";
  const all = knobsFor(scan, result.headers.states);
  if (!all.length) knobs.append(el("p", { class: "lede", text: "Nothing to add. Every instrument is already on the floor." }));
  for (const k of all) {
    const on = chosen.includes(k.id);
    knobs.append(el("button", { type: "button", class: "knob", "aria-pressed": String(on), onclick: () => { chosen = on ? chosen.filter((x) => x !== k.id) : [...chosen, k.id]; buildBooth(); knobs.querySelector(`[data-k="${k.id}"]`)?.focus(); }, "data-k": k.id },
      el("span", { class: "dot" }), el("span", {}, el("span", { class: "kn", text: k.name }), el("span", { class: "kd", text: k.sub }))));
  }
  const { lines, notes } = fixesFor(scan.domain, chosen);
  const steps = notes.map(([h, t]) => `# ${h}: ${t}`);
  copyText = lines.length || steps.length ? [...lines, ...(lines.length && steps.length ? [""] : []), ...steps].join("\n") : "";
  const pre = $("fixCode");
  pre.textContent = lines.length ? lines.join("\n") : chosen.length ? "No lines to paste for these. The steps are below." : "Switch on a missing instrument to see what to add.";
  pre.classList.toggle("hint", !lines.length);
  $("copyBtn").disabled = !copyText;
  $("copyBtn").textContent = lines.length ? "Copy the lines and steps" : "Copy the steps";
  $("copyMsg").textContent = "";
  const ul = $("fixNotes"); ul.textContent = "";
  for (const [h, t] of notes) ul.append(el("li", {}, el("b", { text: `${h}: ` }), t));
  const remixed = score(remixScan(scan, chosen));
  $("remixTag").className = `tag ${remixed.verdict.id}`;
  $("remixTag").textContent = `Remix: ${remixed.verdict.label} · ${remixed.total}/100`;
}

// ---------- playing ----------
function stop() {
  cancelAnimationFrame(raf); hush();
  document.querySelectorAll(".tracks li.on").forEach((n) => n.classList.remove("on"));
  $("prog").style.width = "0";
  if (current) lightFloor(current.result.headers.states, -1);
  live = { sections: null, active: null, step: -1, prog: 0, level: 0, song: null };
  vsOn = -1;
  redraw();
  drawVs();
}

async function spin(song, states) {
  stop();
  try { await resume(); } catch { $("err").textContent = "Your browser blocked sound. Press play again."; return; }
  let sec;
  try {
    $("status").textContent = "Loading the band…";
    await loadBand((n, all) => { $("status").textContent = `Loading the band… ${n} of ${all}`; });
    $("status").textContent = "";
    sec = await play(song);
  } catch {
    $("status").textContent = "";
    $("err").textContent = "The band couldn't load. Check your connection and press play again.";
    return;
  }
  const begin = sec[0].start, end = sec[sec.length - 1].start;
  TRACKS.forEach((t, i) => { const d = $(`td-${t.id}`); if (d) d.textContent = `0:${String(Math.round(sec[i + 1].start - sec[i].start)).padStart(2, "0")}`; });
  live = { sections: sec, active: null, step: -1, prog: 0, level: 0, song };
  let last = performance.now();
  const tick = (ts) => {
    const t = now(); angle += (ts - last) / 1000 * Math.PI * 0.9; last = ts;
    live.level = live.level * 0.6 + level() * 0.4;
    let cur = null; for (const s of sec) if (t >= s.start && s.id !== "end") cur = s;
    const id = cur ? cur.id : null;
    if (id !== live.active) {
      document.querySelectorAll(".tracks li.on").forEach((n) => n.classList.remove("on"));
      if (id) $(`tr-${id}`)?.classList.add("on");
      live.active = id;
    }
    const step = cur && cur.groove ? Math.floor((t - cur.start) / cur.step) % 16 : -1;
    if (step !== live.step) { lightFloor(states, step); live.step = step; }
    live.prog = Math.max(0, Math.min(1, (t - begin) / (end - begin)));
    $("prog").style.width = `${live.prog * 100}%`;
    redraw();
    if (t < end + 0.3) raf = requestAnimationFrame(tick); else { live.level = 0; lightFloor(states, -1); redraw(); }
  };
  raf = requestAnimationFrame(tick);
}

function load(scan, note, { address = true } = {}) {
  const result = score(scan);
  current = { scan, result, song: songOf(scan, result) };
  chosen = [];
  showNowPlaying(current, note);
  buildBooth();
  showShare();
  redraw();
  // Keep the address bar pointing at this record, so copying it shares it.
  if (address) { try { history.replaceState(null, "", `?site=${encodeURIComponent(scan.domain)}${location.hash}`); } catch { /* not allowed here */ } }
}

// ---------- scanning ----------
// Where a freshly checked site would land among this week's chart.
function placing(domain, total) {
  const others = (chart?.entries || []).filter((e) => e.domain !== domain);
  if (!others.length) return "Scored with model UD-2026.1.";
  const pos = 1 + others.filter((e) => e.total > total).length;
  const of = others.length + 1;
  return pos <= 40
    ? `Next to this week's chart it would place #${pos} of ${of}, inside the Top 40.`
    : `Next to this week's chart it would place #${pos} of ${of}. The Top 40 starts at ${others[Math.min(39, others.length - 1)].total}.`;
}

const ERRORS = { "bad-domain": "That isn't a public website name. Try something like example.com.", forbidden: "That request wasn't allowed.", internal: "Something went wrong on our side. Try again in a minute." };

// Why a check gave nothing to play, in plain words.
function explain(domain, data) {
  if (!data.ok) return ERRORS[data.error] || "That site couldn't be checked.";
  if (data.dns && data.dns.found === false && !data.dns.error) return `We couldn't find ${domain}. Check the spelling, or try it with or without www.`;
  if (data.page.status === 429 || data.page.status === 503) return `${domain} asked us to slow down (it answered ${data.page.status}). Try again in a few minutes.`;
  return `${domain} didn't let us in (${data.page.error || `it answered ${data.page.status}`}). Some sites turn away visits from cloud services, so there's nothing honest to play.`;
}

// A site's facts: this week's chart if it's on it, otherwise a live check.
// Resolves to { scan, from: "chart" | "live" }; throws an Error with a
// message for the page when there's nothing honest to play.
async function getScan(domain) {
  const hit = chart?.entries.find((e) => e.domain === domain);
  if (hit) return { scan: hit.scan, from: "chart" };
  let data;
  try {
    const res = await fetch(`/api/scan?domain=${encodeURIComponent(domain)}`, { headers: { accept: "application/json" } });
    data = await res.json();
  } catch { throw new Error("Couldn't reach the checker. Check your connection and try again."); }
  if (!data.ok || !score(data).heard) throw new Error(explain(domain, data));
  return { scan: data, from: "live" };
}

function noteFor(domain, scan, from) {
  if (from === "chart") {
    const e = chart.entries.find((x) => x.domain === domain);
    // Only the Top 40 gets a position; below that we don't rank sites out loud.
    return e.rank <= 40
      ? `#${e.rank} in this week's Top 40, checked on ${scan.scannedAt.slice(0, 10)}.`
      : `On this week's list, checked on ${scan.scannedAt.slice(0, 10)}.`;
  }
  return `Checked just now. ${placing(domain, score(scan).total)}`;
}

async function press(domain, { autoplay = true, live = true } = {}) {
  stop();
  $("err").textContent = "";
  $("status").textContent = `Pressing ${domain}…`;
  $("goBtn").disabled = true;
  try {
    // Typing a name always checks it fresh; a shared link may use the chart.
    let got;
    if (live) {
      let data;
      try {
        const res = await fetch(`/api/scan?domain=${encodeURIComponent(domain)}`, { headers: { accept: "application/json" } });
        data = await res.json();
      } catch { throw new Error("Couldn't reach the checker. Check your connection and try again."); }
      if (!data.ok || !score(data).heard) throw new Error(explain(domain, data));
      got = { scan: data, from: "live" };
    } else got = await getScan(domain);
    load(got.scan, noteFor(domain, got.scan, got.from) + (autoplay ? "" : " Press play."));
    $("status").textContent = "";
    $("player").scrollIntoView({ behavior: "smooth", block: "start" });
    if (autoplay) spin(current.song, current.result.headers.states);
  } catch (e) {
    $("err").textContent = e.message;
  } finally {
    $("goBtn").disabled = false;
    if ($("err").textContent) $("status").textContent = "";
  }
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const domain = cleanDomain($("site").value);
  if (!domain) { $("err").textContent = "Enter a website name like example.com."; $("site").focus(); return; }
  press(domain);
});
$("stopBtn").addEventListener("click", stop);
$("playBtn").addEventListener("click", () => current && spin(current.song, current.result.headers.states));
$("remixBtn").addEventListener("click", () => {
  if (!current) return;
  const s = remixScan(current.scan, chosen), r = score(s);
  spin({ ...current.song, ...songOf(s, r) }, r.headers.states);
  $("player").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("copyBtn").addEventListener("click", async () => {
  if (!copyText) return;
  try { await navigator.clipboard.writeText(copyText); $("copyMsg").textContent = "Copied. Test on a copy of your site first."; }
  catch { $("copyMsg").textContent = "Copy was blocked. Select the lines and copy them by hand."; }
});

// ---------- the chart ----------
let region = "all";
let kind = "all";
const KIND = { finance: "Money", shopping: "Shopping", travel: "Travel", tech: "Tech and cloud", ai: "AI", security: "Security", privacy: "Privacy", news: "News", brand: "Big brand" };
function moveBadge(m) {
  if (!m) return el("span", { class: "mv" });
  if (m.kind === "new") return el("span", { class: "mv new", title: "New in the Top 40 this week" }, "New");
  if (m.kind === "same") return el("span", { class: "mv same", title: "Same place as last week", "aria-label": "no change" }, "=");
  const up = m.kind === "up";
  return el("span", { class: `mv ${m.kind}`, title: `${up ? "Up" : "Down"} ${m.by} from #${m.was} last week`, "aria-label": `${up ? "up" : "down"} ${m.by}` }, `${up ? "▲" : "▼"}${m.by}`);
}
function renderMoves() {
  const box = $("moves"); box.textContent = "";
  if (!chart.moves || !chart.moves.tracked) {
    box.append(el("p", { class: "np", text: "Weekly ups and downs show up here once every site has had its second weekly check." }));
    return;
  }
  const top = chart.entries.filter((e) => e.rank <= 40);
  const climber = chart.entries.filter((e) => e.move && e.move.kind === "up").sort((a, b) => b.move.by - a.move.by)[0];
  const fresh = top.filter((e) => e.move && e.move.kind === "new");
  const dropped = chart.moves.dropped || [];
  const names = (list) => list.slice(0, 3).map((e) => e.name).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");
  const card = (label, value) => el("div", { class: "movecard" }, el("span", { class: "np", text: label }), el("b", { text: value }));
  box.append(
    card("Biggest climber", climber ? `${climber.name} ▲${climber.move.by}` : "Nobody moved up"),
    card("New this week", fresh.length ? names(fresh) : "No new entries"),
    card("Dropped out", dropped.length ? names(dropped) : "Nobody"));
}
function renderChart() {
  const list = $("chart"); list.textContent = "";
  const rows = chart.entries.filter((e) => (region === "all" || e.region === region) && (kind === "all" || e.category === kind)).slice(0, 40);
  rows.forEach((e, i) => {
    const btn = el("button", { type: "button", class: "hit", onclick: () => { load(e.scan, noteFor(e.domain, e.scan, "chart")); $("player").scrollIntoView({ behavior: "smooth", block: "start" }); spin(current.song, current.result.headers.states); } },
      el("span", { class: "pos", text: String(i + 1) }),
      el("span", { class: "who" }, el("b", { text: e.name }), el("span", { text: `${e.domain} · ${e.country} · ${KIND[e.category] || ""}` })),
      moveBadge(e.move),
      el("span", { class: `tag ${e.verdict}`, text: String(e.total) }));
    list.append(el("li", {}, btn));
  });
  const when = chart.firstScannedOn === chart.scannedOn ? `on ${chart.scannedOn}` : `between ${chart.firstScannedOn} and ${chart.scannedOn}`;
  $("chartNote").textContent = chart.checked
    ? `${rows.length} hits from the ${chart.heard} of ${chart.listed} listed sites we could hear, checked ${when}. Each is checked again weekly. Sites that turned our visit away aren't ranked.`
    : "The first chart is being pressed. Check back in an hour.";
}
document.querySelectorAll("[data-region]").forEach((b) => b.addEventListener("click", () => {
  region = b.dataset.region;
  document.querySelectorAll("[data-region]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  renderChart();
}));
document.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => {
  kind = b.dataset.kind;
  document.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  renderChart();
}));

// The hero's quick picks: this week's top three, one press to hear them.
function renderPicks() {
  const box = $("picks"); box.textContent = "";
  const top = chart.entries.slice(0, 3);
  if (!top.length) return;
  box.append(el("span", { text: "Or play this week's top three:" }));
  for (const e of top) {
    box.append(el("button", { type: "button", class: "pick", text: `#${e.rank} ${e.name}`, onclick: () => {
      load(e.scan, noteFor(e.domain, e.scan, "chart"));
      $("player").scrollIntoView({ behavior: "smooth", block: "start" });
      spin(current.song, current.result.headers.states);
    } }));
  }
}

// Light up the nav link for the section on screen.
const navLinks = [...document.querySelectorAll("[data-nav]")];
const seen = new Map();
const navObserver = new IntersectionObserver((list) => {
  for (const e of list) seen.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0);
  let best = null, ratio = 0;
  for (const [id, r] of seen) if (r > ratio) { best = id; ratio = r; }
  navLinks.forEach((a) => a.setAttribute("aria-current", String(a.dataset.nav === best)));
}, { threshold: [0, 0.15, 0.3, 0.5, 0.7] });
navLinks.forEach((a) => { const sec = document.getElementById(a.dataset.nav); if (sec) navObserver.observe(sec); });
navObserver.observe($("hero")); // no link of its own: nothing is highlighted at the top


// ---------- sharing ----------
const shareUrl = (domain) => `${location.origin}${location.pathname}?site=${encodeURIComponent(domain)}`;
function showShare() {
  $("shareMsg").textContent = "";
  const d = current.scan.domain;
  const listed = chart?.sites?.some((x) => x.domain === d);
  $("badgeBox").hidden = false;
  $("badgeNote").textContent = listed
    ? "It shows this site's result from the weekly chart and updates after each weekly check."
    : "It checks this site once a day, the same way any visitor would, and shows the latest result.";
  const src = `${location.origin}/badge/${encodeURIComponent(d)}.svg`;
  $("badgeImg").src = `/badge/${encodeURIComponent(d)}.svg`;
  $("badgeImg").alt = `URL Disco badge for ${d}`;
  $("badgeCode").textContent = `<a href="${shareUrl(d)}"><img src="${src}" alt="URL Disco result for ${d}" height="22"></a>`;
  $("badgeMsg").textContent = "";
}
$("shareBtn").addEventListener("click", async () => {
  if (!current) return;
  const { scan, result } = current, url = shareUrl(scan.domain);
  const text = `${scan.domain} plays "${result.verdict.label}" on URL Disco: ${result.total}/100.`;
  if (navigator.share) {
    try { await navigator.share({ title: `${scan.domain} on URL Disco`, text, url }); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url); $("shareMsg").textContent = "Link copied. Anyone who opens it lands on this record."; }
  catch { $("shareMsg").textContent = url; }
});
$("badgeCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("badgeCode").textContent); $("badgeMsg").textContent = "Copied."; }
  catch { $("badgeMsg").textContent = "Copy was blocked. Select the code and copy it by hand."; }
});

// A 1200 by 630 picture of the record and its result, for posting anywhere.
$("saveBtn").addEventListener("click", async () => {
  if (!current) return;
  const { scan, result, song } = current;
  try { await Promise.all(["72px Shrikhand", "40px Monoton", "700 30px Syne", "600 26px 'IBM Plex Sans'"].map((f) => document.fonts.load(f))); } catch { /* use fallbacks */ }
  const holder = el("canvas", { "aria-hidden": "true" });
  holder.style.cssText = "position:fixed;left:-10000px;top:0;width:620px;height:620px";
  document.body.append(holder);
  drawRecord(holder, song, { angle: 0.4, level: 0.5 });
  const W = 1200, H = 630, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#07040e"); bg.addColorStop(1, "#160b26");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W - 80, -40, 0, W - 80, -40, 520); glow.addColorStop(0, "rgba(255,63,164,.35)"); glow.addColorStop(1, "rgba(255,63,164,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  g.fillStyle = "#ff3fa4"; g.fillRect(0, H - 6, W / 4, 6); g.fillStyle = "#ffc83d"; g.fillRect(W / 4, H - 6, W / 4, 6);
  g.fillStyle = "#3de8ff"; g.fillRect(W / 2, H - 6, W / 4, 6); g.fillStyle = "#c6f35a"; g.fillRect(W * 0.75, H - 6, W / 4, 6);
  g.drawImage(holder, -20, 5, 620, 620);
  holder.remove();
  const x = 600;
  g.textBaseline = "alphabetic";
  g.fillStyle = "#ff3fa4"; g.font = "400 40px Monoton, Syne, sans-serif"; g.fillText("URL Disco", x, 110);
  g.fillStyle = "#a9a1c9"; g.font = "600 24px 'IBM Plex Sans', sans-serif"; g.fillText("Now spinning", x, 200);
  let size = 72; g.font = `400 ${size}px Shrikhand, Syne, sans-serif`;
  while (g.measureText(scan.domain).width > W - x - 50 && size > 30) { size -= 4; g.font = `400 ${size}px Shrikhand, Syne, sans-serif`; }
  g.fillStyle = "#f6f1ff"; g.fillText(scan.domain, x, 200 + size + 10);
  const col = { full: "#c6f35a", half: "#ffc83d", empty: "#ff6b4a" }[result.verdict.id];
  const label = `${result.verdict.label} · ${result.total}/100`;
  g.font = "700 30px Syne, sans-serif"; const lw = g.measureText(label).width + 48, ly = 330;
  g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.roundRect(x, ly, lw, 58, 29); g.stroke();
  g.fillStyle = col; g.fillText(label, x + 24, ly + 40);
  const e = chart?.entries.find((y) => y.domain === scan.domain);
  const line = e ? (e.rank <= 40 ? `#${e.rank} in this week's Top 40` : "") : (chart?.entries?.length ? placing(scan.domain, result.total).replace("Next to this week's chart it would place", "Would place").replace(/\. The Top 40.*$/, ".") : "");
  g.fillStyle = "#a9a1c9"; g.font = "600 24px 'IBM Plex Sans', sans-serif"; g.fillText(line, x, 440);
  g.fillStyle = "#f6f1ff"; g.font = "600 22px 'IBM Plex Sans', sans-serif"; g.fillText(`Hear yours at ${location.host}`, x, 560);
  c.toBlob((blob) => {
    if (!blob) { $("shareMsg").textContent = "Your browser couldn't make the picture."; return; }
    const a = el("a", { href: URL.createObjectURL(blob), download: `url-disco-${scan.domain}.png` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    $("shareMsg").textContent = "Saved. Post it with the link so people can hear it.";
  }, "image/png");
});

// ---------- sound themes ----------
function renderSound() {
  const box = $("sound"); box.textContent = "";
  box.append(el("span", { class: "np", text: "Sound" }));
  for (const st of STYLES) {
    box.append(el("button", { type: "button", class: "tab", title: st.sub, "aria-pressed": String(st.id === getStyle()), onclick: () => {
      const playing = !!live.sections, side = vsOn;
      setStyle(st.id);
      try { localStorage.setItem("urldisco-sound", st.id); } catch { /* private mode */ }
      renderSound();
      if (side >= 0) vsPlay(side);
      else if (playing && current) spin(current.song, current.result.headers.states);
    } }, st.name));
  }
}
try { const saved = localStorage.getItem("urldisco-sound"); if (saved) setStyle(saved); } catch { /* private mode */ }
renderSound();

// ---------- head to head ----------
let vs = null; // [{ scan, result, song, from, cv }, ...]
let vsOn = -1; // which face-off record is playing
function drawVs(playing = -1, lvl = 0) {
  if (!vs) return;
  vs.forEach((side, i) => drawRecord(side.cv, side.song, { angle: i === playing ? angle : 0, level: i === playing ? lvl : 0, prog: 0 }));
}
function renderVs() {
  const out = $("versusOut"); out.textContent = ""; out.hidden = false;
  const [a, b] = vs;
  const diff = a.result.total - b.result.total;
  out.append(el("p", { class: "verdict-line" }, diff === 0 ? "Dead heat." : `${(diff > 0 ? a : b).scan.domain} wins by ${Math.abs(diff)}.`));
  const labels = { headers: "Security headers", redirect: "http:// to https://", email: "Email can't be faked", dnssec: "Signed lookups", sectxt: "security.txt" };
  vs.forEach((side, i) => {
    const other = vs[1 - i];
    side.cv = el("canvas", { class: "vscv", role: "img", "aria-label": `${side.scan.domain}'s record` });
    const rows = Object.keys(labels).map((k) => el("li", { class: side.result.parts[k] > other.result.parts[k] ? "win" : "" },
      el("span", { text: labels[k] }), el("b", { text: String(side.result.parts[k]) })));
    out.append(el("div", { class: `vscard${side.result.total > other.result.total ? " winner" : ""}` },
      el("div", { class: "vsfig" }, side.cv),
      el("h3", { text: side.scan.domain }),
      el("span", { class: `tag ${side.result.verdict.id}`, text: `${side.result.verdict.label} · ${side.result.total}/100` }),
      el("p", { class: "np", text: side.from === "chart" ? "From this week's chart" : "Checked just now" }),
      el("ul", { class: "vsparts" }, rows),
      el("div", { class: "mix" },
        el("button", { type: "button", class: "btn go", onclick: () => vsPlay(i) }, "Play"),
        el("button", { type: "button", class: "btn ghost", onclick: () => { load(side.scan, noteFor(side.scan.domain, side.scan, side.from)); $("player").scrollIntoView({ behavior: "smooth", block: "start" }); } }, "Open in the player"))));
  });
  requestAnimationFrame(() => drawVs());
}
async function vsPlay(i) {
  stop();
  try { await resume(); } catch { $("vsErr").textContent = "Your browser blocked sound. Press play again."; return; }
  let sec;
  try { $("vsStatus").textContent = "Loading the band…"; await loadBand(); $("vsStatus").textContent = ""; sec = await play(vs[i].song); }
  catch { $("vsStatus").textContent = ""; $("vsErr").textContent = "The band couldn't load. Press play again."; return; }
  const end = sec[sec.length - 1].start;
  let last = performance.now(), lvl = 0;
  live.sections = sec; vsOn = i; // lets Stop and the sound switch know what's playing
  const tick = (ts) => {
    angle += (ts - last) / 1000 * Math.PI * 0.9; last = ts;
    lvl = lvl * 0.6 + level() * 0.4;
    drawVs(i, lvl);
    if (now() < end + 0.3) raf = requestAnimationFrame(tick); else drawVs();
  };
  raf = requestAnimationFrame(tick);
}
$("vsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("vsErr").textContent = "";
  const a = cleanDomain($("vsA").value), b = cleanDomain($("vsB").value);
  if (!a || !b) { $("vsErr").textContent = "Enter two website names, like one.com and two.com."; return; }
  if (a === b) { $("vsErr").textContent = "Pick two different sites."; return; }
  stop();
  $("vsBtn").disabled = true; $("vsStatus").textContent = `Pressing ${a} and ${b}…`;
  try {
    const got = await Promise.allSettled([getScan(a), getScan(b)]);
    const bad = got.find((g) => g.status === "rejected");
    if (bad) { $("vsErr").textContent = bad.reason.message; return; }
    vs = got.map((g) => { const result = score(g.value.scan); return { ...g.value, result, song: songOf(g.value.scan, result) }; });
    renderVs();
  } finally { $("vsBtn").disabled = false; $("vsStatus").textContent = ""; }
});
new ResizeObserver(() => drawVs()).observe($("versusOut"));

async function start() {
  try {
    const res = await fetch("/api/chart");
    chart = await res.json();
    renderChart();
    renderMoves();
    renderPicks();
  } catch {
    chart = null;
    $("chartNote").textContent = "The chart couldn't load. You can still check any site above.";
  }
  // A shared link (?site=example.com) opens on that site's record.
  let shared = null;
  try { shared = cleanDomain(new URLSearchParams(location.search).get("site") || ""); } catch { /* ignore */ }
  if (shared) { $("site").value = shared; press(shared, { autoplay: false, live: false }); return; }
  const top = chart?.entries[0];
  if (top) load(top.scan, `Number one on the chart, checked on ${top.scan.scannedAt.slice(0, 10)}. Press play.`, { address: false });
  else $("songTitle").textContent = "Type a site above";
}
start();
