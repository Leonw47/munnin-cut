// Transições por máscara, luz e distorção (formas, tinta, persiana, vazamento de luz, neon, redemoinho, glitch…).
// Cada uma é descrita por expressões no formato do FFmpeg, avaliadas pelo MESMO texto na prévia (expr.js) e no geq da
// exportação, num quadro pequeno que depois é ampliado (rápido: a conta por pixel não roda em 1080p).
//   F      campo: B aparece primeiro onde F é menor (os limites são medidos e normalizados para 0..1)
//   s      suavidade da borda (fração do campo) · rim: { cor, w } luz acompanhando a borda
//   Wb     no lugar de F: peso de B igual no quadro inteiro
//   luz    [r, g, b] somados em "screen" por cima · fx: efeito aplicado ao trecho
// Variáveis: x, y (unidade = lado menor do quadro, 0 no centro), HX, HY (metade da largura/altura nessa unidade),
// P (progresso 0→1) e E (P com começo e fim suaves).
import { evalExpr, substVar } from './expr.js';
import { effectDef, TRANS_FX } from './effects.js';

const R = 'hypot(x,y)';
const A01 = '(atan2(y,x)/(2*PI)+0.5)';                        // ângulo em 0..1
const rnd = (i, j) => `mod(sin((${i})*127.1+(${j})*311.7)*43758.5453,1)`;
const sino = 'sin(PI*P)';
const g2 = (d, w) => `exp(-pow((${d})/(${w}),2))`;            // gaussiana
const CORTE = 'clip((P-0.4)/0.2,0,1)';
// manchas orgânicas (soma de ondas deformadas): −1..1
const ruido = (f) => `((sin(${f}*x+2.1*sin(${f}*0.7*y+1.3))+sin(${f}*1.13*y+1.7*sin(${f}*0.9*x+0.4)+2.1)+0.6*sin(${f}*2.3*(x+y)+1.9*sin(${f}*1.7*x))+0.45*sin(${f}*3.1*(x-y)+1.5*sin(${f}*2.9*y+0.8)))/3.05)`;
// estrela de 5 pontas: distância "em unidades da estrela" (a borda da estrela é onde vale 1)
const estrela = (() => {
  const q = 0.42, px = q * Math.cos(Math.PI / 5), py = q * Math.sin(Math.PI / 5);
  const a = 'abs(mod((atan2(y,x)/(2*PI)+0.25)*5+0.5,1)-0.5)*2*PI/5';
  return `${R}*(cos(${a})+sin(${a})*${((1 - px) / py).toFixed(4)})`;
})();

export const MASK_TRANSITIONS = {
  // ---- Formas ----
  mk_heart: { F: 'hypot(x,-(y-0.02)-0.8*abs(x))', s: 0.03 },
  mk_star: { F: estrela, s: 0.03 },
  mk_diamond: { F: 'abs(x)+abs(y)', s: 0.03 },
  mk_box: { F: 'max(abs(x)/HX,abs(y)/HY)', s: 0.02 },
  mk_diag: { F: 'x/HX+y/HY', s: 0.04 },
  mk_diagopen: { F: 'abs(x/HX+y/HY)', s: 0.04 },
  mk_blindsh: { F: 'mod((y+HY)/(HY/4),1)', s: 0.08 },
  mk_blindsv: { F: 'mod((x+HX)/(HX/4),1)', s: 0.08 },
  mk_checker: { F: 'mod(floor((x+HX)/0.2)+floor((y+HY)/0.2),2)+mod((x+HX)/0.2,1)', s: 0.04 },
  mk_dots: { F: '0.7*hypot(mod(x+HX,0.16)-0.08,mod(y+HY,0.16)-0.08)/0.113+x/HX', s: 0.05 },
  mk_fan: { F: `mod(4*${A01},1)`, s: 0.05 },
  mk_spiral: { F: `floor(3*${R}/hypot(HX,HY)-${A01}+1)+${A01}`, s: 0.03 },
  mk_zigzag: { F: 'x/HX+0.16*abs(mod((y+HY)/0.125,2)-1)', s: 0.02 },
  mk_wave: { F: 'x/HX+0.13*sin(9*y+1.5)+0.06*sin(17*y)', s: 0.03 },
  // ---- Tinta e textura ----
  mk_ink: { F: `${R}/hypot(HX,HY)+0.26*${ruido(6)}`, s: 0.07 },
  mk_clouds: { F: ruido(4.3), s: 0.45 },
  mk_mosaic: { F: rnd('floor((x+HX)/0.09)', 'floor((y+HY)/0.09)'), s: 0.12 },
  mk_brush: { F: 'floor((y+HY+0.05*x)/(2*HY)*6)*2.1+(1-2*mod(floor((y+HY+0.05*x)/(2*HY)*6),2))*x/HX+0.12*sin(70*y)+0.07*sin(143*y+1)', s: 0.02 },
  mk_drip: { F: 'y/HY-0.22*sin(11*x+1)-0.16*sin(23*x+2.6)-0.09*sin(41*x)', s: 0.02 },
  mk_tear: { F: 'abs(x/HX+0.35*y/HY+0.05*sin(31*y)+0.035*sin(67*y+1.2)+0.02*sin(131*y))', s: 0.02, rim: { cor: [0.95, 0.93, 0.88], w: 0.03 } },
  mk_burn: { F: `${R}/hypot(HX,HY)+0.3*${ruido(8)}`, s: 0.05, rim: { cor: [1.4, 0.55, 0.1], w: 0.07 } },
  // ---- Luz ----
  mk_leak: { Wb: 'clip((P-0.3)/0.4,0,1)', luz: [1.15, 0.5, 0.16].map((c, i) => `${c}*${sino}*(${g2('x-(2.8*P-1.4)*HX+0.25*y', 0.5)}+0.7*${g2(`x-(2.2*P-1.5)*HX-0.4*y`, 0.28 + 0.05 * i)})`) },
  mk_gold: { Wb: CORTE, luz: [1.25, 0.95, 0.5].map((c) => `${c}*${g2('P-0.5', 0.2)}*(0.75+0.6*exp(-1.6*hypot(x+HX*0.6,y+HY*0.7)))`) },
  mk_flash: { Wb: 'gte(P,0.3)', luz: [1, 1, 1].map(() => 'if(lt(P,0.3),pow(P/0.3,3),exp(-5.5*(P-0.3))*(1-P))') },
  mk_flare: { Wb: CORTE, luz: [0.45, 0.75, 1.3].map((c) => `${sino}*(${c}*${g2('y', '0.015+0.09*sin(PI*P)')}*${g2('x-(1.6*P-0.8)*HX', 1.1)}+0.9*exp(-9*hypot(x-(1.6*P-0.8)*HX,y)))`) },
  mk_prism: { Wb: 'clip((P-0.3)/0.4,0,1)', luz: [-0.13, 0, 0.13].map((d) => `0.95*pow(${sino},0.8)*(${g2(`x+0.45*y-(3*P-1.5)*HX+${d}`, 0.13)}+0.45*${g2(`x+0.45*y-(3*P-1.5)*HX+${d}+0.55`, 0.2)})`) },
  mk_bokeh: {
    Wb: 'clip((P-0.3)/0.4,0,1)',
    luz: [1.1, 0.75, 0.4].map((c, i) => ['0.34', '0.21'].map((t, j) => {
      const a = `floor((x+3)/${t})`, b = `floor((y+3+0.15*P)/${t})`;
      return `${c}*pow(${sino},1.3)*(0.25+0.75*${rnd(`${a}+${i * 0.13}`, `${b}+${j}`)})*clip((0.17+0.2*${rnd(a, b)}-hypot(mod(x+3,${t})/${t}-0.5,mod(y+3+0.15*P,${t})/${t}-0.5))/0.07,0,1)`;
    }).join('+')),
  },
  mk_lightning: { Wb: 'gte(P,0.5)', luz: [0.75, 0.88, 1.15].map((c) => `${c}*(0.6*${g2('P-0.2', 0.035)}+0.8*${g2('P-0.34', 0.03)}+1.1*${g2('P-0.5', 0.05)}+0.45*${g2('P-0.68', 0.05)})*(0.7+0.5*exp(-1.5*hypot(x,y+HY)))`) },
  mk_filmburn: { Wb: CORTE, luz: [2.2, 0.95, 0.28].map((c) => `${c}*clip(1.75*${sino}-1.05+0.55*max(abs(x)/HX,abs(y)/HY)+0.42*${ruido(3.1)},0,1)`) },
  mk_neon: { F: 'x/HX', s: 0.02, rim: { cor: [0.2, 1.1, 1.3], w: 0.035, halo: [0.55, 0.15, 0.9] } },
  mk_portal: { F: R, s: 0.02, rim: { cor: [1.3, 0.45, 1.2], w: 0.035, halo: [0.25, 0.35, 1] } },
  // ---- Distorção e glitch ----
  mk_swirl: { Wb: CORTE, fx: 'tfSwirl', reduz: true },
  mk_drop: { Wb: 'clip((P-0.25)/0.5,0,1)', fx: 'tfDrop', reduz: true },
  mk_liquid: { Wb: 'clip((P-0.25)/0.5,0,1)', fx: 'tfLiquid', reduz: true },
  mk_bulge: { Wb: CORTE, fx: 'tfBulge', reduz: true },
  mk_glitch: { Wb: 'if(lt(P,0.3),0,if(lt(P,0.4),1,if(lt(P,0.5),0,1)))', fx: 'glitchBlocks' },
  mk_rgb: { Wb: CORTE, fx: 'glitch' },
};
export const isMaskTransition = (id) => !!MASK_TRANSITIONS[id];

const LADO = 320;                    // lado maior da máscara/luz (ampliada depois)
const LADO_FX = 720;                 // distorções: mesma resolução de trabalho da prévia
const SEED = 11;
const E = '(P*P*(3-2*P))';
const n4 = (v) => String(Math.round(v * 1e4) / 1e4);
const par = (v) => Math.max(2, Math.round(v / 2) * 2);
const fxDef = (id) => TRANS_FX[id] || effectDef(id);

function medidas(W, H) {
  const k = LADO / Math.max(W, H), m = Math.min(W, H);
  return { w: par(W * k), h: par(H * k), HX: W / m / 2, HY: H / m / 2 };
}
// campo normalizado (0..1) no quadro pequeno; guardado: só depende da transição e da proporção
const campos = new Map();
function campo(id, W, H) {
  const g = medidas(W, H), key = `${id}_${g.w}x${g.h}`;
  let c = campos.get(key);
  if (c) return c;
  const F = MASK_TRANSITIONS[id].F, v = new Float32Array(g.w * g.h);
  let lo = Infinity, hi = -Infinity;
  const vars = { HX: g.HX, HY: g.HY, x: 0, y: 0 };
  for (let j = 0; j < g.h; j++) {
    vars.y = ((j + 0.5) / g.h - 0.5) * 2 * g.HY;
    for (let i = 0; i < g.w; i++) {
      vars.x = ((i + 0.5) / g.w - 0.5) * 2 * g.HX;
      const f = evalExpr(F, vars);
      v[j * g.w + i] = f;
      if (f < lo) lo = f;
      if (f > hi) hi = f;
    }
  }
  for (let i = 0; i < v.length; i++) v[i] = (v[i] - lo) / (hi - lo);
  c = { ...g, v, lo, hi };
  if (campos.size > 60) campos.clear();
  campos.set(key, c);
  return c;
}
const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeP = (P) => P * P * (3 - 2 * P);

// Máscara (peso de B, 0..1) e luz (r, g, b 0..1) no quadro pequeno — usado pela prévia e pelos testes.
export function quadroMascara(id, P, W, H) {
  const def = MASK_TRANSITIONS[id], g = medidas(W, H), n = g.w * g.h;
  let M = null, luz = null;
  if (def.F) {
    const c = campo(id, W, H), pe = easeP(P) * (1 + def.s);
    M = new Float32Array(n);
    for (let i = 0; i < n; i++) M[i] = c01((pe - c.v[i]) / def.s);
    if (def.rim) {
      const forca = c01(4 * Math.sin(Math.PI * P)), { cor, w, halo } = def.rim;
      luz = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const d = pe - def.s / 2 - c.v[i], a = forca * Math.exp(-((d / w) ** 2)), b = halo ? forca * Math.exp(-((d / (4 * w)) ** 2)) : 0;
        for (let q = 0; q < 3; q++) luz[i * 3 + q] = c01(cor[q] * a + (halo ? halo[q] * b : 0));
      }
    }
  }
  if (def.luz) {
    // luz é mancha suave: a prévia calcula em 1/3 do tamanho
    const w = Math.max(2, Math.round(g.w / 3)), h = Math.max(2, Math.round(g.h / 3));
    luz = new Float32Array(w * h * 3);
    const vars = { HX: g.HX, HY: g.HY, P, x: 0, y: 0 };
    for (let j = 0; j < h; j++) {
      vars.y = ((j + 0.5) / h - 0.5) * 2 * g.HY;
      for (let i = 0; i < w; i++) {
        vars.x = ((i + 0.5) / w - 0.5) * 2 * g.HX;
        for (let q = 0; q < 3; q++) luz[(j * w + i) * 3 + q] = c01(evalExpr(def.luz[q], vars));
      }
    }
    return { M, w: g.w, h: g.h, luz, lw: w, lh: h };
  }
  return { M, w: g.w, h: g.h, luz, lw: g.w, lh: g.h };
}
export const pesoB = (id, P) => c01(evalExpr(MASK_TRANSITIONS[id].Wb, { P, x: 0, y: 0, HX: 1, HY: 1 }));

// ---------- Prévia ----------
// tmp(i): canvases temporários do tamanho do quadro · fx: { D, env(t, D, k, seed) } do compositor (efeitos)
const pequenos = {};
function pequeno(nome, w, h) {
  let c = pequenos[nome];
  if (!c) { c = pequenos[nome] = document.createElement('canvas'); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c.getContext('2d', { willReadFrequently: true });
}
export function drawMaskTransition(ctx, id, A, B, P, W, H, tmp, fx) {
  const def = MASK_TRANSITIONS[id];
  const q = quadroMascara(id, P, W, H);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(A, 0, 0);
  if (q.M) {
    const m = pequeno('mask', q.w, q.h), im = m.createImageData(q.w, q.h);
    for (let i = 0; i < q.M.length; i++) im.data[i * 4 + 3] = q.M[i] * 255;
    m.putImageData(im, 0, 0);
    const t = tmp(20);
    t.ctx.drawImage(B, 0, 0);
    t.ctx.globalCompositeOperation = 'destination-in';
    t.ctx.drawImage(m.canvas, 0, 0, W, H);
    t.ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(t.canvas, 0, 0);
  } else {
    ctx.globalAlpha = pesoB(id, P);
    if (ctx.globalAlpha > 0) ctx.drawImage(B, 0, 0);
    ctx.globalAlpha = 1;
  }
  if (def.fx && fx) { const D = fx.D || 0.7; fxDef(def.fx)?.prev?.(fx.env(P * D, D, 1, SEED)); }
  if (q.luz) {
    const m = pequeno('luz', q.lw, q.lh), im = m.createImageData(q.lw, q.lh);
    for (let i = 0; i < q.lw * q.lh; i++) {
      for (let c = 0; c < 3; c++) im.data[i * 4 + c] = q.luz[i * 3 + c] * 255;
      im.data[i * 4 + 3] = 255;
    }
    m.putImageData(im, 0, 0);
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(m.canvas, 0, 0, W, H);
  }
  ctx.restore();
}

// ---------- Exportação ----------
/** [aL] (fim de A) + [bL] (começo de B), cada um com N quadros → [outL] com N quadros */
export function maskTransChain({ id, aL, bL, outL, W, H, FPS, N, L }) {
  const def = MASK_TRANSITIONS[id], g = medidas(W, H), out = [];
  const troca = (s) => {
    let r = substVar(s, 'E', E);
    r = substVar(r, 'P', `N/${N}`);
    r = substVar(r, 'x', `((X+0.5)/W-0.5)*${n4(2 * g.HX)}`);
    r = substVar(r, 'y', `((Y+0.5)/H-0.5)*${n4(2 * g.HY)}`);
    return substVar(substVar(r, 'HX', n4(g.HX)), 'HY', n4(g.HY));
  };
  const v255 = (s) => `'255*clip(${troca(s)},0,1)'`;
  const fonte = (w, h, fmt) => `color=c=black:s=${w}x${h}:r=${FPS},trim=end_frame=${N},format=${fmt}`;
  const amplia = `scale=${W}:${H}:flags=bilinear`;
  const a = L('ma'), b = L('mb'), m = L('mm');
  let cur = L('mr'), d = null;
  let M;
  if (def.F) {
    const c = campo(id, W, H);
    d = `(E*${n4(1 + def.s)}-((${def.F})-(${c.lo.toFixed(6)}))/${(c.hi - c.lo).toFixed(6)})`;
    M = `${d}/${n4(def.s)}`;
  } else M = def.Wb;
  // (mergeplanes: o mesmo plano nos três canais, sem converter faixa de cor)
  const mw = def.F ? g.w : 16, mh = def.F ? g.h : 16;
  out.push(`${fonte(mw, mh, 'gray')},geq=lum=${v255(M)},${amplia},mergeplanes=0x000000:gbrp[${m}]`);
  out.push(`[${aL}]format=gbrp[${a}]`, `[${bL}]format=gbrp[${b}]`, `[${a}][${b}][${m}]maskedmerge[${cur}]`);
  if (def.fx) {
    const fx = fxDef(def.fx), o = L('mx');
    const k = def.reduz ? Math.min(1, LADO_FX / Math.max(W, H)) : 1;
    const w = par(W * k), h = par(H * k);
    let i = cur;
    if (k < 1) { i = L('mx'); out.push(`[${cur}]scale=${w}:${h}:flags=bilinear[${i}]`); }
    const f = L('mx');
    out.push(fx.ff({ inL: i, outL: f, W: w, H: h, FPS, D: N / FPS, k: 1, seed: SEED, L }));
    out.push(`[${f}]${k < 1 ? `${amplia},` : ''}format=gbrp[${o}]`);
    cur = o;
  }
  let luz = def.luz;
  if (def.rim) {
    const { cor, w, halo } = def.rim, dd = `(${d}-${n4(def.s / 2)})`;
    luz = [0, 1, 2].map((c) => `clip(4*${sino},0,1)*(${cor[c]}*${g2(dd, w)}${halo ? `+${halo[c]}*${g2(dd, n4(4 * w))}` : ''})`);
  }
  if (luz) {
    const l = L('ml'), o = L('mo');
    const lw = def.rim ? g.w : par(g.w / 3), lh = def.rim ? g.h : par(g.h / 3);
    out.push(`${fonte(lw, lh, 'gbrp')},geq=r=${v255(luz[0])}:g=${v255(luz[1])}:b=${v255(luz[2])},${amplia}[${l}]`);
    out.push(`[${cur}][${l}]blend=all_mode=screen[${o}]`);
    cur = o;
  }
  out.push(`[${cur}]format=yuv420p,setsar=1,settb=1/${FPS},setpts=N[${outL}]`);
  return out;
}
