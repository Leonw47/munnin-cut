// Folha de contato dos efeitos (sem abrir janela): node scripts/folha-efeitos.mjs <saida.png> <cat|ids…>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EFFECTS } from '../src/shared/effects.js';
import { noNavegador, dataUrl } from './headless/navegador.mjs';
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
const [saida, ...q0] = process.argv.slice(2);
const ts = (q0.find((x) => x.startsWith('t=')) || 't=0.62,1.5,2.2').slice(2).split(',').map(Number), q = q0.filter((x) => !x.startsWith('t='));
const ids = EFFECTS.filter((e) => q.includes(e.id) || q.includes(e.cat)).map((e) => e.id);
const W = 300, H = 169, foto = path.join(os.tmpdir(), 'munnin-cut-test', 'cena.png');
fs.mkdirSync(path.dirname(foto), { recursive: true });
execFileSync('resources/bin/ffmpeg.exe', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=0x24476b:c1=0x5b7f8c:c2=0x9a7b5a:n=3:x0=0:y0=0:x1=60:y1=${H}:d=1`, '-vf', 'drawbox=x=0:y=125:w=300:h=44:color=0x2c3b2a:t=fill,drawbox=x=190:y=70:w=36:h=70:color=0x1c2430:t=fill', '-frames:v', '1', foto]);
const r = await noNavegador({ nome: 'efeitos', A: dataUrl(foto), W, H, D: 3, ids, ts, colunas: 2 });
fs.writeFileSync(saida, Buffer.from(r.png.split(',')[1], 'base64'));
console.log(ids.length, 'efeitos · ms por quadro:', JSON.stringify(r.ms));
