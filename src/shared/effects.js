// Biblioteca de efeitos de vídeo (estilo CapCut).
//
// Cada efeito pode combinar:
//   ops   — operações de cor/pixel (ops.js), ligadas só durante o clipe
//   prev  — desenho na prévia (canvas) que transforma o quadro atual
//   ff    — o mesmo efeito em FFmpeg, aplicado só ao trecho do clipe (tempo local t = 0 no início)
//   layer — camada desenhada por código (partículas, textos, luz): a MESMA função desenha a
//           prévia e gera os quadros PNG da exportação, então o resultado é idêntico.
// Tudo usa unidades relativas (fração da largura/altura), valendo em qualquer resolução.

import { CAM_TRANSITIONS, camAt, drawCamFrame, perspectiveFor } from './camtrans.js';
import { evalExpr, substVar } from './expr.js';
import { steppedBlend } from './stepblend.js';

const n4 = (x) => String(Math.round(x * 10000) / 10000);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (p) => p * p * (3 - 2 * p);
const TAU = Math.PI * 2;

// ---------- Aleatório determinístico (igual na prévia e na exportação) ----------
export function rnd(seed, a = 0, b = 0) {
  let h = (seed ^ Math.imul((a + 0x9e3779b9) | 0, 0x85ebca6b) ^ Math.imul((b + 0x7f4a7c15) | 0, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function seedOf(id) {
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const FX_CATS = [
  { id: 'all', name: 'Todos' },
  { id: 'basic', name: 'Básico' },
  { id: 'camera', name: 'Câmera' },
  { id: 'retro', name: 'Retrô' },
  { id: 'glitch', name: 'Glitch' },
  { id: 'softlight', name: 'Luz suave' },
  { id: 'lighting', name: 'Iluminação' },
  { id: 'aura', name: 'Aura' },
  { id: 'transfx', name: 'Transição criativa' },
  { id: 'light', name: 'Luz e cor' },
  { id: 'split', name: 'Divisão' },
  { id: 'party', name: 'Partículas' },
];

// ---------- Câmera: zoom / deslocamento / rotação do quadro inteiro ----------
// js(t, D, k, W, H) → { Z, tx, ty, th } · ff(D, k, W, H) → mesmas fórmulas em sintaxe FFmpeg (variável T)
function camera(js, ff) {
  return {
    prev(env) {
      const { ctx, W, H, t, D, k } = env;
      const m = js(t, D, k, W, H);
      const src = env.snapshot();
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      ctx.translate(W / 2 + m.tx * W, H / 2 + m.ty * H);
      ctx.rotate(m.th);
      ctx.scale(m.Z, m.Z);
      ctx.drawImage(src, -W / 2, -H / 2, W, H);
      ctx.restore();
    },
    ff({ inL, outL, W, H, FPS, D, k }) {
      const e = ff(D, k, W, H);
      const sub = (s) => `(${String(s ?? '0').replace(/T/g, `((in-1)/${FPS})`)})`;
      const Z = sub(e.Z ?? '1'), tx = sub(e.tx), ty = sub(e.ty), th = sub(e.th);
      const corner = (cx, cy) => {
        const dx = `(${cx}-W/2-${tx}*W)`, dy = `(${cy}-H/2-${ty}*H)`;
        return [`W/2+(cos(${th})*${dx}+sin(${th})*${dy})/${Z}`, `H/2+(-sin(${th})*${dx}+cos(${th})*${dy})/${Z}`];
      };
      const [x0, y0] = corner('0', '0'), [x1, y1] = corner('W', '0'), [x2, y2] = corner('0', 'H'), [x3, y3] = corner('W', 'H');
      return `[${inL}]perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y1}':x2='${x2}':y2='${y2}':x3='${x3}':y3='${y3}':interpolation=linear:sense=source:eval=frame[${outL}]`;
    },
  };
}
// zoom mínimo para a imagem girada por th cobrir o quadro
const coverZoom = (th, W, H) => Math.abs(Math.cos(th)) + (Math.max(W, H) / Math.min(W, H)) * Math.abs(Math.sin(th)) + 0.01;
const P = (D) => `clip(T/${n4(D)},0,1)`;
const EASE = (p) => `(${p}*${p}*(3-2*${p}))`;

const shakeJs = (A, R, f) => (t) => ({
  tx: A * (0.6 * Math.sin(TAU * 7.3 * f * t) + 0.4 * Math.sin(TAU * 13.1 * f * t + 1.3)),
  ty: A * (0.6 * Math.sin(TAU * 9.7 * f * t + 0.7) + 0.4 * Math.sin(TAU * 17.9 * f * t + 2.1)),
  th: R * Math.sin(TAU * 5.3 * f * t + 0.4),
});
const shakeFf = (A, R, f) => ({
  tx: `${n4(A)}*(0.6*sin(${n4(TAU * 7.3 * f)}*T)+0.4*sin(${n4(TAU * 13.1 * f)}*T+1.3))`,
  ty: `${n4(A)}*(0.6*sin(${n4(TAU * 9.7 * f)}*T+0.7)+0.4*sin(${n4(TAU * 17.9 * f)}*T+2.1))`,
  th: `${n4(R)}*sin(${n4(TAU * 5.3 * f)}*T+0.4)`,
});

// ---------- Ajudantes de desenho para camadas ----------
function emojiAt(ctx, ch, x, y, size) {
  // emojis coloridos herdam a opacidade do fillStyle — garante cor opaca
  ctx.fillStyle = '#000';
  ctx.font = `${Math.max(1, size)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch, x, y);
}
function starPath(ctx, x, y, r, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rr = i % 2 ? r * 0.28 : r;
    const a = rot + (i * Math.PI) / 4;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
function fmtClock(t) {
  const s = Math.floor(t), mm = Math.floor(s / 60), ss = s % 60;
  return `00:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

// Janelas de glitch: a cada 1/12 s sorteia se há falha e com que intensidade.
const GW = 1 / 12;
function glitchWin(seed, w, k, W, H, p = 0.6) {
  if (rnd(seed, w) > p) return null;
  return {
    dx: Math.round((rnd(seed, w, 1) * 2 - 1) * 0.03 * k * W),
    dy: Math.round((rnd(seed, w, 2) * 2 - 1) * 0.008 * k * H),
  };
}
function glitchSlices(seed, w, k, W, H) {
  if (rnd(seed, w, 9) > 0.5) return [];
  const n = 2 + Math.floor(rnd(seed, w, 10) * 3);
  const out = [];
  for (let i = 0; i < n; i++) {
    const h = Math.max(2, Math.round(((0.02 + rnd(seed, w, 20 + i) * 0.08) * H) / 2) * 2);
    const y = Math.min(H - h, Math.round((rnd(seed, w, 40 + i) * (H - h)) / 2) * 2);
    const dx = Math.round((rnd(seed, w, 60 + i) * 2 - 1) * 0.09 * k * W);
    out.push({ y, h, dx });
  }
  return out;
}
const between = (a, b) => `between(t,${n4(a)},${n4(b - 1e-3)})`;

// ---------- Divisão de tela ----------
function splitLayout(n, W, H) {
  let cols, rows;
  if (n === 4) { cols = 2; rows = 2; }
  else if (n === 9) { cols = 3; rows = 3; }
  else if (W >= H) { cols = n; rows = 1; }
  else { cols = 1; rows = n; }
  const cw = Math.max(2, Math.floor(W / cols / 2) * 2), ch = Math.max(2, Math.floor(H / rows / 2) * 2);
  const s = Math.max(cw / W, ch / H);
  return { cols, rows, cw, ch, sw: cw / s, sh: ch / s };
}
function splitEffect(n) {
  return {
    prev(env) {
      const { ctx, W, H } = env;
      const L = splitLayout(n, W, H);
      const src = env.snapshot();
      const sx = (W - L.sw) / 2, sy = (H - L.sh) / 2;
      const cw = W / L.cols, ch = H / L.rows;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++) ctx.drawImage(src, sx, sy, L.sw, L.sh, c * cw, r * ch, cw, ch);
      ctx.restore();
    },
    ff({ inL, outL, W, H, L: lab }) {
      const L = splitLayout(n, W, H);
      const sw = Math.round(W * (L.cw / L.sw) / 2) * 2, sh = Math.round(H * (L.ch / L.sh) / 2) * 2;
      const outs = Array.from({ length: L.cols * L.rows }, () => lab('q'));
      const layout = [];
      for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++) layout.push(`${c * L.cw}_${r * L.ch}`);
      return `[${inL}]scale=${Math.max(sw, L.cw)}:${Math.max(sh, L.ch)},crop=${L.cw}:${L.ch},split=${outs.length}${outs.map((o) => `[${o}]`).join('')};` +
        `${outs.map((o) => `[${o}]`).join('')}xstack=inputs=${outs.length}:layout=${layout.join('|')},scale=${W}:${H},setsar=1[${outL}]`;
    },
  };
}

// Barras pretas animadas (Abrir/Fechar): duas faixas pretas posicionadas pelo overlay a cada quadro.
function barsFF({ inL, outL, W, H, FPS, D, L }, hExpr) {
  const bh = Math.ceil(H / 2) + 2;
  const c1 = L('bt'), c2 = L('bb'), o1 = L('bo');
  const h = hExpr(D);
  return `color=c=black:s=${W}x${bh}:r=${FPS}:d=${n4(D + 0.1)}[${c1}];color=c=black:s=${W}x${bh}:r=${FPS}:d=${n4(D + 0.1)}[${c2}];` +
    `[${inL}][${c1}]overlay=x=0:y='${h}-${bh}':eof_action=pass[${o1}];[${o1}][${c2}]overlay=x=0:y='main_h-(${h})':eof_action=pass[${outL}]`;
}

// ---------- Catálogo ----------
export const EFFECTS = [
  // Básico
  { id: 'blur', name: 'Desfoque', cat: 'basic', ops: [{ op: 'blur', v: 0.012 }] },
  {
    id: 'blurPulse', name: 'Desfoque pulsante', cat: 'basic',
    prev(env) {
      const { ctx, W, H, t, k } = env;
      const K = k * Math.abs(Math.sin(Math.PI * 1.2 * t));
      const b = env.blurred(0.014 * H);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = K; ctx.drawImage(b, 0, 0); ctx.restore();
    },
    ff: ({ inL, outL, H, k, D, L }) => {
      const a = L('ba'), b = L('bb'), c = L('bc');
      return [`[${inL}]format=gbrp,split[${a}][${b}];[${b}]gblur=sigma=${n4(0.014 * H)}[${c}]`,
        ...steppedBlend({ aL: a, bL: c, outL, mode: 'mix', Kfn: (t) => k * Math.abs(Math.sin(Math.PI * 1.2 * t)), t0: 0, t1: D, rate: 12, L })].join(';');
    },
  },
  {
    id: 'open', name: 'Abrir', cat: 'basic',
    prev(env) {
      const { ctx, W, H, t, D } = env;
      const p = 1 - Math.pow(1 - clamp01(t / D), 3);
      const h = (H / 2) * (1 - p);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, h); ctx.fillRect(0, H - h, W, h + 1); ctx.restore();
    },
    ff: (a) => barsFF(a, (D) => `(main_h/2)*pow(1-clip(t/${n4(D)},0,1),3)`),
  },
  {
    id: 'close', name: 'Fechar', cat: 'basic',
    prev(env) {
      const { ctx, W, H, t, D } = env;
      const p = Math.pow(clamp01(t / D), 3);
      const h = (H / 2) * p;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, h); ctx.fillRect(0, H - h, W, h + 1); ctx.restore();
    },
    ff: (a) => barsFF(a, (D) => `(main_h/2)*pow(clip(t/${n4(D)},0,1),3)`),
  },
  {
    id: 'fadeBlack', name: 'Fade out (preto)', cat: 'basic',
    prev(env) { const { ctx, W, H, t, D } = env; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = clamp01(t / D); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.restore(); },
    ff: ({ inL, outL, D }) => `[${inL}]fade=t=out:st=0:d=${n4(D)}:color=black[${outL}]`,
  },
  {
    id: 'fadeWhite', name: 'Fade out (branco)', cat: 'basic',
    prev(env) { const { ctx, W, H, t, D } = env; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = clamp01(t / D); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.restore(); },
    ff: ({ inL, outL, D }) => `[${inL}]fade=t=out:st=0:d=${n4(D)}:color=white[${outL}]`,
  },
  { id: 'cinema', name: 'Barras de cinema', cat: 'basic', ops: [{ op: 'letterbox', v: 0.12 }] },
  { id: 'mirror', name: 'Virar', cat: 'basic', ops: [{ op: 'mirror' }] },
  { id: 'darken', name: 'Sombrio', cat: 'basic', ops: [{ op: 'brightness', v: 0.55 }] },

  // Câmera
  {
    id: 'zoomSlow', name: 'Zoom lento', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.3 * k * ease(clamp01(t / D)), tx: 0, ty: 0, th: 0 }), (D, k) => ({ Z: `1+${n4(0.3 * k)}*${EASE(P(D))}` })),
  },
  {
    id: 'zoomOutSlow', name: 'Afastar lento', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.3 * k * (1 - ease(clamp01(t / D))), tx: 0, ty: 0, th: 0 }), (D, k) => ({ Z: `1+${n4(0.3 * k)}*(1-${EASE(P(D))})` })),
  },
  {
    id: 'zoomPunch', name: 'Zoom rápido', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.35 * k * (1 - Math.pow(1 - Math.min(1, t / 0.25), 3)), tx: 0, ty: 0, th: 0 }), (D, k) => ({ Z: `1+${n4(0.35 * k)}*(1-pow(1-min(1,T/0.25),3))` })),
  },
  {
    id: 'pulse', name: 'Pulsar', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.12 * k * Math.exp(-9 * (t % 0.5)), tx: 0, ty: 0, th: 0 }), (D, k) => ({ Z: `1+${n4(0.12 * k)}*exp(-9*mod(T,0.5))` })),
  },
  {
    id: 'pan', name: 'Panorâmica', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.18 * k + 0.01, tx: 0.07 * k * (1 - 2 * ease(clamp01(t / D))), ty: 0, th: 0 }),
      (D, k) => ({ Z: n4(1 + 0.18 * k + 0.01), tx: `${n4(0.07 * k)}*(1-2*${EASE(P(D))})` })),
  },
  {
    id: 'shake', name: 'Tremor', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 2.5 * 0.012 * k + 0.02, ...shakeJs(0.012 * k, 0.004 * k, 1)(t) }),
      (D, k) => ({ Z: n4(1 + 2.5 * 0.012 * k + 0.02), ...shakeFf(0.012 * k, 0.004 * k, 1) })),
  },
  {
    id: 'quake', name: 'Terremoto', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 2.5 * 0.035 * k + 0.05, ...shakeJs(0.035 * k, 0.012 * k, 1.6)(t) }),
      (D, k) => ({ Z: n4(1 + 2.5 * 0.035 * k + 0.05), ...shakeFf(0.035 * k, 0.012 * k, 1.6) })),
  },
  {
    id: 'sway', name: 'Balanço', cat: 'camera',
    ...camera((t, D, k, W, H) => ({ Z: coverZoom(0.06 * k, W, H), tx: 0, ty: 0, th: 0.06 * k * Math.sin(TAU * 0.7 * t) }),
      (D, k, W, H) => ({ Z: n4(coverZoom(0.06 * k, W, H)), th: `${n4(0.06 * k)}*sin(${n4(TAU * 0.7)}*T)` })),
  },
  {
    id: 'spin', name: 'Girar', cat: 'camera',
    prev(env) {
      const { ctx, W, H, t, D, k } = env;
      const a = TAU * clamp01(t / D) * (k >= 0.5 ? 1 : k * 2);
      const src = env.snapshot();
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.translate(W / 2, H / 2); ctx.rotate(a); ctx.drawImage(src, -W / 2, -H / 2, W, H); ctx.restore();
    },
    ff: ({ inL, outL, D, k }) => `[${inL}]rotate=a='${n4(TAU * (k >= 0.5 ? 1 : k * 2))}*clip(t/${n4(D)},0,1)':c=black[${outL}]`,
  },
  {
    id: 'flash', name: 'Flash', cat: 'camera', ops: [{ op: 'flash', v: 0.6, f: 2 }],
  },
  {
    id: 'strobe', name: 'Estroboscópio', cat: 'camera',
    prev(env) { const { ctx, W, H, t, k } = env; if ((t % 0.16) < 0.08) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 0.75 * k; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.restore(); } },
    ff: ({ inL, outL, k }) => `[${inL}]drawbox=x=0:y=0:w=iw:h=ih:color=white@${n4(0.75 * k)}:t=fill:enable='lt(mod(t,0.16),0.08)'[${outL}]`,
  },
  {
    id: 'blink', name: 'Piscar', cat: 'camera',
    prev(env) { const { ctx, W, H, t } = env; if ((t % 0.5) < 0.08) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.restore(); } },
    ff: ({ inL, outL }) => `[${inL}]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='lt(mod(t,0.5),0.08)'[${outL}]`,
  },
  {
    id: 'rec', name: 'Câmera REC', cat: 'camera',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t) {
        const m = Math.min(W, H), mg = m * 0.06, L = m * 0.09, lw = Math.max(1, m * 0.006);
        ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = lw; ctx.lineCap = 'square';
        const br = (x, y, sx, sy) => { ctx.beginPath(); ctx.moveTo(x, y + sy * L); ctx.lineTo(x, y); ctx.lineTo(x + sx * L, y); ctx.stroke(); };
        br(mg, mg, 1, 1); br(W - mg, mg, -1, 1); br(mg, H - mg, 1, -1); br(W - mg, H - mg, -1, -1);
        const fs = m * 0.045;
        ctx.font = `700 ${fs}px "Segoe UI", sans-serif`; ctx.textBaseline = 'middle';
        if (t % 1 < 0.6) { ctx.fillStyle = '#ff2a2a'; ctx.beginPath(); ctx.arc(mg * 1.6, mg * 1.8, fs * 0.32, 0, TAU); ctx.fill(); }
        ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText('REC', mg * 1.6 + fs * 0.6, mg * 1.8);
        ctx.textAlign = 'right'; ctx.fillText(fmtClock(t), W - mg * 1.4, mg * 1.8);
        ctx.font = `600 ${fs * 0.75}px "Segoe UI", sans-serif`; ctx.textAlign = 'left'; ctx.fillText('4K  60FPS', mg * 1.4, H - mg * 1.8);
        const bw = fs * 1.4, bh = fs * 0.7, bx = W - mg * 1.4 - bw, by = H - mg * 1.8 - bh / 2;
        ctx.lineWidth = Math.max(1, lw * 0.6); ctx.strokeRect(bx, by, bw, bh); ctx.fillStyle = '#fff'; ctx.fillRect(bx + bw, by + bh * 0.3, lw, bh * 0.4); ctx.fillRect(bx + lw, by + lw, (bw - 2 * lw) * 0.7, bh - 2 * lw);
        const c = m * 0.03; ctx.beginPath(); ctx.moveTo(W / 2 - c, H / 2); ctx.lineTo(W / 2 + c, H / 2); ctx.moveTo(W / 2, H / 2 - c); ctx.lineTo(W / 2, H / 2 + c); ctx.stroke();
      },
    },
  },

  // Retrô
  {
    id: 'vhs', name: 'VHS', cat: 'retro',
    ops: [{ op: 'saturate', v: 1.4 }, { op: 'contrast', v: 1.1 }, { op: 'rgbshift', v: 0.006 }, { op: 'noise', v: 0.25 }],
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t) {
        const m = Math.min(W, H);
        const step = Math.max(2, Math.round(H / 270));
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        for (let y = 0; y < H; y += step * 2) ctx.fillRect(0, y, W, step);
        const fs = m * 0.05, mg = m * 0.06;
        ctx.font = `700 ${fs}px "Courier New", monospace`; ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.textAlign = 'left'; ctx.fillText('PLAY ►', mg + 2, mg + 2);
        ctx.fillStyle = '#f4f4f4'; ctx.fillText('PLAY ►', mg, mg);
        ctx.textBaseline = 'bottom';
        const clock = `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(Math.floor(t) % 60).padStart(2, '0')}`;
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillText('SP', mg + 2, H - mg + 2); ctx.textAlign = 'right'; ctx.fillText(clock, W - mg + 2, H - mg + 2);
        ctx.fillStyle = '#f4f4f4'; ctx.textAlign = 'left'; ctx.fillText('SP', mg, H - mg); ctx.textAlign = 'right'; ctx.fillText(clock, W - mg, H - mg);
      },
    },
  },
  {
    id: 'oldfilm', name: 'Filme antigo', cat: 'retro',
    ops: [{ op: 'sepia', v: 0.6 }, { op: 'contrast', v: 1.1 }, { op: 'noise', v: 0.35 }, { op: 'vignette', v: 0.6 }],
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const w = Math.floor(t * 8);
        const m = Math.min(W, H);
        const lines = 1 + Math.floor(rnd(seed, w, 1) * 3);
        for (let i = 0; i < lines; i++) {
          ctx.fillStyle = `rgba(240,230,210,${0.15 + rnd(seed, w, 10 + i) * 0.35})`;
          ctx.fillRect(rnd(seed, w, 20 + i) * W, 0, Math.max(1, m * 0.0025), H);
        }
        for (let i = 0; i < 8; i++) {
          ctx.fillStyle = rnd(seed, w, 40 + i) > 0.5 ? 'rgba(20,15,10,0.55)' : 'rgba(250,245,230,0.45)';
          ctx.beginPath(); ctx.arc(rnd(seed, w, 60 + i) * W, rnd(seed, w, 80 + i) * H, m * (0.002 + rnd(seed, w, 100 + i) * 0.005), 0, TAU); ctx.fill();
        }
      },
    },
  },
  {
    id: 'super8', name: 'Super 8', cat: 'retro',
    ops: [{ op: 'tint', r: 1.08, g: 1.0, b: 0.82 }, { op: 'contrast', v: 1.12 }, { op: 'noise', v: 0.3 }, { op: 'vignette', v: 0.55 }],
    layer: {
      blend: 'normal',
      draw(ctx, W, H) {
        const m = Math.min(W, H), ins = m * 0.035, r = m * 0.07;
        ctx.fillStyle = '#0a0806';
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.roundRect(ins, ins, W - ins * 2, H - ins * 2, r);
        ctx.fill('evenodd');
      },
    },
  },
  { id: 'bw', name: 'Preto e branco', cat: 'retro', ops: [{ op: 'grayscale', v: 1 }] },
  { id: 'sepia', name: 'Sépia', cat: 'retro', ops: [{ op: 'sepia', v: 1 }] },
  { id: 'grain', name: 'Granulado', cat: 'retro', ops: [{ op: 'noise', v: 0.45 }] },
  { id: 'vignette', name: 'Vinheta', cat: 'retro', ops: [{ op: 'vignette', v: 0.7 }] },
  { id: 'horror', name: 'Terror', cat: 'retro', ops: [{ op: 'grayscale', v: 0.8 }, { op: 'contrast', v: 1.5 }, { op: 'brightness', v: 0.8 }, { op: 'noise', v: 0.4 }, { op: 'vignette', v: 0.9 }] },

  // Glitch
  {
    id: 'glitch', name: 'Glitch RGB', cat: 'glitch',
    prev(env) {
      const { W, H, t, k, seed } = env;
      const g = glitchWin(seed, Math.floor(t / GW), k, W, H);
      if (g) env.rgbShift(g.dx, g.dy);
    },
    ff({ inL, outL, W, H, D, k, seed }) {
      const f = ['format=gbrp'];
      for (let w = 0; w < Math.ceil(D / GW); w++) {
        const g = glitchWin(seed, w, k, W, H);
        if (g) f.push(`rgbashift=rh=${g.dx}:rv=${g.dy}:bh=${-g.dx}:bv=${-g.dy}:edge=smear:enable='${between(w * GW, (w + 1) * GW)}'`);
      }
      return `[${inL}]${f.join(',')}[${outL}]`;
    },
  },
  {
    id: 'glitchBlocks', name: 'Glitch de blocos', cat: 'glitch',
    prev(env) {
      const { ctx, W, H, t, k, seed } = env;
      const w = Math.floor(t / GW);
      const sl = glitchSlices(seed, w, k, W, H);
      if (sl.length) {
        const src = env.snapshot();
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (const s of sl) ctx.drawImage(src, 0, s.y, W, s.h, s.dx, s.y, W, s.h);
        ctx.restore();
      }
      const g = glitchWin(seed, w, k * 0.6, W, H, 0.45);
      if (g) env.rgbShift(g.dx, g.dy);
    },
    ff({ inL, outL, W, H, D, k, seed, L }) {
      const slices = [];
      const shifts = [];
      for (let w = 0; w < Math.ceil(D / GW); w++) {
        for (const s of glitchSlices(seed, w, k, W, H)) slices.push({ ...s, en: between(w * GW, (w + 1) * GW) });
        const g = glitchWin(seed, w, k * 0.6, W, H, 0.45);
        if (g) shifts.push(`rgbashift=rh=${g.dx}:rv=${g.dy}:bh=${-g.dx}:bv=${-g.dy}:edge=smear:enable='${between(w * GW, (w + 1) * GW)}'`);
      }
      const parts = [];
      let cur = inL;
      if (slices.length) {
        const m = L('gm');
        const outs = slices.map(() => L('gs'));
        parts.push(`[${inL}]split=${slices.length + 1}[${m}]${outs.map((o) => `[${o}]`).join('')}`);
        cur = m;
        slices.forEach((s, i) => {
          const c = L('gc'), o = L('go');
          parts.push(`[${outs[i]}]crop=${W}:${s.h}:0:${s.y}[${c}]`);
          parts.push(`[${cur}][${c}]overlay=x=${s.dx}:y=${s.y}:enable='${s.en}'[${o}]`);
          cur = o;
        });
      }
      parts.push(`[${cur}]format=gbrp${shifts.length ? `,${shifts.join(',')}` : ''}[${outL}]`);
      return parts.join(';');
    },
  },
  {
    id: 'pixelGlitch', name: 'Glitch pixel', cat: 'glitch',
    prev(env) {
      const { W, H, t, k, seed } = env;
      const w = Math.floor(t / GW);
      if (rnd(seed, w, 5) < 0.4) env.pixelate(Math.max(2, Math.round((0.02 + rnd(seed, w, 6) * 0.05) * k * Math.min(W, H))));
    },
    ff({ inL, outL, W, H, D, k, seed }) {
      const f = [];
      for (let w = 0; w < Math.ceil(D / GW); w++) {
        if (rnd(seed, w, 5) < 0.4) {
          const b = Math.max(2, Math.round((0.02 + rnd(seed, w, 6) * 0.05) * k * Math.min(W, H)));
          f.push(`pixelize=w=${b}:h=${b}:enable='${between(w * GW, (w + 1) * GW)}'`);
        }
      }
      return `[${inL}]${f.length ? f.join(',') : 'null'}[${outL}]`;
    },
  },
  { id: 'rgbsplit', name: 'Aberração RGB', cat: 'glitch', ops: [{ op: 'rgbshift', v: 0.01 }] },
  { id: 'pixelate', name: 'Pixelizar', cat: 'glitch', ops: [{ op: 'pixelate', v: 0.03 }] },
  {
    id: 'wave', name: 'Onda', cat: 'glitch',
    prev(env) {
      const { ctx, W, H, t, k } = env;
      const A = 0.02 * k * W;
      const src = env.snapshot();
      const step = Math.max(1, Math.round(H / 400));
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let y = 0; y < H; y += step) {
        const dx = A * Math.sin(TAU * ((y / H) * 3 + t * 1.5));
        ctx.drawImage(src, 0, y, W, step, -dx, y, W, step);
      }
      ctx.restore();
    },
    ff: ({ inL, outL, k }) => {
      const e = (p) => `${p}(X+${n4(0.02 * k)}*W*sin(2*PI*(Y/H*3+T*1.5)),Y)`;
      return `[${inL}]geq=lum='${e('lum')}':cb='${e('cb')}':cr='${e('cr')}'[${outL}]`;
    },
  },
  { id: 'invert', name: 'Negativo', cat: 'glitch', ops: [{ op: 'invert', v: 1 }] },

  // Luz e cor
  {
    id: 'glow', name: 'Brilho suave', cat: 'light',
    prev(env) {
      const { ctx, H, k } = env;
      const b = env.blurred(0.02 * H);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.6 * k; ctx.drawImage(b, 0, 0); ctx.restore();
    },
    ff: ({ inL, outL, H, k, L }) => {
      const a = L('ga'), b = L('gb'), c = L('gc');
      return `[${inL}]format=gbrp,split[${a}][${b}];[${b}]gblur=sigma=${n4(0.02 * H)}[${c}];[${a}][${c}]blend=all_mode=screen:all_opacity=${n4(0.6 * k)}[${outL}]`;
    },
  },
  {
    id: 'dream', name: 'Sonho', cat: 'light',
    ops: [{ op: 'brightness', v: 1.06 }, { op: 'saturate', v: 1.25 }],
    prev(env) {
      const { ctx, H, k } = env;
      const b = env.blurred(0.03 * H);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.5 * k; ctx.drawImage(b, 0, 0); ctx.restore();
    },
    ff: ({ inL, outL, H, k, L }) => {
      const a = L('ga'), b = L('gb'), c = L('gc');
      return `[${inL}]format=gbrp,split[${a}][${b}];[${b}]gblur=sigma=${n4(0.03 * H)}[${c}];[${a}][${c}]blend=all_mode=screen:all_opacity=${n4(0.5 * k)}[${outL}]`;
    },
  },
  {
    id: 'lightLeak', name: 'Vazamento de luz', cat: 'light',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H);
        const blobs = [['255,122,24', 0.0], ['255,61,127', 2.1], ['255,211,107', 4.2]];
        for (const [rgb, ph] of blobs) {
          const cx = W * (0.5 + 0.5 * Math.sin(t * 0.55 + ph));
          const cy = H * (0.5 + 0.5 * Math.cos(t * 0.4 + ph * 1.3));
          const r = m * (0.45 + 0.15 * Math.sin(t * 0.8 + ph));
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          for (let i = 0; i <= 6; i++) { const u = i / 6; g.addColorStop(u, `rgba(${rgb},${(0.75 * k * Math.exp(-4 * u * u)).toFixed(4)})`); }
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, W, H);
        }
      },
    },
  },
  {
    id: 'rainbow', name: 'Arco-íris', cat: 'light',
    prev(env) {
      const { ctx, t, k } = env;
      const src = env.snapshot();
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.filter = `hue-rotate(${(t * 150 * (0.3 + 0.7 * k)) % 360}deg) saturate(1.3)`; ctx.drawImage(src, 0, 0); ctx.restore();
    },
    ff: ({ inL, outL, k }) => `[${inL}]hue=h='t*${n4(150 * (0.3 + 0.7 * k))}':s=1.3[${outL}]`,
  },
  {
    id: 'duoPink', name: 'Duotone rosa', cat: 'light', duo: ['#1b1464', '#ff5fa2'],
  },
  {
    id: 'duoOrange', name: 'Duotone pôr do sol', cat: 'light', duo: ['#2a0b4a', '#ffb347'],
  },
  {
    id: 'duoTeal', name: 'Duotone menta', cat: 'light', duo: ['#08263a', '#5ef2c4'],
  },
  { id: 'saturate', name: 'Cores fortes', cat: 'light', ops: [{ op: 'saturate', v: 2.4 }, { op: 'contrast', v: 1.15 }] },
  { id: 'glowOld', name: 'Iluminar', cat: 'light', ops: [{ op: 'brightness', v: 1.18 }, { op: 'saturate', v: 1.2 }] },

  // Divisão / espelho
  { id: 'split2', name: 'Dividir em 2', cat: 'split', ...splitEffect(2) },
  { id: 'split3', name: 'Dividir em 3', cat: 'split', ...splitEffect(3) },
  { id: 'split4', name: 'Dividir em 4', cat: 'split', ...splitEffect(4) },
  { id: 'split9', name: 'Dividir em 9', cat: 'split', ...splitEffect(9) },
  {
    id: 'mirrorH', name: 'Espelho', cat: 'split',
    prev(env) {
      const { ctx, W, H } = env;
      const src = env.snapshot();
      const hw = Math.floor(W / 2);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, 0, hw, H, 0, 0, hw, H);
      ctx.restore();
    },
    ff: ({ inL, outL, W, L }) => {
      const a = L('ma'), b = L('mb'), c = L('mc');
      return `[${inL}]crop=${Math.floor(W / 4) * 2}:ih:0:0,split[${a}][${b}];[${b}]hflip[${c}];[${a}][${c}]hstack,scale=${W}:ih[${outL}]`;
    },
  },
  {
    id: 'mirrorV', name: 'Espelho vertical', cat: 'split',
    prev(env) {
      const { ctx, W, H } = env;
      const src = env.snapshot();
      const hh = Math.floor(H / 2);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(0, H); ctx.scale(1, -1); ctx.drawImage(src, 0, 0, W, hh, 0, 0, W, hh);
      ctx.restore();
    },
    ff: ({ inL, outL, H, L }) => {
      const a = L('ma'), b = L('mb'), c = L('mc');
      return `[${inL}]crop=iw:${Math.floor(H / 4) * 2}:0:0,split[${a}][${b}];[${b}]vflip[${c}];[${a}][${c}]vstack,scale=iw:${H}[${outL}]`;
    },
  },
  {
    id: 'kaleido', name: 'Caleidoscópio', cat: 'split',
    prev(env) {
      const { ctx, W, H } = env;
      const src = env.snapshot();
      const hw = W / 2, hh = H / 2;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      const q = (sx, sy, tx, ty) => { ctx.save(); ctx.translate(tx, ty); ctx.scale(sx, sy); ctx.drawImage(src, 0, 0, hw, hh, 0, 0, hw, hh); ctx.restore(); };
      q(1, 1, 0, 0); q(-1, 1, W, 0); q(1, -1, 0, H); q(-1, -1, W, H);
      ctx.restore();
    },
    ff: ({ inL, outL, W, H, L }) => {
      const a = L('ka'), b = L('kb'), c = L('kc'), d = L('kd'), e = L('ke'), f = L('kf');
      return `[${inL}]crop=${Math.floor(W / 4) * 2}:${Math.floor(H / 4) * 2}:0:0,split[${a}][${b}];[${b}]hflip[${c}];[${a}][${c}]hstack,split[${d}][${e}];[${e}]vflip[${f}];[${d}][${f}]vstack,scale=${W}:${H}[${outL}]`;
    },
  },

  // Partículas
  {
    id: 'hearts', name: 'Corações', cat: 'party',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(10 + 16 * k), m = Math.min(W, H), em = ['❤️', '💖', '💕', '💗'];
        for (let i = 0; i < n; i++) {
          const size = m * (0.05 + 0.06 * rnd(seed, i, 1));
          const speed = H * (0.16 + 0.2 * rnd(seed, i, 2));
          const span = H + size * 2;
          const y = H + size - ((t * speed + rnd(seed, i, 3) * span) % span);
          const x = W * (0.05 + 0.9 * rnd(seed, i, 4)) + Math.sin(t * 1.7 + i) * m * 0.03;
          ctx.globalAlpha = 0.95 * clamp01((y + size) / (H * 0.3));
          emojiAt(ctx, em[i % 4], x, y, size);
        }
        ctx.globalAlpha = 1;
      },
    },
  },
  {
    id: 'stars', name: 'Estrelas', cat: 'party',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(14 + 22 * k), m = Math.min(W, H);
        for (let i = 0; i < n; i++) {
          const tw = 0.5 + 0.5 * Math.sin(t * (2 + 3 * rnd(seed, i, 1)) + TAU * rnd(seed, i, 2));
          const r = m * (0.012 + 0.025 * rnd(seed, i, 3)) * (0.4 + 0.6 * tw);
          const x = rnd(seed, i, 4) * W, y = rnd(seed, i, 5) * H;
          ctx.globalAlpha = 0.25 + 0.75 * tw;
          ctx.fillStyle = rnd(seed, i, 6) > 0.6 ? '#ffe680' : '#ffffff';
          ctx.shadowColor = 'rgba(255,255,220,0.9)';
          ctx.shadowBlur = r * 1.5;
          starPath(ctx, x, y, r, t * 0.6 + i);
          ctx.fill();
        }
        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';
        ctx.globalAlpha = 1;
      },
    },
  },
  {
    id: 'confetti', name: 'Confete', cat: 'party',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(30 + 60 * k), m = Math.min(W, H);
        const colors = ['#ff4d4d', '#ffd60a', '#19d3df', '#a855f7', '#22c55e', '#ff7ab6', '#3b82f6'];
        for (let i = 0; i < n; i++) {
          const w = m * (0.012 + 0.012 * rnd(seed, i, 1)), h = w * (0.45 + 0.4 * rnd(seed, i, 2));
          const speed = H * (0.22 + 0.25 * rnd(seed, i, 3));
          const span = H + w * 4;
          const y = ((t * speed + rnd(seed, i, 4) * span) % span) - w * 2;
          const x = W * rnd(seed, i, 5) + Math.sin(t * (1.5 + rnd(seed, i, 6)) + i) * m * 0.04;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(t * (2 + 4 * rnd(seed, i, 7)) + i);
          ctx.scale(1, Math.abs(Math.cos(t * 3 + i)) * 0.8 + 0.2);
          ctx.fillStyle = colors[i % colors.length];
          ctx.fillRect(-w / 2, -h / 2, w, h);
          ctx.restore();
        }
      },
    },
  },
  {
    id: 'snow', name: 'Neve', cat: 'party',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(50 + 110 * k), m = Math.min(W, H);
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < n; i++) {
          const r = m * (0.003 + 0.008 * rnd(seed, i, 1));
          const speed = H * (0.05 + 0.12 * rnd(seed, i, 2)) * (0.5 + r / (m * 0.011));
          const span = H + r * 4;
          const y = ((t * speed + rnd(seed, i, 3) * span) % span) - r * 2;
          const x = W * rnd(seed, i, 4) + Math.sin(t * (0.8 + rnd(seed, i, 5)) + i) * m * 0.03;
          ctx.globalAlpha = 0.55 + 0.45 * rnd(seed, i, 6);
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = 1;
      },
    },
  },
  {
    id: 'rain', name: 'Chuva', cat: 'party',
    ops: [{ op: 'brightness', v: 0.88 }, { op: 'saturate', v: 0.85 }],
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(60 + 120 * k), m = Math.min(W, H);
        ctx.strokeStyle = 'rgba(205,225,255,0.45)';
        ctx.lineWidth = Math.max(1, m * 0.0022);
        ctx.lineCap = 'round';
        const ang = 0.18;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const len = H * (0.04 + 0.04 * rnd(seed, i, 1));
          const speed = H * (1.2 + 0.8 * rnd(seed, i, 2));
          const span = H + len * 2;
          const y = ((t * speed + rnd(seed, i, 3) * span) % span) - len;
          const x = W * (rnd(seed, i, 4) * 1.2 - 0.1) - y * Math.tan(ang);
          ctx.moveTo(x, y);
          ctx.lineTo(x - len * Math.sin(ang), y + len * Math.cos(ang));
        }
        ctx.stroke();
      },
    },
  },
  {
    id: 'bubbles', name: 'Bolhas', cat: 'party',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(10 + 22 * k), m = Math.min(W, H);
        for (let i = 0; i < n; i++) {
          const r = m * (0.015 + 0.04 * rnd(seed, i, 1));
          const speed = H * (0.08 + 0.12 * rnd(seed, i, 2));
          const span = H + r * 4;
          const y = H + r * 2 - ((t * speed + rnd(seed, i, 3) * span) % span);
          const x = W * rnd(seed, i, 4) + Math.sin(t * (1 + rnd(seed, i, 5)) + i) * m * 0.04;
          ctx.lineWidth = Math.max(1, r * 0.08);
          ctx.strokeStyle = 'rgba(255,255,255,0.7)';
          ctx.fillStyle = 'rgba(180,230,255,0.12)';
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.18, 0, TAU); ctx.fill();
        }
      },
    },
  },
  {
    id: 'countdown', name: 'Contagem 3-2-1', cat: 'party',
    dur: 3,
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D) {
        const seg = D / 3;
        const i = Math.min(2, Math.floor(t / seg));
        const p = clamp01((t - i * seg) / seg);
        const m = Math.min(W, H), R = m * 0.22;
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath(); ctx.arc(W / 2, H / 2, R, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = m * 0.018;
        ctx.beginPath(); ctx.arc(W / 2, H / 2, R, 0, TAU); ctx.stroke();
        ctx.strokeStyle = '#19d3df'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(W / 2, H / 2, R, -Math.PI / 2, -Math.PI / 2 + TAU * p); ctx.stroke();
        const s = 1 + 0.35 * Math.pow(1 - Math.min(1, p * 3), 3);
        ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(s, s);
        ctx.font = `900 ${m * 0.26}px Montserrat, "Segoe UI", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = m * 0.02;
        ctx.fillText(String(3 - i), 0, m * 0.01);
        ctx.restore();
      },
    },
  },
];

export const effectDef = (id) => EFFECTS.find((e) => e.id === id) || null;
// Efeitos que precisam do trecho isolado (não só de ops com "enable").
export const isSegmentEffect = (def) => !!(def && (def.ff || def.layer || def.duo));

// Duotone: luminância mapeada entre duas cores (mesma matriz de cinza do CSS nos dois lados).
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
for (const def of EFFECTS) {
  if (!def.duo) continue;
  const [c1, c2] = def.duo.map(hexRgb);
  def.prev = (env) => {
    const { ctx, k } = env;
    const src = env.snapshot();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = k;
    ctx.filter = env.svg ? `grayscale(1) url(#${env.svg.duotone(c1, c2)})` : 'grayscale(1)';
    ctx.drawImage(src, 0, 0);
    ctx.restore();
  };
  def.ff = ({ inL, outL, k, L }) => {
    const a = L('da'), b = L('db'), d = L('dd');
    const g = 'rr=0.2126:rg=0.7152:rb=0.0722:gr=0.2126:gg=0.7152:gb=0.0722:br=0.2126:bg=0.7152:bb=0.0722';
    const lut = (i) => `clip(${n4(c1[i] * 255)}+${n4(c2[i] - c1[i])}*val,0,255)`;
    return `[${inL}]format=gbrp,split[${a}][${b}];[${b}]colorchannelmixer=${g},lutrgb=r='${lut(0)}':g='${lut(1)}':b='${lut(2)}'[${d}];` +
      `[${d}][${a}]blend=all_mode=normal:all_opacity=${n4(k)}[${outL}]`;
  };
}


// =====================================================================================
// v1.2 — fades, iluminação, aura e transições criativas
// =====================================================================================
const fill = (env, color, a) => {
  const { ctx, W, H } = env;
  if (a <= 0.001) return;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = Math.min(1, a); ctx.fillStyle = color; ctx.fillRect(0, 0, W, H); ctx.restore();
};
function radial(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

// Versão "efeito" (um só fluxo) das transições de câmera: metade A, metade B, desfoque de movimento.
function camTransEffect(id) {
  const def = CAM_TRANSITIONS[id];
  const keys = ['Z', 'tx', 'ty', 'th'];
  const dflt = { Z: '1', tx: '0', ty: '0', th: '0' };
  const merged = {};
  for (const k of keys) merged[k] = `if(lt(P,0.5),${def.A?.[k] ?? dflt[k]},${def.B?.[k] ?? dflt[k]})`;
  return {
    dur: 1,
    prev(env) {
      const { ctx, W, H, t, D, k } = env;
      const P = clamp01(t / D);
      const R = Math.max(W, H) / Math.min(W, H);
      const src = env.snapshot();
      drawCamFrame(ctx, src, camAt(P < 0.5 ? def.A : def.B, P, R), W, H);
      const K = Math.min(1, Math.max(0, evalExpr(def.K || '0', { P, R })) * k);
      if (K > 0.01) {
        const b = env.blurred(0.025 * H);
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = K; ctx.drawImage(b, 0, 0); ctx.restore();
      }
    },
    ff({ inL, outL, H, FPS, D, k, L }) {
      const persp = perspectiveFor(merged, `clip(((in-1)/${FPS})/${n4(D)},0,1)`);
      if (!def.K) return `[${inL}]${persp}[${outL}]`;
      const a = L('ta'), b = L('tb'), c = L('tc');
      return [`[${inL}]${persp},format=gbrp,split[${a}][${b}];[${b}]gblur=sigma=${n4(0.025 * H)}[${c}]`,
        ...steppedBlend({ aL: a, bL: c, outL, mode: 'mix', Kfn: (t) => k * Math.max(0, evalExpr(def.K, { P: Math.min(1, Math.max(0, t / D)), R: 1 })), t0: 0, t1: D, rate: FPS, L })].join(';');
    },
  };
}

EFFECTS.push(
  // ---- Fades ----
  {
    id: 'fadeInBlack', name: 'Fade in (preto)', cat: 'basic', dur: 1.5,
    prev: (env) => fill(env, '#000', 1 - clamp01(env.t / env.D)),
    ff: ({ inL, outL, D }) => `[${inL}]fade=t=in:st=0:d=${n4(D)}:color=black[${outL}]`,
  },
  {
    id: 'fadeInWhite', name: 'Fade in (branco)', cat: 'basic', dur: 1.5,
    prev: (env) => fill(env, '#fff', 1 - clamp01(env.t / env.D)),
    ff: ({ inL, outL, D }) => `[${inL}]fade=t=in:st=0:d=${n4(D)}:color=white[${outL}]`,
  },
  {
    id: 'fadeInOut', name: 'Fade in + out', cat: 'basic',
    prev(env) {
      const { t, D } = env;
      const d = Math.min(1, D / 3);
      fill(env, '#000', t < d ? 1 - t / d : t > D - d ? (t - (D - d)) / d : 0);
    },
    ff: ({ inL, outL, D }) => {
      const d = Math.min(1, D / 3);
      return `[${inL}]fade=t=in:st=0:d=${n4(d)}:color=black,fade=t=out:st=${n4(D - d)}:d=${n4(d)}:color=black[${outL}]`;
    },
  },

  // ---- Iluminação ----
  {
    id: 'rays', name: 'Raios de luz', cat: 'lighting',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H), ox = -0.05 * W, oy = -0.08 * H, len = m * 1.6;
        for (let i = 0; i < 7; i++) {
          const a = 0.25 + i * 0.17 + 0.05 * Math.sin(t * 0.6 + i * 1.7);
          const w = 0.04 + 0.025 * Math.sin(t * 1.3 + i * 2.3) + 0.02;
          const al = (0.2 + 0.1 * Math.sin(t * 1.7 + i)) * k;
          const g = ctx.createLinearGradient(ox, oy, ox + Math.cos(a) * len, oy + Math.sin(a) * len);
          g.addColorStop(0, `rgba(255,236,190,${al})`);
          g.addColorStop(0.6, `rgba(255,220,160,${al * 0.35})`);
          g.addColorStop(1, 'rgba(255,220,160,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(ox + Math.cos(a - w) * len, oy + Math.sin(a - w) * len);
          ctx.lineTo(ox + Math.cos(a + w) * len, oy + Math.sin(a + w) * len);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = radial(ctx, ox, oy, m * 0.45, [[0, `rgba(255,240,200,${0.7 * k})`], [1, 'rgba(255,240,200,0)']]);
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'spotlight', name: 'Holofote', cat: 'lighting',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H);
        const cx = W * (0.5 + 0.28 * Math.sin(t * 0.7)), cy = H * (0.45 + 0.18 * Math.sin(t * 1.1 + 1)), r = m * 0.42;
        ctx.fillStyle = `rgba(0,0,0,${0.8 * k})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'destination-out';
        const g = ctx.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      },
    },
  },
  {
    id: 'flare', name: 'Lens flare', cat: 'lighting', dur: 4,
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), u = D > 0 ? Math.min(1, t / D) : 0;
        const sx = W * (0.12 + 0.76 * u), sy = H * (0.22 - 0.08 * Math.sin(Math.PI * u)), cx = W / 2, cy = H / 2;
        const glow = (x, y, r, rgb, a) => {
          ctx.fillStyle = radial(ctx, x, y, r, [[0, `rgba(${rgb},${a * k})`], [0.4, `rgba(${rgb},${a * 0.4 * k})`], [1, `rgba(${rgb},0)`]]);
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
        };
        glow(sx, sy, m * 0.5, '255,190,120', 0.55);
        glow(sx, sy, m * 0.12, '255,255,240', 1);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(1, 0.02);
        ctx.fillStyle = radial(ctx, 0, 0, W * 0.6, [[0, `rgba(150,200,255,${0.8 * k})`], [1, 'rgba(150,200,255,0)']]);
        ctx.beginPath(); ctx.arc(0, 0, W * 0.6, 0, TAU); ctx.fill();
        ctx.restore();
        for (const [f, r, rgb, a] of [[0.55, 0.05, '120,255,200', 0.25], [0.8, 0.09, '255,140,90', 0.18], [1.25, 0.04, '180,120,255', 0.3], [1.6, 0.12, '120,180,255', 0.12], [2.0, 0.07, '255,220,120', 0.2]]) {
          glow(sx + (cx - sx) * f, sy + (cy - sy) * f, m * r, rgb, a);
        }
      },
    },
  },
  {
    id: 'bokeh', name: 'Bokeh', cat: 'lighting',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const n = Math.round(12 + 14 * k), m = Math.min(W, H);
        const pal = ['255,190,90', '255,120,160', '120,200,255', '180,140,255', '255,240,180'];
        for (let i = 0; i < n; i++) {
          const r = m * (0.03 + 0.07 * rnd(seed, i, 1)) * (0.85 + 0.15 * Math.sin(t * (0.8 + rnd(seed, i, 6)) + i));
          const span = H + r * 2;
          const x = W * rnd(seed, i, 2) + Math.sin(t * 0.3 * (1 + rnd(seed, i, 3)) + i) * m * 0.06;
          const y = ((((H * rnd(seed, i, 4) - t * H * 0.03 * (1 + rnd(seed, i, 5))) % span) + span) % span) - r;
          const c = pal[i % pal.length];
          ctx.fillStyle = radial(ctx, x, y, r, [[0, `rgba(${c},${0.32 * k})`], [0.8, `rgba(${c},${0.27 * k})`], [1, `rgba(${c},0)`]]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        }
      },
    },
  },
  {
    id: 'neonBorder', name: 'Borda neon', cat: 'lighting',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), ins = m * 0.045, hue = (t * 70) % 360;
        ctx.lineWidth = m * 0.012;
        ctx.strokeStyle = `hsl(${hue},100%,60%)`;
        ctx.shadowColor = `hsl(${hue},100%,60%)`;
        ctx.shadowBlur = m * 0.05;
        ctx.globalAlpha = k * (0.75 + 0.25 * Math.sin(t * 4));
        for (let i = 0; i < 2; i++) { ctx.beginPath(); ctx.roundRect(ins, ins, W - ins * 2, H - ins * 2, m * 0.04); ctx.stroke(); }
      },
    },
  },
  {
    id: 'disco', name: 'Luz de festa', cat: 'lighting',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H);
        ['255,40,80', '40,120,255', '40,255,140', '220,60,255'].forEach((c, i) => {
          const x = W * (0.5 + 0.45 * Math.sin(t * (1.3 + i * 0.37) + i * 1.7));
          const y = H * (0.5 + 0.45 * Math.cos(t * (1.1 + i * 0.29) + i));
          ctx.fillStyle = radial(ctx, x, y, m * 0.35, [[0, `rgba(${c},${0.5 * k})`], [1, `rgba(${c},0)`]]);
          ctx.fillRect(0, 0, W, H);
        });
      },
    },
  },
  {
    id: 'sunlight', name: 'Luz do sol', cat: 'lighting',
    ops: [{ op: 'tint', r: 1.06, g: 1.0, b: 0.9 }],
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H);
        ctx.fillStyle = radial(ctx, W * 1.0, -0.1 * H, m * 0.9, [[0, `rgba(255,214,140,${(0.6 + 0.08 * Math.sin(t * 1.5)) * k})`], [0.5, `rgba(255,190,110,${0.22 * k})`], [1, 'rgba(255,190,110,0)']]);
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'lightSweep', name: 'Varredura de luz', cat: 'lighting', dur: 1.5,
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const u = D > 0 ? Math.min(1, t / D) : 0;
        const diag = Math.hypot(W, H);
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate(-0.45);
        const x = diag * (-0.75 + 1.5 * u), bw = W * 0.22;
        const g = ctx.createLinearGradient(x - bw, 0, x + bw, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, `rgba(255,255,255,${0.6 * k})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-diag, -diag, diag * 2, diag * 2);
        ctx.restore();
      },
    },
  },
  {
    id: 'glowPulse', name: 'Brilho pulsante', cat: 'lighting',
    prev(env) {
      const { ctx, H, t, k } = env;
      const K = 0.6 * k * (0.5 + 0.5 * Math.sin(TAU * 1.2 * t));
      const b = env.blurred(0.025 * H);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = K; ctx.drawImage(b, 0, 0); ctx.restore();
    },
    ff: ({ inL, outL, W, H, k, D, L }) => {
      const a = L('pa'), b = L('pb'), c = L('pc');
      const bw = Math.max(2, Math.round(W / 8) * 2), bh = Math.max(2, Math.round(H / 8) * 2);
      return [`[${inL}]format=gbrp,split[${a}][${b}];[${b}]scale=${bw}:${bh},gblur=sigma=${n4((0.025 * H) / 4)},scale=${W}:${H}:flags=bicubic[${c}]`,
        ...steppedBlend({ aL: a, bL: c, outL, mode: 'screen', Kfn: (t) => 0.6 * k * (0.5 + 0.5 * Math.sin(TAU * 1.2 * t)), t0: 0, t1: D, rate: 12, L })].join(';');
    },
  },

  // ---- Aura ----
  {
    id: 'aura', name: 'Aura circular', cat: 'aura',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), cx = W / 2, cy = H * 0.46, R = m * 0.3 * (1 + 0.03 * Math.sin(TAU * 0.8 * t));
        const g = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 1.35);
        g.addColorStop(0, 'rgba(255,214,120,0)'); g.addColorStop(0.45, `rgba(255,214,120,${0.35 * k})`); g.addColorStop(1, 'rgba(255,214,120,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.lineWidth = m * 0.01;
        ctx.strokeStyle = `rgba(255,236,190,${0.9 * k})`;
        ctx.shadowColor = 'rgba(255,200,90,1)';
        ctx.shadowBlur = m * 0.045;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke(); ctx.stroke();
        ctx.shadowBlur = m * 0.02;
        ctx.fillStyle = `rgba(255,250,220,${k})`;
        for (let i = 0; i < 24; i++) {
          const a = (i * TAU) / 24 + t * 0.8, rr = R * (1 + 0.04 * Math.sin(t * 3 + i));
          const s = m * 0.006 * (1 + 0.6 * Math.sin(t * 4 + i * 1.3));
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, Math.max(0.5, s), 0, TAU); ctx.fill();
        }
      },
    },
  },
  {
    id: 'auraNeon', name: 'Aura neon', cat: 'aura',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), cx = W / 2, cy = H * 0.46;
        [['47,243,255', 0.3, 1], ['255,61,242', 0.34, -1]].forEach(([c, rf, dir]) => {
          const R = m * rf * (1 + 0.025 * Math.sin(TAU * 0.9 * t + rf * 10));
          ctx.lineWidth = m * 0.009;
          ctx.strokeStyle = `rgba(${c},${0.95 * k})`;
          ctx.shadowColor = `rgba(${c},1)`;
          ctx.shadowBlur = m * 0.05;
          ctx.setLineDash([m * 0.06, m * 0.025]);
          ctx.lineDashOffset = dir * t * m * 0.12;
          ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
        });
        ctx.setLineDash([]);
      },
    },
  },
  {
    id: 'auraWaves', name: 'Ondas de aura', cat: 'aura',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), cx = W / 2, cy = H * 0.46;
        ctx.lineWidth = m * 0.008;
        ctx.shadowBlur = m * 0.03;
        ctx.shadowColor = 'rgba(150,230,255,1)';
        for (let i = 0; i < 4; i++) {
          const ph = (t * 0.5 + i / 4) % 1;
          ctx.strokeStyle = `rgba(190,240,255,${(1 - ph) * 0.75 * k})`;
          ctx.beginPath(); ctx.arc(cx, cy, m * (0.12 + 0.45 * ph), 0, TAU); ctx.stroke();
        }
      },
    },
  },
  {
    id: 'halo', name: 'Halo', cat: 'aura',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.min(W, H), cx = W / 2, cy = H * 0.46, p = 0.85 + 0.15 * Math.sin(TAU * 0.6 * t);
        ctx.fillStyle = radial(ctx, cx, cy, m * 0.55, [[0, `rgba(255,245,220,${0.55 * k * p})`], [0.5, `rgba(255,235,200,${0.2 * k * p})`], [1, 'rgba(255,235,200,0)']]);
        ctx.fillRect(0, 0, W, H);
      },
    },
  },

  // ---- Transição criativa (coloque sobre o corte entre dois clipes ou sobre um elemento) ----
  { id: 'fxSpin', name: 'Giro de câmera', cat: 'transfx', ...camTransEffect('mc_spin') },
  { id: 'fxSpinZoom', name: 'Giro com zoom', cat: 'transfx', ...camTransEffect('mc_spinzoom') },
  { id: 'fxZoom', name: 'Zoom rápido', cat: 'transfx', ...camTransEffect('mc_zoom') },
  { id: 'fxWhipL', name: 'Chicote ←', cat: 'transfx', ...camTransEffect('mc_whipl') },
  { id: 'fxWhipR', name: 'Chicote →', cat: 'transfx', ...camTransEffect('mc_whipr') },
  { id: 'fxRoll', name: 'Rolar', cat: 'transfx', ...camTransEffect('mc_roll') },
  { id: 'fxImpact', name: 'Impacto', cat: 'transfx', ...camTransEffect('mc_impact') },
);

// Camadas suaves (luz, brilho, bokeh) são geradas em resolução menor na exportação e ampliadas
// pelo FFmpeg: o visual é o mesmo e a preparação fica muitas vezes mais rápida.
const LAYER_RES = {
  disco: 0.25, lightLeak: 0.25, sunlight: 0.25, halo: 0.25, bokeh: 0.35, rays: 0.5, flare: 0.5,
  spotlight: 0.35, lightSweep: 0.35, auraWaves: 0.5, neonBorder: 0.5, aura: 0.6, auraNeon: 0.6,
};
export function setLayerRes(map) {
  for (const d of EFFECTS) if (d.layer && map[d.id]) d.layer.res = map[d.id];
}
setLayerRes(LAYER_RES);


// =====================================================================================
// v1.3 — Luz suave (efeitos de iluminação discretos, para uso contínuo)
// =====================================================================================
const evenPx = (x) => Math.max(2, Math.round(x / 2) * 2);
function softBloomFF({ inL, outL, W, H, D, L }, sigmaRel, K) {
  const a = L('sa'), b = L('sb'), c = L('sc');
  const bw = evenPx(W / 4), bh = evenPx(H / 4);
  const head = `[${inL}]format=gbrp,split[${a}][${b}];[${b}]scale=${bw}:${bh},gblur=sigma=${n4((sigmaRel * H) / 4)},scale=${W}:${H}:flags=bicubic[${c}]`;
  if (typeof K === 'number') return `${head};[${a}][${c}]blend=all_mode=screen:all_opacity=${n4(Math.min(1, K))}[${outL}]`;
  return [head, ...steppedBlend({ aL: a, bL: c, outL, mode: 'screen', Kfn: K, t0: 0, t1: D, rate: 8, L })].join(';');
}
function softBloomPrev(env, sigmaRel, K) {
  const { ctx, H } = env;
  const b = env.blurred(sigmaRel * H);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = Math.max(0, Math.min(1, K)); ctx.drawImage(b, 0, 0); ctx.restore();
}

EFFECTS.push(
  {
    id: 'softGlow', name: 'Brilho difuso', cat: 'softlight',
    prev: (env) => softBloomPrev(env, 0.04, 0.3 * env.k),
    ff: (a) => softBloomFF(a, 0.04, 0.3 * a.k),
  },
  {
    id: 'breath', name: 'Respiração de luz', cat: 'softlight',
    prev: (env) => softBloomPrev(env, 0.035, env.k * (0.12 + 0.18 * (0.5 + 0.5 * Math.sin(TAU * 0.25 * env.t)))),
    ff: (a) => softBloomFF(a, 0.035, (t) => a.k * (0.12 + 0.18 * (0.5 + 0.5 * Math.sin(TAU * 0.25 * t)))),
  },
  {
    id: 'goldenHour', name: 'Luz dourada', cat: 'softlight',
    ops: [{ op: 'tint', r: 1.05, g: 1.0, b: 0.88 }, { op: 'saturate', v: 1.05 }],
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H);
        const cx = W * (0.15 + 0.05 * Math.sin(t * 0.2)), cy = H * 0.1;
        ctx.fillStyle = radial(ctx, cx, cy, m * 0.9, [[0, `rgba(255,190,110,${0.35 * k})`], [0.6, `rgba(255,170,90,${0.12 * k})`], [1, 'rgba(255,170,90,0)']]);
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'heavenly', name: 'Luz celestial', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H), ox = W / 2, oy = -0.15 * H, len = H * 1.35;
        ctx.fillStyle = radial(ctx, W / 2, -0.1 * H, m * 0.7, [[0, `rgba(255,250,235,${0.45 * k})`], [1, 'rgba(255,250,235,0)']]);
        ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < 5; i++) {
          const a = Math.PI / 2 + (i - 2) * 0.17 + 0.03 * Math.sin(t * 0.3 + i);
          const w = 0.06;
          const g = ctx.createLinearGradient(ox, oy, ox + Math.cos(a) * len, oy + Math.sin(a) * len);
          g.addColorStop(0, `rgba(255,248,230,${0.12 * k})`);
          g.addColorStop(1, 'rgba(255,248,230,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(ox + Math.cos(a - w) * len, oy + Math.sin(a - w) * len);
          ctx.lineTo(ox + Math.cos(a + w) * len, oy + Math.sin(a + w) * len);
          ctx.closePath();
          ctx.fill();
        }
      },
    },
  },
  {
    id: 'windowLight', name: 'Luz de janela', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const diag = Math.hypot(W, H);
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate(-0.6);
        for (let i = 0; i < 3; i++) {
          const x = diag * (-0.3 + i * 0.3 + 0.04 * Math.sin(0.2 * t + i)), bw = diag * 0.07;
          const g = ctx.createLinearGradient(x - bw, 0, x + bw, 0);
          g.addColorStop(0, 'rgba(255,240,210,0)');
          g.addColorStop(0.5, `rgba(255,240,210,${0.16 * k})`);
          g.addColorStop(1, 'rgba(255,240,210,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x - bw, -diag, bw * 2, diag * 2);
        }
        ctx.restore();
      },
    },
  },
  {
    id: 'softLeak', name: 'Vazamento suave', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const m = Math.max(W, H);
        const blobs = [
          [W * (0.0 + 0.15 * Math.sin(0.25 * t)), H * (0.3 + 0.2 * Math.sin(0.18 * t)), '255,170,120'],
          [W * (1.0 - 0.15 * Math.sin(0.22 * t + 1)), H * (0.75 + 0.15 * Math.sin(0.2 * t + 2)), '255,140,170'],
        ];
        for (const [x, y, c] of blobs) {
          ctx.fillStyle = radial(ctx, x, y, m * 0.55, [[0, `rgba(${c},${0.3 * k})`], [1, `rgba(${c},0)`]]);
          ctx.fillRect(0, 0, W, H);
        }
      },
    },
  },
  {
    id: 'softBokeh', name: 'Bokeh suave', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const pal = ['255,220,170', '255,200,210', '210,230,255'];
        for (let i = 0; i < 8; i++) {
          const r = m * (0.08 + 0.08 * rnd(seed, i, 1));
          const span = H + r * 2;
          const x = W * rnd(seed, i, 2) + Math.sin(t * 0.15 + i) * m * 0.04;
          const y = ((((H * rnd(seed, i, 3) - t * H * 0.01 * (1 + rnd(seed, i, 4))) % span) + span) % span) - r;
          const c = pal[i % pal.length];
          ctx.fillStyle = radial(ctx, x, y, r, [[0, `rgba(${c},${0.12 * k})`], [0.75, `rgba(${c},${0.1 * k})`], [1, `rgba(${c},0)`]]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        }
      },
    },
  },
  {
    id: 'haze', name: 'Névoa luminosa', cat: 'softlight',
    ops: [{ op: 'contrast', v: 0.92 }, { op: 'brightness', v: 1.04 }],
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const g = ctx.createLinearGradient(0, 0, 0, H * 0.65);
        g.addColorStop(0, `rgba(255,250,240,${0.22 * k * (0.9 + 0.1 * Math.sin(0.5 * t))})`);
        g.addColorStop(1, 'rgba(255,250,240,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'edgeGlow', name: 'Luz nas bordas', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const R = Math.hypot(W / 2, H / 2), a = 0.22 * k * (0.85 + 0.15 * Math.sin(0.8 * t));
        ctx.fillStyle = radial(ctx, W / 2, H / 2, R, [[0, 'rgba(255,248,235,0)'], [0.55, 'rgba(255,248,235,0)'], [1, `rgba(255,248,235,${a})`]]);
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'dawn', name: 'Amanhecer', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k) {
        const a = 0.3 * k * Math.min(1, 0.4 + (D > 0 ? t / D : 0));
        const g = ctx.createLinearGradient(0, H, 0, H * 0.3);
        g.addColorStop(0, `rgba(255,170,90,${a})`);
        g.addColorStop(1, 'rgba(255,170,90,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      },
    },
  },
  {
    id: 'sparkSoft', name: 'Brilhos suaves', cat: 'softlight',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        for (let i = 0; i < 10; i++) {
          const tw = 0.5 + 0.5 * Math.sin(t * (0.8 + 1.2 * rnd(seed, i, 1)) + TAU * rnd(seed, i, 2));
          const r = m * (0.012 + 0.02 * rnd(seed, i, 3)) * (0.6 + 0.4 * tw);
          const x = rnd(seed, i, 4) * W, y = rnd(seed, i, 5) * H;
          ctx.fillStyle = radial(ctx, x, y, r * 3, [[0, `rgba(255,255,245,${0.6 * k * tw})`], [0.3, `rgba(255,245,220,${0.2 * k * tw})`], [1, 'rgba(255,245,220,0)']]);
          ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
        }
      },
    },
  },
);
setLayerRes({ goldenHour: 0.25, heavenly: 0.35, windowLight: 0.35, softLeak: 0.25, softBokeh: 0.3, haze: 0.25, edgeGlow: 0.25, dawn: 0.25, sparkSoft: 0.5 });


// =====================================================================================
// v1.8 — Elementos (fogo, explosão, impacto, raios, água), Distorção e mais movimento de câmera
// =====================================================================================
FX_CATS.splice(FX_CATS.findIndex((c) => c.id === 'camera') + 1, 0, { id: 'elements', name: 'Elementos' });
FX_CATS.splice(FX_CATS.findIndex((c) => c.id === 'glitch') + 1, 0, { id: 'distort', name: 'Distorção' });

const sm01 = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
// cor do fogo pela idade (0 = nasce quente, 1 = some): branco-amarelo → laranja → vermelho escuro
const FOGO = [[0, [255, 248, 215]], [0.16, [255, 214, 92]], [0.42, [255, 128, 32]], [0.72, [205, 44, 12]], [1, [70, 12, 6]]];
function fogoRgb(a) {
  a = clamp01(a);
  for (let i = 1; i < FOGO.length; i++) {
    if (a <= FOGO[i][0]) {
      const [p0, c0] = FOGO[i - 1], [p1, c1] = FOGO[i];
      const f = (a - p0) / (p1 - p0);
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return FOGO[FOGO.length - 1][1];
}
// mancha redonda suave (centro forte, borda transparente)
function mancha(ctx, x, y, r, cor, a, meio = 0.45) {
  if (a <= 0.003 || r <= 0.5) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(cor, a));
  g.addColorStop(meio, rgba(cor, a * 0.55));
  g.addColorStop(1, rgba(cor, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// Canvas de rascunho reaproveitado (camadas que precisam desenhar à parte e depois suavizar).
const rascunhos = new Map();
function rascunho(W, H, id = 0) {
  let c = rascunhos.get(id);
  if (!c) { c = document.createElement('canvas'); rascunhos.set(id, c); }
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  x.filter = 'none';
  x.clearRect(0, 0, W, H);
  return x;
}
// desenha num rascunho e passa para ctx suavizado (desfoque) + uma cópia nítida por cima (núcleo)
function suave(ctx, W, H, blurPx, modo, nitido, desenha, id = 0) {
  const b = rascunho(W, H, id);
  desenha(b);
  ctx.save();
  ctx.globalCompositeOperation = modo;
  ctx.filter = `blur(${Math.max(0.5, blurPx).toFixed(1)}px)`;
  ctx.drawImage(b.canvas, 0, 0);
  ctx.filter = 'none';
  if (nitido > 0) { ctx.globalAlpha *= nitido; ctx.drawImage(b.canvas, 0, 0); }
  ctx.restore();
}

// Chamas subindo a partir de uma linha (base): partículas agrupadas em "línguas" de fogo que tremulam;
// cada partícula nasce quente (branco-amarelo) na base, sobe afinando em direção à ponta da língua,
// esfria (laranja → vermelho) e some. Desenhadas esticadas na vertical e suavizadas.
function chamas(ctx, W, H, t, k, seed, { n, x0, y0, x1, y1, alt, larg, salto = 0 }) {
  const m = Math.min(W, H);
  const base = Math.hypot(x1 - x0, y1 - y0);
  const nl = Math.max(3, Math.round(base / (larg * 2.4)));
  suave(ctx, W, H, m * 0.007, 'lighter', 0.5, (b) => {
    b.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const vida = 0.55 + 0.55 * rnd(seed, i + salto, 1);
      const fase = t / vida + rnd(seed, i + salto, 2);
      const ph = fase % 1;
      const ciclo = Math.floor(fase);
      const lg = Math.floor(rnd(seed, i + salto + ciclo * 131, 7) * nl);
      const meio = (lg + 0.5 + 0.35 * Math.sin(t * 0.7 + lg * 1.3)) / nl;          // a língua anda devagar
      const u = meio + (rnd(seed, i + salto + ciclo * 131, 3) - 0.5) * (1.1 / nl);
      const bx = x0 + (x1 - x0) * u, by = y0 + (y1 - y0) * u;
      const cx = x0 + (x1 - x0) * meio;
      // altura da língua tremula (cada língua no seu ritmo)
      const altL = alt * (0.55 + 0.55 * rnd(seed, lg + salto, 8)) * (0.8 + 0.2 * Math.sin(t * (6 + 4 * rnd(seed, lg + salto, 9)) + lg * 2.1));
      const sobe = altL * (0.7 + 0.45 * rnd(seed, i + salto + ciclo * 17, 4));
      const ondula = Math.sin(t * (3 + 3 * rnd(seed, lg + salto, 5)) + lg) * m * 0.018 * ph;
      const x = bx + (cx - bx) * ph * 0.8 + ondula;   // afina em direção à ponta
      const y = by - ph * sobe;
      const r = larg * (0.45 + 0.55 * rnd(seed, i + salto, 6)) * (1 - 0.72 * ph);
      const a = Math.pow(1 - ph, 1.1) * sm01(ph * 9) * (0.32 + 0.2 * k);
      if (r < 0.5 || a < 0.004) continue;
      b.save();
      b.translate(x, y);
      b.scale(1, 1.9);
      mancha(b, 0, 0, r, fogoRgb(ph * 1.08), a, 0.5);
      b.restore();
    }
  }, 1);
}
function fagulhas(ctx, W, H, t, k, seed, n, x0, x1, yBase, alt) {
  const m = Math.min(W, H);
  for (let i = 0; i < n; i++) {
    const vida = 1.2 + 1.3 * rnd(seed, i, 11);
    const fase = t / vida + rnd(seed, i, 12);
    const ph = fase % 1, ciclo = Math.floor(fase);
    const x = x0 + (x1 - x0) * rnd(seed, i + ciclo * 53, 13) + Math.sin(t * 3 + i * 1.7) * m * 0.04 * ph;
    const y = yBase - ph * alt * (0.8 + 0.8 * rnd(seed, i, 14));
    const pisca = 0.55 + 0.45 * Math.sin(t * 23 + i * 3.1);
    mancha(ctx, x, y, m * (0.004 + 0.004 * rnd(seed, i, 15)), [255, 200, 110], (1 - ph) * pisca * (0.7 + 0.3 * k), 0.3);
  }
}

// Tremor que vai sumindo (explosão/impacto): mesmas contas na prévia e no FFmpeg (T = tempo local)
const tremorJs = (A, R, f, dec) => (t) => {
  const e = Math.exp(-dec * t);
  const s = shakeJs(A * e, R * e, f)(t);
  return { ...s, Z: 1 + 2.5 * A + 0.04 };
};
const tremorFf = (A, R, f, dec) => {
  const e = `exp(-${n4(dec)}*T)`;
  const s = shakeFf(1, 1, f);
  return { Z: n4(1 + 2.5 * A + 0.04), tx: `${n4(A)}*${e}*${s.tx.replace(/^1\*/, '')}`, ty: `${n4(A)}*${e}*${s.ty.replace(/^1\*/, '')}`, th: `${n4(R)}*${e}*${s.th.replace(/^1\*/, '')}` };
};

// ---------- Distorção: cada pixel busca a cor em (x+dx, y+dy) ----------
// js(x, y, W, H, t, D, k) → [dx, dy] (pixels no tamanho W×H dado; as contas são relativas, valem em
// qualquer resolução) · ff(D, k) → [dx, dy] em sintaxe FFmpeg com X, Y, W, H, T (filtro geq).
// A prévia remapeia os pixels numa cópia reduzida (até 720 px); a exportação usa a fórmula exata.
function distort(js, ff) {
  return {
    prev(env) {
      const { ctx, W, H, t, D, k } = env;
      const src = env.snapshot();
      const s = Math.min(1, 720 / Math.max(W, H));
      const w = Math.max(2, Math.round(W * s)), h = Math.max(2, Math.round(H * s));
      const a = env.scratch(w, h, 16);
      a.ctx.drawImage(src, 0, 0, w, h);
      let inp;
      try { inp = a.ctx.getImageData(0, 0, w, h); } catch { return; }
      const out = a.ctx.createImageData(w, h);
      const I = inp.data, O = out.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = js(x, y, w, h, t, D, k);
          let sx = Math.round(x + d[0]), sy = Math.round(y + d[1]);
          sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx;
          sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
          const i = (y * w + x) * 4, j = (sy * w + sx) * 4;
          O[i] = I[j]; O[i + 1] = I[j + 1]; O[i + 2] = I[j + 2]; O[i + 3] = 255;
        }
      }
      a.ctx.putImageData(out, 0, 0);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(a.canvas, 0, 0, W, H);
      ctx.restore();
    },
    ff({ inL, outL, D, k }) {
      const [ex, ey] = ff(D, k);
      const p = (pl) => `${pl}(X+(${ex}),Y+(${ey}))`;
      return `[${inL}]format=gbrp,geq=r='${p('r')}':g='${p('g')}':b='${p('b')}'[${outL}]`;
    },
  };
}
// expressões auxiliares (FFmpeg): distância ao centro, menor lado
const fR = 'hypot(X-W/2,Y-H/2)';
const fM = 'min(W,H)';

EFFECTS.push(
  // ---------------- Elementos ----------------
  {
    id: 'fire', name: 'Fogo', cat: 'elements',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const entra = sm01(t / 0.4);
        const alt = H * (0.2 + 0.22 * k);
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createLinearGradient(0, H, 0, H - alt * 1.3);
        g.addColorStop(0, `rgba(255,110,25,${0.5 * entra * (0.6 + 0.4 * k)})`);
        g.addColorStop(1, 'rgba(255,70,15,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, H - alt * 1.3, W, alt * 1.3);
        ctx.globalAlpha = entra;
        chamas(ctx, W, H, t, k, seed, { n: Math.round(150 + 130 * k), x0: -m * 0.05, y0: H + m * 0.03, x1: W + m * 0.05, y1: H + m * 0.03, alt, larg: m * 0.07 });
        fagulhas(ctx, W, H, t, k, seed, Math.round(12 + 18 * k), 0, W, H, alt * 1.6);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      },
    },
  },
  {
    id: 'fireFrame', name: 'Moldura de fogo', cat: 'elements',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const entra = sm01(t / 0.4);
        const alt = m * (0.16 + 0.12 * k);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = entra;
        // brilho nas bordas
        for (const [x, y, w, h, gx0, gy0, gx1, gy1] of [
          [0, H - alt, W, alt, 0, H, 0, H - alt], [0, 0, alt, H, 0, 0, alt, 0], [W - alt, 0, alt, H, W, 0, W - alt, 0], [0, 0, W, alt * 0.6, 0, 0, 0, alt * 0.6],
        ]) {
          const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
          g.addColorStop(0, `rgba(255,100,20,${0.38 * (0.6 + 0.4 * k)})`);
          g.addColorStop(1, 'rgba(255,70,10,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, w, h);
        }
        const n = Math.round(80 + 70 * k);
        chamas(ctx, W, H, t, k, seed, { n, x0: 0, y0: H + m * 0.02, x1: W, y1: H + m * 0.02, alt, larg: m * 0.06 });
        chamas(ctx, W, H, t, k, seed, { n: Math.round(n * 0.8), x0: -m * 0.01, y0: H, x1: -m * 0.01, y1: 0, alt: alt * 0.9, larg: m * 0.05, salto: 1000 });
        chamas(ctx, W, H, t, k, seed, { n: Math.round(n * 0.8), x0: W + m * 0.01, y0: H, x1: W + m * 0.01, y1: 0, alt: alt * 0.9, larg: m * 0.05, salto: 2000 });
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      },
    },
  },
  {
    id: 'explosion', name: 'Explosão', cat: 'elements', dur: 2.5, thumbT: 0.3,
    ...camera((t, D, k) => tremorJs(0.03 * k, 0.012 * k, 1.3, 3.5)(t), (D, k) => tremorFf(0.03 * k, 0.012 * k, 1.3, 3.5)),
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const cx = W * (0.5 + 0.1 * (rnd(seed, 1, 1) - 0.5)), cy = H * (0.55 + 0.06 * (rnd(seed, 1, 2) - 0.5));
        const fim = Math.max(1.2, D);
        const some = 1 - sm01((t - (fim - 0.6)) / 0.6);           // tudo some no fim do clipe
        const R = m * (0.22 + 0.16 * k) * (1 - Math.exp(-t * 5));
        // fumaça escura (fica depois do fogo e sobe)
        const nf = 26;
        suave(ctx, W, H, m * 0.012, 'source-over', 0.35, (ctx) => { for (let i = 0; i < nf; i++) {
          const ang = TAU * rnd(seed, i, 21), dist = Math.sqrt(rnd(seed, i, 22));
          const sobe = m * (0.05 + 0.12 * rnd(seed, i, 23)) * t;
          const x = cx + Math.cos(ang) * dist * R * 1.15, y = cy + Math.sin(ang) * dist * R * 0.9 - sobe;
          const r = m * (0.07 + 0.08 * rnd(seed, i, 24)) * (0.5 + 0.9 * (1 - Math.exp(-t * 2.5)));
          const a = sm01((t - 0.12) / 0.35) * 0.55 * some;
          mancha(ctx, x, y, r, [38 + 20 * rnd(seed, i, 25), 34, 32], a, 0.55);
        } }, 2);
        // bola de fogo
        const nb = 40;
        suave(ctx, W, H, m * 0.008, 'lighter', 0.45, (ctx) => { ctx.globalCompositeOperation = 'lighter'; for (let i = 0; i < nb; i++) {
          const ang = TAU * rnd(seed, i, 31), dist = Math.pow(rnd(seed, i, 32), 0.6);
          const x = cx + Math.cos(ang) * dist * R, y = cy + Math.sin(ang) * dist * R * 0.85 - m * 0.04 * t;
          const r = m * (0.05 + 0.06 * rnd(seed, i, 33)) * (0.4 + (1 - Math.exp(-t * 4)));
          const calor = Math.exp(-t * (1.6 + 1.4 * dist));
          const a = clamp01(calor * 1.3) * (0.55 + 0.25 * k) * some;
          mancha(ctx, x, y, r, fogoRgb(1 - calor), a);
        } }, 3);
        ctx.globalCompositeOperation = 'lighter';
        // fagulhas voando (com gravidade)
        const nd = Math.round(26 + 30 * k);
        for (let i = 0; i < nd; i++) {
          const ang = TAU * rnd(seed, i, 41), v = m * (0.6 + 1.4 * rnd(seed, i, 42));
          const tt = Math.min(t, 1.6);
          const x = cx + Math.cos(ang) * v * tt, y = cy + Math.sin(ang) * v * tt * 0.8 + 0.5 * m * 1.4 * tt * tt;
          const a = (1 - tt / 1.6) * (0.85 + 0.15 * k) * some;
          if (a <= 0.01) continue;
          const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v * 0.8 + m * 1.4 * tt;
          ctx.strokeStyle = rgba([255, 190, 90], a);
          ctx.lineWidth = Math.max(1, m * 0.004);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - vx * 0.03, y - vy * 0.03); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
        // onda de choque
        if (t < 0.55) {
          const p = t / 0.55;
          ctx.strokeStyle = `rgba(255,240,220,${(0.55 * (1 - p)).toFixed(3)})`;
          ctx.lineWidth = m * 0.025 * (1 - p) + 1;
          ctx.beginPath(); ctx.ellipse(cx, cy, m * (0.08 + 0.9 * p), m * (0.06 + 0.6 * p), 0, 0, TAU); ctx.stroke();
        }
        // clarão
        const fl = 1 - t / 0.2;
        if (fl > 0) { ctx.fillStyle = `rgba(255,246,225,${(0.85 * fl * (0.6 + 0.4 * k)).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
      },
    },
  },
  {
    id: 'impactBurst', name: 'Impacto', cat: 'elements', dur: 1, thumbT: 0.1,
    ...camera((t, D, k) => tremorJs(0.022 * k, 0.01 * k, 1.6, 5)(t), (D, k) => tremorFf(0.022 * k, 0.01 * k, 1.6, 5)),
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H), cx = W / 2, cy = H / 2;
        const fl = 1 - t / 0.12;
        if (fl > 0) { ctx.fillStyle = `rgba(255,255,255,${(0.9 * fl).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
        for (let r = 0; r < 2; r++) {
          const p = (t - r * 0.08) / 0.45;
          if (p <= 0 || p >= 1) continue;
          ctx.strokeStyle = `rgba(255,255,255,${(0.7 * (1 - p)).toFixed(3)})`;
          ctx.lineWidth = m * 0.02 * (1 - p) + 1;
          ctx.beginPath(); ctx.arc(cx, cy, m * (0.05 + 0.75 * sm01(p)), 0, TAU); ctx.stroke();
        }
        // linhas de impacto (estilo mangá), piscando em janelas de 1/15 s
        if (t < 0.5) {
          const w = Math.floor(t * 15), a = (1 - t / 0.5) * (0.6 + 0.4 * k);
          const n = 40, R0 = Math.hypot(W, H) * 0.55;
          ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
          for (let i = 0; i < n; i++) {
            const ang = TAU * (i + rnd(seed, i, w)) / n;
            const r1 = m * (0.18 + 0.2 * rnd(seed, i, w + 50));
            const largura = 0.012 + 0.02 * rnd(seed, i, w + 90);
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang - largura) * R0, cy + Math.sin(ang - largura) * R0);
            ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
            ctx.lineTo(cx + Math.cos(ang + largura) * R0, cy + Math.sin(ang + largura) * R0);
            ctx.closePath(); ctx.fill();
          }
        }
      },
    },
  },
  {
    id: 'lightning', name: 'Raios', cat: 'elements', thumbT: 0.04,
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const periodo = 1.1 - 0.4 * k;
        const n = Math.floor(t / periodo), dt = t - n * periodo;
        if (dt > 0.32) return;
        // pisca duas vezes, como raio de verdade
        const br = dt < 0.06 ? 1 : dt < 0.1 ? 0.25 : dt < 0.18 ? 0.85 : Math.max(0, 1 - (dt - 0.18) / 0.14);
        ctx.fillStyle = `rgba(200,210,255,${(0.35 * br).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        const raio = (x, y, ang, comp, larg, nivel, sem) => {
          ctx.lineCap = 'round';
          let px = x, py = y;
          const passos = 14;
          const pts = [[px, py]];
          for (let j = 1; j <= passos; j++) {
            const a = ang + (rnd(sem, j, 1) - 0.5) * 0.9;
            px += Math.cos(a) * comp / passos; py += Math.sin(a) * comp / passos;
            pts.push([px, py]);
            if (nivel < 2 && rnd(sem, j, 2) > 0.82) raio(px, py, a + (rnd(sem, j, 3) - 0.5) * 1.4, comp * 0.4, larg * 0.55, nivel + 1, sem * 7 + j);
          }
          for (const [lw, cor] of [[larg * 6, `rgba(120,140,255,${(0.25 * br).toFixed(3)})`], [larg * 2.5, `rgba(180,200,255,${(0.55 * br).toFixed(3)})`], [larg, `rgba(255,255,255,${br.toFixed(3)})`]]) {
            ctx.strokeStyle = cor; ctx.lineWidth = lw;
            ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
            for (const p of pts) ctx.lineTo(p[0], p[1]);
            ctx.stroke();
          }
        };
        const sem = (seed ^ (n * 2654435761)) >>> 0;
        const x0 = W * (0.2 + 0.6 * rnd(sem, 1, 1));
        raio(x0, -m * 0.02, Math.PI / 2 + (rnd(sem, 1, 2) - 0.5) * 0.5, H * (0.6 + 0.35 * rnd(sem, 1, 3)), Math.max(1.5, m * 0.004 * (0.7 + 0.6 * k)), 0, sem);
      },
    },
  },
  {
    id: 'sparks', name: 'Faíscas', cat: 'elements',
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const n = Math.round(60 + 90 * k);
        const ox = W / 2, oy = H * 0.98;
        ctx.globalCompositeOperation = 'lighter';
        mancha(ctx, ox, oy, m * 0.12, [255, 170, 70], 0.5 * (0.6 + 0.4 * k));
        for (let i = 0; i < n; i++) {
          const vida = 0.6 + 0.7 * rnd(seed, i, 1);
          const fase = t / vida + rnd(seed, i, 2);
          const ph = fase % 1, ciclo = Math.floor(fase);
          const ang = -Math.PI / 2 + (rnd(seed, i + ciclo * 31, 3) - 0.5) * 1.6;
          const v = m * (0.9 + 1.2 * rnd(seed, i + ciclo * 7, 4));
          const tt = ph * vida;
          const x = ox + Math.cos(ang) * v * tt, y = oy + Math.sin(ang) * v * tt + 0.5 * m * 2.2 * tt * tt;
          const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v + m * 2.2 * tt;
          const a = (1 - ph) * (0.8 + 0.2 * k);
          ctx.strokeStyle = rgba(fogoRgb(ph * 0.6), a);
          ctx.lineWidth = Math.max(1.2, m * 0.005);
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - vx * 0.035, y - vy * 0.035); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
      },
    },
  },
  {
    id: 'smoke', name: 'Fumaça', cat: 'elements',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const entra = sm01(t / 0.8);
        const n = Math.round(18 + 22 * k);
        for (let i = 0; i < n; i++) {
          const vida = 4 + 3 * rnd(seed, i, 1);
          const fase = t / vida + rnd(seed, i, 2);
          const ph = fase % 1, ciclo = Math.floor(fase);
          const x = W * rnd(seed, i + ciclo * 19, 3) + Math.sin(t * 0.4 + i) * m * 0.08 + ph * m * 0.15 * (rnd(seed, i, 4) - 0.5);
          const y = H + m * 0.1 - ph * H * (0.55 + 0.4 * rnd(seed, i, 5));
          const r = m * (0.12 + 0.12 * rnd(seed, i, 6)) * (0.6 + ph);
          const a = Math.sin(Math.PI * ph) * (0.22 + 0.18 * k) * entra;
          const tom = 150 + 60 * rnd(seed, i, 7);
          mancha(ctx, x, y, r, [tom, tom, tom + 6], a, 0.5);
        }
      },
    },
  },
  {
    id: 'speedLines', name: 'Linhas de velocidade', cat: 'elements',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H), cx = W / 2, cy = H / 2;
        const w = Math.floor(t * 12);
        const n = Math.round(50 + 50 * k), R0 = Math.hypot(W, H) * 0.6;
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        for (let i = 0; i < n; i++) {
          const ang = TAU * (i + rnd(seed, i, w)) / n;
          const r1 = m * (0.3 + 0.22 * rnd(seed, i, w + 40)) * (1.15 - 0.3 * k);
          const larg = 0.004 + 0.01 * rnd(seed, i, w + 80);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang - larg) * R0, cy + Math.sin(ang - larg) * R0);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.lineTo(cx + Math.cos(ang + larg) * R0, cy + Math.sin(ang + larg) * R0);
          ctx.closePath(); ctx.fill();
        }
      },
    },
  },
  {
    id: 'underwater', name: 'Debaixo d’água', cat: 'elements',
    ops: [{ op: 'saturate', v: 0.85 }, { op: 'hue', v: -12 }, { op: 'brightness', v: 0.92 }],
    ...distort(
      (x, y, W, H, t, D, k) => {
        const m = Math.min(W, H);
        return [0.006 * k * m * Math.sin(TAU * (y / m * 2.2 + t * 0.6)), 0.004 * k * m * Math.sin(TAU * (x / m * 1.8 + t * 0.45) + 1)];
      },
      (D, k) => [`${n4(0.006 * k)}*${fM}*sin(${n4(TAU)}*(Y/${fM}*2.2+T*0.6))`, `${n4(0.004 * k)}*${fM}*sin(${n4(TAU)}*(X/${fM}*1.8+T*0.45)+1)`],
    ),
    layer: {
      blend: 'screen',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        // tom azul-esverdeado e luz vindo de cima
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, `rgba(40,150,170,${0.35 * k})`);
        g.addColorStop(1, `rgba(0,40,80,${0.15 * k})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        // reflexos de luz (cáusticas) ondulando
        ctx.lineWidth = Math.max(1, m * 0.006);
        for (let i = 0; i < 9; i++) {
          ctx.strokeStyle = `rgba(190,255,250,${(0.07 + 0.05 * k).toFixed(3)})`;
          ctx.beginPath();
          for (let x = -20; x <= W + 20; x += Math.max(6, W / 60)) {
            const y = H * (0.05 + 0.1 * i) + Math.sin(x / m * 7 + t * 1.3 + i * 1.9) * m * 0.03 + Math.sin(x / m * 3.1 - t * 0.9 + i) * m * 0.02;
            if (x < 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        // bolhas subindo
        for (let i = 0; i < Math.round(10 + 14 * k); i++) {
          const vida = 3 + 3 * rnd(seed, i, 1);
          const fase = t / vida + rnd(seed, i, 2);
          const ph = fase % 1, ciclo = Math.floor(fase);
          const r = m * (0.006 + 0.012 * rnd(seed, i, 3));
          const x = W * rnd(seed, i + ciclo * 11, 4) + Math.sin(t * 2 + i) * m * 0.015;
          const y = H + r - ph * (H + r * 2);
          ctx.strokeStyle = 'rgba(220,255,255,0.55)';
          ctx.lineWidth = Math.max(1, r * 0.18);
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
          mancha(ctx, x - r * 0.35, y - r * 0.35, r * 0.35, [255, 255, 255], 0.7);
        }
      },
    },
  },
  {
    id: 'lensDrops', name: 'Gotas na lente', cat: 'elements',
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H);
        const n = Math.round(14 + 26 * k);
        for (let i = 0; i < n; i++) {
          const nasce = rnd(seed, i, 1) * Math.max(0.5, D * 0.6);
          if (t < nasce) continue;
          const r = m * (0.012 + 0.03 * rnd(seed, i, 2));
          const escorre = rnd(seed, i, 3) > 0.65 ? Math.max(0, t - nasce - 0.6) * m * (0.05 + 0.1 * rnd(seed, i, 4)) : 0;
          const x = W * rnd(seed, i, 5), y = H * rnd(seed, i, 6) + escorre;
          const a = sm01((t - nasce) / 0.15);
          // rastro de quem escorre
          if (escorre > 0) {
            const g = ctx.createLinearGradient(x, y - escorre, x, y);
            g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${(0.12 * a).toFixed(3)})`);
            ctx.fillStyle = g; ctx.fillRect(x - r * 0.35, y - escorre, r * 0.7, escorre);
          }
          // corpo da gota: borda escura, centro claro e brilho
          const g = ctx.createRadialGradient(x, y + r * 0.2, r * 0.2, x, y, r);
          g.addColorStop(0, `rgba(255,255,255,${(0.10 * a).toFixed(3)})`);
          g.addColorStop(0.75, `rgba(220,235,255,${(0.16 * a).toFixed(3)})`);
          g.addColorStop(0.92, `rgba(0,0,0,${(0.28 * a).toFixed(3)})`);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.ellipse(x, y, r, r * 1.08, 0, 0, TAU); ctx.fill();
          mancha(ctx, x - r * 0.38, y - r * 0.42, r * 0.28, [255, 255, 255], 0.85 * a, 0.3);
        }
      },
    },
  },
  {
    id: 'splash', name: 'Respingo', cat: 'elements', dur: 1.5, thumbT: 0.35,
    layer: {
      blend: 'normal',
      draw(ctx, W, H, t, D, k, seed) {
        const m = Math.min(W, H), ox = W / 2, oy = H * 0.92;
        const n = Math.round(40 + 50 * k);
        for (let i = 0; i < n; i++) {
          const ang = -Math.PI / 2 + (rnd(seed, i, 1) - 0.5) * 2.2;
          const v = m * (0.8 + 1.4 * rnd(seed, i, 2));
          const tt = Math.max(0, t - 0.05 * rnd(seed, i, 3));
          const x = ox + Math.cos(ang) * v * tt, y = oy + Math.sin(ang) * v * tt + 0.5 * m * 3 * tt * tt;
          if (y > H + 20) continue;
          const r = m * (0.006 + 0.012 * rnd(seed, i, 4)) * (1 - 0.3 * tt);
          const a = clamp01(1.4 - tt) * (0.75 + 0.25 * k);
          ctx.fillStyle = `rgba(210,235,255,${(0.75 * a).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
          mancha(ctx, x - r * 0.3, y - r * 0.3, r * 0.45, [255, 255, 255], a);
        }
        // coroa de água na base
        if (t < 0.7) {
          const p = t / 0.7;
          ctx.strokeStyle = `rgba(220,240,255,${(0.6 * (1 - p)).toFixed(3)})`;
          ctx.lineWidth = m * 0.01 * (1 - p) + 1;
          ctx.beginPath(); ctx.ellipse(ox, oy, m * (0.05 + 0.4 * p), m * (0.012 + 0.08 * p), 0, 0, TAU); ctx.stroke();
        }
      },
    },
  },

  // ---------------- Distorção ----------------
  {
    id: 'ripple', name: 'Ondulação', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const m = Math.min(W, H), ux = x - W / 2, uy = y - H / 2, r = Math.hypot(ux, uy) + 1e-3;
        const d = 0.012 * k * m * Math.sin(TAU * (r / (0.09 * m) - 1.4 * t));
        return [(d * ux) / r, (d * uy) / r];
      },
      (D, k) => {
        const d = `${n4(0.012 * k)}*${fM}*sin(${n4(TAU)}*((${fR})/(0.09*${fM})-1.4*T))`;
        return [`${d}*(X-W/2)/(${fR}+0.001)`, `${d}*(Y-H/2)/(${fR}+0.001)`];
      },
    ),
  },
  {
    id: 'swirl', name: 'Redemoinho', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const m = Math.min(W, H), ux = x - W / 2, uy = y - H / 2, r = Math.hypot(ux, uy), RR = 0.6 * m;
        if (r >= RR) return [0, 0];
        const th = 2.8 * k * Math.sin(Math.PI * clamp01(t / Math.max(0.1, D))) * (1 - r / RR) * (1 - r / RR);
        const c = Math.cos(th), s = Math.sin(th);
        return [ux * c - uy * s - ux, ux * s + uy * c - uy];
      },
      (D, k) => {
        const th = `if(lt(${fR},0.6*${fM}),${n4(2.8 * k)}*sin(PI*clip(T/${n4(Math.max(0.1, D))},0,1))*pow(1-(${fR})/(0.6*${fM}),2),0)`;
        return [`(X-W/2)*cos(${th})-(Y-H/2)*sin(${th})-(X-W/2)`, `(X-W/2)*sin(${th})+(Y-H/2)*cos(${th})-(Y-H/2)`];
      },
    ),
  },
  {
    id: 'heat', name: 'Calor', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const m = Math.min(W, H), a = 0.004 * k * m * (0.4 + 0.6 * (y / H));
        return [a * Math.sin(TAU * (y / m * 9 - t * 2.3)) * Math.sin(TAU * (x / m * 3 + t * 0.7)), 0.6 * a * Math.sin(TAU * (x / m * 7 + t * 1.9))];
      },
      (D, k) => {
        const a = `${n4(0.004 * k)}*${fM}*(0.4+0.6*Y/H)`;
        return [`${a}*sin(${n4(TAU)}*(Y/${fM}*9-T*2.3))*sin(${n4(TAU)}*(X/${fM}*3+T*0.7))`, `0.6*${a}*sin(${n4(TAU)}*(X/${fM}*7+T*1.9))`];
      },
    ),
  },
  {
    id: 'fisheye', name: 'Olho de peixe', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const ux = x - W / 2, uy = y - H / 2, R = Math.hypot(W, H) / 2, rho = Math.min(1, Math.hypot(ux, uy) / R);
        const f = 1 - 0.5 * k * (1 - rho * rho);
        return [ux * (f - 1), uy * (f - 1)];
      },
      (D, k) => {
        const f = `(1-${n4(0.5 * k)}*(1-pow(min(1,${fR}/(hypot(W,H)/2)),2)))`;
        return [`(X-W/2)*(${f}-1)`, `(Y-H/2)*(${f}-1)`];
      },
    ),
  },
  {
    id: 'melt', name: 'Derreter', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const m = Math.min(W, H), p = clamp01(t / Math.max(0.1, D));
        const pingo = 0.55 + 0.45 * Math.sin(x / m * 23) * Math.sin(x / m * 7.3 + 1);
        return [0, -0.35 * k * H * Math.pow(p, 1.6) * pingo];
      },
      (D, k) => [`0`, `-${n4(0.35 * k)}*H*pow(clip(T/${n4(Math.max(0.1, D))},0,1),1.6)*(0.55+0.45*sin(X/${fM}*23)*sin(X/${fM}*7.3+1))`],
    ),
  },
  {
    id: 'jelly', name: 'Gelatina', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => [0.03 * k * Math.min(W, H) * Math.sin(TAU * 1.8 * t) * (y / H - 0.5) * 2 * Math.cos(TAU * 0.6 * y / H), 0],
      (D, k) => [`${n4(0.03 * k)}*${fM}*sin(${n4(TAU * 1.8)}*T)*(Y/H-0.5)*2*cos(${n4(TAU * 0.6)}*Y/H)`, '0'],
    ),
  },
  {
    id: 'breatheStretch', name: 'Respirar', cat: 'distort',
    ...distort(
      (x, y, W, H, t, D, k) => {
        const s = 1 + 0.08 * k * Math.sin(TAU * 0.9 * t);
        return [(x - W / 2) * (1 / s - 1), (y - H / 2) * (s - 1)];
      },
      (D, k) => {
        const s = `(1+${n4(0.08 * k)}*sin(${n4(TAU * 0.9)}*T))`;
        return [`(X-W/2)*(1/${s}-1)`, `(Y-H/2)*(${s}-1)`];
      },
    ),
  },

  // ---------------- Câmera (movimento) ----------------
  {
    id: 'handheld', name: 'Câmera na mão', cat: 'camera',
    ...camera((t, D, k, W, H) => ({
      Z: coverZoom(0.012 * k, W, H) + 0.04 * k,
      tx: 0.012 * k * (Math.sin(TAU * 0.31 * t) + 0.5 * Math.sin(TAU * 0.73 * t + 1.1)),
      ty: 0.01 * k * (Math.sin(TAU * 0.27 * t + 0.6) + 0.5 * Math.sin(TAU * 0.81 * t + 2.3)),
      th: 0.008 * k * Math.sin(TAU * 0.21 * t + 0.3),
    }), (D, k, W, H) => ({
      Z: n4(coverZoom(0.012 * k, W, H) + 0.04 * k),
      tx: `${n4(0.012 * k)}*(sin(${n4(TAU * 0.31)}*T)+0.5*sin(${n4(TAU * 0.73)}*T+1.1))`,
      ty: `${n4(0.01 * k)}*(sin(${n4(TAU * 0.27)}*T+0.6)+0.5*sin(${n4(TAU * 0.81)}*T+2.3))`,
      th: `${n4(0.008 * k)}*sin(${n4(TAU * 0.21)}*T+0.3)`,
    })),
  },
  {
    id: 'camBounce', name: 'Pulo', cat: 'camera',
    ...camera((t, D, k) => {
      const ph = (t * 1.6) % 1;
      return { Z: 1 + 0.06 * k + 0.05 * k * Math.exp(-ph * 6), tx: 0, ty: -0.03 * k * Math.exp(-ph * 5) * Math.cos(ph * 12), th: 0 };
    }, (D, k) => {
      const ph = `(T*1.6-floor(T*1.6))`;
      return { Z: `${n4(1 + 0.06 * k)}+${n4(0.05 * k)}*exp(-${ph}*6)`, ty: `-${n4(0.03 * k)}*exp(-${ph}*5)*cos(${ph}*12)` };
    }),
  },
  {
    id: 'dramaZoom', name: 'Zoom dramático', cat: 'camera',
    ...camera((t, D, k) => ({ Z: 1 + 0.35 * k * ease(clamp01(t / Math.max(0.1, D))), tx: 0, ty: 0, th: 0 }),
      (D, k) => {
        const p = `clip(T/${n4(Math.max(0.1, D))},0,1)`;
        return { Z: `1+${n4(0.35 * k)}*(${p}*${p}*(3-2*${p}))` };
      }),
  },
);
setLayerRes({ fire: 0.5, fireFrame: 0.5, smoke: 0.35, underwater: 0.5, sparks: 0.6, explosion: 0.6 });

// =====================================================================================
// Distorções das transições (masktrans.js): começam e terminam em zero, com o pico no meio
// =====================================================================================
const picoJs = (t, D) => Math.sin(Math.PI * clamp01(t / Math.max(0.05, D)));
const picoFf = (D) => `sin(PI*clip(T/${n4(Math.max(0.05, D))},0,1))`;
export const TRANS_FX = {
  tfSwirl: distort(
    (x, y, W, H, t, D) => {
      const m = Math.min(W, H), ux = x - W / 2, uy = y - H / 2, q = Math.max(0, 1 - Math.hypot(ux, uy) / (0.95 * m));
      const th = 5 * picoJs(t, D) * q * q, c = Math.cos(th), s = Math.sin(th);
      return [ux * c - uy * s - ux, ux * s + uy * c - uy];
    },
    (D) => {
      const th = `(5*${picoFf(D)}*pow(max(0,1-(${fR})/(0.95*${fM})),2))`;
      return [`(X-W/2)*cos(${th})-(Y-H/2)*sin(${th})-(X-W/2)`, `(X-W/2)*sin(${th})+(Y-H/2)*cos(${th})-(Y-H/2)`];
    },
  ),
  tfDrop: distort(
    (x, y, W, H, t, D) => {
      const m = Math.min(W, H), ux = x - W / 2, uy = y - H / 2, r = Math.hypot(ux, uy);
      const a = (0.055 * m * picoJs(t, D) * Math.sin(r / m * 26 - 16 * t / D)) / Math.max(r, 1);
      return [ux * a, uy * a];
    },
    (D) => {
      const a = `(0.055*${fM}*${picoFf(D)}*sin((${fR})/${fM}*26-16*T/${n4(D)})/max(${fR},1))`;
      return [`(X-W/2)*${a}`, `(Y-H/2)*${a}`];
    },
  ),
  tfLiquid: distort(
    (x, y, W, H, t, D) => {
      const m = Math.min(W, H), a = 0.11 * m * picoJs(t, D), q = t / D;
      return [a * Math.sin(y / m * 9 + 5 * q + 1.4 * Math.sin(x / m * 5)), a * Math.sin(x / m * 8 - 4 * q + 1.6 * Math.sin(y / m * 6))];
    },
    (D) => {
      const a = `0.11*${fM}*${picoFf(D)}`, q = `(T/${n4(D)})`;
      return [`${a}*sin(Y/${fM}*9+5*${q}+1.4*sin(X/${fM}*5))`, `${a}*sin(X/${fM}*8-4*${q}+1.6*sin(Y/${fM}*6))`];
    },
  ),
  tfBulge: distort(
    (x, y, W, H, t, D) => {
      const m = Math.min(W, H), ux = x - W / 2, uy = y - H / 2, a = -0.85 * picoJs(t, D) * Math.exp(-((Math.hypot(ux, uy) / (0.55 * m)) ** 2));
      return [ux * a, uy * a];
    },
    (D) => {
      const a = `(-0.85*${picoFf(D)}*exp(-pow((${fR})/(0.55*${fM}),2)))`;
      return [`(X-W/2)*${a}`, `(Y-H/2)*${a}`];
    },
  ),
};

// =====================================================================================
// v1.14 — Atmosfera (clima, natureza, céu) e mais luz. Tudo em "layer": o mesmo desenho na prévia e na exportação
// =====================================================================================
FX_CATS.splice(FX_CATS.findIndex((c) => c.id === 'softlight'), 0, { id: 'atmos', name: 'Atmosfera' });

const frac = (v) => v - Math.floor(v);
// entrada e saída suaves (o efeito não aparece nem some de repente)
const borda = (t, D, s = 0.35) => Math.min(sm01(t / Math.min(s, D / 3)), sm01((D - t) / Math.min(s, D / 3)));
const luzRadial = (ctx, x, y, r, cor, a) => mancha(ctx, x, y, r, cor, a, 0.35);
// bancos de névoa: manchas largas e achatadas que andam devagar e dão a volta no quadro
function nevoa(ctx, W, H, t, seed, { n, y0, y1, r, cor, a, vel }) {
  const m = Math.max(W, H);
  for (let i = 0; i < n; i++) {
    const R = m * r * (0.7 + 0.6 * rnd(seed, i, 1)), span = W + R * 4;
    const x = frac(rnd(seed, i, 2) + (t * vel * (0.6 + 0.8 * rnd(seed, i, 3)) * m) / span) * span - R * 2;
    const y = H * (y0 + (y1 - y0) * rnd(seed, i, 4)) + Math.sin(t * 0.4 + i) * m * 0.012;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(2, 0.75);
    mancha(ctx, 0, 0, R, cor, a * (0.6 + 0.4 * Math.sin(t * 0.5 + i * 2.1)) * (0.6 + 0.4 * rnd(seed, i, 5)), 0.5);
    ctx.restore();
  }
}
// partícula que cai girando (folhas, pétalas, penas): posição, giro e "virada" 3D
function caindo(ctx, W, H, t, seed, n, { tam, vel, vento, balanco }, desenha) {
  const m = Math.min(W, H);
  for (let i = 0; i < n; i++) {
    const z = 0.55 + 0.75 * rnd(seed, i, 1), s = m * tam * z, span = H + s * 6;
    const y = frac(rnd(seed, i, 2) + (t * vel * m * z) / span) * span - s * 3;
    const larg = W + s * 6;
    const x = frac(rnd(seed, i, 3) + (t * vento * m * z) / larg) * larg - s * 3 + Math.sin(t * (0.9 + rnd(seed, i, 4)) + i * 1.9) * m * balanco;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd(seed, i, 5) * TAU + t * (rnd(seed, i, 6) - 0.5) * 2.6);
    ctx.scale(1, 0.25 + 0.75 * Math.abs(Math.cos(t * (0.8 + 1.4 * rnd(seed, i, 7)) + i)));
    desenha(ctx, s, i, z);
    ctx.restore();
  }
}
function raio(ctx, x0, y0, x1, y1, seed, larg, a) {
  const pts = [[x0, y0]];
  for (let i = 1; i < 14; i++) { const u = i / 14; pts.push([x0 + (x1 - x0) * u + (rnd(seed, i, 1) - 0.5) * (y1 - y0) * 0.13, y0 + (y1 - y0) * u]); }
  pts.push([x1, y1]);
  const traco = (ps, w, cor) => { ctx.strokeStyle = cor; ctx.lineWidth = w; ctx.beginPath(); ps.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const ramo = [5, 8].map((k) => [pts[k], [pts[k][0] + (rnd(seed, k, 2) - 0.5) * (y1 - y0) * 0.35, pts[k][1] + (y1 - y0) * 0.16], [pts[k][0] + (rnd(seed, k, 2) - 0.5) * (y1 - y0) * 0.55, pts[k][1] + (y1 - y0) * 0.3]]);
  for (const [w, al] of [[9, 0.1], [5, 0.2], [2.4, 0.5], [1, 1]]) { traco(pts, larg * w, rgba([190, 210, 255], a * al)); for (const r of ramo) traco(r, larg * w * 0.5, rgba([190, 210, 255], a * al * 0.7)); }
}
// instantes dos relâmpagos (um a cada ~1,7 s) com a piscada dupla
function relampago(t, seed) {
  const c = Math.floor(t / 1.7), t0 = c * 1.7 + 0.35 + 0.8 * rnd(seed, c, 41), d = t - t0;
  if (d < 0 || d > 0.6) return { a: 0, c };
  return { a: Math.max(Math.exp(-d * 14), d > 0.12 ? 0.75 * Math.exp(-(d - 0.12) * 9) : 0), c };
}
// brilho de 4 pontas finas (r = ponta, q = miolo)
function brilhoPath(ctx, x, y, r, q, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = rot + (i * Math.PI) / 4, rr = i % 2 ? q : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath();
}
const FOLHAS = [[201, 84, 28], [224, 142, 36], [166, 52, 24], [214, 176, 60], [140, 82, 34]];

EFFECTS.push(
  {
    id: 'fog', name: 'Neblina', cat: 'atmos',
    ops: [{ op: 'contrast', v: 0.9 }, { op: 'saturate', v: 0.85 }],
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      ctx.globalAlpha = borda(t, D);
      ctx.fillStyle = `rgba(214,222,230,${0.16 * k})`; ctx.fillRect(0, 0, W, H);
      nevoa(ctx, W, H, t, seed, { n: 16, y0: 0.1, y1: 1, r: 0.26, cor: [226, 232, 238], a: 0.34 * k, vel: 0.05 });
    } },
  },
  {
    id: 'lowMist', name: 'Névoa rasteira', cat: 'atmos',
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      ctx.globalAlpha = borda(t, D);
      nevoa(ctx, W, H, t, seed, { n: 20, y0: 0.8, y1: 1.05, r: 0.2, cor: [232, 236, 242], a: 0.5 * k, vel: 0.07 });
    } },
  },
  {
    id: 'cloudShadow', name: 'Sombra das nuvens', cat: 'atmos',
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      ctx.globalAlpha = borda(t, D);
      nevoa(ctx, W, H, t, seed, { n: 9, y0: 0, y1: 1, r: 0.3, cor: [8, 14, 30], a: 0.55 * k, vel: 0.12 });
    } },
  },
  {
    id: 'dustMotes', name: 'Poeira na luz', cat: 'atmos',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      const g = ctx.createLinearGradient(W * 0.1, 0, W * 0.75, H);
      g.addColorStop(0, rgba([255, 226, 170], 0.34 * k)); g.addColorStop(0.5, rgba([255, 214, 150], 0.1 * k)); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      for (let i = 0, n = Math.round(50 + 60 * k); i < n; i++) {
        const z = rnd(seed, i, 1), x = frac(rnd(seed, i, 2) + 0.012 * t * (0.4 + z)) * W + Math.sin(t * 0.7 + i) * m * 0.03;
        const y = frac(rnd(seed, i, 3) - 0.014 * t * (0.3 + z)) * H + Math.cos(t * 0.5 + i * 1.7) * m * 0.02;
        mancha(ctx, x, y, m * (0.004 + 0.013 * z * z), [255, 236, 200], (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * (0.8 + z) + i * 2.3), 2)) * (0.5 + 0.5 * k), 0.4);
      }
    } },
  },
  {
    id: 'fireflies', name: 'Vaga-lumes', cat: 'atmos',
    ops: [{ op: 'brightness', v: 0.8 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      for (let i = 0, n = Math.round(14 + 20 * k); i < n; i++) {
        const x = W * rnd(seed, i, 1) + m * 0.11 * (Math.sin(t * (0.35 + 0.4 * rnd(seed, i, 2)) + i) + 0.5 * Math.sin(t * 0.9 + i * 2.7));
        const y = H * (0.25 + 0.75 * rnd(seed, i, 3)) + m * 0.08 * Math.sin(t * (0.5 + 0.4 * rnd(seed, i, 4)) + i * 1.3);
        const a = Math.pow(0.5 + 0.5 * Math.sin(t * (1.6 + rnd(seed, i, 5)) + i * 2), 2.2);
        luzRadial(ctx, x, y, m * 0.045, [190, 235, 70], 0.5 * a);
        mancha(ctx, x, y, m * 0.009, [250, 255, 190], a, 0.6);
      }
    } },
  },
  {
    id: 'autumn', name: 'Folhas de outono', cat: 'atmos',
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      caindo(ctx, W, H, t, seed, Math.round(16 + 26 * k), { tam: 0.036, vel: 0.2, vento: 0.09, balanco: 0.05 }, (c, s, i) => {
        const cor = FOLHAS[Math.floor(rnd(seed, i, 9) * FOLHAS.length)];
        c.fillStyle = rgba(cor, 0.96);
        c.beginPath(); c.moveTo(-s, 0); c.bezierCurveTo(-s * 0.4, -s * 0.75, s * 0.5, -s * 0.6, s, 0); c.bezierCurveTo(s * 0.5, s * 0.6, -s * 0.4, s * 0.75, -s, 0); c.fill();
        c.strokeStyle = rgba(cor.map((v) => v * 0.62), 0.9); c.lineWidth = Math.max(0.6, s * 0.07);
        c.beginPath(); c.moveTo(-s * 1.35, 0); c.lineTo(s * 0.85, 0);
        for (const u of [-0.4, 0, 0.4]) { c.moveTo(u * s, 0); c.lineTo(u * s + s * 0.28, -s * 0.34); c.moveTo(u * s, 0); c.lineTo(u * s + s * 0.28, s * 0.34); }
        c.stroke();
      });
    } },
  },
  {
    id: 'petals', name: 'Pétalas', cat: 'atmos',
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      caindo(ctx, W, H, t, seed, Math.round(20 + 34 * k), { tam: 0.021, vel: 0.15, vento: 0.12, balanco: 0.04 }, (c, s, i) => {
        const g = c.createLinearGradient(-s, 0, s, 0);
        g.addColorStop(0, 'rgba(255,240,246,0.95)'); g.addColorStop(1, i % 3 ? 'rgba(248,170,196,0.95)' : 'rgba(240,128,166,0.95)');
        c.fillStyle = g;
        c.beginPath(); c.moveTo(-s, 0); c.bezierCurveTo(-s * 0.5, -s * 0.9, s * 0.8, -s * 0.8, s * 0.95, -s * 0.12); c.lineTo(s * 0.75, 0); c.lineTo(s * 0.95, s * 0.12); c.bezierCurveTo(s * 0.8, s * 0.8, -s * 0.5, s * 0.9, -s, 0); c.fill();
      });
    } },
  },
  {
    id: 'feathers', name: 'Penas', cat: 'atmos',
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      caindo(ctx, W, H, t, seed, Math.round(7 + 12 * k), { tam: 0.05, vel: 0.085, vento: 0.03, balanco: 0.09 }, (c, s) => {
        c.fillStyle = 'rgba(252,252,255,0.9)';
        c.beginPath(); c.moveTo(-s, 0); c.quadraticCurveTo(-s * 0.2, -s * 0.42, s, -s * 0.06); c.quadraticCurveTo(-s * 0.1, s * 0.36, -s, 0); c.fill();
        c.strokeStyle = 'rgba(176,182,198,0.8)'; c.lineWidth = Math.max(0.5, s * 0.025);
        c.beginPath(); c.moveTo(-s * 1.25, s * 0.03); c.lineTo(s * 0.95, -s * 0.05);
        for (let q = -5; q < 7; q++) { const u = q * s * 0.13; c.moveTo(u, 0); c.lineTo(u + s * 0.17, -s * 0.2 * (1 - Math.abs(q) / 9)); c.moveTo(u, 0); c.lineTo(u + s * 0.17, s * 0.18 * (1 - Math.abs(q) / 9)); }
        c.stroke();
      });
    } },
  },
  {
    id: 'storm', name: 'Tempestade', cat: 'atmos', thumbT: 0.62,
    ops: [{ op: 'brightness', v: 0.68 }, { op: 'saturate', v: 0.75 }, { op: 'contrast', v: 1.1 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H), rl = relampago(t, seed);
      if (rl.a > 0.01) {
        ctx.fillStyle = rgba([170, 190, 235], 0.5 * rl.a * k); ctx.fillRect(0, 0, W, H);
        const x = W * (0.15 + 0.7 * rnd(seed, rl.c, 42));
        raio(ctx, x, -H * 0.02, x + W * (rnd(seed, rl.c, 43) - 0.5) * 0.3, H * 0.68, seed + rl.c * 7, m * 0.004, rl.a);
      }
      ctx.lineCap = 'round';
      for (let i = 0, n = Math.round(90 + 150 * k); i < n; i++) {
        const z = 0.45 + 0.55 * rnd(seed, i, 1), L = m * 0.1 * z, span = H + L * 2;
        const y = frac(rnd(seed, i, 2) + (t * 1.9 * m * z) / span) * span - L;
        const x = frac(rnd(seed, i, 3) - (t * 0.45 * m * z) / (W * 1.2)) * W * 1.2 - W * 0.1;
        ctx.strokeStyle = rgba([185, 205, 230], 0.42 * z); ctx.lineWidth = Math.max(0.7, m * 0.0022 * z);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - L * 0.24, y + L); ctx.stroke();
      }
    } },
  },
  {
    id: 'blizzard', name: 'Nevasca', cat: 'atmos',
    ops: [{ op: 'saturate', v: 0.7 }, { op: 'brightness', v: 1.04 }],
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      nevoa(ctx, W, H, t, seed, { n: 9, y0: 0, y1: 1, r: 0.24, cor: [238, 243, 250], a: 0.3 * k, vel: 0.9 });
      ctx.lineCap = 'round';
      for (let i = 0, n = Math.round(150 + 220 * k); i < n; i++) {
        const z = 0.3 + 0.9 * Math.pow(rnd(seed, i, 1), 2), v = m * (0.9 + 0.5 * z);
        const x = frac(rnd(seed, i, 2) + (t * v) / (W * 1.2)) * W * 1.2 - W * 0.1, y = frac(rnd(seed, i, 3) + (t * v * 0.42) / (H * 1.1)) * H * 1.1 - H * 0.05 + Math.sin(t * 3 + i) * m * 0.012;
        ctx.strokeStyle = rgba([255, 255, 255], 0.55 + 0.4 * z); ctx.lineWidth = m * 0.0085 * z;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + m * 0.02 * z, y + m * 0.009 * z); ctx.stroke();
      }
    } },
  },
  {
    id: 'sandstorm', name: 'Tempestade de areia', cat: 'atmos',
    ops: [{ op: 'sepia', v: 0.35 }, { op: 'contrast', v: 0.92 }],
    layer: { blend: 'normal', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      ctx.fillStyle = rgba([196, 146, 84], 0.2 * k); ctx.fillRect(0, 0, W, H);
      nevoa(ctx, W, H, t, seed, { n: 16, y0: 0, y1: 1.05, r: 0.24, cor: [206, 158, 96], a: 0.42 * k, vel: 0.65 });
      ctx.lineCap = 'round';
      for (let i = 0, n = Math.round(90 + 120 * k); i < n; i++) {
        const z = rnd(seed, i, 1), x = frac(rnd(seed, i, 2) + (t * m * (1.2 + z)) / (W * 1.2)) * W * 1.2 - W * 0.1, y = H * rnd(seed, i, 3) + Math.sin(t * 4 + i) * m * 0.015;
        ctx.strokeStyle = rgba([232, 196, 140], 0.25 + 0.5 * z); ctx.lineWidth = m * (0.001 + 0.0022 * z);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + m * (0.015 + 0.03 * z), y + m * 0.003); ctx.stroke();
      }
    } },
  },
  {
    id: 'aurora', name: 'Aurora boreal', cat: 'atmos',
    ops: [{ op: 'brightness', v: 0.86 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      ctx.globalAlpha = borda(t, D, 0.6);
      ctx.globalCompositeOperation = 'lighter';
      const n = 150, cores = [[40, 255, 150], [60, 190, 255], [175, 90, 255]];
      cores.forEach((cor, f) => {
        for (let i = 0; i <= n; i++) {
          const u = i / n;
          const y = H * (0.3 + 0.07 * f + 0.09 * Math.sin(u * 5 + t * 0.35 + f * 2) + 0.05 * Math.sin(u * 11 - t * 0.5 + f + seed % 7));
          const h = H * (0.26 + 0.12 * Math.sin(u * 8 + t * 0.6 + f * 1.4));
          const a = k * 0.08 * (0.55 + 0.45 * Math.sin(u * 23 + t * 1.1 + f * 3)) * (0.6 + 0.4 * Math.sin(u * 4 - t * 0.3 + f));
          const g = ctx.createLinearGradient(0, y - h, 0, y + H * 0.05);
          g.addColorStop(0, rgba(cor, 0)); g.addColorStop(0.75, rgba(cor, a)); g.addColorStop(1, rgba(cor, 0));
          ctx.fillStyle = g; ctx.fillRect(u * W - (W / n) * 3, y - h, (W / n) * 6, h + H * 0.05);
        }
      });
    } },
  },
  {
    id: 'starryNight', name: 'Noite estrelada', cat: 'atmos',
    ops: [{ op: 'brightness', v: 0.72 }, { op: 'saturate', v: 0.85 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      for (let i = 0, n = Math.round(90 + 130 * k); i < n; i++) {
        const v = Math.pow(rnd(seed, i, 1), 1.5), y = H * 0.75 * v, z = rnd(seed, i, 2);
        const a = (1 - 0.75 * v) * (0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * (1 + 2 * rnd(seed, i, 3)) + i * 2.2), 2));
        mancha(ctx, W * rnd(seed, i, 4), y, m * (0.004 + 0.009 * z * z), z > 0.7 ? [255, 236, 205] : [205, 222, 255], a, 0.45);
      }
    } },
  },
  {
    id: 'meteors', name: 'Estrelas cadentes', cat: 'atmos', thumbT: 0.6,
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.lineCap = 'round';
      for (let i = 0, n = Math.round(4 + 5 * k); i < n; i++) {
        const per = 1.6 + 1.6 * rnd(seed, i, 1), f = t / per + rnd(seed, i, 2), c = Math.floor(f), ph = frac(f) / 0.42;
        if (ph >= 1) continue;
        const x0 = W * (0.25 + 0.95 * rnd(seed, i + c * 13, 3)), y0 = H * (0.45 * rnd(seed, i + c * 13, 4) - 0.05), L = m * (0.5 + 0.4 * rnd(seed, i, 5));
        const x = x0 - L * ph * 1.1, y = y0 + L * ph * 0.62, a = Math.sin(Math.PI * ph), cauda = L * 0.38;
        const g = ctx.createLinearGradient(x, y, x + cauda, y - cauda * 0.56);
        g.addColorStop(0, rgba([255, 255, 255], a)); g.addColorStop(0.3, rgba([170, 205, 255], 0.55 * a)); g.addColorStop(1, 'rgba(120,160,255,0)');
        ctx.strokeStyle = g; ctx.lineWidth = m * 0.0055;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cauda, y - cauda * 0.56); ctx.stroke();
        luzRadial(ctx, x, y, m * 0.035, [190, 215, 255], a);
      }
    } },
  },
  {
    id: 'embers', name: 'Brasas no ar', cat: 'atmos',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      const g = ctx.createLinearGradient(0, H, 0, H * 0.55);
      g.addColorStop(0, rgba([255, 96, 20], 0.36 * k)); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      for (let i = 0, n = Math.round(45 + 70 * k); i < n; i++) {
        const z = 0.4 + 0.8 * rnd(seed, i, 1), ph = frac(rnd(seed, i, 2) + t * 0.16 * z);
        const x = W * rnd(seed, i, 3) + m * 0.09 * Math.sin(t * (0.8 + z) + i * 1.7) * ph + m * 0.1 * ph, y = H * (1.05 - 1.2 * ph);
        const a = (1 - ph) * (0.55 + 0.45 * Math.sin(t * 9 + i * 2.9));
        luzRadial(ctx, x, y, m * 0.022 * z, [255, 90, 16], 0.55 * a);
        mancha(ctx, x, y, m * 0.0055 * z, [255, 214, 130], a, 0.6);
      }
    } },
  },
  {
    id: 'goldDust', name: 'Chuva de ouro', cat: 'atmos',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H);
      ctx.globalAlpha = borda(t, D);
      for (let i = 0, n = Math.round(110 + 170 * k); i < n; i++) {
        const z = rnd(seed, i, 1), y = frac(rnd(seed, i, 2) + t * (0.05 + 0.1 * z)) * H, x = W * rnd(seed, i, 3) + Math.sin(t * 0.8 + i) * m * 0.02;
        const b = Math.pow(0.5 + 0.5 * Math.sin(t * (4 + 4 * rnd(seed, i, 4)) + i * 2.1), 3);
        mancha(ctx, x, y, m * (0.003 + 0.0065 * z), [255, 206, 104], 0.3 + 0.7 * b, 0.5);
        if (z > 0.86 && b > 0.5) { ctx.fillStyle = rgba([255, 240, 190], b * 0.9); brilhoPath(ctx, x, y, m * 0.017 * b, m * 0.0022); ctx.fill(); }
      }
    } },
  },

  // ---- Mais luz ----
  {
    id: 'prism', name: 'Prisma', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.max(W, H);
      ctx.globalAlpha = borda(t, D);
      ctx.globalCompositeOperation = 'lighter';
      for (let f = 0; f < 2; f++) {
        const c = W * (0.3 + 0.45 * f + 0.14 * Math.sin(t * 0.5 + f * 2 + seed % 5));
        ctx.save(); ctx.translate(c, H / 2); ctx.rotate(0.42 + 0.06 * Math.sin(t * 0.4 + f));
        [[255, 40, 40], [255, 170, 20], [90, 255, 80], [30, 180, 255], [130, 60, 255]].forEach((cor, i) => {
          const w = m * 0.075, x = (i - 2) * w * 0.55, g = ctx.createLinearGradient(x - w, 0, x + w, 0);
          g.addColorStop(0, rgba(cor, 0)); g.addColorStop(0.5, rgba(cor, 0.34 * k * (f ? 0.7 : 1))); g.addColorStop(1, rgba(cor, 0));
          ctx.fillStyle = g; ctx.fillRect(x - w, -m, w * 2, m * 2);
        });
        ctx.restore();
      }
    } },
  },
  {
    id: 'anamorphic', name: 'Flare de cinema', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      const m = Math.min(W, H), x = W * (0.2 + 0.6 * sm01(t / D)), y = H * 0.4, a = borda(t, D) * k * (0.9 + 0.1 * Math.sin(t * 7));
      for (const [ry, rx, cor, al] of [[0.05, 1.1, [40, 110, 255], 0.5], [0.014, 0.9, [130, 190, 255], 0.9], [0.005, 0.6, [240, 248, 255], 1]]) {
        ctx.save(); ctx.translate(x, y); ctx.scale(rx * W / (ry * m), 1); mancha(ctx, 0, 0, ry * m, cor, al * a, 0.3); ctx.restore();
      }
      luzRadial(ctx, x, y, m * 0.2, [150, 195, 255], 0.75 * a);
      mancha(ctx, x, y, m * 0.045, [255, 255, 255], a, 0.6);
      for (const [q, r, cor] of [[0.5, 0.05, [80, 160, 255]], [1.35, 0.08, [90, 120, 255]], [1.75, 0.035, [120, 230, 255]]]) mancha(ctx, x + (W / 2 - x) * 2 * q, y + (H / 2 - y) * 2 * q, m * r, cor, 0.24 * a, 0.95);
    } },
  },
  {
    id: 'lightTrails', name: 'Rastros de luz', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H), cores = [[255, 70, 60], [255, 190, 80], [70, 170, 255], [255, 90, 210]];
      ctx.lineCap = 'round'; ctx.globalAlpha = borda(t, D, 0.2);
      const pos = (i, s) => { const u = s * (0.35 + 0.25 * rnd(seed, i, 1)) + rnd(seed, i, 2) * 3; return [W * (0.5 + 0.62 * Math.sin(u * 2.1 + i)), H * (0.5 + 0.55 * Math.sin(u * 1.6 + i * 1.7))]; };
      for (let i = 0, n = Math.round(4 + 5 * k); i < n; i++) {
        const cor = cores[i % 4], Q = 26;
        for (const [w, al] of [[0.022, 0.12], [0.009, 0.35], [0.003, 1]]) for (let q = 0; q < Q; q++) {
          const a = pos(i, t - q * 0.03), b = pos(i, t - (q + 1) * 0.03);
          ctx.strokeStyle = rgba(w < 0.004 ? cor.map((v) => 160 + v * 0.37) : cor, al * (1 - q / Q)); ctx.lineWidth = m * w * (1 - 0.6 * q / Q);
          ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
        }
      }
    } },
  },
  {
    id: 'neonScan', name: 'Varredura neon', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      const u = frac(t / 1.6), p = u < 0.5 ? sm01(u * 2) : sm01(2 - u * 2), y = H * (-0.05 + 1.1 * p);
      for (const [h, cor, a] of [[0.16, [130, 40, 255], 0.42], [0.05, [20, 225, 255], 0.6], [0.006, [235, 255, 255], 1]]) {
        const g = ctx.createLinearGradient(0, y - H * h, 0, y + H * h);
        g.addColorStop(0, rgba(cor, 0)); g.addColorStop(0.5, rgba(cor, a * k)); g.addColorStop(1, rgba(cor, 0));
        ctx.fillStyle = g; ctx.fillRect(0, y - H * h, W, H * h * 2);
      }
    } },
  },
  {
    id: 'filmBurn', name: 'Queima de filme', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.max(W, H);
      for (let i = 0; i < 9; i++) {
        const lado = rnd(seed, i, 1) < 0.5 ? 0 : 1, a = Math.pow(Math.max(0, Math.sin(t * (0.9 + 0.8 * rnd(seed, i, 2)) + i * 1.9)), 1.6);
        const x = W * (lado ? 1.04 - 0.2 * a : -0.04 + 0.2 * a) + Math.sin(t + i) * W * 0.05, y = H * (rnd(seed, i, 3) + 0.12 * Math.sin(t * 0.8 + i));
        ctx.save(); ctx.translate(x, y); ctx.scale(1, 1.7);
        mancha(ctx, 0, 0, m * (0.16 + 0.12 * a), [255, 74, 12], 0.75 * a * k, 0.5); mancha(ctx, 0, 0, m * 0.1, [255, 206, 90], 0.8 * a * k, 0.45);
        ctx.restore();
      }
    } },
  },
  {
    id: 'stageLights', name: 'Luzes de palco', cat: 'lighting',
    ops: [{ op: 'brightness', v: 0.78 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      const m = Math.max(W, H), cores = [[255, 60, 130], [70, 130, 255], [255, 190, 70], [150, 70, 255], [40, 230, 200]];
      ctx.globalAlpha = borda(t, D); ctx.globalCompositeOperation = 'lighter';
      cores.forEach((cor, i) => {
        const x = W * (0.1 + 0.2 * i), ang = 0.5 * Math.sin(t * (0.9 + 0.17 * i) + i * 1.7), L = m * 1.15, w = 0.11;
        const g = ctx.createRadialGradient(x, -H * 0.03, 0, x, -H * 0.03, L);
        g.addColorStop(0, rgba(cor, 0.85 * k)); g.addColorStop(0.45, rgba(cor, 0.32 * k)); g.addColorStop(1, rgba(cor, 0));
        ctx.fillStyle = g;
        for (let q = 1; q > 0.05; q -= 0.08) { ctx.globalAlpha = borda(t, D) * 0.13; ctx.beginPath(); ctx.moveTo(x, -H * 0.03); ctx.lineTo(x + Math.sin(ang - w * q) * L, Math.cos(ang - w * q) * L); ctx.lineTo(x + Math.sin(ang + w * q) * L, Math.cos(ang + w * q) * L); ctx.closePath(); ctx.fill(); }
      });
    } },
  },
  {
    id: 'laser', name: 'Lasers', cat: 'lighting',
    ops: [{ op: 'brightness', v: 0.8 }],
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      const m = Math.min(W, H), L = Math.hypot(W, H) * 1.1;
      ctx.lineCap = 'round'; ctx.globalAlpha = borda(t, D, 0.2);
      [[0, [40, 255, 110]], [1, [255, 50, 90]]].forEach(([lado, cor]) => {
        for (let i = 0; i < 7; i++) {
          const x = lado ? W : 0, y = H * 1.02, base = lado ? -Math.PI * 0.72 : -Math.PI * 0.28;
          const ang = base + (i - 3) * 0.1 * (1 + 0.7 * Math.sin(t * 1.7 + lado)) + 0.22 * Math.sin(t * 1.1 + lado * 2);
          for (const [w, a] of [[0.014, 0.14], [0.005, 0.45], [0.0016, 1]]) { ctx.strokeStyle = rgba(w < 0.002 ? cor.map((v) => 130 + v * 0.49) : cor, a * k); ctx.lineWidth = Math.max(0.6, m * w); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * L, y + Math.sin(ang) * L); ctx.stroke(); }
        }
      });
    } },
  },
  {
    id: 'siren', name: 'Sirene', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      const m = Math.max(W, H), f = frac(t * 1.5), a = (c) => Math.pow(Math.max(0, Math.cos(TAU * (f - c))), 1.5);
      luzRadial(ctx, 0, H * 0.35, m * 0.95, [255, 20, 30], 0.9 * k * a(0));
      luzRadial(ctx, W, H * 0.35, m * 0.95, [25, 70, 255], 0.95 * k * a(0.5));
    } },
  },
  {
    id: 'paparazzi', name: 'Flashes de foto', cat: 'lighting', thumbT: 0.45,
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H), n = Math.max(1, Math.round(D * (3 + 5 * k)));
      for (let i = 0; i < n; i++) {
        const t0 = D * ((i + 0.6 * rnd(seed, i, 1)) / n), d = t - t0;
        if (d < 0 || d > 0.3) continue;
        const a = Math.exp(-d * 13), x = W * rnd(seed, i, 2), y = H * (0.15 + 0.7 * rnd(seed, i, 3)), r = m * (0.3 + 0.3 * rnd(seed, i, 4));
        ctx.fillStyle = rgba([235, 242, 255], 0.2 * a * k); ctx.fillRect(0, 0, W, H);
        luzRadial(ctx, x, y, r, [215, 230, 255], 0.9 * a);
        ctx.fillStyle = rgba([255, 255, 255], a); brilhoPath(ctx, x, y, r * 0.75, r * 0.035, rnd(seed, i, 5)); ctx.fill();
      }
    } },
  },
  {
    id: 'caustics', name: "Reflexos d'água", cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k) {
      // luz no fundo da piscina: onde várias ondas se encontram, o brilho concentra (conta num quadro pequeno)
      const s = 200 / Math.max(W, H), w = Math.max(2, Math.round(W * s)), h = Math.max(2, Math.round(H * s)), m = Math.min(w, h);
      const r = rascunho(w, h, 5), im = r.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const px = (x / m) * 9, py = (y / m) * 9, q = t * 1.1;
        const u = px + 1.3 * Math.sin(py * 0.8 + q) + 0.5 * Math.sin(py * 2.1 - q * 1.3), g = py + 1.3 * Math.sin(px * 0.9 - q * 0.8) + 0.5 * Math.sin(px * 1.9 + q * 1.1);
        // cristas finas: brilham onde as ondas se anulam
        const n1 = (Math.sin(u) + Math.sin(g * 1.1) + Math.sin((u + g) * 0.7 + q)) / 3, n2 = (Math.sin(u * 1.6 + 2) + Math.sin(g * 1.5 - q) + Math.sin((u - g) * 1.1)) / 3;
        const v = Math.min(1, 0.85 * Math.pow(1 - Math.abs(n1), 9) + 0.5 * Math.pow(1 - Math.abs(n2), 11)) * k, o = (y * w + x) * 4;
        im.data[o] = 120 * v; im.data[o + 1] = 215 * v; im.data[o + 2] = 235 * v; im.data[o + 3] = 255;
      }
      r.putImageData(im, 0, 0);
      ctx.globalAlpha = borda(t, D) * 0.8;
      ctx.drawImage(r.canvas, 0, 0, W, H);
    } },
  },
  {
    id: 'bokehColor', name: 'Bokeh colorido', cat: 'lighting',
    layer: { blend: 'screen', draw(ctx, W, H, t, D, k, seed) {
      const m = Math.min(W, H), cores = [[255, 90, 140], [255, 180, 70], [90, 190, 255], [170, 110, 255], [90, 240, 190]];
      ctx.globalAlpha = borda(t, D);
      for (let i = 0, n = Math.round(16 + 18 * k); i < n; i++) {
        const z = rnd(seed, i, 1), r = m * (0.03 + 0.09 * z), x = W * rnd(seed, i, 2) + Math.sin(t * 0.4 + i) * m * 0.05, y = frac(rnd(seed, i, 3) - t * 0.02 * (1 + z)) * (H + 2 * r) - r;
        const a = (0.2 + 0.4 * Math.pow(0.5 + 0.5 * Math.sin(t * (0.7 + z) + i * 2), 2)) * (1.1 - 0.5 * z), cor = cores[i % 5];
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(cor, a * 0.6)); g.addColorStop(0.82, rgba(cor, a * 0.8)); g.addColorStop(0.92, rgba(cor.map((v) => 90 + v * 0.65), a * 1.2)); g.addColorStop(1, rgba(cor, 0));
        ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    } },
  },
);
setLayerRes({ fog: 0.25, lowMist: 0.25, cloudShadow: 0.25, aurora: 0.35, prism: 0.25, filmBurn: 0.25, stageLights: 0.4, siren: 0.2, anamorphic: 0.5, bokehColor: 0.4, neonScan: 0.5, caustics: 0.5, fireflies: 0.6 });
