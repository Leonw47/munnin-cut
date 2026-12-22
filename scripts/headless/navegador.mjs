// Desenha com o código da prévia num navegador SEM JANELA (Edge do Windows, --headless): nada aparece na tela.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'vite';

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
let codigo = null;
export async function noNavegador(tarefa) {
  codigo ??= (async () => {
    const r = await build({ configFile: false, logLevel: 'error', build: { write: false, minify: false, lib: { entry: path.resolve('scripts/headless/pagina.js'), formats: ['iife'], name: 'x' } } });
    const out = (Array.isArray(r) ? r[0] : r).output;
    return { js: out.find((o) => o.type === 'chunk').code, css: out.filter((o) => o.fileName.endsWith('.css')).map((o) => o.source).join('\n') };
  })();
  const { js, css } = await codigo;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-headless-'));
  let srv, p, to;
  try {
    const texto = await new Promise((ok, no) => {
      // a página pede a tarefa e devolve o resultado por aqui (só neste computador)
      srv = http.createServer((q, r) => {
        if (q.method === 'POST') { const bs = []; q.on('data', (b) => bs.push(b)); q.on('end', () => { r.end(); ok(Buffer.concat(bs).toString('utf8')); }); return; }
        if (q.url === '/js') { r.setHeader('content-type', 'text/javascript; charset=utf-8'); r.end(`window.TAREFA=${JSON.stringify(tarefa)};\n${js}`); return; }
        if (q.url === '/css') { r.setHeader('content-type', 'text/css; charset=utf-8'); r.end(css); return; }
        r.setHeader('content-type', 'text/html; charset=utf-8');
        r.end(q.url === '/' ? '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css"><body><script src="/js"></script>' : '');
      });
      srv.listen(0, '127.0.0.1', () => {
        p = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', `--user-data-dir=${path.join(dir, 'perfil')}`, `http://127.0.0.1:${srv.address().port}/`], { windowsHide: true, stdio: 'ignore' });
        p.on('error', no);
      });
      to = setTimeout(() => no(new Error('o navegador não respondeu em 55 s')), 55000);
    });
    const r = JSON.parse(texto);
    if (r.erro) throw new Error(r.erro);
    return r;
  } finally {
    clearTimeout(to);
    srv?.close(); srv?.closeAllConnections?.();
    if (p?.pid) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }, () => {});
  }
}
export const dataUrl = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
