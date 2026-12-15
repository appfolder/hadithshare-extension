// Réglages gérés depuis le compte hadithshare.com (page « Réglages de l'extension »).
// Une fois l'extension liée à un compte, le site décide : l'extension lit les réglages
// régulièrement et les applique dès que leur numéro de version augmente. Elle renvoie au
// site ce qu'elle seule peut voir : groupes et Pages importés, comptes connectés sur chaque
// réseau, réseaux autorisés. Les publications partent toujours de ce navigateur.

import { nextPostAt } from './scheduler.js';

const KEY = 'remote';

/** Champs des réglages qui viennent du compte (l'adresse du site reste locale). */
export const REMOTE_FIELDS = [
  'locale', 'categories', 'groups', 'targets', 'schedule', 'mode', 'translateImage',
  'cardStyle', 'template', 'hashtags', 'avoidRepeatDays', 'safety',
];

/** { rev, appliedAt, checkedAt, error, deviceSig, deviceAt } ou un objet vide. */
export async function getRemote() {
  return (await chrome.storage.local.get(KEY))[KEY] || {};
}

export async function saveRemote(remote) {
  if (remote) await chrome.storage.local.set({ [KEY]: remote });
  else await chrome.storage.local.remove(KEY);
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * Réglages locaux remplacés par ceux du compte. L'identifiant numérique d'une Page déjà
 * trouvé par l'extension est gardé si le site ne l'a pas encore.
 */
export function applyRemoteConfig(local, config) {
  const next = { ...local };
  for (const k of REMOTE_FIELDS) if (config[k] !== undefined) next[k] = clone(config[k]);
  next.groups = (Array.isArray(config.groups) ? config.groups : []).map((g) => ({
    ...clone(g), url: `https://www.facebook.com/groups/${g.id}/`,
  }));
  const oldTargets = new Map((local.targets || []).map((tg) => [tg.key, tg]));
  next.targets = (Array.isArray(config.targets) ? config.targets : []).map((tg) => {
    const old = oldTargets.get(tg.key);
    return old?.pageId && !tg.pageId ? { ...clone(tg), pageId: old.pageId } : clone(tg);
  });
  next.enabled = !!config.enabled;
  return next;
}

/** Réglages locaux envoyés au compte lors de la première liaison (sans l'adresse du site). */
export function toRemoteConfig(settings) {
  const out = { enabled: !!settings.enabled };
  for (const k of REMOTE_FIELDS) out[k] = clone(settings[k]);
  out.groups = (settings.groups || []).map(({ url, ...g }) => g);
  return out;
}

/** Réseaux des cibles cochées dont l'accès au site n'est pas encore autorisé. */
export function missingPermissions(settings, granted) {
  const have = new Set(granted);
  const need = new Set((settings.targets || []).filter((tg) => tg.enabled).map((tg) => tg.platform));
  return [...need].filter((p) => !have.has(p));
}

/** État de l'appareil affiché dans le compte : comptes, réseaux autorisés, pauses. */
export function deviceReport({ accounts, granted, version, browser, settings, state }) {
  const paused = {};
  if (state.pausedReason) paused.all = String(state.pausedReason).slice(0, 300);
  for (const [p, info] of Object.entries(state.pausedPlatforms || {})) paused[p] = String(info?.reason || '').slice(0, 300);
  const acc = {};
  for (const [p, a] of Object.entries(accounts || {})) if (a?.id) acc[p] = { id: String(a.id), name: String(a.name || '') };
  return {
    accounts: acc,
    granted: [...granted].sort(),
    paused,
    version,
    browser,
    nextAt: settings.enabled && !state.pausedReason ? nextPostAt(state) : null,
  };
}
