// Modelos prontos, sem janela: estrutura de todos em todos os formatos e encaixe de fotos/vídeos nas áreas.
import { MODELOS, FORMATOS_MODELO, montaModelo, MODELO_CATS } from '../src/shared/modelos.js';
import { encaixaVaga, vagasDe, camposDe } from '../src/shared/vaga.js';
import { layoutProject, projectDuration, mainDuration, mediaLayerSize } from '../src/shared/timeline.js';
import { TRANSITIONS, FONTS } from '../src/shared/defs.js';
import { effectDef } from '../src/shared/effects.js';
import { SHAPE_KINDS } from '../src/engine/shapes.js';
let falhas = 0;
const erro = (q) => { falhas++; console.log('XX', q); };
for (const md of MODELOS) for (const f of FORMATOS_MODELO) {
  const p = layoutProject(montaModelo(md.id, f)), q = `${md.id} ${f}`, D = projectDuration(p);
  if (!MODELO_CATS.some((c) => c.id === md.cat)) erro(`${q}: categoria`);
  if (md.cores.length < 2 || new Set(md.cores.map((c) => c.id)).size !== md.cores.length) erro(`${q}: cores`);
  if (Math.abs(D - mainDuration(p)) > 1e-6) erro(`${q}: camada passa do fim (${D} × ${mainDuration(p)})`);
  if (D < 7 || D > 20) erro(`${q}: duração ${D}`);
  if (md.capa >= D) erro(`${q}: capa fora`);
  if (!vagasDe(p).length || !camposDe(p).length) erro(`${q}: sem área ou sem texto`);
  for (const t of p.tracks) {
    const cs = [...t.clips].sort((a, b) => a.start - b.start);
    for (let i = 1; i < cs.length; i++) if (!t.main && cs[i].start < cs[i - 1].start + cs[i - 1].duration - 1e-6) erro(`${q}: clipes sobrepostos na mesma faixa`);
    for (const c of cs) {
      if (c.type === 'text' && !FONTS.some((x) => x.family === c.text.font && x.weights.includes(c.text.weight))) erro(`${q}: fonte ${c.text.font} ${c.text.weight}`);
      if (c.type === 'effect' && !effectDef(c.effect.id)) erro(`${q}: efeito ${c.effect.id}`);
      if (c.type === 'shape' && !SHAPE_KINDS.some((x) => x.id === c.shape.kind)) erro(`${q}: forma ${c.shape.kind}`);
      if (c.transition && !TRANSITIONS.some((x) => x.id === c.transition.id)) erro(`${q}: transição ${c.transition.id}`);
    }
  }
  // qualquer mídia ocupa exatamente a área
  for (const c of vagasDe(p)) for (const [w, h, type, duration] of [[4000, 3000, 'image', 0], [1080, 1920, 'video', 60], [3000, 500, 'image', 0], [1920, 1080, 'video', 1.5]]) {
    const x = structuredClone(c);
    const r = encaixaVaga(x, { id: 'z', width: w, height: h, type, duration });
    if (!r.ok) { if (type !== 'video' || duration >= c.duration * 0.25) erro(`${q}: recusou`); continue; }
    if (x.duration !== c.duration) erro(`${q}: a cena mudou de duração`);
    const main = p.tracks.find((t) => t.main).clips.includes(c), s = mediaLayerSize(x, { width: w, height: h }, p.width, p.height);
    if (Math.abs(s.w - (main ? p.width : c.vaga.w)) > 1.5 || Math.abs(s.h - (main ? p.height : c.vaga.h)) > 1.5) erro(`${q}: área "${c.vaga.nome}" ${s.w}×${s.h}`);
    if (type === 'video' && x.in + x.duration * x.speed > duration + 1e-6) erro(`${q}: vídeo além do fim`);
  }
}
console.log(falhas ? `${falhas} falha(s)` : `todos OK (${MODELOS.length} modelos × ${FORMATOS_MODELO.length} formatos)`);
process.exitCode = falhas ? 1 : 0;
