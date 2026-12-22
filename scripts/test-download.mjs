// Módulo de download sem rede: links, cookies.txt e o que o app faz quando o site recusa (respostas prontas no lugar do
// yt-dlp). A parte com rede de verdade está em test-youtube.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createYtdlp, friendlyError } from '../electron/ytdlp.js';
import { isInstagramUrl, limpaLink, siteDe } from '../electron/links.js';
import { paraNetscape, deNetscape } from '../electron/contas.js';

const D = path.join(os.tmpdir(), 'munnin-cut-test', 'download');
fs.rmSync(D, { recursive: true, force: true });
fs.mkdirSync(path.join(D, 'bin'), { recursive: true });
fs.writeFileSync(path.join(D, 'bin', 'yt-dlp.exe'), '');
const VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
let falhas = 0;
const check = (n, ok, info) => { if (!ok) falhas++; console.log(ok ? 'OK ' : 'XX ', n, ok ? '' : info ?? ''); };

check('links do Instagram', ['https://www.instagram.com/reel/ABC_1-x/', 'https://instagram.com/p/ABC/?igsh=1', 'https://www.instagram.com/fulano.x/reel/ABC/', 'https://www.instagram.com/share/reel/BAx1', 'https://www.instagram.com/share/BAx1'].every(isInstagramUrl)
  && !['https://www.instagram.com/fulano/', 'https://www.instagram.com/explore/', 'https://falso.com/instagram.com/reel/A'].some(isInstagramUrl));
check('limpa os links', limpaLink('https://www.instagram.com/fulano/reel/ABC/?igsh=zz') === 'https://www.instagram.com/reel/ABC/' && limpaLink('https://youtu.be/aqz-KE-bpKQ?si=abc') === VIDEO
  && limpaLink('https://www.youtube.com/watch?list=PL1&v=aqz-KE-bpKQ&pp=x') === VIDEO && siteDe('https://m.youtube.com/shorts/aqz-KE-bpKQ') === 'youtube');
const ck = [{ domain: '.youtube.com', hostOnly: false, path: '/', secure: true, httpOnly: true, expirationDate: 2e9, name: 'A', value: 'x=1' }, { domain: 'www.youtube.com', hostOnly: true, path: '/a', secure: false, httpOnly: false, name: 'B', value: 'y' }];
const v = deNetscape(paraNetscape(ck));
check('cookies.txt ida e volta', v.length === 2 && v[0].domain === '.youtube.com' && v[0].httpOnly && !v[0].hostOnly && v[0].value === 'x=1' && v[1].hostOnly && v[1].path === '/a', JSON.stringify(v));
check('mensagens de bloqueio por site', /YouTube está barrando/.test(friendlyError('ERROR: [youtube] x: HTTP Error 429: Too Many Requests')) && /Instagram/.test(friendlyError('ERROR: [Instagram] x: HTTP Error 429')));

function monta(respostas, conta) {
  const ch = [], tempo = { agora: 0, max: 0 };
  fs.writeFileSync(path.join(D, 'bin', 'yt-dlp.json'), JSON.stringify({ checkedAt: Date.now(), version: '1', channel: 'stable' }));
  let ckf = null;
  const y = createYtdlp({
    binDir: path.join(D, 'bin'), ffmpegDir: path.resolve('resources/bin'), nodeExe: 'x', outDir: D,
    cookiesDe: async () => { if (!conta) return null; ckf = path.join(D, `ck-${ch.length}.txt`); fs.writeFileSync(ckf, 'x'); return ckf; },
    runner: async (args) => {
      if (args[0] === '--version') return { code: 0, out: '1', err: '' };
      if (args[0] === '--update-to') { ch.push(`up:${args[1]}`); tempo.agora++; tempo.max = Math.max(tempo.max, tempo.agora); await new Promise((r) => setTimeout(r, 60)); tempo.agora--; return { code: 0, out: '', err: '' }; }
      const comConta = args.includes('--cookies'), sect = args.includes('--download-sections');
      ch.push(`${comConta ? 'conta' : 'anonimo'}${sect ? ':trecho' : ''}`);
      const e = respostas({ comConta, sect, n: ch.filter((x) => !x.startsWith('up:')).length });
      if (e) return { code: 1, out: '', err: e };
      const f = args[args.indexOf('-o') + 1].replace('%(title)s', 'teste').replace('%(ext)s', 'm4a');
      execFileSync(path.resolve('resources/bin/ffmpeg.exe'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=20', f]);
      fs.writeFileSync(args[args.indexOf('--print-to-file') + 2], f);
      return { code: 0, out: '', err: '' };
    },
  });
  return { y, ch, tempo, ck: () => ckf };
}
const BOT = 'ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies';
let m = monta(({ comConta }) => (comConta ? '' : BOT), false);
let e = await m.y.download({ url: VIDEO }).then(() => null, (x) => x);
check('bloqueio sem conta: não atualiza à toa e oferece a conta', e?.conta === 'youtube' && m.ch.join() === 'anonimo' && /barrando/.test(e.message), `${m.ch} ${e?.message}`);
m = monta(({ comConta }) => (comConta ? '' : BOT), true);
let r = await m.y.download({ url: VIDEO }).catch((x) => x);
check('com conta: tenta sem, depois com ela, e apaga os cookies', r.ok && m.ch.join() === 'anonimo,conta' && m.ck() && !fs.existsSync(m.ck()), `${m.ch} ${r.message}`);
m = monta(() => BOT, true);
e = await m.y.download({ url: VIDEO }).then(() => null, (x) => x);
check('nem com a conta: para, explica e apaga os cookies', m.ch.join() === 'anonimo,conta' && /mesmo com a sua conta/.test(e?.message) && !fs.existsSync(m.ck()), `${m.ch} ${e?.message}`);
m = monta(() => 'ERROR: [Instagram] A: Instagram sent an empty media response. use --cookies', false);
e = await m.y.download({ url: 'https://www.instagram.com/fulano/reel/ABC/' }).then(() => null, (x) => x);
check('Instagram sem login oferece a conta', e?.conta === 'instagram' && /Entre com a sua conta/.test(e.message), e?.message);
m = monta(({ sect }) => (sect ? 'ERROR: ffmpeg exited with code 8 — Server returned 403 Forbidden' : ''), false);
r = await m.y.download({ url: VIDEO, start: 5, end: 9 }).catch((x) => x);
const d9 = r.ok ? Number(execFileSync(path.resolve('resources/bin/ffprobe.exe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', r.path]).toString()) : 0;
check('403 no trecho: baixa inteiro e corta aqui', r.ok && m.ch.join() === 'anonimo:trecho,anonimo' && Math.abs(d9 - 4) < 0.15 && path.dirname(r.path) === D, `${m.ch} ${d9} ${r.message}`);
m = monta(({ n }) => (n < 3 ? 'ERROR: HTTP Error 403: nsig' : ''), false);
const [rx] = await Promise.all([m.y.download({ url: VIDEO }).catch((x) => x), m.y.update({}), m.y.update({})]);
check('atualizações nunca rodam juntas', rx.ok && m.tempo.max === 1, `${m.ch} max=${m.tempo.max} ${rx.message}`);
check('sobras na pasta temporária', !fs.readdirSync(os.tmpdir()).some((f) => /^munnin-(yt|ck)-/.test(f)), fs.readdirSync(os.tmpdir()).filter((f) => /^munnin-(yt|ck)-/.test(f)).join());
console.log(falhas ? `${falhas} falha(s)` : 'todos OK');
process.exitCode = falhas ? 1 : 0;
