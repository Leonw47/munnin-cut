// Modelos prontos na interface: desenha as áreas vazias e os fundos, ajusta os textos ao espaço, cria o projeto e a prévia.
import { montaModelo } from '../shared/modelos.js';
import { layoutProject } from '../shared/timeline.js';
import { encaixaVaga, vagasDe, camposDe } from '../shared/vaga.js';
import { layoutText, ensureFont } from './text.js';
import { makeCanvas } from './util.js';
import { Compositor } from './compositor.js';

// ---------- imagens geradas ----------
/** previa: sem o "+" (só a paisagem), para a galeria mostrar o vídeo limpo. */
export function desenhaImagem(m, esc = 1, previa = false) {
  const w = Math.max(2, Math.round(m.width * esc)), h = Math.max(2, Math.round(m.height * esc)), c = makeCanvas(w, h), x = c.getContext('2d');
  if (m.gera.fundo) {
    const { c1, c2, ang = 60 } = m.gera.fundo, r = (ang * Math.PI) / 180, L = (Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r))) / 2;
    const g = x.createLinearGradient(w / 2 - Math.cos(r) * L, h / 2 - Math.sin(r) * L, w / 2 + Math.cos(r) * L, h / 2 + Math.sin(r) * L);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    return c;
  }
  // área vazia: paisagem discreta + "coloque sua foto"
  const { n } = m.gera.vaga, tons = [['#5b7c99', '#aebfcc'], ['#8a6f9e', '#c9b6d3'], ['#5f8f80', '#b4d0c5'], ['#a3805c', '#dcc6ab'], ['#6b7599', '#b9c0d8']][(n - 1) % 5];
  const g = x.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, tons[0]); g.addColorStop(1, tons[1]);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  const s = Math.min(w, h);
  x.fillStyle = 'rgba(255,255,255,0.35)';
  x.beginPath(); x.arc(w * 0.8, h * 0.17, s * 0.09, 0, Math.PI * 2); x.fill();
  x.fillStyle = 'rgba(20,28,44,0.20)';
  x.beginPath(); x.moveTo(0, h); x.lineTo(0, h * 0.72); x.lineTo(w * 0.3, h * 0.5); x.lineTo(w * 0.52, h * 0.7); x.lineTo(w * 0.74, h * 0.56); x.lineTo(w, h * 0.74); x.lineTo(w, h); x.fill();
  x.fillStyle = 'rgba(20,28,44,0.22)';
  x.beginPath(); x.moveTo(0, h); x.lineTo(0, h * 0.86); x.lineTo(w * 0.4, h * 0.72); x.lineTo(w, h * 0.9); x.lineTo(w, h); x.fill();
  if (previa) return c;
  const cx = w / 2, cy = h * 0.3, r = s * 0.085;
  x.fillStyle = 'rgba(255,255,255,0.92)'; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  x.strokeStyle = tons[0]; x.lineWidth = r * 0.2; x.lineCap = 'round';
  x.beginPath(); x.moveTo(cx - r * 0.42, cy); x.lineTo(cx + r * 0.42, cy); x.moveTo(cx, cy - r * 0.42); x.lineTo(cx, cy + r * 0.42); x.stroke();
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = s * 0.012;
  x.font = `700 ${Math.round(s * 0.052)}px Poppins, "Segoe UI", sans-serif`;
  x.fillText('Sua foto ou vídeo', cx, cy + r * 1.75, w * 0.92);
  return c;
}

// ---------- texto que cabe no espaço ----------
/** Quebra as linhas e, se preciso, diminui a letra até caber em campo.larg × campo.linhas; reposiciona pela âncora. */
export function ajustaCampo(c, W, H) {
  const f = c.campo, st = c.text;
  // letra ou posição mudadas à mão depois do último ajuste: passam a ser a referência
  if (f.feito) {
    if (Math.abs(st.size - f.feito.size) > 0.05) f.tam *= st.size / f.feito.size;
    f.px += (c.transform.x || 0) - f.feito.x;
    f.py += (c.transform.y || 0) - f.feito.y;
  }
  const med = (txt, size) => layoutText({ ...st, content: txt, size }, 1);
  const quebra = (size) => {
    const out = [];
    for (const par of String(f.txt || '').split('\n')) {
      let l = '';
      for (const pal of par.split(/\s+/)) {
        const prova = l ? `${l} ${pal}` : pal;
        if (l && med(prova, size).tw > f.larg) { out.push(l); l = pal; } else l = prova;
      }
      out.push(l);
    }
    return out;
  };
  let size = f.tam, ls = quebra(size);
  while (size > f.tam * 0.4 && (ls.length > f.linhas || med(ls.join('\n'), size).tw > f.larg)) { size *= 0.95; ls = quebra(size); }
  st.size = Math.round(size * 10) / 10;
  st.content = ls.join('\n');
  const { boxW, boxH } = layoutText(st, 1);
  c.transform.x = f.px - (f.ax * boxW) / 2 / W;
  c.transform.y = f.py - (f.ay * boxH) / 2 / H;
  f.feito = { size: st.size, x: c.transform.x, y: c.transform.y };
}
export async function carregaFontes(project) {
  await Promise.all(project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text').map((c) => ensureFont(c.text)));
}
export async function preparaModelo(id, ratio, corId) {
  const p = montaModelo(id, ratio, corId);
  await carregaFontes(p);
  for (const c of p.tracks.flatMap((t) => t.clips)) if (c.campo) ajustaCampo(c, p.width, p.height);
  return layoutProject(p);
}

/** Grava a imagem gerada num arquivo (um por desenho e tamanho; se já existe, usa o que está lá). */
export async function gravaImagem(m) {
  const nome = `m1_${m.arq}.png`;
  const ja = await window.api.modeloArquivo(nome);
  if (ja) return ja;
  const blob = await new Promise((r) => desenhaImagem(m).toBlob(r, 'image/png'));
  return window.api.writeFile('modelos', nome, new Uint8Array(await blob.arrayBuffer()));
}

// Cria o projeto: as imagens geradas viram arquivos, como qualquer foto importada.
export async function criaDoModelo(id, ratio, corId) {
  const p = await preparaModelo(id, ratio, corId);
  for (const m of p.media) m.path = await gravaImagem(m);
  return p;
}

/** O mesmo anúncio em outro formato ou outras cores: modelo novo com as fotos, os vídeos, os textos e o áudio deste. */
export async function refazModelo(project, ratio, corId = project.modelo.cor) {
  return passaConteudo(project, await criaDoModelo(project.modelo.id, ratio, corId));
}
export function passaConteudo(project, p) {
  const leva = (id) => {
    const m = project.media.find((x) => x.id === id);
    if (m && !p.media.some((x) => x.id === id)) p.media.push(structuredClone(m));
    return m;
  };
  const velhas = vagasDe(project).filter((c) => c.vaga.cheia);
  for (const c of vagasDe(p)) {
    const v = velhas.find((x) => x.vaga.n === c.vaga.n), m = v && leva(v.mediaId);
    if (!m) continue;
    encaixaVaga(c, m.type === 'video' ? { ...m, trim: { in: v.in || 0, out: Math.max(m.trim?.out || 0, m.duration) } } : m);
    c.muted = v.muted;
  }
  const textos = new Map(camposDe(project).map((f) => [f.nome, f.txt]));
  for (const c of p.tracks.flatMap((t) => t.clips)) if (c.campo && textos.has(c.campo.nome)) { c.campo.txt = textos.get(c.campo.nome); ajustaCampo(c, p.width, p.height); }
  for (const t of project.tracks) if (t.kind === 'audio') { p.tracks.push(structuredClone(t)); t.clips.forEach((c) => leva(c.mediaId)); }
  p.name = project.name;
  return layoutProject(p);
}

// ---------- prévia na galeria ----------
export function previaDoModelo(p, canvas, previa = true) {
  const comp = new Compositor(canvas), esc = canvas.width / p.width, imgs = new Map();
  const map = Object.fromEntries(p.media.map((m) => [m.id, m]));
  const meta = Object.fromEntries(p.media.map((m) => [m.id, { status: 'ready' }]));
  const source = (_c, m) => {
    let el = imgs.get(m.id);
    if (!el) { el = desenhaImagem(m, Math.min(1, esc * 1.5), previa); imgs.set(m.id, el); }
    return { el, w: el.width, h: el.height };
  };
  return (t) => comp.render({ project: p, mediaMap: map, metaMap: meta, t, source });
}
