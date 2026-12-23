// Áudio do YouTube via yt-dlp (executável oficial do GitHub), sempre atualizado:
// - primeira vez: baixa o yt-dlp.exe e confere o SHA-256 publicado no próprio release;
// - uma vez por dia (antes de baixar e alguns segundos depois de abrir o app): `yt-dlp -U`;
// - se o download falhar por mudança do YouTube (403, assinatura, formatos sumidos…): atualiza e tenta de
//   novo; se ainda falhar, tenta a versão noturna (nightly), que costuma corrigir antes.
// O YouTube exige um runtime de JavaScript: usamos o próprio Electron como Node (ELECTRON_RUN_AS_NODE),
// então nada precisa estar instalado no computador.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { youtubeId, isInstagramUrl, isInstagramShare, isYoutubeUrl, limpaLink, siteDe } from './links.js';

export { youtubeId, isInstagramUrl, isYoutubeUrl };

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const DAY = 24 * 3600 * 1000;

// falhas que normalmente somem atualizando o yt-dlp (o YouTube muda e o yt-dlp acompanha)
const UPDATABLE = /HTTP Error 403|HTTP Error 400|nsig|n challenge|signature|Unable to extract|Requested format is not available|PO Token|JavaScript runtime|jsc|Precondition check failed|Failed to extract any player response|unable to download video data|Some formats may be missing|Only images are available/i;

// o site barrou esta rede ou quer login: atualizar o yt-dlp não resolve (e insistir piora)
const BLOQUEIO = /confirm you.re not a bot|HTTP Error 429|Too Many Requests|rate.?limit/i;
const PEDE_LOGIN = /confirm you.re not a bot|HTTP Error 429|Too Many Requests|rate.?limit|confirm your age|age-restricted|inappropriate for some users|members-only|Join this channel|Private video|login required|log ?in|empty media response|--cookies/i;
export const pedeConta = (raw) => PEDE_LOGIN.test(String(raw || ''));
// o corte pela internet (só o trecho) é feito pelo FFmpeg, que às vezes leva 403 mesmo com o vídeo liberado
const CORTE_FALHOU = /403 Forbidden|HTTP Error 403|ffmpeg exited with code|Server returned/i;

export function friendlyError(raw, { comConta = false } = {}) {
  const e = String(raw || '');
  if (/instagram/i.test(e) && /login|log in|cookies|rate-limit|429|Too Many|empty media response|not available/i.test(e)) return comConta
    ? 'O Instagram não liberou esse post nem com a sua conta (o perfil é privado e você não segue, o post foi apagado ou a sessão venceu). Saia da conta aqui embaixo, entre de novo e tente outra vez.'
    : 'O Instagram só mostra esse post para quem está logado. Entre com a sua conta para baixar.';
  if (BLOQUEIO.test(e)) {
    return comConta
      ? 'O YouTube continua recusando downloads agora, mesmo com a sua conta. Espere uma hora ou troque de rede (por exemplo, a internet do celular).'
      : 'O YouTube está barrando downloads desta rede (acontece quando muita gente usa a mesma internet, como no trabalho). O vídeo está normal: entre com a sua conta, espere um pouco ou troque de rede (a internet do celular, por exemplo).';
  }
  if (/Private video/i.test(e)) return 'Esse vídeo é privado.';
  if (/confirm your age|age-restricted|inappropriate for some users/i.test(e)) return comConta ? 'Vídeo com restrição de idade: o YouTube não liberou nem com a sua conta (ela precisa ter a idade confirmada).' : 'Vídeo com restrição de idade: o YouTube só libera com login. Entre com a sua conta para baixar.';
  if (/members-only|Join this channel/i.test(e)) return 'Vídeo exclusivo para membros do canal.';
  if (/live event will begin|Premieres in|This live event|is_live/i.test(e)) return 'É uma transmissão ao vivo ou estreia que ainda não terminou.';
  if (/Video unavailable|This video is unavailable|has been removed|not available in your country/i.test(e)) return 'Vídeo indisponível (removido, bloqueado ou não liberado no Brasil).';
  if (/Unsupported URL|is not a valid URL|Incomplete YouTube ID/i.test(e)) return 'Link não reconhecido. Copie o endereço do vídeo no YouTube (barra do navegador ou "Compartilhar").';
  if (/getaddrinfo|Failed to resolve|timed out|Connection refused|network is unreachable|Temporary failure|No connection/i.test(e)) return 'Sem conexão com a internet (ou o YouTube não respondeu). Confira a rede e tente de novo.';
  const last = (e.match(/ERROR:[^\r\n]*/g) || []).pop();
  return last ? `Não foi possível baixar: ${last.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([A-Za-z0-9_-]{11}:\s*)?/, '')}` : 'Não foi possível baixar o áudio.';
}

const hhmmss = (s) => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export function createYtdlp({ binDir, ffmpegDir, nodeExe, outDir, videoDir = outDir, log = () => {}, cookiesDe = async () => null, runner = null }) {
  const exe = path.join(binDir, 'yt-dlp.exe');
  const statePath = path.join(binDir, 'yt-dlp.json');
  let proc = null, abortCtl = null, cancelled = false, busy = null;

  const readState = () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return {}; } };
  const writeState = (p) => { fs.mkdirSync(binDir, { recursive: true }); fs.writeFileSync(statePath, JSON.stringify({ ...readState(), ...p })); };
  // programa fechado no meio de um download: a pasta temporária (às vezes com o vídeo inteiro) ficava para sempre
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!/^munnin-yt-/.test(f)) continue;
      const alvo = path.join(os.tmpdir(), f);
      if (Date.now() - fs.statSync(alvo).mtimeMs > 86400e3) fs.rmSync(alvo, { recursive: true, force: true });
    }
  } catch { /* em uso: fica para a próxima */ }

  function run(args, opts = {}) {
    if (runner) return runner(args, opts);   // (testes: respostas prontas no lugar do yt-dlp)
    return executa(exe, args, opts);
  }
  function executa(prog, args, { onLine, timeout = 0, track = true } = {}) {
    return new Promise((resolve) => {
      let out = '', err = '', bufO = '', bufE = '';
      const p = spawn(prog, args, {
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      if (track) proc = p;
      const feed = (chunk, which) => {
        const txt = chunk.toString('utf8');
        if (which === 'out') { out += txt; bufO += txt; } else { err += txt; bufE += txt; }
        let buf = which === 'out' ? bufO : bufE;
        let i;
        while ((i = buf.search(/\r|\n/)) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine?.(line, which); }
        if (which === 'out') bufO = buf; else bufE = buf;
      };
      p.stdout.on('data', (c) => feed(c, 'out'));
      p.stderr.on('data', (c) => feed(c, 'err'));
      const to = timeout ? setTimeout(() => killTree(p), timeout) : null;
      p.on('error', (e) => { clearTimeout(to); if (proc === p) proc = null; resolve({ code: -1, out, err: err + String(e.message || e) }); });
      p.on('close', (code) => { clearTimeout(to); if (proc === p) proc = null; resolve({ code, out, err }); });
    });
  }
  function killTree(p) {
    if (!p || p.exitCode !== null) return;
    try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }); } catch { p.kill(); }
  }

  async function fetchTo(url, dest, onPct) {
    abortCtl = new AbortController();
    const res = await fetch(url, { signal: abortCtl.signal, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ao baixar ${url}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const out = fs.createWriteStream(dest);
    let got = 0, last = 0;
    try {
      for await (const chunk of Readable.fromWeb(res.body)) {
        got += chunk.length;
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        if (total && Date.now() - last > 200) { last = Date.now(); onPct?.(got / total); }
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    } catch (e) { out.destroy(); fs.rmSync(dest, { force: true }); throw e; } finally { abortCtl = null; }
  }

  async function install(onStage) {
    fs.mkdirSync(binDir, { recursive: true });
    onStage?.({ stage: 'install', text: 'Instalando o baixador do YouTube (só na primeira vez)…', pct: 0 });
    const sumsRes = await fetch(`${RELEASE}/SHA2-256SUMS`, { redirect: 'follow' });
    if (!sumsRes.ok) throw new Error(`não foi possível consultar o yt-dlp no GitHub (HTTP ${sumsRes.status})`);
    const sums = await sumsRes.text();
    const expected = (sums.split(/\r?\n/).find((l) => /\syt-dlp\.exe$/.test(l.trim())) || '').trim().split(/\s+/)[0];
    if (!/^[0-9a-f]{64}$/i.test(expected)) throw new Error('lista de verificação do yt-dlp inválida');
    const tmp = `${exe}.download`;
    await fetchTo(`${RELEASE}/yt-dlp.exe`, tmp, (pct) => onStage?.({ stage: 'install', text: 'Instalando o baixador do YouTube (só na primeira vez)…', pct }));
    const hash = crypto.createHash('sha256').update(fs.readFileSync(tmp)).digest('hex');
    if (hash.toLowerCase() !== expected.toLowerCase()) { fs.rmSync(tmp, { force: true }); throw new Error('o arquivo baixado do yt-dlp não confere com o publicado (SHA-256); tente de novo'); }
    fs.renameSync(tmp, exe);
    writeState({ checkedAt: Date.now(), version: await version(), channel: 'stable', installedAt: Date.now() });
    log(`yt-dlp instalado: ${readState().version}`);
  }

  async function version() {
    const r = await run(['--version'], { timeout: 30000 });
    return r.out.trim().split(/\r?\n/).pop() || '';
  }

  /** channel: 'stable' (padrão do -U) ou 'nightly' */
  // Uma atualização por vez: a conferência de abertura do app e a de um download podiam rodar juntas e uma derrubava a
  // outra ("Unable to remove the old version"). Quem chega depois espera a que já está em andamento.
  let atualizando = null;
  async function update(opts = {}) {
    while (atualizando) {
      const a = atualizando;
      const r = await a.p.catch(() => null);
      if (r && (opts.channel || 'stable') === a.canal) return r;
    }
    const canal = opts.channel || readState().channel || 'stable';
    const p = atualiza({ ...opts, channel: canal });
    atualizando = { p, canal };
    try { return await p; } finally { atualizando = null; }
  }
  async function atualiza({ channel, onStage } = {}) {
    if (!fs.existsSync(exe)) { await install(onStage); return status(); }
    const ch = channel || readState().channel || 'stable';
    onStage?.({ stage: 'update', text: ch === 'nightly' ? 'Atualizando o yt-dlp (versão noturna)…' : 'Procurando atualização do yt-dlp…' });
    const before = readState().version || await version();
    const r = await run(ch === 'nightly' ? ['--update-to', 'nightly'] : ['--update-to', 'stable'], { timeout: 180000 });
    const after = await version();
    writeState({ checkedAt: Date.now(), version: after, channel: ch, lastUpdateOk: r.code === 0 });
    log(`yt-dlp ${before} → ${after} (${ch}, código ${r.code})${r.code ? `: ${(r.err || r.out).slice(-400)}` : ''}`);
    return { ...(await status()), updated: before !== after, ok: r.code === 0 };
  }

  async function ensure(onStage) {
    if (atualizando) await atualizando.p.catch(() => {});
    if (!fs.existsSync(exe)) { await update({ onStage }); return; }
    if (Date.now() - (readState().checkedAt || 0) > DAY) {
      try { await update({ onStage }); } catch (e) { log(`verificação diária do yt-dlp falhou: ${e.message}`); }
    }
  }

  async function status() {
    const st = readState();
    const installed = fs.existsSync(exe);
    return { installed, version: installed ? st.version || await version() : null, checkedAt: st.checkedAt || null, channel: st.channel || 'stable' };
  }

  // vídeo na qualidade escolhida (altura máxima; 'max' = a melhor). Até 1080p, de preferência H.264 + AAC (abre em
  // qualquer lugar); acima disso o YouTube só tem VP9/AV1. Sem a altura pedida, vem a maior abaixo dela. Juntado em MP4.
  function formatoVideo(qualidade) {
    const h = qualidade === 'max' ? 0 : Math.max(144, Number(qualidade) || 1080);
    const lim = h ? `[height<=${h}]` : '';
    const ordem = h && h <= 1080 ? `res:${h},vcodec:h264,acodec:m4a` : `res${h ? `:${h}` : ''},acodec:m4a`;
    return ['-f', `bv*${lim}+ba/b${lim}/bv*+ba/b`, '-S', ordem, '--merge-output-format', 'mp4'];
  }

  // corta no computador um arquivo já baixado inteiro
  async function cortar(src, dest, ini, fim, video) {
    const r = await executa(path.join(ffmpegDir, 'ffmpeg.exe'), ['-v', 'error', '-nostdin', '-y', '-ss', String(ini), ...(fim ? ['-t', String(fim - ini)] : []), '-i', src,
      ...(video ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'] : ['-vn', '-c:a', 'aac', '-b:a', '192k']), dest]);
    return r.code === 0 && fs.existsSync(dest) ? '' : (r.err || 'corte falhou');
  }

  async function once({ url, start, end, kind, qualidade, inteiro = false, cookies = null }, onProgress) {
    const video = kind === 'video';
    const dir = video ? videoDir : outDir;
    fs.mkdirSync(dir, { recursive: true });
    const printFile = path.join(os.tmpdir(), `munnin-yt-${crypto.randomUUID()}.txt`);
    // trecho: início e/ou fim (sem fim = até o final do vídeo)
    const ini = Number.isFinite(start) && start > 0 ? start : 0;
    const temFim = Number.isFinite(end) && end > ini;
    const sect = ini > 0 || temFim;
    const suffix = sect ? ` [${hhmmss(ini).replace(/:/g, '.')}-${temFim ? hhmmss(end).replace(/:/g, '.') : 'fim'}]` : '';
    // "inteiro": baixa o vídeo todo numa pasta temporária e corta aqui (quando o corte pela internet é recusado)
    const tmpDir = sect && inteiro ? fs.mkdtempSync(path.join(os.tmpdir(), 'munnin-yt-')) : null;
    const saida = tmpDir || dir;
    const args = [
      '--ignore-config', '--no-playlist', '--no-mtime', '--newline', '--progress',
      '--progress-template', 'download:MCPROG %(progress._percent_str)s',
      '--js-runtimes', `node:${nodeExe}`,
      '--ffmpeg-location', ffmpegDir,
      ...(video
        ? formatoVideo(qualidade)
        : ['-f', 'bestaudio[ext=m4a]/bestaudio/best', '-x', '--audio-format', 'm4a', '--audio-quality', '0']),
      '--windows-filenames', '--trim-filenames', '150',
      ...(cookies ? ['--cookies', cookies] : []),
      '-o', path.join(saida, `%(title)s${suffix}.%(ext)s`),
      '--print-to-file', 'after_move:filepath', printFile,
    ];
    if (sect && !tmpDir) args.push('--download-sections', `*${ini}-${temFim ? end : 'inf'}`, '--force-keyframes-at-cuts');
    args.push('--', url.trim());
    let lastErr = '';
    const r = await run(args, {
      onLine: (line, which) => {
        const m = /^MCPROG\s+([\d.]+)%/.exec(line);
        if (m) onProgress?.({ stage: 'download', text: tmpDir ? 'Baixando inteiro para cortar aqui…' : video ? 'Baixando o vídeo…' : 'Baixando o áudio…', pct: Math.min(1, Number(m[1]) / 100) });
        else if (/^\[(ExtractAudio|FixupM4a|ffmpeg|Merger)\]/.test(line)) onProgress?.({ stage: 'convert', text: video ? 'Juntando imagem e som…' : 'Preparando o arquivo de áudio…' });
        else if (/^\[youtube\]/.test(line)) onProgress?.({ stage: 'info', text: 'Lendo o vídeo no YouTube…' });
        else if (/^\[instagram\]/i.test(line)) onProgress?.({ stage: 'info', text: 'Lendo o post no Instagram…' });
        if (which === 'err' && /^ERROR:/.test(line)) lastErr = line;
      },
    });
    let file = '';
    try { file = fs.readFileSync(printFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop() || ''; } catch { /* sem arquivo */ }
    fs.rmSync(printFile, { force: true });
    if (tmpDir) {
      try {
        if (r.code !== 0 || !file || !fs.existsSync(file)) return { ok: false, err: `${lastErr}\n${r.err}`.trim(), code: r.code };
        if (cancelled) return { ok: false, err: 'cancelado' };
        onProgress?.({ stage: 'convert', text: 'Cortando o trecho…' });
        const dest = path.join(dir, path.basename(file));
        const e = await cortar(file, dest, ini, temFim ? end : 0, video);
        if (e || cancelled) { fs.rmSync(dest, { force: true }); return { ok: false, err: `ERROR: corte do trecho: ${e || 'cancelado'}` }; }
        return { ok: true, path: dest, title: path.basename(dest).replace(/\.[^.]+$/, '') };
      } finally { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3 }); }
    }
    if (r.code === 0 && file && fs.existsSync(file)) return { ok: true, path: file, title: path.basename(file).replace(/\.[^.]+$/, '') };
    return { ok: false, err: `${lastErr}\n${r.err}`.trim(), code: r.code };
  }

  // link curto do botão "Compartilhar" do Instagram: segue o redirecionamento até o endereço do post
  async function resolveLink(url) {
    if (!isInstagramShare(url)) return limpaLink(url);
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(12000) });
      r.body?.cancel().catch(() => {});
      let alvo = r.url;
      // sem login o Instagram manda para a tela de entrada, com o post no ?next=
      const next = new URL(alvo).searchParams.get('next');
      if (next) alvo = new URL(next, 'https://www.instagram.com').href;
      if (isInstagramUrl(alvo) && !isInstagramShare(alvo)) return limpaLink(alvo);
    } catch (e) { log(`link curto do Instagram: ${e.message}`); }
    throw new Error('Não consegui abrir esse link curto do Instagram. Abra o post no navegador e copie o endereço da barra (instagram.com/reel/…).');
  }

  /** Baixa o áudio (ou o vídeo, kind: 'video') de um link do YouTube/Instagram; start/end (s) opcionais para só um trecho.
   * Primeiro sem conta; se o site pedir login e houver uma conta conectada, tenta com ela. O erro leva `conta` (o site)
   * quando entrar com a conta pode resolver. */
  async function download({ url, start, end, kind, qualidade = '1080' }, onProgress) {
    if (busy) throw new Error('Já existe um download em andamento.');
    if (!isYoutubeUrl(url) && !isInstagramUrl(url)) throw new Error('Cole um link do YouTube (youtube.com ou youtu.be) ou do Instagram (post ou reel).');
    cancelled = false;
    busy = true;
    const site = siteDe(url);
    const lendo = site === 'instagram' ? 'Lendo o post no Instagram…' : 'Lendo o vídeo no YouTube…';
    let cookies = null;
    try {
      url = await resolveLink(url);
      await ensure(onProgress);
      if (cancelled) throw new Error('Download cancelado.');
      let inteiro = false, atualizou = 0, maxAtual = 2;
      const sect = start > 0 || Number.isFinite(end);
      for (let n = 1; ; n++) {
        onProgress?.({ stage: 'info', text: cookies ? `${lendo.slice(0, -1)} com a sua conta…` : lendo });
        const r = await once({ url, start, end, kind, qualidade, inteiro, cookies }, onProgress);
        if (r.ok) return r;
        if (cancelled) throw new Error('Download cancelado.');
        log(`falha no download (tentativa ${n}${cookies ? ', com conta' : ''}${inteiro ? ', inteiro' : ''}) ${url}: ${r.err.slice(-600)}`);
        if (pedeConta(r.err)) {
          if (!cookies && (cookies = await cookiesDe(site))) continue;
          throw Object.assign(new Error(friendlyError(r.err, { comConta: !!cookies })), { conta: site });
        }
        if (sect && !inteiro && CORTE_FALHOU.test(r.err)) { inteiro = true; continue; }
        // (na versão noturna uma vez basta: voltar para a estável seria andar para trás)
        if (atualizou === 0) maxAtual = readState().channel === 'nightly' ? 1 : 2;
        if (UPDATABLE.test(r.err) && atualizou < maxAtual) {
          onProgress?.({ stage: 'update', text: atualizou === 0 ? 'O site mudou algo — atualizando o baixador e tentando de novo…' : 'Ainda não deu — tentando a versão mais nova (noturna) do baixador…' });
          await update({ channel: atualizou === 0 ? readState().channel || 'stable' : 'nightly', onStage: onProgress });
          atualizou++;
          continue;
        }
        throw new Error(friendlyError(r.err, { comConta: !!cookies }));
      }
    } finally { busy = null; if (cookies) fs.rmSync(cookies, { force: true }); }
  }

  /** pesquisa no YouTube (só a lista, sem abrir cada vídeo — é rápido) */
  async function search(q, n = 15) {
    q = String(q || '').trim();
    if (!q) return [];
    await ensure();
    for (let attempt = 0; ; attempt++) {
      const r = await run(['--ignore-config', '--flat-playlist', '-J', '--js-runtimes', `node:${nodeExe}`, '--', `ytsearch${n}:${q}`], { timeout: 60000, track: false });
      if (r.code === 0) {
        let j = null;
        try { j = JSON.parse(r.out); } catch { /* saída inesperada */ }
        return (j?.entries || []).filter((e) => e && /^[\w-]{11}$/.test(e.id || '')).map((e) => ({
          id: e.id,
          title: e.title || '(sem título)',
          channel: e.channel || e.uploader || '',
          duration: Number(e.duration) || 0,
          views: Number(e.view_count) || 0,
          live: e.live_status === 'is_live' || e.live_status === 'is_upcoming',
          url: `https://www.youtube.com/watch?v=${e.id}`,
        }));
      }
      log(`falha na pesquisa (tentativa ${attempt + 1}): ${r.err.slice(-400)}`);
      if (UPDATABLE.test(r.err) && !BLOQUEIO.test(r.err) && attempt < 1) { await update({}); continue; }
      throw new Error(friendlyError(r.err).replace('Não foi possível baixar', 'Não foi possível pesquisar'));
    }
  }

  function cancel() {
    cancelled = true;
    abortCtl?.abort();
    killTree(proc);
  }

  return { status, update, ensure, download, search, cancel, resolveLink, isInstalled: () => fs.existsSync(exe), ocupado: () => !!busy };
}
