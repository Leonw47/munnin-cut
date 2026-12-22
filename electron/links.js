// Links do YouTube e do Instagram: reconhecer e limpar (sem Node nem DOM: usado no processo principal e na interface).

// id de 11 caracteres de um link do YouTube (watch?v=, youtu.be/, shorts/, embed/, live/)
export function youtubeId(u) {
  const m = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(String(u || ''));
  return m ? m[1] : null;
}

export const isYoutubeUrl = (u) => /^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(String(u || '').trim());

// Formas que o Instagram usa: /p/ID, /reel/ID, /reels/ID, /tv/ID, com o @ antes (/fulano/reel/ID), e os links curtos do
// botão "Compartilhar" (/share/reel/XXXX, /share/XXXX), que só apontam para o post.
const IG = /^https?:\/\/(?:[a-z0-9-]+\.)?(?:instagram\.com|instagr\.am)\//i;
const IG_POST = /^https?:\/\/(?:[a-z0-9-]+\.)?(?:instagram\.com|instagr\.am)\/(?:(?!share\/)[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/i;
const IG_SHARE = /^https?:\/\/(?:[a-z0-9-]+\.)?instagram\.com\/share\/(?:(?:p|reel|reels|tv)\/)?[\w-]+/i;
export const isInstagramShare = (u) => IG_SHARE.test(String(u || '').trim());
export const isInstagramUrl = (u) => IG_POST.test(String(u || '').trim()) || isInstagramShare(u);
export const isInstagramSite = (u) => IG.test(String(u || '').trim());

// "youtube.com/…" colado sem https:// também vale
export const comHttps = (u) => {
  const t = String(u || '').trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, '')}`;
};

// Endereço limpo: só o vídeo, sem lista de reprodução nem rastreio (?si=, ?igsh=, &pp=…)
export function limpaLink(u) {
  const t = String(u || '').trim();
  if (isYoutubeUrl(t)) { const id = youtubeId(t); return id ? `https://www.youtube.com/watch?v=${id}` : t; }
  const m = IG_POST.exec(t);
  if (m) return `https://www.instagram.com/${m[1].toLowerCase() === 'p' ? 'p' : m[1].toLowerCase() === 'tv' ? 'tv' : 'reel'}/${m[2]}/`;
  return t;
}

export const siteDe = (u) => (isInstagramSite(u) ? 'instagram' : isYoutubeUrl(u) ? 'youtube' : null);
