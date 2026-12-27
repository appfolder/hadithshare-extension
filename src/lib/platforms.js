import { sanitizeCustom, sanitizePlan } from './custom.js';

// Réseaux pris en charge en plus des groupes Facebook. Module pur (sans API Chrome),
// testable avec Node (npm test).
//
// Chaque cible (profil, Page, tableau Pinterest, groupe WhatsApp…) est publiée depuis le
// navigateur de l'utilisateur, avec la session qu'il a déjà ouverte sur le réseau : rien ne
// passe par un serveur, aucun cookie ne sort du navigateur. L'utilisateur choisit ses cibles ;
// le rythme est plafonné (ci-dessous) en plus des réglages du planning.

/** Clé d'historique d'une cible : « plateforme:id » (64 caractères au plus, comme l'API du site). */
export function targetKey(platform, id) {
  const full = `${platform}:${id}`;
  if ([...full].length <= 64) return full;
  // FNV-1a 64 bits sur UTF-8, identique au site. « < » est interdit dans les noms.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(full)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `${platform}:<${hash.toString(16).padStart(16, '0')}>`;
}

const enc = encodeURIComponent;

// Pages Facebook : l'identifiant numérique de la Page (Meta Business Suite publie au nom de la Page
// sans changer de profil dans facebook.com).
function parseFbPage(raw) {
  const s = String(raw || '').trim();
  const reserved = ['groups', 'profile.php', 'pages', 'watch', 'marketplace', 'gaming', 'events', 'login', 'home.php', 'me'];
  if (/^\d{5,20}$/.test(s)) return { id: s };
  if (/^[A-Za-z0-9.\-]{3,80}$/.test(s) && !reserved.includes(s.toLowerCase())) return { id: s, vanity: true };
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!['facebook.com', 'www.facebook.com', 'web.facebook.com', 'm.facebook.com', 'business.facebook.com'].includes(u.hostname.toLowerCase())) return null;
  const qid = u.searchParams.get('id') || u.searchParams.get('asset_id');
  if (qid && /^\d{5,20}$/.test(qid)) return { id: qid };
  const m = u.pathname.match(/^\/(?:pg\/)?([A-Za-z0-9.\-]{3,80})\/?$/) || u.pathname.match(/-(\d{5,20})\/?$/);
  if (!m) return null;
  if (/^\d{5,20}$/.test(m[1])) return { id: m[1] };
  if (reserved.includes(m[1].toLowerCase())) return null;
  return { id: m[1], vanity: true }; // nom de Page : l'identifiant numérique est lu à la première publication
}

// Telegram : @nom, lien t.me/nom, ou adresse web.telegram.org/k/#… (identifiant de discussion).
function parseTelegram(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/^@?([A-Za-z][A-Za-z0-9_]{3,31})$/);
  if (m) return { id: '@' + m[1] };
  m = s.match(/^-?\d{5,20}$/);
  if (m) return { id: s };
  let u;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === 't.me' || host === 'telegram.me') {
    m = u.pathname.match(/^\/([A-Za-z][A-Za-z0-9_]{3,31})\/?$/);
    return m ? { id: '@' + m[1] } : null;
  }
  if (host === 'web.telegram.org') {
    const h = decodeURIComponent(u.hash.replace(/^#/, ''));
    m = h.match(/^@?([A-Za-z][A-Za-z0-9_]{3,31})$/);
    if (m && !/^\d/.test(h)) return { id: '@' + m[1] };
    m = h.match(/^-?\d{5,20}$/);
    if (m) return { id: h };
  }
  return null;
}

// Nom d'un groupe ou d'une discussion WhatsApp, ou nom d'un tableau Pinterest : tel qu'affiché.
function parseName(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s || [...s].length > 100 || /[<>]/.test(s)) return null;
  return { id: s };
}

const single = () => ({ id: 'me' });

/**
 * Registre des réseaux.
 * - hosts : origines à autoriser (permission demandée à l'ajout de la première cible)
 * - multi : plusieurs cibles possibles (sinon une seule : « mon compte »)
 * - needsImage : la publication exige l'image de la carte
 * - textMax : longueur maximale du texte (null : pas de limite utile) ; urlWeight : poids d'un lien
 * - dailyMax : plafond dur de publications par jour sur ce réseau, toutes cibles confondues
 * - script : script de publication injecté (après poster-kit.js)
 * - family : réseaux qui partagent la même session (Facebook)
 */
export const PLATFORMS = {
  fbprofile: {
    hosts: [], family: 'facebook', multi: false, needsImage: false, textMax: null, dailyMax: 3,
    script: 'fb', parse: single, url: () => 'https://www.facebook.com/',
  },
  fbpage: {
    hosts: ['https://business.facebook.com/*'], family: 'facebook', multi: true, needsImage: false, textMax: null, dailyMax: 10,
    script: 'src/content/platforms/fbpage.js', parse: parseFbPage,
    url: (t) => `https://business.facebook.com/latest/composer/?asset_id=${enc(t.pageId || t.id)}`,
  },
  pinterest: {
    hosts: ['https://*.pinterest.com/*'], multi: true, needsImage: true, textMax: 500, units: true, dailyMax: 60,
    script: 'src/content/platforms/pinterest.js', parse: parseName,
    url: () => 'https://www.pinterest.com/pin-creation-tool/',
  },
  instagram: {
    hosts: ['https://www.instagram.com/*'], multi: false, needsImage: true, textMax: 2200, dailyMax: 3,
    script: 'src/content/platforms/instagram.js', parse: single, url: () => 'https://www.instagram.com/',
  },
  x: {
    hosts: ['https://x.com/*'], multi: false, needsImage: false, textMax: 280, urlWeight: 23, dailyMax: 3,
    script: 'src/content/platforms/x.js', parse: single,
    url: (t, text) => `https://x.com/intent/post?text=${enc(text || '')}`,
  },
  threads: {
    hosts: ['https://www.threads.com/*', 'https://www.threads.net/*'], multi: false, needsImage: false, textMax: 500, dailyMax: 3,
    script: 'src/content/platforms/threads.js', parse: single,
    url: (t, text) => `https://www.threads.com/intent/post?text=${enc(text || '')}`,
  },
  bluesky: {
    hosts: ['https://bsky.app/*'], multi: false, needsImage: false, textMax: 300, dailyMax: 3,
    script: 'src/content/platforms/bluesky.js', parse: single,
    url: (t, text) => `https://bsky.app/intent/compose?text=${enc(text || '')}`,
  },
  linkedin: {
    hosts: ['https://www.linkedin.com/*'], multi: false, needsImage: false, textMax: 3000, dailyMax: 2,
    script: 'src/content/platforms/linkedin.js', parse: single,
    url: () => 'https://www.linkedin.com/feed/?shareActive=true',
  },
  whatsapp: {
    hosts: ['https://web.whatsapp.com/*'], multi: true, needsImage: false, textMax: 1000, dailyMax: 5,
    script: 'src/content/platforms/whatsapp.js', parse: parseName, url: () => 'https://web.whatsapp.com/',
  },
  telegram: {
    hosts: ['https://web.telegram.org/*'], multi: true, needsImage: false, textMax: 1000, dailyMax: 10,
    script: 'src/content/platforms/telegram.js', parse: parseTelegram,
    url: (t) => `https://web.telegram.org/k/#${t.id}`,
  },
};

export const PLATFORM_IDS = Object.keys(PLATFORMS);
export const isPlatform = (p) => Object.prototype.hasOwnProperty.call(PLATFORMS, p);

/** Hôtes (pour vérifier d'où viennent les messages des scripts injectés). */
export const PLATFORM_HOSTS = [
  'www.facebook.com', 'web.facebook.com', 'business.facebook.com', 'www.pinterest.com', 'www.instagram.com', 'x.com',
  'www.threads.com', 'www.threads.net', 'bsky.app', 'www.linkedin.com', 'web.whatsapp.com', 'web.telegram.org',
];
export function isPlatformUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return PLATFORM_HOSTS.includes(h) || /^[a-z]{2,3}\.pinterest\.com$/.test(h);
  } catch { return false; }
}

/** Hôtes où un lien vers la publication peut être affiché. */
export const POST_URL_HOSTS = [
  'facebook.com', 'www.facebook.com', 'web.facebook.com', 'm.facebook.com', 'business.facebook.com',
  'www.pinterest.com', 'www.instagram.com', 'x.com', 'www.threads.com', 'www.threads.net', 'bsky.app', 'www.linkedin.com', 't.me',
];

/** Lit ce que l'utilisateur a saisi pour une cible : { id, … } ou null si invalide. */
export function parseTarget(platform, raw) {
  if (!isPlatform(platform)) return null;
  return PLATFORMS[platform].parse(raw);
}

/** Cible propre et bornée (lecture des réglages enregistrés). */
export function sanitizeTarget(t) {
  if (!t || !isPlatform(t.platform)) return null;
  const P = PLATFORMS[t.platform];
  const parsed = P.multi ? P.parse(t.id) : { id: 'me' };
  if (!parsed || (P.multi && parsed.id !== String(t.id))) return null;
  const out = {
    platform: t.platform,
    id: parsed.id,
    key: targetKey(t.platform, parsed.id),
    name: String(t.name || parsed.id).slice(0, 120),
    enabled: true, // toute cible de la liste publie ; on la retire pour l'arrêter
  };
  if (t.platform === 'fbpage' && /^\d{5,20}$/.test(String(t.pageId || ''))) out.pageId = String(t.pageId);
  const custom = sanitizeCustom(t.custom); // texte et carte propres à cette cible
  if (custom) out.custom = custom;
  const plan = sanitizePlan(t.plan); // planning propre à cette cible
  if (plan) out.plan = plan;
  return out;
}

// ---------- Texte selon les limites de chaque réseau ----------

const URL_RE = /https?:\/\/\S+/g;
const graphemes = (s) => {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return [...new Intl.Segmenter().segment(s)].map((x) => x.segment);
  return [...s];
};

/** Longueur comptée comme le réseau (X : un lien = 23 caractères ; Bluesky : graphèmes). */
export function platformLength(platform, text) {
  const P = PLATFORMS[platform];
  let s = String(text || '');
  let extra = 0;
  if (P?.urlWeight) {
    s = s.replace(URL_RE, () => { extra += P.urlWeight; return ''; });
  }
  // Pinterest compte les caractères comme JavaScript (unités UTF-16) : un signe combinant
  // (voyelle hindi, voyelle arabe, ZWNJ persan) y compte pour un.
  return (P?.units ? s.length : graphemes(s).length) + extra;
}

/**
 * Ajuste le texte à la limite du réseau : on garde le début (texte du hadith) et la fin
 * (source, degré, lien, hashtags), et on coupe le milieu avec « … ». La fin doit tenir :
 * sinon on coupe tout simplement le texte.
 */
export function fitText(platform, text, { keepTail = '' } = {}) {
  const max = PLATFORMS[platform]?.textMax;
  const full = String(text || '');
  if (!max || platformLength(platform, full) <= max) return full;
  const tail = String(keepTail || '').trim();
  const head = tail && full.endsWith(tail) ? full.slice(0, full.length - tail.length).trimEnd() : full;
  const sep = tail ? '…\n\n' : '…';
  const budget = max - (tail ? platformLength(platform, tail) : 0) - platformLength(platform, sep);
  if (budget < 20) {
    const g0 = graphemes(full.replace(URL_RE, '')).slice(0, max - 1);
    while (g0.length && platformLength(platform, g0.join('')) > max - 1) g0.pop();
    return g0.join('').trimEnd() + '…';
  }
  const g = graphemes(head);
  let cut = Math.min(g.length, budget);
  let piece = g.slice(0, cut).join('');
  while (cut > 0 && platformLength(platform, piece) > budget) {
    cut = Math.max(0, Math.min(cut - 1, cut - Math.floor((platformLength(platform, piece) - budget) / 3)));
    piece = g.slice(0, cut).join('');
  }
  // Pas de mot ni de lien coupé au milieu.
  const sp = piece.search(/\s\S*$/);
  if (sp > budget * 0.6) piece = piece.slice(0, sp);
  piece = piece.replace(/https?:\/\/\S*$/, '').trimEnd();
  return tail ? `${piece}${sep}${tail}` : `${piece}${sep}`;
}

/** Titre court (Pinterest : 100 caractères) : première ligne utile du texte. */
export function shortTitle(card, max = 100, { original = true } = {}) {
  // max en unités UTF-16, comme Pinterest (« seuls les 100 premiers caractères s'afficheront »).
  // Sans le texte original : la traduction, jamais l'intro ni le texte arabes.
  const order = original || !card.translation ? [card.title, card.intro, card.translation, card.text] : [card.title, card.translation];
  const pick = order.find((v) => typeof v === 'string' && v.trim()) || '';
  const line = pick.split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (line.length <= max) return line;
  const g = graphemes(line);
  let out = '';
  for (const x of g) { if (out.length + x.length > max - 1) break; out += x; }
  return out.trimEnd() + '…';
}
