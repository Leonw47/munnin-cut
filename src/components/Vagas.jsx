// Áreas de foto/vídeo dos modelos no reprodutor: o "+" abre a escolha do arquivo e a área acende quando algo é arrastado em cima.
import React from 'react';
import { useStore } from '../store.js';
import { clipBox } from '../engine/compositor.js';
import { resolveAt } from '../shared/keyframes.js';

function areas(project, time, W, H) {
  const mapa = Object.fromEntries(project.media.map((m) => [m.id, m])), out = [];
  for (const t of project.tracks) {   // da camada da frente para a de trás
    if (t.hidden) continue;
    for (const c of t.clips) {
      if (!c.vaga || time < c.start || time >= c.start + c.duration) continue;
      const b = clipBox(project, mapa, resolveAt(c, time - c.start), W, H);
      if (b) out.push({ clip: c, ...b });
    }
  }
  return out;
}
export function vagaNoPonto(project, time, x, y, W, H) {
  return areas(project, time, W, H).find((b) => {
    const r = (-b.rot * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy;
    return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= b.w / 2 && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= b.h / 2;
  })?.clip || null;
}
export async function escolheArquivo(clipId) {
  const paths = await window.api.openMediaDialog();
  if (paths.length) await useStore.getState().preencheVagas(clipId, paths.map((path) => ({ path })));
}

export function Vagas({ W, H, alvo }) {
  const project = useStore((s) => s.project);
  const time = useStore((s) => s.time);
  const lista = areas(project, time, W, H);
  return (
    <>
      {lista.filter((b) => !b.clip.vaga.cheia).map((b) => {
        // em cima do "+" desenhado na área (30% da altura dela)
        const r = Math.min(b.w, b.h) * 0.085 + 2, a = (b.rot * Math.PI) / 180, d = -0.2 * b.h;
        return <button key={b.clip.id} className="vaga-mais" title={`Colocar: ${b.clip.vaga.nome}`} aria-label={`Colocar: ${b.clip.vaga.nome}`}
          style={{ left: b.cx - Math.sin(a) * d - r, top: b.cy + Math.cos(a) * d - r, width: r * 2, height: r * 2 }}
          onPointerDown={(e) => e.stopPropagation()} onClick={() => escolheArquivo(b.clip.id)} />;
      })}
      {lista.filter((b) => b.clip.id === alvo).map((b) => (
        <div key="alvo" className="vaga-alvo" style={{ left: b.cx - b.w / 2, top: b.cy - b.h / 2, width: b.w, height: b.h, transform: `rotate(${b.rot}deg)` }} />
      ))}
    </>
  );
}
