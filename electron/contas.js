// Conta do YouTube/Instagram para os vídeos que o site só libera com login (opcional).
// A pessoa entra na página do PRÓPRIO site, numa janela separada: o app não vê nem guarda a senha, só a sessão, num
// perfil isolado (partição "contas") deste computador. Na hora de baixar, os cookies só daquele site vão para um
// arquivo temporário, usado pelo yt-dlp e apagado em seguida.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const PARTICAO = 'persist:contas';
export const SITES = {
  youtube: {
    nome: 'YouTube', dominio: 'youtube.com', logado: ['LOGIN_INFO'], sair: ['youtube.com', 'google.com'],
    entrada: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
  },
  instagram: {
    nome: 'Instagram', dominio: 'instagram.com', logado: ['sessionid'], sair: ['instagram.com'],
    entrada: 'https://www.instagram.com/accounts/login/',
  },
};
const doDominio = (c, d) => { const x = String(c.domain || '').replace(/^\./, '').toLowerCase(); return x === d || x.endsWith(`.${d}`); };

// ---------- formato Netscape (cookies.txt) ----------
export function paraNetscape(cookies) {
  const l = ['# Netscape HTTP Cookie File', ''];
  for (const c of cookies) {
    if (/[\t\r\n]/.test(`${c.name}${c.value}`)) continue;
    const sub = !c.hostOnly;
    const dom = sub ? (c.domain.startsWith('.') ? c.domain : `.${c.domain}`) : c.domain.replace(/^\./, '');
    l.push([`${c.httpOnly ? '#HttpOnly_' : ''}${dom}`, sub ? 'TRUE' : 'FALSE', c.path || '/', c.secure ? 'TRUE' : 'FALSE', Math.round(c.expirationDate || 0), c.name, c.value].join('\t'));
  }
  return `${l.join('\n')}\n`;
}
export function deNetscape(txt) {
  const out = [];
  for (let l of String(txt || '').split(/\r?\n/)) {
    let httpOnly = false;
    if (l.startsWith('#HttpOnly_')) { httpOnly = true; l = l.slice(10); } else if (l.startsWith('#')) continue;
    const p = l.split('\t');
    if (p.length < 7 || !p[0] || !p[5]) continue;
    out.push({ domain: p[0], hostOnly: p[1] !== 'TRUE', path: p[2] || '/', secure: p[3] === 'TRUE', expirationDate: Number(p[4]) || 0, name: p[5], value: p.slice(6).join('\t'), httpOnly });
  }
  return out;
}

export function createContas({ BrowserWindow, session, pai = () => null, log = () => {} }) {
  const ses = () => session.fromPartition(PARTICAO);
  let pronta = false, aberta = null;
  function preparar() {
    if (pronta) return;
    pronta = true;
    ses().setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    ses().setPermissionCheckHandler(() => false);
  }
  const lista = async (d) => (await ses().cookies.get({})).filter((c) => doDominio(c, d));
  async function conectada(site) {
    const s = SITES[site];
    const agora = Date.now() / 1000;
    return (await lista(s.dominio)).some((c) => s.logado.includes(c.name) && c.value && (!c.expirationDate || c.expirationDate > agora));
  }
  async function status() { return { youtube: await conectada('youtube'), instagram: await conectada('instagram') }; }

  // abre a página de login do site; devolve quando a pessoa entrou ou fechou a janela
  function entrar(site) {
    const s = SITES[site];
    if (!s) throw new Error('site desconhecido');
    preparar();
    if (aberta) { aberta.win.focus(); return aberta.promessa; }
    const p = pai();
    const win = new BrowserWindow({
      width: 520, height: 760, title: `Entrar no ${s.nome}`, parent: p || undefined, autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { partition: PARTICAO, nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    win.setMenu(null);
    let recusado = false;
    const promessa = new Promise((resolve) => {
      const olha = setInterval(async () => {
        if (win.isDestroyed()) return;
        if (await conectada(site).catch(() => false)) { clearInterval(olha); await ses().cookies.flushStore().catch(() => {}); setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 1200); }
      }, 1000);
      win.on('closed', async () => {
        clearInterval(olha);
        aberta = null;
        const ok = await conectada(site).catch(() => false);
        log(`conta ${site}: ${ok ? 'conectada' : recusado ? 'o site recusou o login nesta janela' : 'janela fechada sem entrar'}`);
        resolve({ ok, recusado: !ok && recusado, ...(await status()) });
      });
    });
    const wc = win.webContents;
    const soHttps = (ev, url) => { if (!/^https:\/\//i.test(url)) ev.preventDefault(); };
    wc.on('will-navigate', soHttps);
    wc.on('will-redirect', soHttps);
    wc.on('did-navigate', (_e, url) => { if (/accounts\.google\.com\/.*\/rejected/i.test(url)) recusado = true; });
    wc.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) wc.loadURL(url).catch(() => {}); return { action: 'deny' }; });
    win.on('page-title-updated', (e) => { e.preventDefault(); });
    // o endereço de verdade sempre visível no título: a pessoa vê onde está digitando a senha
    wc.on('did-navigate', (_e, url) => { try { win.setTitle(`${new URL(url).host} — Entrar no ${s.nome}`); } catch { /* ignora */ } });
    win.loadURL(s.entrada).catch(() => {});
    aberta = { win, promessa };
    return promessa;
  }

  async function sair(site) {
    const s = SITES[site];
    if (!s) throw new Error('site desconhecido');
    for (const d of s.sair) for (const c of await lista(d)) await ses().cookies.remove(`https://${c.domain.replace(/^\./, '')}${c.path || '/'}`, c.name).catch(() => {});
    for (const d of s.sair) await ses().clearStorageData({ origin: `https://www.${d}` }).catch(() => {});
    await ses().cookies.flushStore().catch(() => {});
    return status();
  }

  // cookies.txt exportado do navegador: só entram os cookies do YouTube e do Instagram, o resto é ignorado
  async function importar(arquivo) {
    if (fs.statSync(arquivo).size > 5e6) throw new Error('Esse arquivo é grande demais para ser um cookies.txt.');
    const cs = deNetscape(fs.readFileSync(arquivo, 'utf8')).filter((c) => Object.values(SITES).some((s) => doDominio(c, s.dominio)));
    if (!cs.length) throw new Error('Não achei cookies do YouTube nem do Instagram nesse arquivo.');
    preparar();
    let n = 0;
    for (const c of cs) {
      const host = c.domain.replace(/^\./, '');
      try {
        await ses().cookies.set({
          url: `https://${host}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
          ...(c.hostOnly ? {} : { domain: c.domain }), ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
        });
        n++;
      } catch { /* cookie que o Chromium não aceita */ }
    }
    await ses().cookies.flushStore().catch(() => {});
    log(`cookies.txt importado: ${n} de ${cs.length}`);
    return status();
  }

  // arquivo temporário para o yt-dlp (quem chama apaga); null se a conta não está conectada
  async function arquivo(site) {
    if (!SITES[site] || !(await conectada(site))) return null;
    const p = path.join(os.tmpdir(), `munnin-ck-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(p, paraNetscape(await lista(SITES[site].dominio)), { mode: 0o600 });
    return p;
  }

  return { status, entrar, sair, importar, arquivo };
}

// sobras de um fechamento no meio de um download
export function limpaSobras() {
  try { for (const f of fs.readdirSync(os.tmpdir())) if (/^munnin-ck-[\w-]+\.txt$/.test(f)) fs.rmSync(path.join(os.tmpdir(), f), { force: true }); } catch { /* ignora */ }
}
