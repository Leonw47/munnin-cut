// Roda os testes de interface no Electron (ABRE JANELAS), em filas paralelas, cada um com o próprio perfil.
// node scripts/roda-autotests.mjs v112 v113 + v15 v18:chroma,fundo   ("+" separa as filas; ":partes" = window.__mcOnly)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import electron from 'electron';

const base = path.join(os.tmpdir(), 'mc-autotests'), modelos = path.join(process.env.APPDATA, 'Munnin Cut', 'models');
fs.mkdirSync(base, { recursive: true });
const roda = (q) => new Promise((ok) => {
  const [nome, partes] = q.split(':'), dir = path.join(base, nome), js = path.join(dir, 'teste.js'), t0 = Date.now();
  fs.mkdirSync(path.join(dir, 'perfil', 'models'), { recursive: true });
  for (const f of fs.existsSync(modelos) ? fs.readdirSync(modelos) : []) if (!fs.existsSync(path.join(dir, 'perfil', 'models', f))) fs.copyFileSync(path.join(modelos, f), path.join(dir, 'perfil', 'models', f));
  fs.writeFileSync(js, `${partes ? `window.__mcOnly = ${JSON.stringify(partes)};\n` : ''}${fs.readFileSync(`scripts/autotest-${nome}.js`, 'utf8')}`);
  const env = { ...process.env, MC_AUTOTEST: js, MC_TEST_OUT: path.join(dir, 'capturas') };
  delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(electron, ['.', `--user-data-dir=${path.join(dir, 'perfil')}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const to = setTimeout(() => { out += '\nTEMPO ESGOTADO'; spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); }, 240000);
  p.on('close', () => {
    clearTimeout(to);
    fs.writeFileSync(path.join(dir, 'saida.txt'), out);
    const fim = /AUTOTEST FIM (.*)/.exec(out)?.[1];
    let r = null; try { r = JSON.parse(fim); } catch { /* sem resultado */ }
    const v = Object.entries(r || {}), ruim = v.filter(([, x]) => typeof x === 'string' && x.startsWith('FALHOU'));
    console.log(`== ${q}: ${r ? `${v.length - ruim.length}/${v.length} OK` : 'SEM RESULTADO'} (${Math.round((Date.now() - t0) / 1000)} s)`);
    for (const [k, x] of ruim) console.log(`   XX ${k}: ${x.slice(0, 260)}`);
    if (!r) console.log(out.split('\n').filter((l) => /EXCECAO|ERRO|TEMPO|error/i.test(l)).slice(0, 5).join('\n').slice(0, 900));
    ok();
  });
});
const filas = [[]];
for (const a of process.argv.slice(2)) if (a === '+') filas.push([]); else filas[filas.length - 1].push(a);
await Promise.all(filas.map(async (f) => { for (const n of f) await roda(n); }));
