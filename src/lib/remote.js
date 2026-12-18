// Réglages synchronisés avec le compte hadithshare.com (page « Réglages de l'extension »), dans
// les deux sens : une modification faite dans l'extension est envoyée au compte, une modification
// faite sur le site est lue régulièrement et appliquée dès que le numéro de version augmente.
// À la liaison, si les deux côtés ont des réglages, l'utilisateur choisit lesquels garder. Elle renvoie au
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

/**
 * Identifiant de cette installation (un profil de navigateur = un appareil). Le site s'en sert
 * pour savoir quel appareil publie chaque lien quand plusieurs profils sont liés au même compte.
 */
export async function getDeviceId() {
  const { deviceId } = await chrome.storage.local.get('deviceId');
  if (/^[A-Za-z0-9-]{8,64}$/.test(deviceId || '')) return deviceId;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ deviceId: id });
  return id;
}

/**
 * Lien publié par cet appareil : celui qui lui est attribué, ou, sans appareil choisi, si cet
 * appareil est le principal (le premier lié au compte ; aucun encore = celui-ci).
 */
export function isMine(entry, { deviceId = null, mainDevice = null } = {}) {
  if (entry.device) return entry.device === deviceId;
  return !mainDevice || mainDevice === 'default' || mainDevice === deviceId;
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * Réglages locaux remplacés par ceux du compte. L'identifiant numérique d'une Page déjà
 * trouvé par l'extension est gardé si le site ne l'a pas encore.
 */
export function applyRemoteConfig(local, config, device = {}) {
  // « claimAll » : chargement demandé à la main sur une installation que le compte ne reconnaît pas
  // (extension réinstallée = nouvel appareil) : tous les liens du compte sont repris ici.
  const mine = (e) => device.claimAll || isMine(e, device);
  const next = { ...local };
  for (const k of REMOTE_FIELDS) if (config[k] !== undefined) next[k] = clone(config[k]);
  // Seulement les liens publiés par cet appareil.
  next.groups = (Array.isArray(config.groups) ? config.groups : []).filter(mine).map((g) => ({
    ...clone(g), url: `https://www.facebook.com/groups/${g.id}/`,
  }));
  const oldTargets = new Map((local.targets || []).map((tg) => [tg.key, tg]));
  next.targets = (Array.isArray(config.targets) ? config.targets : []).filter(mine).map((tg) => {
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
export function deviceReport({ accounts, granted, version, browser, name, settings, state }) {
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
    name: String(name || '').trim().slice(0, 40), // nom de l'appareil, affiché sur le site
    nextAt: settings.enabled && !state.pausedReason ? nextPostAt(state) : null,
  };
}

/** Liens du compte qu'aucun filtre d'appareil ne laisse à cette installation, alors qu'il y en a. */
export function orphanedByDevice(config, device = {}) {
  const all = [...(Array.isArray(config?.groups) ? config.groups : []), ...(Array.isArray(config?.targets) ? config.targets : [])];
  return all.length > 0 && !all.some((e) => isMine(e, device));
}
