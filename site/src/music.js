// Turns a site's facts into a disco record with the Web Audio API. Nothing here
// changes a score: it only plays what score.js and the scan already decided.
import { HEADER_RULES } from "./headers.js";

// Which instrument each security header brings. The drums, bass,
// synths and piano are real recorded stems (made with ElevenLabs Music); the drum stem is split
// into kick, snare and hats with filters. Steps are only for lighting the floor.
export const BAND = {
  hsts: { inst: "Four-on-the-floor kick", short: "Kick", col: "#ff3fa4", steps: [0, 4, 8, 12] },
  csp: { inst: "Snare and claps", short: "Claps", col: "#ffc83d", steps: [4, 12] },
  nosniff: { inst: "Open hi-hats", short: "Hi-hats", col: "#3de8ff", steps: [2, 6, 10, 14] },
  frame: { inst: "Synth arpeggios", short: "Synths", col: "#c6f35a", steps: [0, 2, 4, 6, 8, 10, 12, 14] },
  referrer: { inst: "Electric piano", short: "Keys", col: "#b47bff", steps: [0, 3, 6, 10] },
  permissions: { inst: "String stabs", short: "Strings", col: "#ff8a3d", steps: [0, 6, 12] },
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

const SCALES = { full: [0, 2, 4, 5, 7, 9, 11], half: [0, 2, 3, 5, 7, 9, 10], empty: [0, 1, 3, 5, 6, 8, 10] };
const CHORDS = [[0, 2, 4, 6], [5, 7, 9, 11], [1, 3, 5, 7], [4, 6, 8, 10]];

export function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export const BPM = 120;

let ac, master, delay, fb, wet, analyser, levelBuf;

export function audio() {
  if (ac) return ac;
  ac = new AudioContext();
  const comp = ac.createDynamicsCompressor();
  master = ac.createGain(); analyser = ac.createAnalyser(); analyser.fftSize = 512; levelBuf = new Uint8Array(analyser.fftSize);
  delay = ac.createDelay(2); fb = ac.createGain(); wet = ac.createGain();
  master.connect(comp); comp.connect(analyser); analyser.connect(ac.destination);
  delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(comp);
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

function voice(t, f, dur, { type = "sawtooth", vol = 0.1, cut = 2400, attack = 0.01, send = 0.2, detune = 0, sweep = 0 } = {}) {
  const g = ac.createGain(), lp = ac.createBiquadFilter();
  lp.type = "lowpass"; lp.frequency.setValueAtTime(cut, t); if (sweep) lp.frequency.linearRampToValueAtTime(cut + sweep, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.setValueAtTime(vol, t + Math.max(attack, dur * 0.6)); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  (detune ? [-detune, detune] : [0]).forEach((dt) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = dt; o.connect(lp); o.start(t); o.stop(t + dur + 0.05); });
  lp.connect(g); g.connect(master);
  if (send) { const s = ac.createGain(); s.gain.value = send; g.connect(s); s.connect(delay); }
}
const strings = (t, f, dur, vol = 0.05, detune = 12) => voice(t, f, dur, { vol, cut: 2600, attack: Math.min(0.25, dur / 3), detune, send: 0.35 });
const brass = (t, f, dur, vol = 0.08) => voice(t, f, dur, { vol, cut: 900, sweep: 1800, attack: 0.02, send: 0.2 });
const sparkle = (t, f) => voice(t, f, 0.25, { type: "sine", vol: 0.05, cut: 9000, send: 0.5 });
// The recorded stems: 34 s files whose seconds 2 to 34 are a seamless 16-bar loop.
const STEMS = ["drums", "bass", "synth", "piano", "vocals"];
const LOOP_START = 2, LOOP_END = 33.9975; // 16 bars measured at 31.9975 s
const LEVEL = { kick: 0.9, snare: 0.9, hats: 0.9, bass: 1.0, synth: 1.0, piano: 3.0, vocals: 0.9 };
let buffers = null;
let sources = [];

export async function loadBand(onProgress) {
  if (buffers) return buffers;
  audio();
  const out = {};
  let done = 0;
  await Promise.all(STEMS.map(async (name) => {
    const res = await fetch(`audio/${name}.mp3`);
    if (!res.ok) throw new Error("audio");
    out[name] = await ac.decodeAudioData(await res.arrayBuffer());
    done++; if (onProgress) onProgress(done, STEMS.length);
  }));
  buffers = out;
  return buffers;
}

function stopSources(at = 0) {
  for (const s of sources) { try { s.stop(at); } catch { /* already stopped */ } }
  sources = [];
}

// One looping layer that starts in sync with the others and stays silent
// until its gain opens.
function layer(buffer, t0, filter) {
  const src = ac.createBufferSource();
  src.buffer = buffer; src.loop = true; src.loopStart = LOOP_START; src.loopEnd = LOOP_END;
  const g = ac.createGain(); g.gain.value = 0;
  let node = src;
  for (const [type, freq] of filter || []) { const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 0.7; node.connect(f); node = f; }
  node.connect(g); g.connect(master);
  src.start(t0, LOOP_START);
  sources.push(src);
  return { src, g };
}
const open = (l, t, v) => { l.g.gain.setTargetAtTime(v, t, 0.015); };
const shut = (l, t) => { l.g.gain.setTargetAtTime(0, t, 0.03); };

// song: { name, verdict: "full"|"half"|"empty", ms, aliases, dnssec, redirect, dmarc, spfAll, states: {key: ok|weak|missing}, sectxt }
// Returns the sections with their start times, for drawing.
export async function play(song) {
  audio();
  await loadBand();
  stopSources();
  master.gain.cancelScheduledValues(ac.currentTime); master.gain.setValueAtTime(0.8, ac.currentTime);
  const scale = SCALES[song.verdict] || SCALES.empty, root = 57; // the recording is in A minor
  const deg = (d, oct = 0) => root + 12 * (oct + Math.floor(d / 7)) + scale[((d % 7) + 7) % 7];
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const b = 60 / BPM, bar = 4 * b, step = b / 4;
  const on = (k) => song.states[k] === "ok";
  const t0 = ac.currentTime + 0.25;
  const L = {
    kick: layer(buffers.drums, t0, [["lowpass", 160]]),
    snare: layer(buffers.drums, t0, [["highpass", 160], ["lowpass", 3500]]),
    hats: layer(buffers.drums, t0, [["highpass", 3500]]),
    bass: layer(buffers.bass, t0),
    synth: layer(buffers.synth, t0),
    piano: layer(buffers.piano, t0),
    vocals: layer(buffers.vocals, t0),
  };
  // Header-gated layers for the groove.
  const groove = (t) => {
    open(L.bass, t, LEVEL.bass);
    if (on("hsts")) open(L.kick, t, LEVEL.kick); else shut(L.kick, t);
    if (on("csp")) open(L.snare, t, LEVEL.snare); else shut(L.snare, t);
    if (on("nosniff")) open(L.hats, t, LEVEL.hats); else shut(L.hats, t);
    if (on("frame")) open(L.synth, t, LEVEL.synth); else shut(L.synth, t);
    if (on("referrer")) open(L.piano, t, LEVEL.piano); else shut(L.piano, t);
  };
  const stabs = (t, bars, chord) => {
    if (!on("permissions")) return;
    for (let i = 0; i < bars; i++) [0, 1.5, 3].forEach((beat) => chord.forEach((d) => voice(t + i * bar + beat * b, hz(deg(d, 1)), 0.18, { vol: 0.05, cut: 3200, detune: 8, send: 0.15 })));
  };
  // Impersonators: strong email rules keep the singers in tune.
  const cents = song.dmarc === "reject" ? 0 : song.dmarc === "quarantine" ? 25 : song.dmarc === "none" ? 50 : 90;
  const sec = [];
  let t = t0;

  // 1. The name lookup: bass alone, a string sweep, sparkles if the lookups are signed.
  sec.push({ id: "dns", start: t });
  open(L.bass, t, LEVEL.bass);
  const hops = 2 + Math.min(3, song.aliases || 0);
  for (let i = 0; i < hops; i++) strings(t + i * b, hz(deg(i * 2, 1)), b * 2, 0.06);
  if (song.dnssec) [7, 9, 11, 14].forEach((d, i) => sparkle(t + bar + i * b / 2, hz(deg(d, 1))));
  t += 2 * bar;

  // 2. The trip: echo grows with how long the site took to answer.
  sec.push({ id: "trip", start: t });
  const echo = Math.min(0.9, 0.15 + (song.ms || 0) / 1200);
  delay.delayTime.setValueAtTime(song.ms > 600 ? b * 0.75 : b * 0.5, t);
  fb.gain.setValueAtTime(0.2 + echo * 0.45, t); wet.gain.setValueAtTime(0.2 + echo * 0.5, t);
  [0, 2, 4].forEach((d) => strings(t, hz(deg(d)), bar, 0.05));
  t += bar;

  // 3. The handshake: brass call and answer over the kick. Leaving http:// open sours the answer.
  sec.push({ id: "shake", start: t });
  if (on("hsts")) open(L.kick, t, LEVEL.kick);
  [0, 2, 4].forEach((d, i) => brass(t + i * b / 2, hz(deg(d, 1)), b * 0.45));
  [4, 3, song.redirect ? 2 : 1].forEach((d, i) => brass(t + bar + i * b / 2, hz(deg(d)) * (song.redirect ? 1 : 1.06), b * 0.45, 0.07));
  t += 2 * bar;

  // 4. Impersonators: the backing singers come in.
  sec.push({ id: "mail", start: t });
  L.vocals.src.detune.setValueAtTime(cents, t);
  open(L.vocals, t, LEVEL.vocals);
  if (song.spfAll === "-all") strings(t + bar + 2 * b, hz(deg(0, 1)), bar, 0.05);
  t += 2 * bar;
  shut(L.vocals, t);

  // 5. The protections: the groove with only the instruments the headers earned.
  sec.push({ id: "headers", start: t, groove: true, step });
  groove(t); stabs(t, 4, CHORDS[0]);
  t += 4 * bar;

  // 6. The chorus: everything earned, plus the singers and a string pad.
  sec.push({ id: "home", start: t, groove: true, step });
  groove(t); open(L.vocals, t, LEVEL.vocals);
  CHORDS.forEach((ch, i) => { ch.forEach((d) => strings(t + i * 2 * bar, hz(deg(d)), 2 * bar, 0.03)); stabs(t + i * 2 * bar, 2, ch); });
  t += 8 * bar;
  Object.values(L).forEach((l) => shut(l, t));
  const end = song.verdict === "full" ? [0, 2, 4, 6, 8].map((d) => hz(deg(d))) : song.verdict === "half" ? [0, 3, 4].map((d) => hz(deg(d))) : [0, 3, 6, 10].map((x) => hz(root + x));
  end.forEach((f) => strings(t, f, 3 * b * 2, 0.06));
  t += 3 * b * 2;

  // 7. Encore: a working security.txt gets a short thank-you; no file, it just fades.
  sec.push({ id: "encore", start: t });
  if (song.sectxt === "good" || song.sectxt === "work") [0, 4, 7, 11, 14].forEach((d, i) => sparkle(t + i * b / 3, hz(deg(d, 1))));
  t += 2 * bar;
  stopSources(t);
  sec.push({ id: "end", start: t });
  return sec;
}

export const now = () => (ac ? ac.currentTime : 0);
export async function resume() { audio(); await ac.resume(); }
