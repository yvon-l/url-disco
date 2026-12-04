// Wires the page together. Facts come from /api/scan (or the chart file);
// points from score.js; sound from music.js. Anything a site sent us is put on
// the page as text, never as HTML.
import { cleanDomain } from "./domain.js";
import { score } from "./score.js";
import { HEADER_RULES } from "./headers.js";
import { BAND, ROWS, TRACKS, play, hush, now, level, resume, loadBand } from "./music.js";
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
  redraw();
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

function load(scan, note) {
  const result = score(scan);
  current = { scan, result, song: songOf(scan, result) };
  chosen = [];
  showNowPlaying(current, note);
  buildBooth();
  redraw();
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
async function press(domain) {
  stop();
  $("err").textContent = "";
  $("status").textContent = `Pressing ${domain}…`;
  $("goBtn").disabled = true;
  try {
    const res = await fetch(`/api/scan?domain=${encodeURIComponent(domain)}`, { headers: { accept: "application/json" } });
    const data = await res.json();
    if (!data.ok) { $("err").textContent = ERRORS[data.error] || "That site couldn't be checked."; return; }
    if (!score(data).heard) {
      $("err").textContent = data.dns && data.dns.found === false && !data.dns.error
        ? `We couldn't find ${domain}. Check the spelling, or try it with or without www.`
        : data.page.status === 429 || data.page.status === 503
        ? `${domain} asked us to slow down (it answered ${data.page.status}). Try again in a few minutes.`
        : `${domain} didn't let us in (${data.page.error || `it answered ${data.page.status}`}). Some sites turn away visits from cloud services, so there's nothing honest to play.`;
      return;
    }
    load(data, `Checked just now. ${placing(domain, score(data).total)}`);
    $("status").textContent = "";
    $("player").scrollIntoView({ behavior: "smooth", block: "start" });
    spin(current.song, current.result.headers.states);
  } catch {
    $("err").textContent = "Couldn't reach the checker. Check your connection and try again.";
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
const KIND = { finance: "Money", shopping: "Shopping", travel: "Travel", tech: "Tech and cloud", ai: "AI", security: "Security", privacy: "Privacy", brand: "Big brand" };
function renderChart() {
  const list = $("chart"); list.textContent = "";
  const rows = chart.entries.filter((e) => (region === "all" || e.region === region) && (kind === "all" || e.category === kind)).slice(0, 40);
  rows.forEach((e, i) => {
    const btn = el("button", { type: "button", class: "hit", onclick: () => { load(e.scan, `From the chart, checked on ${e.scan.scannedAt.slice(0, 10)}. Type the name above to check it again live.`); $("player").scrollIntoView({ behavior: "smooth", block: "start" }); spin(current.song, current.result.headers.states); } },
      el("span", { class: "pos", text: String(i + 1) }),
      el("span", { class: "who" }, el("b", { text: e.name }), el("span", { text: `${e.domain} · ${e.country} · ${KIND[e.category] || ""}` })),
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
      load(e.scan, `From the chart, checked on ${e.scan.scannedAt.slice(0, 10)}. Type the name above to check it again live.`);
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

async function start() {
  try {
    const res = await fetch("/api/chart");
    chart = await res.json();
    renderChart();
    renderPicks();
    const top = chart.entries[0];
    if (top) load(top.scan, `Number one on the chart, checked on ${top.scan.scannedAt.slice(0, 10)}. Press play.`);
    else $("songTitle").textContent = "Type a site above";
  } catch {
    $("chartNote").textContent = "The chart couldn't load. You can still check any site above.";
    $("songTitle").textContent = "Type a site above";
  }
}
start();
