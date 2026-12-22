// Folha de contato dos modelos (sem abrir janela): node scripts/folha-modelos.mjs <pasta> [formato] [ids…] [cor=0]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELOS, FORMATOS_MODELO } from '../src/shared/modelos.js';
import { noNavegador } from './headless/navegador.mjs';
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
const [pasta, ...q] = process.argv.slice(2);
const cor = Number((q.find((x) => x.startsWith('cor=')) || 'cor=0').slice(4));
const formatos = FORMATOS_MODELO.filter((f) => q.includes(f)), so = MODELOS.filter((m) => q.includes(m.id));
const cores = Object.fromEntries(MODELOS.map((m) => [m.id, m.cores.map((c) => c.id)]));
const ids = (so.length ? so : MODELOS).map((m) => m.id), avisos = [];
for (const ratio of formatos.length ? formatos : FORMATOS_MODELO) {
  for (let i = 0; i < ids.length; i += 8) {
    const r = await noNavegador({ nome: 'modelos', ids: ids.slice(i, i + 8), ratio, h: { '9:16': 330, '1:1': 230, '16:9': 190 }[ratio], porLinha: { '9:16': 11, '1:1': 9, '16:9': 6 }[ratio], cor, cores });
    fs.writeFileSync(path.join(pasta, `modelos_${ratio.replace(':', 'x')}_${i / 8 + 1}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
    avisos.push(...r.avisos);
  }
}
console.log(avisos.length ? avisos.join('\n') : 'nenhum texto fora do lugar');
