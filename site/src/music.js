// Turns a site's facts into a disco record with the Web Audio API. Nothing here
// changes a score: it only plays what score.js and the scan already decided.
import { HEADER_RULES } from "./headers.js";

// Which instrument each security header brings, and when it plays in a bar of 16 steps.
export const BAND = {
  hsts: { inst: "Four-on-the-floor kick", short: "Kick", col: "#ff3fa4", steps: [0, 4, 8, 12] },
  csp: { inst: "Claps on two and four", short: "Claps", col: "#ffc83d", steps: [4, 12] },
  nosniff: { inst: "Open hi-hats", short: "Hi-hats", col: "#3de8ff", steps: [2, 6, 10, 14] },
  frame: { inst: "Funk guitar", short: "Guitar", col: "#c6f35a", steps: [1, 3, 6, 9, 11, 14] },
  referrer: { inst: "Shaker", short: "Shaker", col: "#b47bff", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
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
export const bpmFor = (ms) => Math.round(126 - Math.min(14, Math.max(0, (ms || 0) - 100) / 40));

let ac, master, delay, fb, wet, noise, analyser, levelBuf;

export function audio() {
  if (ac) return ac;
  ac = new AudioContext();
  const comp = ac.createDynamicsCompressor();
  master = ac.createGain(); analyser = ac.createAnalyser(); analyser.fftSize = 512; levelBuf = new Uint8Array(analyser.fftSize);
  delay = ac.createDelay(2); fb = ac.createGain(); wet = ac.createGain();
  master.connect(comp); comp.connect(analyser); analyser.connect(ac.destination);
  delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(comp);
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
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
const stab = (t, f) => voice(t, f, 0.16, { vol: 0.07, cut: 3200, detune: 8, send: 0.15 });
const brass = (t, f, dur, vol = 0.08) => voice(t, f, dur, { vol, cut: 900, sweep: 1800, attack: 0.02, send: 0.2 });
const bass = (t, f, dur) => voice(t, f, dur, { type: "square", vol: 0.12, cut: 700, send: 0 });
const guitar = (t, f) => voice(t, f, 0.07, { type: "square", vol: 0.05, cut: 1800, send: 0.1 });
const vox = (t, f, dur, detune) => voice(t, f, dur, { type: "triangle", vol: 0.09, cut: 3000, attack: 0.05, detune, send: 0.3 });
const sparkle = (t, f) => voice(t, f, 0.25, { type: "sine", vol: 0.05, cut: 9000, send: 0.5 });
function noiseHit(t, type, freq, vol, dur) {
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noise; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(master); src.start(t); src.stop(t + dur + 0.02);
}
function kick(t) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  g.gain.setValueAtTime(0.95, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.3);
}
const clap = (t) => [0, 0.012, 0.024].forEach((d) => noiseHit(t + d, "bandpass", 1300, 0.32, 0.11));
const ohat = (t) => noiseHit(t, "highpass", 8000, 0.13, 0.17);
const shaker = (t, i) => noiseHit(t, "highpass", 6000, i % 2 ? 0.05 : 0.03, 0.05);

// song: { name, verdict: "full"|"half"|"empty", ms, aliases, dnssec, redirect, dmarc, spfAll, states: {key: ok|weak|missing}, sectxt }
// Returns the sections with their start times, for drawing.
export function play(song) {
  audio();
  master.gain.cancelScheduledValues(ac.currentTime); master.gain.setValueAtTime(0.75, ac.currentTime);
  const scale = SCALES[song.verdict] || SCALES.empty, root = 45 + (hash(song.name) % 7);
  const deg = (d, oct = 0) => root + 12 * (oct + Math.floor(d / 7)) + scale[((d % 7) + 7) % 7];
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const b = 60 / bpmFor(song.ms), step = b / 4;
  const on = (k) => song.states[k] === "ok";
  const sec = [];
  let t = ac.currentTime + 0.15;

  // One bar: the octave bass always plays; each passing header adds its instrument.
  const groove = (at, ch, full) => {
    for (let s = 0; s < 16; s++) {
      const ts = at + s * step;
      if (s % 2 === 0) bass(ts, hz(deg(ch[0], -1) + (s % 4 === 2 ? 12 : 0)), step * 1.6);
      if (on("hsts") && BAND.hsts.steps.includes(s)) kick(ts);
      if (on("csp") && BAND.csp.steps.includes(s)) clap(ts);
      if (on("nosniff") && BAND.nosniff.steps.includes(s)) ohat(ts);
      if (on("frame") && BAND.frame.steps.includes(s)) ch.slice(1, 4).forEach((d) => guitar(ts, hz(deg(d, 1))));
      if (on("referrer")) shaker(ts, s);
      if (on("permissions") && BAND.permissions.steps.includes(s)) ch.forEach((d) => stab(ts, hz(deg(d, 1))));
    }
    if (full) ch.forEach((d) => strings(at, hz(deg(d)), step * 16, 0.035));
  };

  // 1. The name lookup: a string sweep, one note per alias followed; signed lookups sparkle.
  sec.push({ id: "dns", start: t });
  const hops = 2 + Math.min(3, song.aliases || 0);
  for (let i = 0; i < hops; i++) strings(t + i * b / 2, hz(deg(i * 2, 1)), b * 1.4, 0.06);
  if (song.dnssec) [7, 9, 11, 14].forEach((d, i) => sparkle(t + b + i * b / 4, hz(deg(d, 1))));
  t += hops * b / 2 + b * 1.5;

  // 2. The trip: echo grows with how long the site took to answer.
  sec.push({ id: "trip", start: t });
  const echo = Math.min(0.9, 0.15 + (song.ms || 0) / 1200);
  delay.delayTime.setValueAtTime(Math.min(0.75, b * (song.ms > 600 ? 0.75 : 0.5)), t);
  fb.gain.setValueAtTime(0.2 + echo * 0.45, t); wet.gain.setValueAtTime(0.2 + echo * 0.5, t);
  [0, 2, 4].forEach((d) => strings(t, hz(deg(d)), b * 2.5, 0.05));
  t += b * 2;

  // 3. The handshake: brass call and answer. Leaving http:// open sours the answer.
  sec.push({ id: "shake", start: t });
  [0, 2, 4].forEach((d, i) => brass(t + i * b / 2, hz(deg(d, 1)), b * 0.4));
  [4, 3, song.redirect ? 2 : 1].forEach((d, i) => brass(t + b * 1.5 + i * b / 2, hz(deg(d)) * (song.redirect ? 1 : 1.06), b * 0.4, 0.07));
  t += b * 3;

  // 4. Impersonators: a backing singer. Strong email rules keep it in tune.
  sec.push({ id: "mail", start: t });
  const off = song.dmarc === "reject" ? 0 : song.dmarc === "quarantine" ? 15 : song.dmarc === "none" ? 35 : 60;
  [0, 2, 4, 2].forEach((d, i) => vox(t + i * b, hz(deg(d, 1)), b * 0.9, off));
  if (song.spfAll === "-all") vox(t + b * 4, hz(deg(0, 1)), b, 0);
  t += b * 5;

  // 5. The protections: two bars of groove.
  sec.push({ id: "headers", start: t, groove: true, step });
  groove(t, CHORDS[0], false); groove(t + 16 * step, CHORDS[0], false);
  t += 32 * step;

  // 6. The chorus.
  sec.push({ id: "home", start: t, groove: true, step });
  CHORDS.forEach((ch, i) => groove(t + i * 16 * step, ch, true));
  t += 64 * step;
  const end = song.verdict === "full" ? [0, 2, 4, 6, 8].map((d) => hz(deg(d))) : song.verdict === "half" ? [0, 3, 4].map((d) => hz(deg(d))) : [0, 3, 6, 10].map((s) => hz(root + 12 + s));
  end.forEach((f) => strings(t, f, b * 4, 0.06));
  if (on("hsts")) kick(t);
  t += b * 3;

  // 7. Encore: a working security.txt gets a short thank-you; no file, it just fades.
  sec.push({ id: "encore", start: t });
  if (song.sectxt === "good" || song.sectxt === "work") [0, 4, 7, 11, 14].forEach((d, i) => sparkle(t + i * b / 3, hz(deg(d, 1))));
  t += b * 2.5;
  sec.push({ id: "end", start: t });
  return sec;
}

export const now = () => (ac ? ac.currentTime : 0);
export async function resume() { audio(); await ac.resume(); }
