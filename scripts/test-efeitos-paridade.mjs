// Efeitos: exportação de verdade × prévia, na interface real e sem janela. node scripts/test-efeitos-paridade.mjs [i/n] <cat|ids…>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EFFECTS } from '../src/shared/effects.js';
import { abreApp } from './headless/app.mjs';

const q = process.argv.slice(2), [pi, pn] = (q.find((x) => /^\d+\/\d+$/.test(x)) || '1/1').split('/').map(Number);
const ids = EFFECTS.filter((e) => q.includes(e.cat) || q.includes(e.id)).map((e) => e.id).filter((_, i) => i % pn === pi - 1);
const app = await abreApp();
let falhas = 0;
try {
  const { js, ate, dir, FFMPEG } = app, foto = path.join(dir, 'f.png'), saida = path.join(dir, 's.mp4'), D = 1.2;
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=960x540:c0=0x24476b:c1=0x5b7f8c:c2=0x9a7b5a:n=3:x0=0:y0=0:x1=200:y1=540:d=1', '-frames:v', '1', foto]);
  await js(`const U = window.__mc.useStore; U.getState().newProject('16:9'); const [id] = await U.getState().importPaths([${JSON.stringify(foto)}]); window.__m = id;`);
  await ate('window.__mc.useStore.getState().meta[window.__m]?.status === "ready"');
  await js(`const S = window.__mc.useStore.getState(), c = S.addMedia(window.__m); S.updateClip(c, { duration: ${ids.length * D} });
    S.commit((p) => { p.tracks.unshift({ id: 'fxt', kind: 'effect', name: '', muted: false, hidden: false, locked: false, clips: ${JSON.stringify(ids)}.map((id, i) => ({ id: 'c' + i, type: 'effect', start: i * ${D}, duration: ${D}, effect: { kind: 'effect', id, intensity: 100 } })) }); });`);
  const r = await js(`const s = window.__mc.useStore.getState(); return window.__mc.startExport({ project: s.project, meta: s.meta, format: 'mp4', res: 360, fps: 30, quality: 'high', vKbps: 0, aKbps: 0, hw: null, outPath: ${JSON.stringify(saida)}, partes: false }).promise;`);
  if (!r.ok) throw new Error(r.error);
  const W = 320, H = 180;
  const raw = (...a) => execFileSync(FFMPEG, ['-v', 'error', ...a, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 });
  for (const [i, id] of ids.entries()) {
    const t = Math.round((i * D + 0.8) * 30 + (id === 'lightning' ? 1 : 0)) / 30;   // em 0,8 s o raio está na virada exata entre dois brilhos
    const pv = await js(`window.__mc.useStore.getState().setTime(${t}); await new Promise((r) => setTimeout(r, 160)); const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; c.getContext('2d').drawImage(window.__mc.engine.canvas, 0, 0, ${W}, ${H}); return c.toDataURL('image/png').split(',')[1];`);
    const fp = path.join(dir, 'pv.png');
    fs.writeFileSync(fp, Buffer.from(pv, 'base64'));
    const a = raw('-i', fp), b = raw('-ss', String(t - 0.005), '-i', saida), z = raw('-i', foto);
    let s = 0, e = 0; for (let k = 0; k < a.length; k++) { s += Math.abs(a[k] - b[k]); e += Math.abs(b[k] - z[k]); }
    // granulado é aleatório (nunca igual ponto a ponto): compara a média de blocos de 20 × 20
    if (EFFECTS.find((x) => x.id === id).ops?.some((o) => o.op === 'noise')) {
      const B = 20, bl = (d) => { const m = new Float64Array((W / B) * (H / B) * 3); for (let k = 0; k < d.length; k++) { const q3 = Math.floor(k / 3), x = Math.floor((q3 % W) / B), y = Math.floor(q3 / W / B); m[(y * (W / B) + x) * 3 + (k % 3)] += d[k] / (B * B); } return m; };
      const A = bl(a), C = bl(b); s = A.reduce((t0, v, k) => t0 + Math.abs(v - C[k]), 0) * (a.length / A.length);
    }
    const ok = s / a.length < 6 && e / a.length > 0.3;
    if (!ok) falhas++;
    if (process.env.PARES) execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', fp, '-ss', String(t - 0.005), '-i', saida, '-filter_complex', `[1:v]scale=${W}:${H}[b];[0:v][b]hstack,scale=1280:-1`, '-frames:v', '1', path.join(process.env.PARES, `fxpar_${id}.png`)]);
    console.log(`${ok ? 'OK ' : 'XX '} ${id.padEnd(14)} prévia × exportado ${(s / a.length).toFixed(2)} · efeito ${(e / a.length).toFixed(2)}`);
  }
} catch (e) { falhas++; console.log('XX  interrompido:', e.message); } finally { await app.fecha(); }
process.exitCode = falhas ? 1 : 0;
