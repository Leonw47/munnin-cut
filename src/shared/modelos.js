// Modelos prontos: cada um é uma função que monta um projeto NORMAL (faixas, textos, formas, efeitos e transições do próprio
// editor) com áreas de foto/vídeo e campos de texto. Depois de criado, tudo continua editável.
// Medidas: x, y em fração do quadro a partir do centro (−0,5 a 0,5); larguras, alturas e letras em pixels de um quadro com lado
// menor de 1080 (9:16 = 1080×1920, 1:1 = 1080×1080, 16:9 = 1920×1080).
import { RATIOS } from './defs.js';
import { uid } from './timeline.js';
import { newTrack, createProject, newMediaClip, newTextClip, newShapeClip, newEffectClip } from './fabrica.js';

class Montagem {
  constructor(project, cor) {
    this.p = project;
    this.W = project.width; this.H = project.height;
    this.cor = cor;
    this.t = 0;            // fim da faixa principal até aqui
    this.nv = 0; this.nc = 0;
    this.itens = [];       // camadas, de baixo para cima
  }

  // valor por formato: vertical, quadrado, horizontal
  f(v, q, h) { const r = this.W / this.H; return r < 0.9 ? v : r > 1.2 ? h : q; }

  midia(nome, arq, w, h, gera) {
    const m = { id: uid('m'), name: nome, arq, path: '', type: 'image', duration: 0, width: Math.round(w), height: Math.round(h), hasAudio: false, modelo: true, gera };
    this.p.media.push(m);
    return m;
  }

  vaga(nome, w, h) {
    const n = ++this.nv;
    w = Math.round(w); h = Math.round(h);
    return { m: this.midia(nome, `area_${(n - 1) % 5}_${w}x${h}`, w, h, { vaga: { n } }), vaga: { nome, w, h, n, cheia: false } };
  }

  /** Cena da faixa principal. o: { vaga: 'nome' } ou { fundo: [c1, c2, ang] }; trans/td: transição para a PRÓXIMA cena; zoom.
   * Devolve { ini, fim, a, b, d }: a = depois da transição de entrada, b = antes da de saída, d = b − a. */
  cena(dur, o = {}) {
    const main = this.p.tracks.find((t) => t.main), ant = main.clips[main.clips.length - 1];
    const tdAnt = ant?.transition?.duration || 0, ini = this.t - tdAnt;
    let c;
    if (o.fundo) {
      const [c1, c2 = c1, ang = 60] = o.fundo;
      const m = this.midia('Fundo', `fundo_${[c1, c2, ang, this.W, this.H].join('_').replace(/#/g, '')}`, this.W, this.H, { fundo: { c1, c2, ang } });
      c = newMediaClip(m, { duration: dur, fit: 'cover', fundoModelo: true });
    } else {
      const { m, vaga } = this.vaga(o.vaga, this.W, this.H);
      c = newMediaClip(m, { duration: dur, fit: 'cover', vaga });
      if (o.zoom !== false) c.animLoop = { id: 'kenburns', speed: 1, amount: 100 };
      if (o.filtro) c.filter = { id: o.filtro, intensity: o.fk ?? 70 };
    }
    if (o.trans) c.transition = { id: o.trans, duration: o.td ?? 0.7 };
    main.clips.push(c);
    this.t = ini + dur;
    const a = ini + tdAnt * 0.55, b = this.t - (o.trans ? (o.td ?? 0.7) * 0.6 : 0);
    return { ini, fim: this.t, a, b, d: b - a, tdEnt: tdAnt, tdSai: o.trans ? c.transition.duration : 0 };
  }

  poe(kind, c, cn, o) {
    c.start = Math.max(0, cn.a + (o.t ?? 0));
    c.duration = Math.max(0.3, (o.d != null ? c.start + o.d : cn.b) - c.start);
    if (o.ent) c.animIn = { id: o.ent, duration: o.de ?? 0.6 };
    if (o.sai !== null && kind !== 'effect') c.animOut = { id: o.sai || 'fade', duration: o.ds ?? 0.3 };
    if (o.loop) c.animLoop = { id: o.loop, speed: o.lv ?? 1, amount: o.la ?? 100 };
    if (c.transform) { c.transform.x = o.x ?? 0; c.transform.y = o.y ?? 0; c.transform.rotation = o.rot ?? 0; }
    if (o.op != null) c.opacity = o.op;
    this.itens.push({ kind, c });
    return c;
  }

  /** Área de foto por cima da cena: w×h; borda: { cor, larg, base } (base extra embaixo = polaroide), sombra. */
  foto(cn, nome, o) {
    const { m, vaga } = this.vaga(nome, o.w, o.h);
    if (o.borda) {
      const { cor = '#ffffff', larg = 18, base = 0, raio = 0 } = o.borda, rot = ((o.rot || 0) * Math.PI) / 180;
      // a base desloca o centro da moldura para baixo (girando junto)
      const dx = (-Math.sin(rot) * base) / 2 / this.W, dy = (Math.cos(rot) * base) / 2 / this.H;
      this.forma(cn, raio ? 'roundrect' : 'rect', { ...o, op: null, x: (o.x ?? 0) + dx, y: (o.y ?? 0) + dy, w: o.w + larg * 2, h: o.h + larg * 2 + base, cor, raio, sombra: o.sombra !== false });
    }
    const c = newMediaClip(m, {});
    const k = Math.min(this.W / vaga.w, this.H / vaga.h);
    this.poe('overlay', c, cn, o);
    c.transform.scale = 1 / k;
    c.vaga = vaga;
    if (o.sombra && !o.borda) c.sombra = { on: true, cor: '#000000', opacidade: 0.45, desfoque: 30, x: 0, y: 14, ...(o.sombra === true ? {} : o.sombra) };
    return c;
  }

  /** Campo de texto. larg: largura máxima (px); linhas: máximo; ax/ay: âncora (−1 esquerda/topo, 0 centro, 1 direita/base). */
  texto(cn, nome, txt, o) {
    const { font = 'Montserrat', peso = 700, tam = 70, cor = '#ffffff', maiusc = false, esp = 0, alt = 1.15, larg = this.W * 0.86, linhas = 2, ax = 0, ay = 0 } = o;
    const c = newTextClip({
      content: txt, font, weight: peso, size: tam, color: cor, uppercase: maiusc, letterSpacing: esp, lineHeight: alt, italic: !!o.italico,
      align: o.align || (ax < 0 ? 'left' : ax > 0 ? 'right' : 'center'),
      ...(o.fundo ? { background: { enabled: true, color: o.fundo, opacity: o.fundoOp ?? 1, padding: o.pad ?? 22, radius: o.raio ?? 14 } } : {}),
      ...(o.sombra ? { shadow: { enabled: true, color: '#000000', blur: 22, x: 0, y: 4, opacity: 0.6 } } : {}),
      ...(o.brilho ? { shadow: { enabled: true, color: o.brilho, blur: 34, x: 0, y: 0, opacity: 0.95 } } : {}),
      ...(o.contorno ? { stroke: { enabled: true, color: o.contorno, width: o.cl ?? 8 } } : {}),
    });
    this.poe('text', c, cn, o);
    c.campo = { nome, txt, larg: larg - (o.fundo ? (o.pad ?? 22) * 2 : 0), tam, linhas, ax, ay, px: o.x ?? 0, py: o.y ?? 0, n: ++this.nc };
    return c;
  }

  forma(cn, kind, o) {
    const c = newShapeClip({
      kind, w: Math.round(o.w), h: Math.round(o.h), radius: o.raio ?? 0, fill: o.cor || '#ffffff', fillOn: o.cheia !== false,
      ...(o.traco ? { stroke: { enabled: true, color: o.traco, width: o.tl ?? 8 } } : {}),
      ...(o.sombra ? { shadow: { enabled: true, color: '#000000', blur: 34, x: 0, y: 14, opacity: 0.45 } } : {}),
      ...(o.grad ? { grad: { on: true, ...o.grad } } : {}),
    });
    return this.poe('text', c, cn, o);
  }

  // escurece (ou colore) um lado da foto para o texto aparecer · lado: 'base' | 'topo' | 'esq' | 'tudo'
  sombraFoto(cn, lado = 'base', cor = '#000000', op = 0.85) {
    // cobre a cena inteira: entra e sai junto com as transições dela
    if (lado === 'tudo') return this.forma(cn, 'rect', { w: this.W + 8, h: this.H + 8, cor, op, t: cn.ini - cn.a, d: cn.fim - cn.ini, ...(cn.tdEnt ? { ent: 'fade', de: cn.tdEnt } : {}), sai: cn.tdSai ? 'fade' : 'none', ds: cn.tdSai });
    const h = this.H * 0.66, base = lado === 'base', esq = lado === 'esq';
    return this.forma(cn, 'rect', esq
      ? { w: this.W * 0.75, h: this.H + 8, x: -0.126, cor, grad: { cor2: cor, a1: op, a2: 0, ang: 0 }, ent: 'fade', de: 0.4 }
      : { w: this.W + 8, h, y: base ? 0.172 : -0.172, cor, grad: { cor2: cor, a1: base ? 0 : op, a2: base ? op : 0, ang: 90 }, ent: 'fade', de: 0.4 });
  }

  efeito(cn, id, o = {}) {
    const c = newEffectClip('effect', id);
    this.poe('effect', c, cn, o);
    c.effect.intensity = o.k ?? 100;
    return c;
  }

  // distribui as camadas em faixas: cada item fica acima de tudo que veio antes e aparece junto com ele
  fecha() {
    const faixas = [];
    const junto = (a, b) => a.start < b.start + b.duration - 1e-6 && b.start < a.start + a.duration - 1e-6;
    for (const { kind, c } of this.itens) {
      c.duration = Math.min(c.duration, this.t - c.start);
      if (c.duration < 0.1) continue;
      let min = 0;
      faixas.forEach((f, i) => { if (f.clips.some((x) => junto(x, c))) min = i + 1; });
      let i = faixas.findIndex((f, j) => j >= min && f.kind === kind);
      if (i < 0) { faixas.push(newTrack(kind)); i = faixas.length - 1; }
      faixas[i].clips.push(c);
      faixas[i].clips.sort((a, b) => a.start - b.start);
    }
    this.p.tracks = [...faixas.reverse(), ...this.p.tracks.filter((t) => t.main)];
    return this.p;
  }
}

export const MODELO_CATS = [
  { id: 'todos', name: 'Todos' }, { id: 'evento', name: 'Eventos' }, { id: 'igreja', name: 'Igreja' }, { id: 'venda', name: 'Vendas e negócios' },
  { id: 'festa', name: 'Festas e convites' }, { id: 'memoria', name: 'Fotos e lembranças' }, { id: 'aviso', name: 'Avisos' },
];

const C = (nome, fundo, fundo2, forte, claro) => ({ id: nome, nome, fundo, fundo2, forte, claro });

export const MODELOS = [
  {
    id: 'show', nome: 'Show ou festa', cat: 'evento', capa: 1.6, desc: 'Fotos grandes, luzes de palco e a data no final',
    cores: [C('Roxo', '#12062b', '#4c1d95', '#f43f9e', '#ffffff'), C('Fogo', '#1c0703', '#7c2d12', '#ff9f1c', '#fff7e6'), C('Azul', '#03101f', '#0b4f8a', '#22d3ee', '#f0fbff')],
    monta(m, c) {
      const s1 = m.cena(3.6, { vaga: 'Foto de abertura', trans: 'mk_flash', td: 0.5 });
      m.sombraFoto(s1, 'base', c.fundo, 0.95);
      m.texto(s1, 'Chamada', 'É neste sábado', { tam: 46, maiusc: true, esp: 10, cor: c.forte, sombra: true, y: m.f(0.17, 0.14, 0.12), linhas: 1, ent: 'fade', t: 0.3 });
      m.texto(s1, 'Nome do evento', 'Noite de Show', { font: 'Anton', peso: 400, tam: m.f(210, 170, 190), maiusc: true, alt: 1.08, cor: c.claro, y: m.f(0.2, 0.19, 0.18), ay: -1, linhas: m.f(2, 2, 1), larg: m.W * 0.9, ent: 'riseElastic', de: 0.9, t: 0.15 });
      const s2 = m.cena(2.6, { vaga: 'Foto da atração 1', trans: 'mc_zoom', td: 0.6 });
      m.sombraFoto(s2, 'base', c.fundo, 0.9);
      m.texto(s2, 'Atração 1', 'Banda convidada', { font: 'Bebas Neue', peso: 400, tam: 130, cor: c.claro, y: 0.36, linhas: 2, alt: 1, ent: 'slideLeft' });
      const s3 = m.cena(2.6, { vaga: 'Foto da atração 2', trans: 'mk_filmburn', td: 0.8 });
      m.sombraFoto(s3, 'base', c.fundo, 0.9);
      m.texto(s3, 'Atração 2', 'DJ a noite toda', { font: 'Bebas Neue', peso: 400, tam: 130, cor: c.claro, y: 0.36, linhas: 2, alt: 1, ent: 'slideRight' });
      const s4 = m.cena(4, { fundo: [c.fundo, c.fundo2, 75] });
      m.efeito(s4, 'stageLights', { k: 80, t: -0.4 });
      m.texto(s4, 'Nome do evento', 'Noite de Show', { font: 'Anton', peso: 400, tam: m.f(180, 140, 160), maiusc: true, alt: 1.08, cor: c.claro, y: m.f(-0.14, -0.19, -0.2), linhas: 2, ent: 'pop', de: 0.6 });
      m.texto(s4, 'Data e hora', '20 de março · 21h', { tam: 62, peso: 900, cor: c.fundo, fundo: c.forte, pad: 26, raio: 60, y: m.f(0.06, 0.08, 0.07), linhas: 1, ent: 'bounceIn', t: 0.35 });
      m.texto(s4, 'Local', 'Praça central, entrada gratuita', { tam: 48, cor: c.claro, y: m.f(0.16, 0.24, 0.22), linhas: 2, ent: 'fade', t: 0.7 });
    },
  },
  {
    id: 'palestra', nome: 'Palestra ou curso', cat: 'evento', capa: 1.8, desc: 'Foto de quem apresenta, tema, tópicos e inscrição',
    cores: [C('Azul', '#0b1f3a', '#13457a', '#ffc83d', '#ffffff'), C('Verde', '#06281f', '#0f6b4f', '#b7f06a', '#ffffff'), C('Vinho', '#2a0a18', '#7a1f42', '#ffb39c', '#ffffff')],
    monta(m, c) {
      const V = m.f(true, true, false), fw = m.f(780, 470, 640), fh = m.f(900, 520, 800);
      const s1 = m.cena(4.6, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_diag', td: 0.7 });
      m.forma(s1, 'circle', { w: 900, h: 900, x: m.f(0.4, 0.42, 0.36), y: m.f(-0.3, -0.3, 0), cor: c.forte, op: 0.16, ent: 'zoomIn', loop: 'float' });
      m.foto(s1, 'Foto de quem apresenta', { w: fw, h: fh, x: V ? 0 : 0.27, y: m.f(-0.17, -0.2, 0), borda: { cor: c.forte, larg: 10 }, ent: 'slideUp', de: 0.7 });
      const x = V ? 0 : -0.44, ax = V ? 0 : -1, larg = V ? m.W * 0.88 : m.W * 0.46;
      m.texto(s1, 'Tipo', 'Palestra gratuita', { tam: 40, maiusc: true, esp: 6, peso: 900, cor: c.fundo, fundo: c.forte, pad: 18, raio: 8, x, ax, y: m.f(0.12, 0.1, -0.27), linhas: 1, larg, ent: 'slideRight', t: 0.3 });
      m.texto(s1, 'Tema', 'Como tirar sua ideia do papel', { tam: m.f(98, 66, 98), peso: 900, cor: c.claro, x, ax, y: m.f(0.17, 0.155, -0.18), ay: -1, linhas: 3, alt: 1.1, larg, ent: 'fade', t: 0.5 });
      m.texto(s1, 'Quem apresenta', 'Com Nome da Pessoa', { tam: 46, peso: 400, cor: c.forte, x, ax, y: m.f(0.37, 0.4, 0.27), linhas: 2, larg, ent: 'fade', t: 0.9 });
      const s2 = m.cena(3.6, { fundo: [c.fundo2, c.fundo, 60], trans: 'mk_diag', td: 0.7 });
      m.texto(s2, 'Título dos tópicos', 'O que você vai aprender', { tam: 64, peso: 900, cor: c.forte, y: -0.3, linhas: 2, ent: 'slideDown' });
      ['Validar a ideia com pouco dinheiro', 'Encontrar os primeiros clientes', 'Montar um plano simples'].forEach((txt, i) => {
        m.texto(s2, `Tópico ${i + 1}`, txt, { tam: 54, cor: c.claro, y: -0.09 + i * m.f(0.12, 0.17, 0.17), linhas: 2, larg: m.f(940, 940, 1300), fundo: '#ffffff', fundoOp: 0.12, pad: 28, raio: 18, ent: i % 2 ? 'slideLeft' : 'slideRight', t: 0.3 + i * 0.35 });
      });
      const s3 = m.cena(3.6, { fundo: [c.fundo, c.fundo2, 60] });
      m.texto(s3, 'Data e hora', '15 de abril, às 19h', { tam: 92, peso: 900, cor: c.claro, y: -0.16, linhas: 2, ent: 'pop' });
      m.texto(s3, 'Local', 'Auditório da faculdade', { tam: 54, peso: 400, cor: c.claro, y: 0.02, linhas: 2, ent: 'fade', t: 0.3 });
      m.texto(s3, 'Inscrição', 'Inscreva-se pelo link da bio', { tam: 52, peso: 900, cor: c.fundo, fundo: c.forte, pad: 30, raio: 60, y: 0.2, linhas: 1, ent: 'bounceIn', t: 0.6, loop: 'pulse', la: 50 });
    },
  },
  {
    id: 'contagem', nome: 'Falta pouco', cat: 'evento', capa: 5, desc: 'Contagem 3, 2, 1 e a revelação',
    cores: [C('Neon', '#07060f', '#1b1140', '#22e6ff', '#ffffff'), C('Laranja', '#120803', '#5c2106', '#ffb020', '#ffffff'), C('Verde', '#03110b', '#0a4a32', '#5dffb0', '#ffffff')],
    monta(m, c) {
      const s0 = m.cena(2, { fundo: [c.fundo, c.fundo2, 90], trans: 'mk_glitch', td: 0.4 });
      m.texto(s0, 'Chamada', 'Falta pouco…', { font: 'Bebas Neue', peso: 400, tam: 170, cor: c.claro, linhas: 2, ent: 'fade' });
      ['3', '2', '1'].forEach((n, i) => {
        const s = m.cena(i < 2 ? 1.2 : 1.7, { fundo: i % 2 ? [c.fundo, c.fundo2, 90] : [c.fundo2, c.fundo, 90], trans: i < 2 ? 'mc_zoom' : 'mk_portal', td: i < 2 ? 0.35 : 0.8 });
        m.forma(s, 'circle', { w: 620, h: 620, cheia: false, traco: c.forte, tl: 16, ent: 'zoomIn', de: 0.35 });
        m.texto(s, `Número ${n}`, n, { font: 'Anton', peso: 400, tam: 420, cor: c.claro, brilho: c.forte, y: 58 / m.H, linhas: 1, ent: 'pop', de: 0.35 });
      });
      const s4 = m.cena(4.6, { vaga: 'Foto da revelação' });
      m.sombraFoto(s4, 'base', c.fundo, 0.95);
      m.efeito(s4, 'sparks', { k: 60, d: 2 });
      m.texto(s4, 'Título', 'Chegou o grande dia', { font: 'Anton', peso: 400, maiusc: true, tam: m.f(170, 130, 150), alt: 1.1, cor: c.claro, y: m.f(0.15, 0.1, 0.12), ay: -1, linhas: 2, ent: 'riseElastic', de: 0.9 });
      m.texto(s4, 'Data e local', '10 de maio · Centro de Eventos', { tam: 50, peso: 900, cor: c.forte, y: m.f(0.4, 0.42, 0.42), linhas: 2, ent: 'fade', t: 0.6 });
    },
  },
  {
    id: 'culto', nome: 'Convite para o culto', cat: 'igreja', capa: 1.8, desc: 'Luz suave, letra elegante, dia, hora e endereço',
    cores: [C('Dourado', '#1d1408', '#5b4216', '#f3cf7a', '#fffaf0'), C('Azul', '#07142a', '#1e3f70', '#bfe0ff', '#ffffff'), C('Verde', '#0a1c14', '#28543d', '#d6efb8', '#ffffff')],
    monta(m, c) {
      const s1 = m.cena(4.2, { vaga: 'Foto da igreja ou da família', trans: 'mk_gold', td: 1 });
      m.sombraFoto(s1, 'tudo', c.fundo, 0.5);
      m.efeito(s1, 'dustMotes', { k: 80 });
      m.texto(s1, 'Chamada', 'Venha adorar com a gente', { tam: 42, esp: 5, maiusc: true, cor: c.forte, y: m.f(-0.13, -0.2, -0.2), linhas: 1, ent: 'fade', de: 0.9 });
      m.texto(s1, 'Nome do culto', 'Culto da Família', { font: 'Playfair Display', tam: m.f(150, 128, 150), alt: 1.1, cor: c.claro, linhas: 2, sombra: true, ent: 'fade', de: 1.1, t: 0.4 });
      m.forma(s1, 'rect', { w: 220, h: 4, cor: c.forte, y: m.f(0.12, 0.2, 0.19), ent: 'zoomIn', t: 0.9 });
      const s2 = m.cena(3, { vaga: 'Foto do louvor', trans: 'mk_leak', td: 1 });
      m.sombraFoto(s2, 'base', c.fundo, 0.9);
      m.texto(s2, 'Versículo', '"Alegrei-me quando me disseram: vamos à casa do Senhor."', { font: 'Playfair Display', italico: true, tam: 62, alt: 1.3, cor: c.claro, y: m.f(0.29, 0.26, 0.27), linhas: 4, larg: m.W * 0.82, ent: 'fade', de: 0.9 });
      const s3 = m.cena(4.4, { fundo: [c.fundo, c.fundo2, 80] });
      m.efeito(s3, 'heavenly', { k: 70 });
      m.texto(s3, 'Dia e hora', 'Domingo, às 19h', { font: 'Playfair Display', tam: 112, cor: c.claro, y: -0.12, linhas: 2, ent: 'riseElastic', de: 1 });
      m.texto(s3, 'Endereço', 'Rua Principal, 100 — Centro', { tam: 48, peso: 400, cor: c.claro, y: 0.06, linhas: 2, ent: 'fade', t: 0.4 });
      m.texto(s3, 'Convite', 'Traga sua família', { tam: 48, cor: c.fundo, fundo: c.forte, pad: 26, raio: 60, y: 0.22, linhas: 1, ent: 'fade', t: 0.8 });
    },
  },
  {
    id: 'jovens', nome: 'Encontro de jovens', cat: 'igreja', capa: 1.4, desc: 'Ritmo rápido, três fotos e letra forte',
    cores: [C('Amarelo', '#101010', '#2a2a2a', '#ffe500', '#ffffff'), C('Coral', '#1b0f14', '#40202c', '#ff6b57', '#ffffff'), C('Turquesa', '#071a1c', '#0e3c40', '#2ef2d0', '#ffffff')],
    monta(m, c) {
      const fotos = ['Foto 1', 'Foto 2', 'Foto 3'], pal = ['Louvor', 'Palavra', 'Comunhão'], tr = ['mc_whipl', 'mc_whipr', 'mk_brush'];
      fotos.forEach((n, i) => {
        const s = m.cena(1.9, { vaga: n, trans: tr[i], td: 0.5, filtro: 'bw', fk: 100 });
        m.sombraFoto(s, 'tudo', c.fundo, 0.35);
        m.texto(s, `Palavra ${i + 1}`, pal[i], { font: 'Anton', peso: 400, maiusc: true, tam: m.f(230, 210, 250), cor: c.forte, y: [0.22, -0.22, 0.05][i], linhas: 1, larg: m.W * 0.92, rot: -4, ent: 'pop', de: 0.35 });
      });
      const s4 = m.cena(4, { fundo: [c.forte, c.forte] });
      m.texto(s4, 'Nome do encontro', 'Encontro de Jovens', { font: 'Anton', peso: 400, maiusc: true, tam: m.f(190, 160, 180), alt: 1.08, cor: c.fundo, y: -0.13, linhas: 2, ent: 'slideLeft', de: 0.5 });
      m.texto(s4, 'Dia e hora', 'Sábado · 19h30', { tam: 66, peso: 900, cor: c.forte, fundo: c.fundo, pad: 26, raio: 0, y: m.f(0.06, 0.12, 0.12), linhas: 1, ent: 'slideRight', t: 0.3, rot: -2 });
      m.texto(s4, 'Local', 'No salão da igreja', { tam: 50, cor: c.fundo, y: m.f(0.16, 0.26, 0.27), linhas: 2, ent: 'fade', t: 0.6 });
    },
  },
  {
    id: 'oferta', nome: 'Promoção relâmpago', cat: 'venda', capa: 1.8, desc: 'Produto em destaque, desconto e preço',
    cores: [C('Vermelho', '#b80f1e', '#ef3340', '#ffe14a', '#ffffff'), C('Roxo', '#3b0a86', '#7a2ff0', '#4bffb3', '#ffffff'), C('Preto', '#0c0c0e', '#2b2b31', '#ffd23f', '#ffffff')],
    monta(m, c) {
      const d = m.f(860, 560, 760), h = m.f(true, true, false);
      const s1 = m.cena(4.4, { fundo: [c.fundo, c.fundo2, 45], trans: 'mk_zigzag', td: 0.6 });
      m.texto(s1, 'Chamada', 'Só hoje!', { font: 'Bangers', peso: 400, tam: m.f(190, 130, 170), cor: c.forte, contorno: '#000000', cl: 8, x: h ? 0 : -0.24, y: m.f(-0.38, -0.39, -0.3), linhas: 1, larg: h ? m.W * 0.9 : m.W * 0.44, rot: -4, ent: 'elastic', de: 0.9 });
      m.foto(s1, 'Foto do produto', { w: d, h: d, x: h ? 0 : 0.24, y: m.f(-0.06, -0.02, 0), borda: { cor: '#ffffff', larg: 16, raio: 26 }, rot: 3, ent: 'pop', de: 0.6, t: 0.2 });
      m.forma(s1, 'star', { w: 400, h: 386, x: m.f(0.31, 0.31, 0.385), y: m.f(-0.23, -0.27, -0.3), cor: c.forte, sombra: true, ent: 'whirl', de: 0.8, t: 0.7, loop: 'pulse', la: 70 });
      m.texto(s1, 'Desconto', '50% OFF', { font: 'Anton', peso: 400, tam: 70, cor: '#111111', alt: 1, x: m.f(0.31, 0.31, 0.385), y: m.f(-0.225, -0.262, -0.29), linhas: 2, larg: 190, ent: 'fade', t: 1.1 });
      m.texto(s1, 'Produto', 'Nome do produto', { tam: m.f(80, 58, 76), peso: 900, cor: c.claro, x: h ? 0 : -0.24, y: m.f(0.25, 0.32, 0.02), linhas: 2, larg: h ? m.W * 0.88 : m.W * 0.44, ent: 'slideUp', t: 0.5 });
      m.texto(s1, 'Preço', 'R$ 49,90', { font: 'Anton', peso: 400, tam: m.f(170, 100, 150), cor: c.forte, x: h ? 0 : -0.24, y: m.f(0.37, 0.43, 0.24), linhas: 1, larg: h ? m.W * 0.88 : m.W * 0.44, ent: 'bounceIn', t: 0.9 });
      const s2 = m.cena(3.4, { fundo: ['#111111', '#26262b', 60] });
      m.texto(s2, 'Aviso', 'Enquanto durar o estoque', { tam: 60, cor: '#ffffff', y: -0.15, linhas: 2, ent: 'fade' });
      m.texto(s2, 'Ação', 'Peça pelo WhatsApp', { tam: 70, peso: 900, cor: '#111111', fundo: c.forte, pad: 32, raio: 70, y: 0.02, linhas: 1, larg: m.W * 0.9, ent: 'pop', t: 0.3, loop: 'pulse', la: 60 });
      m.texto(s2, 'Contato', '(27) 90000-0000', { tam: 64, peso: 900, cor: c.forte === '#ffe14a' ? '#ffffff' : c.forte, y: 0.18, linhas: 1, ent: 'fade', t: 0.6 });
    },
  },
  {
    id: 'lancamento', nome: 'Lançamento de produto', cat: 'venda', capa: 3.6, desc: 'Suspense, revelação e três pontos fortes',
    cores: [C('Grafite', '#08090c', '#23262f', '#6ee7ff', '#ffffff'), C('Areia', '#efe6da', '#d8c4a8', '#a34a1f', '#2a211a'), C('Noite', '#0a0820', '#2b1f63', '#ff8ad4', '#ffffff')],
    monta(m, c) {
      const V = m.f(true, true, false);
      const s0 = m.cena(2.2, { fundo: [c.fundo, c.fundo2, 90], trans: 'mk_flare', td: 0.9 });
      m.texto(s0, 'Suspense', 'Algo novo chegou', { font: 'Poppins', peso: 400, tam: 84, cor: c.claro, linhas: 2, ent: 'fade', de: 0.9 });
      const s1 = m.cena(4, { fundo: [c.fundo2, c.fundo, 90], trans: 'mk_neon', td: 0.8 });
      m.forma(s1, 'circle', { w: 820, h: 820, x: V ? 0 : 0.22, y: m.f(-0.1, -0.1, 0), cor: c.forte, op: 0.2, ent: 'zoomIn', loop: 'pulse', la: 40 });
      m.foto(s1, 'Foto do produto', { w: m.f(820, 560, 700), h: m.f(980, 580, 780), x: V ? 0 : 0.22, y: m.f(-0.1, -0.13, 0), sombra: true, ent: 'zoomIn', de: 0.9, loop: 'float', la: 45 });
      m.texto(s1, 'Produto', 'Nome do produto', { font: 'Poppins', tam: m.f(104, 80, 104), alt: 1.1, cor: c.claro, x: V ? 0 : -0.24, y: m.f(0.27, 0.26, -0.1), linhas: 2, larg: V ? m.W * 0.88 : m.W * 0.42, ent: 'slideUp', t: 0.4 });
      m.texto(s1, 'Frase curta', 'Feito para facilitar o seu dia', { font: 'Poppins', peso: 400, tam: 46, cor: c.forte, x: V ? 0 : -0.24, y: m.f(0.38, 0.41, 0.12), linhas: 2, larg: V ? m.W * 0.8 : m.W * 0.4, ent: 'fade', t: 0.8 });
      const s2 = m.cena(3.4, { vaga: 'Foto do produto em uso', trans: 'mk_neon', td: 0.8 });
      m.sombraFoto(s2, 'tudo', '#000000', 0.55);
      ['Ponto forte 1', 'Ponto forte 2', 'Ponto forte 3'].forEach((n, i) => m.texto(s2, n, ['Prático', 'Resistente', 'Entrega rápida'][i], { font: 'Poppins', tam: 74, cor: '#ffffff', y: -0.17 + i * 0.17, linhas: 1, larg: m.f(900, 900, 1000), fundo: '#ffffff', fundoOp: 0.16, pad: 30, raio: 70, ent: 'slideUp', t: i * 0.4 }));
      const s3 = m.cena(3, { fundo: [c.fundo, c.fundo2, 90] });
      m.texto(s3, 'Produto', 'Nome do produto', { font: 'Poppins', tam: 104, alt: 1.1, cor: c.claro, y: -0.1, linhas: 2, ent: 'fade' });
      m.texto(s3, 'Ação', 'Disponível agora', { font: 'Poppins', tam: 54, cor: c.fundo, fundo: c.forte, pad: 30, raio: 70, y: 0.12, linhas: 1, ent: 'pop', t: 0.4 });
    },
  },
  {
    id: 'servicos', nome: 'Apresente seu negócio', cat: 'venda', capa: 3.8, desc: 'Logo, três serviços com foto e contato',
    cores: [C('Verde', '#0d3b2e', '#1b6b52', '#ffd166', '#ffffff'), C('Azul', '#10284e', '#2459a8', '#7ee0ff', '#ffffff'), C('Claro', '#f7f4ee', '#e4ddcf', '#c2410c', '#1f2937')],
    monta(m, c) {
      const s0 = m.cena(2.8, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_blindsv', td: 0.7 });
      m.foto(s0, 'Logo ou foto da empresa', { w: 420, h: 420, y: m.f(-0.13, -0.17, -0.16), borda: { cor: '#ffffff', larg: 14, raio: 30 }, ent: 'pop' });
      m.texto(s0, 'Nome da empresa', 'Sua Empresa', { tam: 110, peso: 900, cor: c.claro, y: m.f(0.08, 0.16, 0.17), linhas: 2, ent: 'slideUp', t: 0.3 });
      m.texto(s0, 'O que faz', 'Soluções para sua casa', { tam: 48, peso: 400, cor: c.forte, y: m.f(0.18, 0.33, 0.33), linhas: 2, ent: 'fade', t: 0.6 });
      ['Primeiro serviço', 'Segundo serviço', 'Terceiro serviço'].forEach((n, i) => {
        const s = m.cena(2.6, { vaga: `Foto do serviço ${i + 1}`, trans: 'mk_blindsv', td: 0.7 });
        m.forma(s, 'rect', { w: m.f(1000, 1000, 1100), h: m.f(300, 230, 230), y: m.f(0.33, 0.35, 0.34), cor: c.fundo, op: 0.92, ent: 'slideLeft' });
        m.forma(s, 'rect', { w: 14, h: m.f(300, 230, 230), x: -m.f(1000, 1000, 1100) / 2 / m.W, y: m.f(0.33, 0.35, 0.34), cor: c.forte, ent: 'slideLeft' });
        m.texto(s, `Serviço ${i + 1}`, n, { tam: 76, peso: 900, cor: c.claro, y: m.f(0.33, 0.35, 0.34), linhas: 2, larg: 900, ent: 'fade', t: 0.3 });
      });
      const s4 = m.cena(3.6, { fundo: [c.fundo2, c.fundo, 60] });
      m.texto(s4, 'Convite', 'Peça um orçamento', { tam: 92, peso: 900, cor: c.claro, y: -0.15, linhas: 2, ent: 'pop' });
      m.texto(s4, 'Contato', '(27) 90000-0000', { tam: 70, peso: 900, cor: c.fundo, fundo: c.forte, pad: 30, raio: 20, y: 0.06, linhas: 1, ent: 'bounceIn', t: 0.4 });
      m.texto(s4, 'Rede social', '@suaempresa', { tam: 54, cor: c.claro, y: 0.22, linhas: 1, ent: 'fade', t: 0.7 });
    },
  },
  {
    id: 'depoimento', nome: 'Depoimento de cliente', cat: 'venda', capa: 2.6, desc: 'Foto, estrelas e a frase da pessoa',
    cores: [C('Creme', '#fbf3e4', '#f1dfc0', '#d97706', '#33261a'), C('Azul', '#0f2747', '#22548f', '#ffd166', '#ffffff'), C('Rosa', '#fde8ef', '#f7c5d6', '#be185d', '#3b1024')],
    monta(m, c) {
      const V = m.f(true, true, false), x = V ? 0 : 0.17, larg = V ? m.W * 0.84 : m.W * 0.52;
      const s1 = m.cena(6, { fundo: [c.fundo, c.fundo2, 70], trans: 'mk_wave', td: 0.7 });
      m.foto(s1, 'Foto do cliente', { w: m.f(560, 340, 560), h: m.f(560, 340, 700), x: V ? 0 : -0.31, y: m.f(-0.25, -0.28, 0), borda: { cor: '#ffffff', larg: 16, raio: 20 }, ent: 'pop' });
      for (let i = 0; i < 5; i++) m.forma(s1, 'star', { w: 70, h: 67, x: x + ((i - 2) * 88) / m.W, y: m.f(-0.055, -0.055, -0.3), cor: c.forte, ent: 'pop', de: 0.4, t: 0.4 + i * 0.13 });
      m.texto(s1, 'Depoimento', '"Atendimento excelente. Resolveram tudo no mesmo dia e ainda explicaram cada passo."', { font: 'Playfair Display', italico: true, tam: m.f(72, 54, 68), alt: 1.28, cor: c.claro, x, y: m.f(0.13, 0.16, 0), linhas: 6, larg, ent: 'fade', de: 0.8, t: 0.9 });
      m.texto(s1, 'Nome do cliente', 'Nome da pessoa', { tam: 50, peso: 900, cor: c.forte, x, y: m.f(0.33, 0.41, 0.32), linhas: 1, larg, ent: 'slideUp', t: 1.4 });
      const s2 = m.cena(3, { fundo: [c.forte, c.forte] });
      m.texto(s2, 'Ação', 'Seja o próximo a contar sua história', { tam: 82, peso: 900, cor: c.fundo, y: -0.08, linhas: 3, ent: 'pop' });
      m.texto(s2, 'Contato', '@suaempresa', { tam: 56, cor: c.fundo, y: 0.18, linhas: 1, ent: 'fade', t: 0.4 });
    },
  },
  {
    id: 'aniversario', nome: 'Convite de aniversário', cat: 'festa', capa: 1.8, desc: 'Confete, foto e os dados da festa',
    cores: [C('Festa', '#ff5d8f', '#ff9a5a', '#ffe66d', '#ffffff'), C('Azul', '#2563eb', '#22c1dc', '#ffe66d', '#ffffff'), C('Lilás', '#7c4dff', '#c56bff', '#b8ffd9', '#ffffff')],
    monta(m, c) {
      const V = m.f(true, true, false), x = V ? 0 : -0.23, larg = V ? m.W * 0.88 : m.W * 0.46;
      const s1 = m.cena(4.6, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_heart', td: 0.9 });
      m.foto(s1, 'Foto do aniversariante', { w: m.f(760, 430, 660), h: m.f(820, 420, 700), x: V ? 0 : 0.25, y: m.f(-0.13, -0.12, -0.02), rot: -4, borda: { larg: 24, base: m.f(90, 60, 80) }, ent: 'swing', de: 0.9 });
      m.texto(s1, 'Chamada', 'Você está convidado!', { font: 'Pacifico', peso: 400, tam: m.f(82, 62, 82), alt: 1.3, cor: c.forte, x, y: m.f(-0.42, -0.425, -0.28), linhas: 1, larg, ent: 'fade', t: 0.3 });
      m.texto(s1, 'Nome e idade', 'Ana faz 7 anos', { font: 'Lobster', peso: 400, tam: m.f(150, 112, 150), alt: 1.12, cor: c.claro, x, y: m.f(0.25, 0.3, 0.05), linhas: 2, larg, sombra: true, ent: 'elastic', de: 1, t: 0.5 });
      m.efeito(s1, 'confetti', { k: 80 });
      const s2 = m.cena(4.4, { fundo: [c.fundo2, c.fundo, 60] });
      m.texto(s2, 'Título dos dados', 'Anote aí', { font: 'Pacifico', peso: 400, tam: 96, alt: 1.3, cor: c.forte, y: -0.3, linhas: 1, ent: 'pop' });
      [['Data', 'Sábado, 12 de junho'], ['Hora', 'Às 16 horas'], ['Local', 'Rua das Flores, 25']].forEach(([n, t], i) => m.texto(s2, n, t, { tam: 62, peso: 900, cor: c.claro, y: -0.1 + i * m.f(0.11, 0.16, 0.17), linhas: 2, larg: m.f(940, 940, 1200), ent: 'bounceLeft', t: 0.3 + i * 0.25 }));
      m.texto(s2, 'Confirmação', 'Confirme sua presença', { tam: 46, cor: c.claro, y: m.f(0.28, 0.4, 0.41), linhas: 1, ent: 'fade', t: 1.1 });
      m.efeito(s2, 'bubbles', { k: 50 });
    },
  },
  {
    id: 'casamento', nome: 'Casamento: save the date', cat: 'festa', capa: 2, desc: 'Pétalas, três fotos do casal e a data',
    cores: [C('Rosé', '#5a2a35', '#b8848c', '#ffdfe4', '#ffffff'), C('Oliva', '#2c3524', '#7d8b66', '#f0ecd2', '#ffffff'), C('Marinho', '#111d35', '#52668f', '#e9d9ae', '#ffffff')],
    monta(m, c) {
      const s1 = m.cena(4.2, { vaga: 'Foto do casal', trans: 'mk_leak', td: 1.1 });
      m.sombraFoto(s1, 'base', c.fundo, 0.9);
      m.efeito(s1, 'petals', { k: 70 });
      m.texto(s1, 'Chamada', 'Guarde esta data', { tam: 40, esp: 8, maiusc: true, cor: c.forte, y: m.f(0.19, 0.16, 0.14), linhas: 1, ent: 'fade', de: 1 });
      m.texto(s1, 'Nomes', 'Marina & Rafael', { font: 'Dancing Script', tam: m.f(176, 136, 180), alt: 1.15, cor: c.claro, y: m.f(0.31, 0.31, 0.3), linhas: m.f(2, 1, 1), larg: m.W * 0.92, ent: 'fade', de: 1.2, t: 0.4 });
      const s2 = m.cena(3.2, { vaga: 'Segunda foto', trans: 'mk_clouds', td: 1.1 });
      m.texto(s2, 'Frase', 'E a nossa história continua', { font: 'Dancing Script', tam: 104, cor: '#ffffff', sombra: true, y: 0.34, linhas: 2, ent: 'fade', de: 1 });
      const s3 = m.cena(4.6, { fundo: [c.fundo, c.fundo2, 80] });
      m.foto(s3, 'Terceira foto', { w: m.f(640, 430, 560), h: m.f(760, 430, 720), x: m.f(0, 0, 0.24), y: m.f(-0.18, -0.22, 0), rot: 3, borda: { larg: 20, base: 60 }, ent: 'fade', de: 0.9 });
      const x = m.f(0, 0, -0.22), larg = m.f(m.W * 0.86, m.W * 0.86, m.W * 0.44);
      m.texto(s3, 'Data', '18 de outubro', { font: 'Playfair Display', tam: m.f(120, 92, 116), cor: c.claro, x, y: m.f(0.15, 0.14, -0.1), linhas: 2, larg, ent: 'fade', de: 1, t: 0.4 });
      m.texto(s3, 'Local', 'Sítio Recanto, às 16h', { tam: 48, peso: 400, cor: c.forte, x, y: m.f(0.26, 0.28, 0.08), linhas: 2, larg, ent: 'fade', t: 0.8 });
      m.efeito(s3, 'petals', { k: 50 });
    },
  },
  {
    id: 'natal', nome: 'Boas festas', cat: 'festa', capa: 2, desc: 'Natal e Ano-Novo, com neve e brilho',
    cores: [C('Natal', '#5b0d14', '#a51d26', '#ffd97a', '#ffffff'), C('Pinheiro', '#0b2f22', '#1c6044', '#ffd97a', '#ffffff'), C('Ano-Novo', '#0a0c1c', '#29305f', '#ffe29a', '#ffffff')],
    monta(m, c) {
      const V = m.f(true, true, false);
      const s1 = m.cena(4.4, { fundo: [c.fundo2, c.fundo, 90], trans: 'mk_bokeh', td: 1 });
      m.foto(s1, 'Foto da família ou da equipe', { w: m.f(860, 620, 800), h: m.f(900, 480, 760), x: V ? 0 : 0.23, y: m.f(-0.13, -0.17, 0), borda: { cor: '#ffffff', larg: 22 }, ent: 'fade', de: 0.8 });
      m.texto(s1, 'Saudação', 'Feliz Natal', { font: 'Dancing Script', tam: m.f(210, 160, 190), alt: 1.1, cor: c.forte, x: V ? 0 : -0.25, y: m.f(0.22, 0.24, -0.08), linhas: V ? 1 : 2, larg: V ? m.W * 0.9 : m.W * 0.42, sombra: true, ent: 'fade', de: 1.1, t: 0.3 });
      m.texto(s1, 'Complemento', 'e um próspero Ano-Novo', { tam: 52, cor: c.claro, x: V ? 0 : -0.25, y: m.f(0.33, 0.39, 0.17), linhas: 2, larg: V ? m.W * 0.86 : m.W * 0.4, ent: 'fade', t: 0.8 });
      m.efeito(s1, 'snow', { k: 70 });
      const s2 = m.cena(4.2, { fundo: [c.fundo, c.fundo2, 90] });
      m.texto(s2, 'Mensagem', 'Que a paz, a saúde e a alegria estejam com você em todos os dias do novo ano.', { font: 'Playfair Display', tam: 76, alt: 1.3, cor: c.claro, y: -0.07, linhas: 6, larg: m.W * 0.82, ent: 'fade', de: 1 });
      m.texto(s2, 'Assinatura', 'Com carinho, sua equipe', { font: 'Dancing Script', tam: 76, cor: c.forte, y: m.f(0.24, 0.36, 0.34), linhas: 1, ent: 'fade', t: 0.8 });
      m.efeito(s2, 'goldDust', { k: 80 });
    },
  },
  {
    id: 'viagem', nome: 'Álbum de fotos', cat: 'memoria', capa: 2.2, desc: 'Cinco fotos em estilo polaroide',
    cores: [C('Madeira', '#3a2a1d', '#7a5a3c', '#ffd9a0', '#fff8ec'), C('Mar', '#0b3550', '#2f86a6', '#ffe08a', '#ffffff'), C('Noite', '#15151f', '#3d3d5c', '#ffb3c7', '#ffffff')],
    monta(m, c) {
      const s0 = m.cena(3.4, { vaga: 'Foto de abertura', trans: 'mk_tear', td: 0.8 });
      m.sombraFoto(s0, 'tudo', '#000000', 0.35);
      m.texto(s0, 'Título', 'Nossa viagem', { font: 'Permanent Marker', peso: 400, tam: m.f(140, 128, 160), cor: '#ffffff', sombra: true, y: -0.02, linhas: 2, ent: 'fade', de: 0.8 });
      m.texto(s0, 'Lugar e data', 'Julho, em algum lugar bonito', { tam: 46, cor: c.forte, sombra: true, y: 0.12, linhas: 2, ent: 'fade', t: 0.5 });
      const s1 = m.cena(6.4, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_tear', td: 0.8 });
      const w = m.f(620, 430, 560), h = m.f(620, 400, 560), pos = m.f([[-0.16, -0.27, -7], [0.15, -0.02, 6], [-0.14, 0.25, -4]], [[-0.22, -0.2, -7], [0.22, -0.06, 6], [-0.16, 0.24, -4]], [[-0.31, -0.06, -6], [0, 0.03, 4], [0.31, -0.05, -3]]);
      pos.forEach(([x, y, r], i) => m.foto(s1, `Foto ${i + 1}`, { w, h, x, y, rot: r, borda: { larg: 22, base: 70 }, ent: ['drop', 'slideLeft', 'slideUp'][i], de: 0.7, t: i * 1.3 }));
      const s2 = m.cena(3.6, { vaga: 'Foto final' });
      m.sombraFoto(s2, 'base', '#000000', 0.8);
      m.texto(s2, 'Encerramento', 'Já com saudade', { font: 'Permanent Marker', peso: 400, tam: 118, cor: '#ffffff', y: 0.32, linhas: 2, ent: 'fade', de: 0.9 });
    },
  },
  {
    id: 'retro', nome: 'Retrospectiva', cat: 'memoria', capa: 2.6, desc: 'Seis fotos ou vídeos em ritmo rápido',
    cores: [C('Dourado', '#0f0d08', '#3b3016', '#ffcf5a', '#ffffff'), C('Rosa', '#170a14', '#511b43', '#ff7ac0', '#ffffff'), C('Azul', '#070f1c', '#17406e', '#73d0ff', '#ffffff')],
    monta(m, c) {
      const s0 = m.cena(2.2, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_flash', td: 0.5 });
      m.texto(s0, 'Título', 'Retrospectiva', { font: 'Bebas Neue', peso: 400, tam: m.f(210, 200, 280), cor: c.claro, y: -0.04, linhas: 1, larg: m.W * 0.9, ent: 'zoomOut', de: 0.6 });
      m.texto(s0, 'Ano', '2026', { font: 'Bebas Neue', peso: 400, tam: 150, esp: 30, cor: c.forte, y: m.f(0.07, 0.16, 0.21), linhas: 1, ent: 'fade', t: 0.3 });
      const tr = ['mc_whipl', 'mc_spinzoom', 'mk_prism', 'mc_whipu', 'mc_zoom', 'mk_gold'];
      tr.forEach((t, i) => {
        const s = m.cena(i % 2 ? 1.6 : 1.9, { vaga: `Momento ${i + 1}`, trans: t, td: t.startsWith('mk') ? 0.8 : 0.5 });
        if (i % 2 === 0) m.texto(s, `Legenda ${i / 2 + 1}`, ['Começamos assim', 'Crescemos juntos', 'E celebramos'][i / 2], { tam: 60, peso: 900, cor: '#ffffff', fundo: '#000000', fundoOp: 0.55, pad: 22, raio: 10, y: 0.34, linhas: 2, ent: 'slideUp', de: 0.35 });
      });
      const s9 = m.cena(3.4, { fundo: [c.fundo2, c.fundo, 60] });
      m.efeito(s9, 'goldDust', { k: 90 });
      m.texto(s9, 'Agradecimento', 'Obrigado por fazer parte', { tam: 100, peso: 900, cor: c.claro, y: -0.05, linhas: 3, ent: 'pop' });
      m.texto(s9, 'Assinatura', '@seuperfil', { tam: 52, cor: c.forte, y: 0.2, linhas: 1, ent: 'fade', t: 0.5 });
    },
  },
  {
    id: 'antesdepois', nome: 'Antes e depois', cat: 'memoria', capa: 6.6, desc: 'Compare duas fotos: reforma, estética, projeto',
    cores: [C('Branco', '#111827', '#374151', '#34d399', '#ffffff'), C('Laranja', '#1f1208', '#5b3210', '#fb923c', '#ffffff'), C('Lilás', '#1a1030', '#4a2f86', '#c4b5fd', '#ffffff')],
    monta(m, c) {
      const rot = (s, n, t, cor, fundo) => m.texto(s, n, t, { tam: 72, peso: 900, maiusc: true, esp: 4, cor, fundo, pad: 26, raio: 12, y: -0.36, linhas: 1, ent: 'slideDown', de: 0.4 });
      const s1 = m.cena(2.8, { vaga: 'Foto do antes', trans: 'mk_diagopen', td: 0.8 });
      rot(s1, 'Rótulo do antes', 'Antes', '#ffffff', '#111111');
      const s2 = m.cena(3.2, { vaga: 'Foto do depois', trans: 'mk_box', td: 0.6 });
      rot(s2, 'Rótulo do depois', 'Depois', '#111111', c.forte);
      m.efeito(s2, 'sparkSoft', { k: 60 });
      const s3 = m.cena(3.6, { fundo: [c.fundo, c.fundo2, 60], trans: 'mk_box', td: 0.6 });
      const V = m.f(true, false, false), w = m.f(980, 500, 900), h = m.f(780, 760, 780);
      [['Foto do antes (comparação)', -1], ['Foto do depois (comparação)', 1]].forEach(([n, l]) => m.foto(s3, n, { w, h, x: V ? 0 : l * 0.245, y: V ? l * 0.225 : 0, ent: V ? (l < 0 ? 'slideDown' : 'slideUp') : (l < 0 ? 'slideRight' : 'slideLeft'), de: 0.6 }));
      m.texto(s3, 'Rótulo do antes', 'Antes', { tam: 46, peso: 900, cor: '#ffffff', fundo: '#111111', pad: 16, raio: 8, x: V ? -0.32 : -0.4, y: V ? -0.4 : -0.31, linhas: 1, larg: 300, ent: 'fade', t: 0.5 });
      m.texto(s3, 'Rótulo do depois', 'Depois', { tam: 46, peso: 900, cor: '#111111', fundo: c.forte, pad: 16, raio: 8, x: V ? -0.32 : 0.1, y: V ? 0.05 : -0.31, linhas: 1, larg: 300, ent: 'fade', t: 0.5 });
      const s4 = m.cena(3, { fundo: [c.fundo2, c.fundo, 60] });
      m.texto(s4, 'Ação', 'Quer um resultado assim?', { tam: 92, peso: 900, cor: c.claro, y: -0.1, linhas: 3, ent: 'pop' });
      m.texto(s4, 'Contato', 'Fale com a gente', { tam: 56, peso: 900, cor: '#111111', fundo: c.forte, pad: 28, raio: 60, y: 0.14, linhas: 1, ent: 'bounceIn', t: 0.4 });
    },
  },
  {
    id: 'comunicado', nome: 'Comunicado', cat: 'aviso', capa: 2.4, desc: 'Aviso direto, com foto ao fundo',
    cores: [C('Azul', '#0a2342', '#1c4f8f', '#ffb703', '#ffffff'), C('Vermelho', '#3d0a0e', '#97202a', '#ffe08a', '#ffffff'), C('Cinza', '#17191d', '#474c55', '#7dd3fc', '#ffffff')],
    monta(m, c) {
      const s1 = m.cena(5.4, { vaga: 'Foto de fundo', trans: 'mk_blindsh', td: 0.6 });
      m.sombraFoto(s1, 'tudo', c.fundo, 0.72);
      m.texto(s1, 'Etiqueta', 'Atenção', { tam: 52, peso: 900, maiusc: true, esp: 6, cor: c.fundo, fundo: c.forte, pad: 24, raio: 8, y: m.f(-0.24, -0.33, -0.33), linhas: 1, ent: 'bounceIn' });
      m.texto(s1, 'Título', 'Mudança no horário de atendimento', { tam: m.f(104, 88, 104), peso: 900, alt: 1.12, cor: c.claro, y: m.f(-0.07, -0.08, -0.06), linhas: 4, ent: 'slideUp', t: 0.2 });
      m.texto(s1, 'Explicação', 'A partir de segunda-feira, estaremos abertos das 8h às 18h, sem fechar para o almoço.', { tam: 50, peso: 400, alt: 1.35, cor: c.claro, y: m.f(0.17, 0.27, 0.26), linhas: 5, larg: m.f(900, 900, 1300), ent: 'fade', t: 0.6 });
      const s2 = m.cena(3.2, { fundo: [c.fundo, c.fundo2, 60] });
      m.texto(s2, 'Dúvidas', 'Ficou com dúvida?', { tam: 88, peso: 900, cor: c.claro, y: -0.1, linhas: 2, ent: 'pop' });
      m.texto(s2, 'Contato', '(27) 90000-0000', { tam: 66, peso: 900, cor: c.fundo, fundo: c.forte, pad: 28, raio: 16, y: 0.1, linhas: 1, ent: 'fade', t: 0.4 });
    },
  },
];

export const modeloDef = (id) => MODELOS.find((x) => x.id === id);
export const FORMATOS_MODELO = ['9:16', '1:1', '16:9'];

/** Monta o projeto do modelo. As mídias vêm com `gera` (o que desenhar) no lugar do arquivo; ver engine/modelos.js. */
export function montaModelo(id, ratio = '9:16', corId = null) {
  const def = modeloDef(id);
  const p = createProject(RATIOS.some((r) => r.id === ratio) ? ratio : '9:16');
  const cor = def.cores.find((c) => c.id === corId) || def.cores[0];
  const m = new Montagem(p, cor);
  def.monta(m, cor);
  m.fecha();
  p.name = def.nome;
  p.modelo = { id, cor: cor.id };
  return p;
}
