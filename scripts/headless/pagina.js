// Roda dentro do navegador sem janela (scripts/headless/navegador.mjs): desenha com o mesmo código da prévia.
import { drawTransition } from '../../src/engine/transitions.js';
import { Compositor } from '../../src/engine/compositor.js';
import { makeCanvas } from '../../src/engine/util.js';
import { EFFECTS } from '../../src/shared/effects.js';
import '../../src/fonts.js';
import { preparaModelo, previaDoModelo } from '../../src/engine/modelos.js';
import { layoutText } from '../../src/engine/text.js';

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
  // folha dos modelos: um quadro por cena (perto do fim dela) + textos que saem da tela ou se sobrepõem
  async modelos({ ids, ratio, h, porLinha, cor = 0, cores }) {
    const itens = [], avisos = [];
    for (const id of ids) {
      const p = await preparaModelo(id, ratio, cores?.[id]?.[cor]);
      const main = p.tracks.find((t) => t.main).clips, tx = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text');
      const caixa = (c) => { const { boxW: w, boxH: b } = layoutText(c.text, 1), x = c.transform.x * p.width, y = c.transform.y * p.height; return { x0: x - w / 2, x1: x + w / 2, y0: y - b / 2, y1: y + b / 2 }; };
      const nome = (c) => `${id} ${ratio} "${c.campo.nome}"`;
      tx.forEach((c, i) => {
        const a = caixa(c), W2 = p.width / 2, H2 = p.height / 2;
        if (a.x0 < -W2 || a.x1 > W2 || a.y0 < -H2 || a.y1 > H2) avisos.push(`${nome(c)} sai da tela`);
        if (c.text.size < c.campo.tam * 0.7) avisos.push(`${nome(c)} letra encolheu para ${Math.round((c.text.size / c.campo.tam) * 100)}%`);
        for (const d of tx.slice(i + 1)) {
          if (Math.min(c.start + c.duration, d.start + d.duration) - Math.max(c.start, d.start) < 0.05) continue;
          const b = caixa(d), ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          if (ox > 4 && oy > 4) avisos.push(`${nome(c)} × "${d.campo.nome}" sobrepostos ${Math.round(ox)}×${Math.round(oy)}`);
        }
      });
      const w = Math.round((h * p.width) / p.height), cv = makeCanvas(w, h), draw = previaDoModelo(p, cv, cor > 0);
      main.forEach((c, i) => {
        const fim = c.start + c.duration - (c.transition?.duration || 0);
        const q = makeCanvas(w, h);
        draw(Math.max(c.start, fim - 0.45));
        q.getContext('2d').drawImage(cv, 0, 0);
        itens.push({ q, rot: i ? '' : id });
      });
    }
    const w = itens[0].q.width + 6, F = makeCanvas(w * porLinha, (h + 18) * Math.ceil(itens.length / porLinha)), x = F.getContext('2d');
    x.fillStyle = '#111'; x.fillRect(0, 0, F.width, F.height); x.font = '700 13px Arial'; x.fillStyle = '#fff';
    itens.forEach(({ q, rot }, i) => { const ox = (i % porLinha) * w, oy = Math.floor(i / porLinha) * (h + 18); x.fillText(rot, ox + 3, oy + 13); x.drawImage(q, ox, oy + 18); });
    return { png: F.toDataURL('image/png'), avisos };
  },
};
(async () => {
  let r;
  try { r = await TAREFAS[window.TAREFA.nome](window.TAREFA); } catch (e) { r = { erro: `${e.message}\n${e.stack}` }; }
  await fetch('/', { method: 'POST', body: JSON.stringify(r) });
})();
