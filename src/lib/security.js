// Validations de sécurité (URLs, origines, jetons, images, identifiants de groupes).
// Module pur sans dépendance Chrome, testable directement avec Node (npm test).

export const DEFAULT_SITE_URL = 'https://hadithshare.com';
export const ALLOWED_SITE_HOSTS = ['hadithshare.com', 'www.hadithshare.com'];
export const FB_EXEC_HOSTS = ['www.facebook.com', 'web.facebook.com'];
export const FB_URL_HOSTS = ['facebook.com', 'www.facebook.com', 'web.facebook.com', 'm.facebook.com'];
export const MAX_IMAGE_DATA_URL_BYTES = 5 * 1024 * 1024; // 5 Mo

const FB_RESERVED_GROUPS = new Set(['joins', 'feed', 'discover', 'create', 'notifications', 'search', 'you', 'requests']);
const GROUP_ID_RE = /^[A-Za-z0-9._-]+$/;
const DATA_URL_PREFIX_RE = /^data:image\/(png|jpeg|webp);base64,/;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+=*$/;
const IMAGE_NAME_RE = /^[\w.-]{1,120}\.(png|jpe?g|webp)$/i;
const TOKEN_RE = /^[A-Za-z0-9]{40,100}$/;

/** Normalise siteUrl vers https://hadithshare.com ou https://www.hadithshare.com uniquement. */
export function sanitizeSiteUrl(raw, fallback = DEFAULT_SITE_URL) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return fallback;
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_SITE_HOSTS.includes(host)) return fallback;
    return `https://${host}`;
  } catch {
    return fallback;
  }
}

export function isAllowedSiteOrigin(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && ALLOWED_SITE_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Valide qu'une URL est bien en https:// (et éventuellement sur une liste blanche d'hôtes). */
export function safeHttpsUrl(raw, allowedHosts = null) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (allowedHosts && !allowedHosts.includes(u.hostname.toLowerCase())) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Vérifie strictement qu'un message provient du cadre principal HTTPS de hadithshare.com. */
export function isTrustedSiteSender(sender, expectedExtId) {
  if (!sender || !expectedExtId || sender.id !== expectedExtId) return false;
  if (sender.frameId !== 0) return false;
  if (typeof sender.url !== 'string' || !sender.url) return false;
  try {
    const u = new URL(sender.url);
    return u.protocol === 'https:' && !u.port && ALLOWED_SITE_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extrait et valide l'identifiant d'un groupe depuis une URL facebook.com. */
export function groupIdFromUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (!FB_URL_HOSTS.includes(u.hostname.toLowerCase())) return null;
    const m = u.pathname.match(/^\/groups\/([^/?#]+)(?:\/|$)/);
    if (!m) return null;
    const id = m[1];
    if (!isValidGroupId(id)) return null;
    return id;
  } catch {
    return null;
  }
}

export function isValidGroupId(id) {
  return typeof id === 'string'
    && id.length > 0
    && id.length <= 128
    && GROUP_ID_RE.test(id)
    && id !== '.'
    && id !== '..'
    && !FB_RESERVED_GROUPS.has(id.toLowerCase());
}

/** Vérifie le préfixe MIME autorisé, le contenu base64 et la taille maximale (5 Mo par défaut). */
export function isValidImageDataUrl(raw, maxBytes = MAX_IMAGE_DATA_URL_BYTES) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxBytes) return false;
  const match = raw.match(DATA_URL_PREFIX_RE);
  if (!match) return false;
  const body = raw.slice(match[0].length);
  return body.length > 0 && BASE64_BODY_RE.test(body);
}

export function sanitizeImageName(raw) {
  return typeof raw === 'string' && IMAGE_NAME_RE.test(raw) ? raw : 'hadithshare.png';
}

export function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}
