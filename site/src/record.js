// Draws the spinning record. The label colours come from the site's name; the
// rays are its security headers (glowing if they pass, broken if not).
import { BAND, ROWS, hash } from "./music.js";

const SPARKS = Array.from({ length: 42 }, (_, i) => ({ a: i * 2.399, r: 0.55 + ((i * 37) % 50) / 100, s: 1 + (i % 3) }));

export function drawRecord(canvas, song, o = {}) {
  const W = canvas.clientWidth, H = canvas.clientHeight; if (!W || !H) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  const g = canvas.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const small = !!o.small, cx = W / 2, cy = H / 2, R = Math.min(W, H) * (small ? 0.48 : 0.31), lvl = o.level || 0, angle = o.angle || 0;
  const hue = hash(song.name) % 360, sat = song.verdict === "empty" ? 30 : 82;
  if (!small) {
    SPARKS.forEach((sp, i) => {
      const a = sp.a + angle * 0.15, rr = R * (1.15 + sp.r * 0.45);
      g.fillStyle = `rgba(255,255,255,${Math.min(1, 0.15 + lvl * (0.5 + ((i * 13) % 10) / 20))})`;
      g.beginPath(); g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, sp.s + lvl * 2, 0, Math.PI * 2); g.fill();
    });
    ROWS.forEach((k, i) => {
      const a = -Math.PI / 2 + i * Math.PI / 3, on = song.states[k] === "ok", x = BAND[k];
      const r0 = R * 1.1, r1 = R * (1.26 + (on ? lvl * 0.22 : 0));
      g.save(); g.lineCap = "round"; g.lineWidth = on ? 8 : 3; g.strokeStyle = on ? x.col : "rgba(255,107,74,.6)";
      if (!on) g.setLineDash([4, 10]); else { g.shadowColor = x.col; g.shadowBlur = 18 + lvl * 30; }
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.stroke(); g.restore();
      if (W > 360) {
        g.fillStyle = on ? "#f6f1ff" : "#ff8f75"; g.font = "600 13px 'IBM Plex Sans',system-ui,sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(x.short, cx + Math.cos(a) * R * 1.44, cy + Math.sin(a) * R * 1.44);
      }
    });
    g.lineWidth = 4; g.strokeStyle = "rgba(255,255,255,.08)"; g.beginPath(); g.arc(cx, cy, R * 1.03, 0, Math.PI * 2); g.stroke();
    if (o.prog) {
      const gr = g.createLinearGradient(cx - R, cy, cx + R, cy); gr.addColorStop(0, "#ff3fa4"); gr.addColorStop(0.5, "#ffc83d"); gr.addColorStop(1, "#3de8ff");
      g.strokeStyle = gr; g.beginPath(); g.arc(cx, cy, R * 1.03, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * o.prog); g.stroke();
    }
  }
  g.save(); g.translate(cx, cy); g.rotate(angle);
  g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = small ? 0 : 40;
  g.fillStyle = "#0e0b14"; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
  for (let r = R * 0.5; r < R * 0.97; r += 3) { g.strokeStyle = `rgba(255,255,255,${0.03 + (Math.round(r) % 7) / 250})`; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
  const sheen = g.createLinearGradient(-R, -R, R, R); sheen.addColorStop(0.35, "rgba(255,255,255,0)"); sheen.addColorStop(0.5, "rgba(255,200,255,.12)"); sheen.addColorStop(0.65, "rgba(255,255,255,0)");
  g.fillStyle = sheen; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();
  const L = R * 0.44, lab = g.createRadialGradient(-L * 0.3, -L * 0.3, L * 0.1, 0, 0, L);
  lab.addColorStop(0, `hsl(${hue} ${sat}% 64%)`); lab.addColorStop(1, `hsl(${(hue + 50) % 360} ${sat}% 44%)`);
  g.fillStyle = lab; g.beginPath(); g.arc(0, 0, L, 0, Math.PI * 2); g.fill();
  if (song.dnssec) { g.strokeStyle = "rgba(255,255,255,.7)"; g.lineWidth = small ? 1 : 2; g.beginPath(); g.arc(0, 0, L * 0.9, 0, Math.PI * 2); g.stroke(); }
  const hops = 2 + Math.min(3, song.aliases || 0);
  for (let i = 0; i < hops; i++) { const a = i * Math.PI * 2 / hops; g.fillStyle = "#0e0b14"; g.beginPath(); g.arc(Math.cos(a) * L * 0.72, Math.sin(a) * L * 0.72, small ? 1.6 : 4.5, 0, Math.PI * 2); g.fill(); }
  if (!small) {
    g.fillStyle = "#0e0b14"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `700 ${Math.max(10, Math.min(15, L / 6))}px Syne,system-ui,sans-serif`;
    g.fillText(song.name.length > 22 ? song.name.slice(0, 21) + "…" : song.name, 0, L * 0.3);
    g.font = `600 ${Math.max(9, Math.min(12, L / 8))}px 'IBM Plex Sans',system-ui,sans-serif`;
    g.fillText(song.total === null || song.total === undefined ? "URL Disco" : `URL Disco · ${song.total}`, 0, -L * 0.3);
  }
  g.fillStyle = "#0c0816"; g.beginPath(); g.arc(0, 0, small ? 2.5 : 6, 0, Math.PI * 2); g.fill();
  g.restore();
}
