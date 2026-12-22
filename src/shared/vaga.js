// Áreas de foto/vídeo dos modelos prontos ("vagas"). O clipe tem vaga = { nome, w, h, n, cheia }: w×h é o tamanho da área em
// pixels do projeto. Encaixar uma mídia só troca o arquivo e recorta na proporção da área: posição, moldura, duração, animação e
// transição continuam as mesmas (por isso os textos nunca saem do lugar).

export const VEL_MIN = 0.25;

/** Encaixa a mídia m no clipe c (altera c). { ok } ou { ok: false, falta: segundos de vídeo que a cena precisa }. */
export function encaixaVaga(c, m) {
  let ini = 0, speed = 1;
  if (m.type === 'video') {
    ini = m.trim ? Math.max(0, m.trim.in) : 0;
    const livre = (m.trim ? Math.min(m.duration, m.trim.out) : m.duration) - ini;
    // vídeo menor que a cena: passa mais devagar para cobrir ela inteira
    if (livre < c.duration) speed = Math.floor((livre / c.duration) * 1000) / 1000;
    if (speed < VEL_MIN) return { ok: false, falta: Math.ceil(c.duration * VEL_MIN * 10) / 10 };
  }
  const alvo = c.vaga.w / c.vaga.h, r = (m.width || 1) / (m.height || 1);
  const sobraX = Math.max(0, 1 - alvo / r), sobraY = Math.max(0, 1 - r / alvo);
  // foto em pé numa área deitada: guarda mais o alto (onde costuma estar o rosto)
  c.crop = { l: sobraX / 2, r: sobraX / 2, t: sobraY * 0.3, b: sobraY * 0.7 };
  c.type = m.type;
  c.mediaId = m.id;
  c.in = ini;
  c.speed = speed;
  c.reverse = false;
  c.vaga = { ...c.vaga, cheia: true };
  return { ok: true, lento: speed < 1 };
}

const clipesDe = (project) => project.tracks.flatMap((t) => t.clips);
/** Áreas do projeto na ordem do modelo. */
export function vagasDe(project) {
  return clipesDe(project).filter((c) => c.vaga && c.mediaId).sort((a, b) => a.vaga.n - b.vaga.n || a.start - b.start);
}
const limpo = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** Texto digitado no campo (sem as quebras automáticas), ou o que estiver no clipe se foi mudado pelo painel da direita. */
export const textoDoCampo = (c) => (limpo(c.text.content) === limpo(c.campo.txt) ? c.campo.txt : c.text.content);
/** Campos de texto do modelo: um por nome (o mesmo campo pode aparecer em mais de uma cena). */
export function camposDe(project) {
  const out = [];
  for (const c of clipesDe(project).filter((x) => x.campo && x.text).sort((a, b) => a.campo.n - b.campo.n)) {
    const ja = out.find((x) => x.nome === c.campo.nome);
    if (ja) ja.ids.push(c.id);
    else out.push({ nome: c.campo.nome, txt: textoDoCampo(c), start: c.start, duration: c.duration, linhas: c.campo.linhas, ids: [c.id] });
  }
  return out;
}
