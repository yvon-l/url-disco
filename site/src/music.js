// Turns a site's facts into a disco record with the Web Audio API. Nothing here
// changes a score: it only plays what score.js and the scan already decided.
import { HEADER_RULES } from "./headers.js";

// Which instrument each security header brings. Every sound is the recorded
// band (stems made with ElevenLabs Music); nothing is synthesized on top, so
// nothing can clash with its chords. The drum stem is split into kick, snare
// and hats with filters. Steps are only for lighting the floor.
export const BAND = {
  hsts: { inst: "Four-on-the-floor kick", short: "Kick", col: "#ff3fa4", steps: [0, 4, 8, 12] },
  csp: { inst: "Snare and claps", short: "Claps", col: "#ffc83d", steps: [4, 12] },
  nosniff: { inst: "Open hi-hats", short: "Hi-hats", col: "#3de8ff", steps: [2, 6, 10, 14] },
  frame: { inst: "Chugging guitar", short: "Guitar", col: "#c6f35a", steps: [0, 2, 4, 6, 8, 10, 12, 14] },
  referrer: { inst: "Bright piano", short: "Piano", col: "#b47bff", steps: [0, 3, 6, 10] },
  permissions: { inst: "String section", short: "Strings", col: "#ff8a3d", steps: [0, 6, 12] },
};
export const ROWS = HEADER_RULES.map((r) => r.key);

export const TRACKS = [
  { id: "dns", t: "Who are you?" },
  { id: "trip", t: "Long distance" },
  { id: "shake", t: "Secret handshake" },
  { id: "mail", t: "Impersonators" },
  { id: "headers", t: "House rules" },
  { id: "home", t: "Coming home" },
  { id: "encore", t: "Leave a note for the band" },
];

export function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export const BPM = 120;

// The band: looped stems whose seconds loopStart to loopEnd are a seamless 16 bars.
// audio/<style>/band.json maps each layer to a stem file (and filter), with its level.
let ac, master, bus, tone, delay, fb, wet, analyser, levelBuf;
let band = null;
let buffers = null;
let sources = [];

// Sound themes: each is a folder in audio/ with its own band.json and stems.
export const STYLES = [
  { id: "express", name: "Express", sub: "Strings and a galloping beat, ELO style" },
  { id: "strings", name: "Strings", sub: "Lush orchestral disco" },
  { id: "synth", name: "Synth", sub: "Sequenced synths, Munich style" },
];
let style = STYLES[0].id;
export const getStyle = () => style;
export function setStyle(id) {
  if (!STYLES.some((s) => s.id === id) || id === style) return;
  style = id; band = null; buffers = null;
}

export function audio() {
  if (ac) return ac;
  ac = new AudioContext();
  const comp = ac.createDynamicsCompressor();
  master = ac.createGain(); analyser = ac.createAnalyser(); analyser.fftSize = 512; levelBuf = new Uint8Array(analyser.fftSize);
  bus = ac.createGain(); tone = ac.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 20000;
  delay = ac.createDelay(2); fb = ac.createGain(); wet = ac.createGain(); wet.gain.value = 0;
  bus.connect(tone); tone.connect(master);
  bus.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(master);
  master.connect(comp); comp.connect(analyser); analyser.connect(ac.destination);
  return ac;
}

export function level() {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(levelBuf);
  let sum = 0; for (const v of levelBuf) sum += ((v - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / levelBuf.length) * 4);
}

export function hush() {
  if (!ac) return;
  stopSources(ac.currentTime + 0.1);
  master.gain.cancelScheduledValues(ac.currentTime);
  master.gain.setTargetAtTime(0, ac.currentTime, 0.05);
}

export async function loadBand(onProgress) {
  if (buffers) return buffers;
  audio();
  const want = style;
  if (!band) {
    const res = await fetch(`audio/${want}/band.json`);
    if (!res.ok) throw new Error("band");
    band = await res.json();
  }
  const names = [...new Set(Object.values(band.layers).map((l) => l.file))];
  const out = {};
  let done = 0;
  await Promise.all(names.map(async (name) => {
    const res = await fetch(`audio/${want}/${name}`);
    if (!res.ok) throw new Error("audio");
    out[name] = await ac.decodeAudioData(await res.arrayBuffer());
    done++; if (onProgress) onProgress(done, names.length);
  }));
  if (want !== style) { band = null; return loadBand(onProgress); } // switched while loading
  buffers = out;
  return buffers;
}

function stopSources(at = 0) {
  for (const s of sources) { try { s.stop(at); } catch { /* already stopped */ } }
  sources = [];
}

// One looping layer from band.json: a stem file, optionally filtered to one
// part of it, starting in sync with the others and silent until its gain opens.
// A layer the style doesn't have is silent.
function layer(name, t0) {
  const g = ac.createGain(); g.gain.value = 0; g.connect(bus);
  const spec = band.layers[name];
  const buffer = spec && buffers[spec.file];
  if (!buffer) return { src: null, g, level: 0 };
  const src = ac.createBufferSource();
  src.buffer = buffer; src.loop = true; src.loopStart = band.loopStart; src.loopEnd = band.loopEnd;
  let node = src;
  for (const [type, freq] of spec.filter || []) { const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 0.7; node.connect(f); node = f; }
  node.connect(g);
  src.start(t0, band.loopStart);
  sources.push(src);
  return { src, g, level: spec.level ?? 1 };
}
const open = (l, t, scale = 1) => { l.g.gain.setTargetAtTime(l.level * scale, t, 0.02); };
const shut = (l, t, slow = 0.03) => { l.g.gain.setTargetAtTime(0, t, slow); };
const detune = (l, t, cents) => { if (l.src) l.src.detune.setValueAtTime(cents, t); };

// song: { name, verdict: "full"|"half"|"empty", ms, aliases, dnssec, redirect, dmarc, spfAll, states: {key: ok|weak|missing}, sectxt }
// Returns the sections with their start times, for drawing.
export async function play(song) {
  audio();
  await loadBand();
  stopSources();
  const now0 = ac.currentTime;
  master.gain.cancelScheduledValues(now0); master.gain.setValueAtTime(0.85, now0);
  tone.frequency.cancelScheduledValues(now0); tone.frequency.setValueAtTime(20000, now0);
  const b = 60 / BPM, bar = 4 * b, step = b / 4;
  const on = (k) => song.states[k] === "ok";
  const t0 = now0 + 0.25;
  const L = Object.fromEntries(["kick", "snare", "hats", "bass", "lead", "keys", "strings", "vocals"].map((n) => [n, layer(n, t0)]));
  // Only the instruments the headers earned.
  const groove = (t) => {
    open(L.bass, t);
    for (const [key, l] of [["hsts", L.kick], ["csp", L.snare], ["nosniff", L.hats], ["frame", L.lead], ["referrer", L.keys], ["permissions", L.strings]]) {
      if (on(key)) open(l, t); else shut(l, t);
    }
  };
  // Strong email rules keep the singers in tune; weak ones pull them flat.
  const cents = song.dmarc === "reject" ? 0 : song.dmarc === "quarantine" ? -30 : song.dmarc === "none" ? -60 : -100;
  const sec = [];
  let t = t0;

  // 1. Who are you? Bass alone through a filter that opens up. Signed lookups bring the strings in.
  sec.push({ id: "dns", start: t });
  tone.frequency.setValueAtTime(500, t); tone.frequency.exponentialRampToValueAtTime(20000, t + 2 * bar);
  open(L.bass, t);
  if (song.dnssec) open(L.strings, t + bar, 0.8);
  t += 2 * bar;

  // 2. Long distance: the echo grows with how long the site took to answer.
  sec.push({ id: "trip", start: t });
  const echo = Math.min(0.8, 0.1 + (song.ms || 0) / 1500);
  delay.delayTime.setValueAtTime(b * 0.75, t);
  fb.gain.setValueAtTime(0.25 + echo * 0.4, t); wet.gain.setValueAtTime(echo * 0.6, t); wet.gain.setValueAtTime(0.08, t + bar);
  open(L.hats, t, 0.7);
  t += bar;

  // 3. Secret handshake: kick and piano. Leaving http:// open pulls the piano out of tune.
  sec.push({ id: "shake", start: t });
  shut(L.strings, t); shut(L.hats, t);
  if (on("hsts")) open(L.kick, t);
  detune(L.keys, t, song.redirect ? 0 : -45); open(L.keys, t);
  t += 2 * bar;
  detune(L.keys, t, 0);

  // 4. Impersonators: the backing singers come in, in tune or not.
  sec.push({ id: "mail", start: t });
  shut(L.keys, t);
  detune(L.vocals, t, cents); open(L.vocals, t);
  t += 2 * bar;
  shut(L.vocals, t);

  // 5. House rules: the groove, with only the instruments the headers earned.
  sec.push({ id: "headers", start: t, groove: true, step });
  groove(t);
  t += 4 * bar;

  // 6. Coming home: the chorus, singers back in.
  sec.push({ id: "home", start: t, groove: true, step });
  groove(t); open(L.vocals, t);
  t += 8 * bar;

  // The ending: a full floor rings out; an empty one sinks under a closing filter.
  if (song.verdict === "empty") { tone.frequency.setValueAtTime(20000, t - 2 * bar); tone.frequency.exponentialRampToValueAtTime(250, t); }
  Object.values(L).forEach((l) => shut(l, t, song.verdict === "full" ? 0.6 : 0.25));

  // 7. Encore: a working security.txt gets the singers back for one last bar.
  t += bar;
  sec.push({ id: "encore", start: t });
  tone.frequency.setValueAtTime(20000, t);
  if (song.sectxt === "good" || song.sectxt === "work") { detune(L.vocals, t, 0); open(L.vocals, t); open(L.strings, t, 0.8); shut(L.vocals, t + 2 * bar, 0.5); shut(L.strings, t + 2 * bar, 0.5); }
  t += 3 * bar;
  stopSources(t);
  sec.push({ id: "end", start: t });
  return sec;
}

export const now = () => (ac ? ac.currentTime : 0);
export async function resume() { audio(); await ac.resume(); }
