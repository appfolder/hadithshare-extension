// Compte HadithShare (facultatif) : jeton de l'extension et envoi des publications.
// Le jeton est remis par le site (page « Mon compte », via site-bridge.js) ; aucun mot
// de passe ne passe par l'extension. Les publications partent avec un identifiant stable
// (horodatage + groupe) : un renvoi ne crée pas de doublon côté site.

import { ALLOWED_SITE_HOSTS, isValidToken, safeHttpsUrl } from './security.js';
import { POST_URL_HOSTS } from './platforms.js';

const KEY = 'account';
const IS_FIREFOX = !!globalThis.chrome?.runtime?.getURL?.('')?.startsWith('moz-extension:');

/** { token, name, email, linkedAt, syncedTs, lastSyncAt, lastError, stats, accountUrl } ou null. */
export async function getAccount() {
  return (await chrome.storage.local.get(KEY))[KEY] || null;
}

export async function saveAccount(account) {
  if (account) await chrome.storage.local.set({ [KEY]: account });
  else await chrome.storage.local.remove(KEY);
}

/** Vérifie le consentement Firefox data_collection (« websiteActivity ») côté arrière-plan. */
export async function hasDataSharingConsent(isFirefox = IS_FIREFOX) {
  if (!isFirefox) return true;
  const api = globalThis.browser?.permissions;
  if (!api?.contains) return true;
  try {
    return !!(await api.contains({ data_collection: ['websiteActivity'] }));
  } catch {
    return true; // ancien Firefox sans la permission data_collection
  }
}

/**
 * Prépare l'objet compte lors d'une liaison depuis le site :
 * - refuse l'écrasement silencieux si un autre compte est déjà lié ;
 * - initialise syncedTs à maintenant pour un nouveau compte afin de ne jamais
 *   exfiltrer l'historique antérieur vers un nouveau compte.
 */
export function prepareLinkedAccount({ token, name, previous = null, now = Date.now() }) {
  if (!isValidToken(token)) {
    throw Object.assign(new Error('Invalid token'), { code: 'INVALID_TOKEN' });
  }
  const cleanName = String(name || '').slice(0, 80);
  if (previous?.token) {
    if (previous.token !== token) {
      throw Object.assign(new Error('Account already linked'), { code: 'ALREADY_LINKED' });
    }
    return {
      ...previous,
      name: cleanName || previous.name || '',
      linkedAt: previous.linkedAt || now,
      syncedTs: previous.syncedTs || now,
    };
  }
  return {
    token,
    name: cleanName,
    linkedAt: now,
    syncedTs: now,
  };
}

/**
 * Copie uniquement une liste blanche de champs renvoyés par /api/extension/me,
 * sans jamais écraser token, syncedTs ou linkedAt.
 */
export function mergeAccountProfile(account, payload) {
  if (!account || typeof account !== 'object' || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return account;
  }
  if (typeof payload.name === 'string') {
    account.name = payload.name.slice(0, 80);
  }
  if (typeof payload.email === 'string') {
    account.email = payload.email.slice(0, 200);
  }
  const safeUrl = safeHttpsUrl(payload.accountUrl, ALLOWED_SITE_HOSTS);
  if (safeUrl) {
    account.accountUrl = safeUrl;
  }
  const configUrl = safeHttpsUrl(payload.configUrl, ALLOWED_SITE_HOSTS);
  if (configUrl) {
    account.configUrl = configUrl;
  }
  if (payload.stats && typeof payload.stats === 'object' && !Array.isArray(payload.stats)) {
    const cleanCount = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
    account.stats = {
      posts: cleanCount(payload.stats.posts),
      failed: cleanCount(payload.stats.failed),
      downloads: cleanCount(payload.stats.downloads),
      shares: cleanCount(payload.stats.shares),
    };
  }
  return account;
}

/** Publications réelles (pas les essais) pas encore envoyées au compte. */
export function pendingPosts(history, syncedTs = 0) {
  return history.filter((h) => !h.dryRun && !h.unconfirmed && h.ts > syncedTs && h.groupId);
}

/** Entrée d'historique → publication pour l'API du site. */
export function toApiPost(h, locale) {
  return {
    ts: h.ts,
    cardSlug: h.cardSlug || null,
    groupId: String(h.groupId),
    groupName: h.groupName ? String(h.groupName).slice(0, 200) : null,
    ok: !!h.ok && !h.unconfirmed,
    ...(h.unconfirmed ? { unconfirmed: true } : {}),
    manual: !!h.manual,
    postUrl: h.postUrl?.length <= 500 ? safeHttpsUrl(h.postUrl, POST_URL_HOSTS) || null : null,
    platform: h.platform || 'fbgroup',
    ...(h.extensionVersion ? { extensionVersion: h.extensionVersion } : {}),
    error: h.ok ? null : (h.error ? String(h.error).slice(0, 300) : null),
    locale: locale || null,
  };
}
