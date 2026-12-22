// Roda dentro do navegador sem janela (scripts/headless/navegador.mjs): desenha com o mesmo código da prévia.
import { drawTransition } from '../../src/engine/transitions.js';
import { Compositor } from '../../src/engine/compositor.js';
import { makeCanvas } from '../../src/engine/util.js';
import { EFFECTS } from '../../src/shared/effects.js';

const img = (src) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = src; });
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
async function quadro(src, W, H) { const c = makeCanvas(W, H); c.getContext('2d').drawImage(await img(src), 0, 0, W, H); return c; }

const TAREFAS = {
  // cada transição em cada P: pixels RGBA (base64)
  async transicoes({ A, B, W, H, D, ids, ps }) {
    const a = await quadro(A, W, H), b = await quadro(B, W, H), comp = new Compositor(makeCanvas(W, H)), out = {};
    for (const id of ids) {
      out[id] = [];
      for (const p of ps) {
        comp.ctx.setTransform(1, 0, 0, 1, 0, 0);
        drawTransition(comp.ctx, id, a, b, p, W, H, comp.tmp(2, W, H), (c, w, h, s) => comp.pixelate(c, w, h, s), (i) => comp.tmp(i, W, H), { D, env: (...x) => comp.fxEnv(W, H, ...x) });
        out[id].push(b64(new Uint8Array(comp.ctx.getImageData(0, 0, W, H).data.buffer)));
      }
    }
    return out;
  },
  // folha de contato: uma linha por efeito, nos instantes ts; mede o tempo de desenho
  async efeitos({ A, W, H, D, ids, ts, colunas = 1 }) {
    const a = await quadro(A, W, H), comp = new Compositor(makeCanvas(W, H));
    const linhas = Math.ceil(ids.length / colunas), bw = W * ts.length + 8, bh = H + 18;
    const F = makeCanvas(bw * colunas, bh * linhas), x = F.getContext('2d'), ms = {};
    x.fillStyle = '#111'; x.fillRect(0, 0, F.width, F.height); x.font = '700 13px Arial';
    ids.forEach((id, n) => {
      const ox = (n % colunas) * bw, oy = Math.floor(n / colunas) * bh, t0 = performance.now();
      x.fillStyle = '#fff'; x.fillText(`${id} — ${EFFECTS.find((e) => e.id === id)?.name}`, ox + 3, oy + 13);
      ts.forEach((t, i) => {
        comp.ctx.setTransform(1, 0, 0, 1, 0, 0); comp.ctx.globalAlpha = 1; comp.ctx.globalCompositeOperation = 'source-over'; comp.ctx.filter = 'none';
        comp.ctx.drawImage(a, 0, 0);
        comp.applyEffectClip({ id: 'folha', type: 'effect', start: 0, duration: D, effect: { kind: 'effect', id, intensity: 100 } }, t, W, H);
        x.drawImage(comp.canvas, ox + i * W, oy + 18);
      });
      comp.ctx.getImageData(0, 0, 1, 1);
      ms[id] = Math.round((performance.now() - t0) / ts.length);
    });
    return { png: F.toDataURL('image/png'), ms };
  },
};
(async () => {
  let r;
  try { r = await TAREFAS[window.TAREFA.nome](window.TAREFA); } catch (e) { r = { erro: `${e.message}\n${e.stack}` }; }
  await fetch('/', { method: 'POST', body: JSON.stringify(r) });
})();
