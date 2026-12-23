// Teste da 1.14 no programa de verdade: galeria de modelos, arquivos dos modelos em Documentos, preencher, exportar × prévia,
// desenho apagado refeito ao reabrir, categorias novas e a conta opcional do download.
const { useStore, startExport, engine } = window.__mc;
const S = () => useStore.getState();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const info = await window.api.info();
const DIR = info.tempDir.replace(/[\\/]munnin-cut-jobs$/, '/munnin-cut-test').replace(/\\/g, '/');
const res = {};
const check = (name, cond, i) => { res[name] = cond ? 'OK' : `FALHOU ${i !== undefined ? JSON.stringify(i) : ''}`; };
const waitFor = async (fn, ms = 30000) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(100); } return null; };
const porTexto = (sel, t) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().startsWith(t));
const vagas = () => S().project.tracks.flatMap((t) => t.clips).filter((c) => c.vaga).sort((a, b) => a.vaga.n - b.vaga.n);
const prontas = () => S().project?.media.length && S().project.media.every((m) => S().meta[m.id]?.status === 'ready');
async function pixels(src, W, H, t) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (t == null) x.drawImage(src, 0, 0, W, H);
  else {
    const v = document.createElement('video'); v.muted = true; v.crossOrigin = 'anonymous'; v.src = `media://local/${encodeURIComponent(src)}`;
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error('vídeo exportado não abriu')); });
    v.currentTime = t; await new Promise((r) => { v.onseeked = r; }); await sleep(100);
    x.drawImage(v, 0, 0, W, H); v.removeAttribute('src'); v.load();
  }
  return x.getImageData(0, 0, W, H).data;
}
const compara = async (saida, ts, W, H) => {
  const out = [];
  for (const t of ts) {
    S().setTime(t); await sleep(900);
    const a = await pixels(engine.canvas, W, H), b = await pixels(saida, W, H, t + 0.005);
    let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    out.push(+(s / (a.length * 0.75)).toFixed(2));
  }
  return out;
};
const exporta = (nome, extra = {}) => startExport({ project: S().project, meta: S().meta, format: 'mp4', res: 540, fps: 30, quality: 'high', vKbps: 0, aKbps: 0, outPath: `${DIR.replace(/\//g, '\\')}\\${nome}.mp4`, ...extra }).promise;

const only = String(window.__mcOnly || '').split(',').filter(Boolean);
const parte = (n) => !only.length || only.includes(n);

if (parte('resto')) {
// ---------- modelos ----------
await waitFor(() => document.querySelectorAll('.modelo').length === 16);
await sleep(1500);
await window.api.testCapture('v114_01_inicio');
porTexto('.modelo', 'Convite para o culto').click();
await waitFor(() => document.querySelector('.modelo-abrir'));
porTexto('.modelo-abrir .seg button', 'Horizontal').click();
await sleep(800);
porTexto('.modal .btn.primary', 'Usar este modelo').click();
check('modelo_cria', await waitFor(() => S().project?.modelo?.id === 'culto' && S().project.ratio === '16:9'));
check('modelo_midias_prontas', await waitFor(prontas), S().project?.media.map((m) => [m.path, S().meta[m.id]?.status]));
check('modelo_arquivos_em_documentos', S().project.media.every((m) => /[\\/]Modelos[\\/]m1_/.test(m.path)), S().project.media[0]?.path);
check('modelo_preenche', await S().preencheVagas(vagas()[0].id, [{ path: `${DIR}/a.mp4` }, { path: `${DIR}/c.png` }]) && vagas().every((c) => c.vaga.cheia), S().toast?.text);
await S().mudaCampo('Nome do culto', 'Culto de Ação de Graças');
await sleep(1000);
await window.api.testCapture('v114_02_preenchido');
{
  const r = await exporta('v114_culto');
  check('modelo_exporta', r.ok, r.error);
  if (r.ok) { const d = await compara(r.outPath, [1.8, 3.7, 5, 6.4, 8.5], 480, 270); check('modelo_exportado_igual_previa', Math.max(...d) < 7, d); res.modelo_dif = d.join(' '); }
}
// um desenho do modelo apagado do disco é refeito ao reabrir o projeto
{
  const p = structuredClone(S().project), f = p.media.find((m) => m.gera?.fundo);
  await window.api.testFs('delete', f.path);
  S().openEditor(p);
  await waitFor(prontas);
  const [st] = await window.api.statFiles([S().project.media.find((m) => m.id === f.id).path]);
  check('modelo_refaz_desenho_apagado', st.exists && S().meta[f.id]?.status === 'ready' && !S().mediaNotices.length, { st, avisos: S().mediaNotices });
}

// ---------- transições e efeitos novos, exportação em partes ----------
S().newProject('16:9');
await sleep(300);
{
  const [a, b] = await S().importPaths([`${DIR}/a.mp4`, `${DIR}/c.png`]);
  await waitFor(prontas);
  const cs = [S().addMedia(a), S().addMedia(b), S().addMedia(a), S().addMedia(b)];
  for (const c of cs) S().updateClip(c, (x) => { x.duration = 3; });
  ['mk_leak', 'mk_brush', 'mk_glitch'].forEach((t, i) => S().setTransition(cs[i], t, 1));
  S().commit((p) => { p.tracks.unshift({ id: 'fxt', kind: 'effect', name: '', muted: false, hidden: false, locked: false, clips: ['autumn', 'storm', 'laser'].map((id, i) => ({ id: `e${i}`, type: 'effect', start: i * 3, duration: 2.5, effect: { kind: 'effect', id, intensity: 100 } })) }); });
  for (const [aba, nome] of [['effects', 'v114_03_efeitos'], ['transitions', 'v114_04_transicoes']]) {
    useStore.setState({ leftTab: aba }); await sleep(500);
    if (aba === 'effects') { porTexto('.lp-body button', 'Atmosfera')?.click(); await sleep(1200); check('categoria_atmosfera', /Aurora boreal/.test(document.querySelector('.lp-body').textContent)); }
    else { await sleep(800); check('categorias_transicoes', /Tinta e papel/.test(document.querySelector('.lp-body').textContent) && /Distorção e glitch/.test(document.querySelector('.lp-body').textContent)); }
    await window.api.testCapture(nome);
  }
  const r = await exporta('v114_trans', { partes: true, alvoParte: 3 });
  check('transicoes_exportam_em_partes', r.ok, r.error);
  if (r.ok) { const d = await compara(r.outPath, [1, 2.5, 4, 4.5, 6.5, 7.5], 480, 270); check('transicoes_exportado_igual_previa', Math.max(...d) < 9, d); res.trans_dif = d.join(' '); }
}

// ---------- conta opcional do download (só a tela: ninguém entra em conta nenhuma aqui) ----------
useStore.setState((s) => ({ leftTab: 'audio', ytFocus: s.ytFocus + 1 }));
const bt = await waitFor(() => porTexto('.yt-contas button', 'Minha conta'), 8000);
check('conta_botao', !!bt);
bt?.click();
await sleep(400);
const cx = document.querySelector('.yt-contas-box')?.textContent || '';
check('conta_caixa', /YouTube/.test(cx) && /Instagram/.test(cx) && /Entrar/.test(cx), cx);
const st = await window.api.contasStatus();
check('conta_desconectada', !st.youtube && !st.instagram, st);
document.querySelector('.yt-contas-box')?.scrollIntoView({ block: 'center' });
await window.api.testCapture('v114_05_conta');
}

// ---------- cor: exportado = prévia, em qualquer tamanho e com qualquer origem ----------
if (parte('cor')) {
  const faixas = (d) => [60, 180, 300, 420].map((x) => { const i = (200 * 480 + x) * 4; return [d[i], d[i + 1], d[i + 2]]; });
  const pior = (a, b) => Math.max(...a.flatMap((p, k) => p.map((v, j) => Math.abs(v - b[k][j]))));
  for (const arq of ['cores.png', 'cores709.mp4', 'coreshd.mp4', 'coressd.mp4']) {
    S().newProject('16:9'); await sleep(200);
    const [m] = await S().importPaths([`${DIR}/${arq}`]); await waitFor(prontas);
    const c = S().addMedia(m); S().updateClip(c, (x) => { x.duration = 1.2; });
    const difs = [];
    for (const [r0, format] of arq === 'cores.png' ? [[540, 'mp4'], [1080, 'mp4'], [1080, 'mp4_hevc'], [720, 'webm']] : [[540, 'mp4'], [1080, 'mp4']]) {
      const ext = format === 'webm' ? 'webm' : 'mp4';
      const r = await exporta('x', { res: r0, format, endAt: 0.8, outPath: `${DIR.replace(/\//g, '\\')}\\v114_cor_${arq.replace('.', '_')}_${r0}_${format}.${ext}` });
      if (!r.ok) { difs.push(r.error); continue; }
      S().setTime(0.5); await sleep(500);
      difs.push(pior(faixas(await pixels(engine.canvas, 480, 270)), faixas(await pixels(r.outPath, 480, 270, 0.505))));
    }
    check(`cor_${arq}`, difs.every((d) => d <= 5), difs); res[`cor_dif_${arq}`] = difs.join(' ');
  }
}
return res;
