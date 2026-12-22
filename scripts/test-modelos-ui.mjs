// Modelos na interface real, sem janela: galeria → criar → preencher (escolher, arrastar, vídeo curto) → textos → outra versão →
// exportar, comparando o vídeo exportado com a prévia. node scripts/test-modelos-ui.mjs [pasta das capturas]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { abreApp } from './headless/app.mjs';

const pasta = process.argv[2], app = await abreApp();
const { js, ate, foto, clica, espera, escolhas, dir, FFMPEG } = app;
const res = {}, check = (n, ok, i) => { res[n] = ok ? 'OK' : `FALHOU ${JSON.stringify(i ?? '')}`; };
const cap = async (n) => { if (pasta) await foto(path.join(pasta, `ui_${n}.png`)); };
const ff = (...a) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...a]);
const S = 'const S = window.__mc.useStore.getState(), P = S.project, V = P && P.tracks.flatMap((t) => t.clips).filter((c) => c.vaga).sort((a, b) => a.vaga.n - b.vaga.n);';
const texto = (sel, t) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(t)}))`;
try {
  const A = path.join(dir, 'praia.png'), B = path.join(dir, 'em-pe.jpg'), C = path.join(dir, 'curto.mp4'), D = path.join(dir, 'video.mp4'), E = path.join(dir, 'relampago.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1600x900', '-frames:v', '1', A);
  ff('-f', 'lavfi', '-i', 'mandelbrot=s=800x1400', '-frames:v', '1', B);
  ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1.6:r=30', '-pix_fmt', 'yuv420p', C);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=960x540:d=6:r=30', '-f', 'lavfi', '-i', 'sine=d=6', '-pix_fmt', 'yuv420p', '-shortest', D);
  ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:d=0.4:r=30', '-pix_fmt', 'yuv420p', E);

  // galeria na tela inicial
  await espera(1500);
  await cap('1_inicio');
  check('galeria na tela inicial', await js('return document.querySelectorAll(".modelo").length === 16;'));
  await clica(texto('.cat-chip', 'Igreja'));
  check('filtro por categoria', await js('return document.querySelectorAll(".modelo").length === 2;'));
  await clica(texto('.cat-chip', 'Todos'));
  await clica(texto('.modelo', 'Show ou festa'));
  await ate('document.querySelector(".modelo-abrir canvas")');
  await clica(texto('.cores-modelo button', 'Azul'));
  await espera(1800);
  await cap('2_escolha');
  await clica(texto('.modal .btn.primary', 'Usar este modelo'));
  check('abre no editor', await ate('window.__mc.useStore.getState().project?.modelo?.id === "show" && document.querySelector(".vaga-item")'));
  check('cor escolhida', await js(`${S} return P.modelo.cor === 'Azul';`));
  check('mídias prontas', await ate('(() => { const s = window.__mc.useStore.getState(); return s.project.media.every((m) => s.meta[m.id]?.status === "ready"); })()'));
  check('áreas não aparecem na biblioteca', await js(`${S} return P.media.length > 0 && P.media.every((m) => m.modelo);`));
  check('abre na primeira cena, com o texto à vista', await js(`${S} return S.time > 0.5;`));
  check('abas da esquerda cabem', await js('const t = document.querySelector(".lp-tabs"); return t.scrollWidth <= t.clientWidth + 1;'), await js('const t = document.querySelector(".lp-tabs"); return [t.scrollWidth, t.clientWidth];'));
  await espera(700);
  await cap('3_vazio');

  // clicar no "+" do reprodutor
  escolhas.push([A]);
  await clica('document.querySelector(".vaga-mais")');
  check('"+" do reprodutor coloca a foto', await ate(`(() => { ${S} return V[0].vaga.cheia && P.media.find((m) => m.id === V[0].mediaId).name === 'praia.png'; })()`));
  // recorte: a foto deitada enche a área em pé
  check('recorte na proporção da área', await js(`${S} const c = V[0], m = P.media.find((x) => x.id === c.mediaId); return Math.abs((m.width * (1 - c.crop.l - c.crop.r)) / (m.height * (1 - c.crop.t - c.crop.b)) - c.vaga.w / c.vaga.h) < 0.01;`));
  // soltar do Windows em cima da área, no reprodutor
  await js(`${S} S.mostraClipe(V[1].id);`);
  await espera(400);
  await js(`window.__caminhos['curto.mp4'] = ${JSON.stringify(C)}; const dt = new DataTransfer(); dt.items.add(new File(['x'], 'curto.mp4')); const el = document.querySelector('.player-stage canvas'), b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 };
    el.dispatchEvent(new DragEvent('dragenter', o)); el.dispatchEvent(new DragEvent('dragover', o)); await new Promise((r) => setTimeout(r, 200)); window.__alvo = !!document.querySelector('.vaga-alvo'); el.dispatchEvent(new DragEvent('drop', o));`);
  check('área acende ao arrastar', await js('return window.__alvo;'));
  check('soltar no reprodutor', await ate(`(() => { ${S} return V[1].vaga.cheia && V[1].type === 'video'; })()`));
  check('vídeo curto cobre a cena', await js(`${S} const c = V[1]; return c.speed < 1 && c.duration > 2.59 && c.in + c.duration * c.speed <= 1.62;`), await js(`${S} return V[1];`));
  // curto demais: recusa e não estraga nada
  escolhas.push([E]);
  await clica(`document.querySelectorAll('.vaga-item')[2].querySelector('.btn')`);
  await espera(2500);
  check('vídeo curto demais é recusado', await js(`${S} return !V[2].vaga.cheia && /curto demais/.test(S.toast?.text || '');`), await js(`${S} return S.toast;`));
  escolhas.push([D]);
  await clica(`document.querySelectorAll('.vaga-item')[2].querySelector('.btn')`);
  check('trocar pela lista', await ate(`(() => { ${S} return V[2].vaga.cheia && document.querySelectorAll('.vaga-item .mini.vazia').length === 0; })()`));
  await espera(1200);
  await cap('4_preenchido');

  // textos: o mesmo campo em duas cenas, letra diminui, desfazer num passo só
  const digita = (campo, v) => js(`const e = document.getElementById(${JSON.stringify(`campo-${campo}`)}); e.focus(); for (const x of ${JSON.stringify(Array.isArray(v) ? v : [v])}) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, x); e.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 60)); }`);
  const nomes = `P.tracks.flatMap((t) => t.clips).filter((c) => c.campo?.nome === 'Nome do evento')`;
  const tam0 = await js(`${S} return ${nomes}[0].text.size;`), passado = await js(`${S} return S.past.length;`);
  await digita('Nome do evento', ['Festival de Inverno', 'Festival de Inverno da Serra', 'Festival de Inverno da Serra do Caparaó Capixaba']);
  const t1 = await js(`${S} return ${nomes}.map((c) => ({ s: c.text.size, c: c.text.content }));`);
  check('texto muda nas duas cenas', t1.length === 2 && t1.every((x) => x.c.replace(/\n/g, ' ') === 'Festival de Inverno da Serra do Caparaó Capixaba'), t1);
  check('letra diminui para caber', t1[0].s < tam0, { tam0, t1 });
  check('digitar conta um passo de desfazer', (await js(`${S} return S.past.length;`)) === passado + 1);
  await js(`${S} S.undo();`);
  check('desfazer volta o texto', await js(`${S} return ${nomes}[0].text.content.replace(/\\n/g, ' ') === 'Noite de Show' && ${nomes}[0].text.size === ${tam0};`));
  await digita('Nome do evento', 'Festival de Inverno');
  // ajuste à mão continua valendo depois de mudar o texto
  await js(`${S} S.updateClip(${nomes}[0].id, (c) => { c.transform.y -= 0.05; });`);
  const y0 = await js(`${S} return ${nomes}[0].campo.py;`);
  await digita('Nome do evento', 'Festa da Serra');
  check('posição mudada à mão é mantida', Math.abs((await js(`${S} return ${nomes}[0].campo.py;`)) - (y0 - 0.05)) < 1e-6);

  // exportar e comparar com a prévia
  await js(`${S} const c = V[0]; S.select(null); window.__mc.useStore.setState({ modal: 'export' });`);
  await espera(500);
  check('sem aviso quando está tudo preenchido', await js('return !document.querySelector(".aviso-vagas");'));
  await js('window.__mc.useStore.setState({ modal: null });');
  const saida = path.join(dir, 'saida.mp4'), ts = [1.6, 3.3, 4.6, 5.9, 8.2, 9.4];
  const r = await js(`${S} const st = window.__mc.useStore.getState(); return window.__mc.startExport({ project: P, meta: st.meta, format: 'mp4', res: 540, fps: 30, quality: 'standard', vKbps: 0, aKbps: 0, hw: null, outPath: ${JSON.stringify(saida)}, partes: false }).promise;`);
  check('exporta', r.ok, r);
  if (r.ok) {
    const W = 270, H = 480, dif = [];
    for (const t of ts) {
      const pv = await js(`${S} S.setTime(${t}); await new Promise((r) => setTimeout(r, 900)); const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; c.getContext('2d').drawImage(window.__mc.engine.canvas, 0, 0, ${W}, ${H}); return c.toDataURL('image/png').split(',')[1];`);
      const fp = path.join(dir, 'pv.png');
      fs.writeFileSync(fp, Buffer.from(pv, 'base64'));
      const raw = (f, ...a) => execFileSync(FFMPEG, ['-v', 'error', ...a, '-i', f, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 });
      const a = raw(fp), b = raw(saida, '-ss', String(t));
      let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
      dif.push(+(s / a.length).toFixed(2));
      if (pasta) execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', fp, '-ss', String(t), '-i', saida, '-filter_complex', `[1:v]scale=${W}:${H}[b];[0:v][b]hstack`, '-frames:v', '1', path.join(pasta, `par_${t}.png`)]);
    }
    check('vídeo exportado igual à prévia', Math.max(...dif) < 9, dif);
    console.log('diferença média (0–255) por instante:', ts.map((t, i) => `${t}s ${dif[i]}`).join(' · '));
  }

  // outra versão: quadrado, com as mesmas fotos e textos
  const id0 = await js(`${S} return P.id;`);
  await clica(texto('.btn.small', 'Quadrado'));
  check('outra versão', await ate(`(() => { ${S} return P.id !== ${JSON.stringify(id0)} && P.ratio === '1:1'; })()`));
  check('leva fotos e textos', await js(`${S} return V.every((c) => c.vaga.cheia) && ${nomes}.every((c) => c.text.content.replace(/\\n/g, ' ') === 'Festa da Serra') && P.modelo.cor === 'Azul';`));
  await ate('(() => { const s = window.__mc.useStore.getState(); return s.project.media.every((m) => s.meta[m.id]?.status === "ready"); })()');
  await js(`${S} S.mostraClipe(V[0].id);`);
  await espera(1000);
  await cap('5_quadrado');
  check('projeto anterior continua salvo', await js(`return (await window.api.listDrafts()).some((d) => d.id === ${JSON.stringify(id0)});`));

  // galeria dentro do editor + aviso ao exportar com área vazia
  await clica(texto('.seg button', 'Outros modelos'));
  await clica(texto('.lp-body .modelo', 'Álbum de fotos'));
  await ate('document.querySelector(".modelo-abrir canvas")');
  await clica(texto('.modal .btn.primary', 'Usar este modelo'));
  await ate('window.__mc.useStore.getState().project?.modelo?.id === "viagem"');
  await js('window.__mc.useStore.setState({ modal: "export" });');
  await espera(500);
  check('avisa que faltam fotos ao exportar', await js('return /5 áreas/.test(document.querySelector(".aviso-vagas")?.textContent || "");'));
  await cap('6_aviso');
  await clica('document.querySelector(".aviso-vagas .btn")');
  escolhas.push([A, B, D, A, B, C, E]);
  await clica(texto('.btn.primary', 'Escolher várias'));
  check('várias de uma vez', await ate(`(() => { ${S} return P.modelo.id === 'viagem' && V.every((c) => c.vaga.cheia); })()`));
  await js(`${S} S.setTime(V[3].start + 2);`);
  await espera(1200);
  await cap('7_album');
  const err = [...(await app.errosDaPagina()), ...app.erros];
  check('sem erros na interface', !err.length, err.slice(0, 3));
} catch (e) { res.interrompido = `FALHOU ${e.message}`; await cap('erro').catch(() => {}); } finally { await app.fecha(); }
for (const [k, v] of Object.entries(res)) console.log(v === 'OK' ? 'OK ' : 'XX ', k, v === 'OK' ? '' : v);
process.exitCode = Object.values(res).every((v) => v === 'OK') ? 0 : 1;
