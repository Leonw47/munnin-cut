// A interface INTEIRA do Munnin Cut num navegador sem janela (Edge --headless): nada aparece na tela. O que é do Electron
// (arquivos, FFmpeg) é atendido aqui, com o media.js e o FFmpeg de verdade; os projetos ficam só numa pasta temporária.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'vite';
import { createMedia } from '../../electron/media.js';

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const FFMPEG = path.resolve('resources/bin/ffmpeg.exe'), FFPROBE = path.resolve('resources/bin/ffprobe.exe');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };

export async function abreApp({ largura = 1440, altura = 860 } = {}) {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-app-')), sub = (n) => { const d = path.join(dir, n); fs.mkdirSync(d, { recursive: true }); return d; };
  const r = await build({ logLevel: 'error', build: { write: false }, plugins: [{ name: 'media-http', transform: (code, id) => (id.replace(/\\/g, '/').endsWith('src/engine/util.js') ? code.replace('media://local/', '/media/') : null) }] });
  const arquivos = new Map(r.output.map((o) => [`/${o.fileName}`, o.type === 'chunk' ? o.code : o.source]));
  arquivos.set('/index.html', String(arquivos.get('/index.html')).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/s, '').replace('<head>', '<head><script src="/ponte.js"></script>'));
  const media = createMedia({ ffmpeg: FFMPEG, ffprobe: FFPROBE, cacheDir: sub('cache') });
  const escopo = (s) => sub(String(s).replace(/[^a-z0-9_-]/gi, '_')), rasc = new Map(), escolhas = [], erros = [];
  const api = {
    info: () => ({ version: 'teste', videosDir: dir, documentsDir: dir, draftsDir: dir, recordingsDir: dir, tempDir: sub('jobs'), memoria: 8 * 1024 ** 3 }),
    placaVideo: () => ({ ok: false, motivo: 'sem' }), nvenc: () => false, pendingFile: () => null, logError: (m) => { erros.push(m); return true; },
    probe: (p) => media.probe(p), thumbs: (p, i) => media.thumbs(p, i), waveform: (p) => media.waveform(p),
    statFiles: (ps) => ps.map((p) => { try { const s = fs.statSync(p); return { exists: s.isFile(), size: s.size, mtimeMs: Math.round(s.mtimeMs) }; } catch { return { exists: false }; } }),
    exists: (ps) => ps.map((p) => fs.existsSync(p)), findByName: () => [],
    modeloArquivo: (n) => { const f = path.join(escopo('modelos'), path.basename(n)); return fs.existsSync(f) ? f : null; },
    writeFile: (s, n, b) => { const f = path.join(escopo(s), path.basename(n)); fs.writeFileSync(f, b); return f; },
    fxCacheStatus: (k, a) => { const d = escopo(`fxcache:${k}`); return { dir: d, done: fs.existsSync(path.join(d, 'done')) && (!a || fs.existsSync(path.join(d, a))) }; },
    fxCacheDone: (k) => { fs.writeFileSync(path.join(escopo(`fxcache:${k}`), 'done'), '1'); return true; },
    listDrafts: () => [...rasc.values()].map((x) => x.meta), loadDraft: (id) => JSON.parse(rasc.get(id).json), saveDraft: (id, json, meta) => { rasc.set(id, { json, meta }); return true; },
    openMediaDialog: () => escolhas.shift() || [], pickExportPath: (n, ext) => path.join(dir, `${n}.${ext}`),
    sfxList: () => [], meusSons: () => [], captionModels: () => [], ytStatus: () => ({ ok: true }), contasStatus: () => ({}), exportLimpar: () => true, exportCancel: () => true,
    exportStart: ({ jobId, args, graph, outPath }) => new Promise((ok) => {
      const g = path.join(escopo(`job:${jobId}`), 'graph.txt');
      fs.writeFileSync(g, graph);
      const p = spawn(FFMPEG, args.map((a) => (a === '__GRAPH__' ? g : a)), { windowsHide: true });
      let err = '';
      p.stdout.resume(); p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* já terminou */ }
      p.on('close', (code) => ok(code === 0 ? { ok: true, outPath, size: fs.statSync(outPath).size } : { ok: false, error: err.trim().split('\n').slice(-6).join('\n') }));
    }),
  };
  const PONTE = `(() => { const cod = (v) => JSON.stringify(v, (k, x) => { if (x instanceof Uint8Array) { let s = ''; for (let i = 0; i < x.length; i += 32768) s += String.fromCharCode(...x.subarray(i, i + 32768)); return { __b64: btoa(s) }; } return x; });
    window.__caminhos = {};
    window.addEventListener('error', (e) => (window.__erros ||= []).push(e.message)); window.addEventListener('unhandledrejection', (e) => (window.__erros ||= []).push(String(e.reason?.stack || e.reason)));
    window.api = new Proxy({}, { get: (_, n) => (n.startsWith?.('on') ? () => () => {} : n === 'pathForFile' ? (f) => window.__caminhos[f.name] || '' : async (...a) => { const r = await fetch('/api/' + n, { method: 'POST', body: cod(a) }); const j = await r.json(); if (j.erro) throw new Error(j.erro); return j.v; }) }); })();`;
  const srv = http.createServer(async (q, res) => {
    const url = decodeURIComponent(q.url.split('?')[0]);
    if (q.method === 'POST') {
      const bs = []; for await (const b of q) bs.push(b);
      let out;
      try {
        const a = JSON.parse(Buffer.concat(bs).toString('utf8'), (k, v) => (v && v.__b64 ? Buffer.from(v.__b64, 'base64') : v)), f = api[url.slice(5)];
        out = { v: f ? (await f(...a)) ?? null : null };
      } catch (e) { out = { erro: e.message }; }
      res.end(JSON.stringify(out)); return;
    }
    if (url === '/ponte.js') { res.setHeader('content-type', MIME['.js']); res.end(PONTE); return; }
    if (url.startsWith('/media/')) {   // com trechos (Range), como o protocolo media:// do app
      const f = url.slice(7);
      if (!fs.existsSync(f)) { res.statusCode = 404; res.end(); return; }
      const tam = fs.statSync(f).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), ini = m ? +m[1] : 0, fim = m && m[2] ? Math.min(+m[2], tam - 1) : tam - 1;
      res.writeHead(m ? 206 : 200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': fim - ini + 1, ...(m ? { 'content-range': `bytes ${ini}-${fim}/${tam}` } : {}) });
      fs.createReadStream(f, { start: ini, end: fim }).on('error', () => res.destroy()).pipe(res); return;
    }
    const a = arquivos.get(url === '/' ? '/index.html' : url);
    if (a == null) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', MIME[path.extname(url === '/' ? '.html' : url)] || (url === '/' ? MIME['.html'] : 'application/octet-stream'));
    res.end(a);
  });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  const perfil = path.join(dir, 'perfil');
  const p = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--window-size=${largura},${altura}`, `--user-data-dir=${perfil}`, `http://127.0.0.1:${srv.address().port}/`], { windowsHide: true, stdio: 'ignore' });
  const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
  const fecha = async () => {
    try { ws?.close(); } catch { /* já fechou */ }
    if (p.pid) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    srv.close(); srv.closeAllConnections?.();
    await espera(300);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  };
  let ws, n = 0;
  const pend = new Map();
  try {
    let alvo;
    for (let i = 0; i < 100 && !alvo; i++) {
      await espera(150);
      try {
        const porta = fs.readFileSync(path.join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0];
        alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find((x) => x.type === 'page' && x.url.includes('127.0.0.1'));
      } catch { /* ainda abrindo */ }
    }
    if (!alvo) throw new Error('o navegador sem janela não abriu');
    ws = new WebSocket(alvo.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    ws.onmessage = (e) => { const m = JSON.parse(e.data), q = pend.get(m.id); if (q) { pend.delete(m.id); if (m.error) q.no(new Error(m.error.message)); else q.ok(m.result); } };
  } catch (e) { await fecha(); throw e; }
  const cmd = (method, params = {}) => new Promise((ok, no) => { pend.set(++n, { ok, no }); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (codigo) => {
    const x = await cmd('Runtime.evaluate', { expression: `(async () => { ${codigo} })()`, awaitPromise: true, returnByValue: true });
    if (x.exceptionDetails) throw new Error(x.exceptionDetails.exception?.description || x.exceptionDetails.text);
    return x.result.value;
  };
  const ate = async (cond, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(`return !!(${cond});`)) return true; await espera(120); } return false; };
  const foto = async (arq) => { fs.writeFileSync(arq, Buffer.from((await cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const clica = async (seletor) => {   // clique de verdade do mouse, no centro do elemento
    const r = await js(`const e = ${seletor}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };`);
    if (!r) throw new Error(`não achei: ${seletor}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  };
  await ate('window.__mc && document.querySelector("#root").children.length');
  return { js, ate, foto, clica, cmd, espera, escolhas, erros, dir, fecha, FFMPEG, errosDaPagina: () => js('return window.__erros || [];') };
}
