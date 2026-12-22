// Prévia × exportação das transições: a prévia é desenhada num navegador sem janela e comparada com os quadros que o
// FFmpeg exporta. node scripts/test-transicoes-paridade.mjs [ids…]   (nada aparece na tela; prioridade baixa)
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildExport } from '../src/shared/graph.js';
import { TRANSITIONS } from '../src/shared/defs.js';
import { noNavegador, dataUrl } from './headless/navegador.mjs';

os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
const run = promisify(execFile);
const FF = path.resolve('resources/bin/ffmpeg.exe');
const DIR = path.join(os.tmpdir(), 'munnin-cut-test', 'trpar');
fs.mkdirSync(DIR, { recursive: true });
const p = (n) => path.join(DIR, n);
const W = 480, H = 270, FPS = 30, PS = [0.1, 0.3, 0.5, 0.7, 0.9], N = 30;
// fotos suaves (sem detalhe fino, que só mediria a compressão)
execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=0x1d4ed8:c1=0x0b7a55:c2=0x7c2d92:n=3:seed=4:d=1`, '-vf', 'drawbox=x=60:y=60:w=90:h=90:color=white:t=fill', '-frames:v', '1', p('a.png')]);
execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=0xf59e0b:c1=0xdc2626:c2=0xfde68a:n=3:seed=9:d=1`, '-vf', 'drawbox=x=320:y=120:w=110:h=80:color=black:t=fill', '-frames:v', '1', p('b.png')]);
const only = process.argv.slice(2);
const novas = ['coverup', 'coverdown', 'revealleft', 'revealright', 'squeezeh', 'squeezev'];
const ids = TRANSITIONS.map((t) => t.id).filter((id) => (only.length ? only.includes(id) : id.startsWith('mk_') || novas.includes(id)));
const media = { a: { id: 'a', type: 'image', path: p('a.png'), width: W, height: H, duration: 0 }, b: { id: 'b', type: 'image', path: p('b.png'), width: W, height: H, duration: 0 } };
const base = { type: 'image', transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 }, opacity: 1, speed: 1, volume: 1, in: 0, start: 0, fit: 'cover' };
async function exporta(id) {
  const project = { width: W, height: H, fps: FPS, background: { type: 'color', color: '#000000' }, tracks: [{ id: 'm', kind: 'video', main: true, clips: [
    { ...base, id: 'c1', mediaId: 'a', duration: 2, transition: { id, duration: N / FPS } }, { ...base, id: 'c2', mediaId: 'b', duration: 2 }] }] };
  const out = p(`${id}.mp4`), g = p(`${id}.txt`);
  const { args, graph } = buildExport({ project, mediaMap: media, out: { format: 'mp4', width: W, height: H, fps: FPS, quality: 'high', vKbps: 12000, aKbps: 128 }, outPath: out, graphPath: g });
  fs.writeFileSync(g, graph);
  await run(FF, args, { maxBuffer: 1e8 });
  const sel = PS.map((x) => `eq(n\\,${30 + Math.round(x * N)})`).join('+');
  const { stdout } = await run(FF, ['-v', 'error', '-i', out, '-vf', `select=${sel},format=rgba`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1e8 });
  const { stderr } = await run(FF, ['-i', out, '-map', '0:v', '-f', 'null', '-'], { maxBuffer: 1e8 });
  return { px: stdout, quadros: Number(/frame=\s*(\d+)(?!.*frame=)/s.exec(stderr)?.[1]) };
}
const prev = noNavegador({ nome: 'transicoes', A: dataUrl(p('a.png')), B: dataUrl(p('b.png')), W, H, D: N / FPS, ids, ps: PS });
prev.catch(() => {});
const res = {}, fila = [...ids];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (fila.length) { const id = fila.shift(); try { res[id] = await exporta(id); } catch (e) { res[id] = { erro: String(e.stderr || e.message).trim().split('\n').slice(-3).join(' | ') }; } }
}));
const pv = await prev;
let ruins = 0;
const T = W * H * 4, folha = [];
for (const id of ids) {
  const r = res[id];
  if (r.erro) { ruins++; console.log('ERRO', id, r.erro.slice(0, 400)); continue; }
  const difs = PS.map((_, i) => {
    const a = Buffer.from(pv[id][i], 'base64'), b = r.px.subarray(i * T, (i + 1) * T);
    let s = 0;
    for (let k = 0; k < T; k += 4) s += Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]);
    return s / (W * H * 3);
  });
  const ok = Math.max(...difs) < 6 && r.quadros === 90;
  if (!ok) ruins++;
  console.log(ok ? 'ok    ' : 'DIFERE', id.padEnd(14), difs.map((d) => d.toFixed(1)).join(' '), r.quadros === 90 ? '' : `quadros=${r.quadros}`);
  for (const [n, buf] of [['p', Buffer.concat(pv[id].map((s) => Buffer.from(s, 'base64')))], ['e', r.px]]) fs.writeFileSync(p(`${id}_${n}.raw`), buf);
  folha.push(id);
}
// folha: em cima a prévia, embaixo a exportação, de cada transição
await Promise.all(folha.map((id) => run(FF, ['-v', 'error', '-y', ...['p', 'e'].flatMap((n) => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', p(`${id}_${n}.raw`)]),
  '-filter_complex', `[0]scale=128:-1,tile=5x1[a];[1]scale=128:-1,tile=5x1[b];[a][b]vstack,drawtext=text='${id}':x=4:y=4:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.7,pad=iw+6:ih+6`, '-frames:v', '1', p(`${id}.png`)])));
fs.writeFileSync(p('ids.json'), JSON.stringify(folha));
const cols = 3, lin = Math.ceil(folha.length / cols), pos = folha.map((_, i) => `${(i % cols) * 646}_${Math.floor(i / cols) * 150}`).join('|');
if (folha.length > 1) await run(FF, ['-v', 'error', '-y', ...folha.flatMap((id) => ['-i', p(`${id}.png`)]), '-filter_complex', `xstack=inputs=${folha.length}:layout=${pos}:fill=black`, '-frames:v', '1', p('folha.png')]);
console.log(ruins ? `${ruins} com problema` : `todas iguais (${ids.length})`, lin, p('folha.png'));
process.exitCode = ruins ? 1 : 0;
