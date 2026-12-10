// Mises à jour : la nouvelle version est signalée dans le popup, avec un bouton pour l'installer.
// Chrome télécharge la mise à jour tout seul (requestUpdateCheck) puis la signale (onUpdateAvailable) :
// un simple rechargement de l'extension l'installe. Firefox n'a pas requestUpdateCheck : on lit la
// version publiée sur addons.mozilla.org, et le bouton ouvre la fiche, d'où elle s'installe.

export const isFirefoxEnv = () => !!globalThis.chrome?.runtime?.getURL?.('')?.startsWith('moz-extension:');
export const IS_FIREFOX = isFirefoxEnv();
export const STORE_URL = IS_FIREFOX
  ? 'https://addons.mozilla.org/firefox/addon/hadithshare-sharing-in-groups/'
  : 'https://chromewebstore.google.com/detail/ijagonleiihkfbgbedgmlhliccflbfen';
export const AMO_API = 'https://addons.mozilla.org/api/v5/addons/addon/hadithshare-sharing-in-groups/';
const KEY = 'update';
const EVERY_MS = 6 * 3600000;
const FETCH_TIMEOUT_MS = 15000;

function parseVersion(v) {
  const clean = String(v || '').trim().split('+')[0]; // ignore build metadata (+...)
  const dash = clean.indexOf('-');
  const coreStr = dash === -1 ? clean : clean.slice(0, dash);
  const preStr = dash === -1 ? '' : clean.slice(dash + 1);
  const core = coreStr.split('.').map((p) => {
    const m = String(p).match(/^(\d+)/);
    return m ? Number(m[1]) : 0;
  });
  const pre = preStr
    ? preStr.split(/[.-]|(?<=\D)(?=\d)|(?<=\d)(?=\D)/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? Number(p) : p.toLowerCase()))
    : [];
  return { core, pre };
}

/**
 * -1, 0 ou 1 selon que a est plus ancienne, égale ou plus récente que b.
 * Gère les versions multi-chiffres (« 1.2.10 » > « 1.2.9 ») et les suffixes semver
 * (« 1.2.4 » > « 1.2.4-beta1 » > « 1.2.3 », « 1.2.4-beta10 » > « 1.2.4-beta2 »).
 */
export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (let i = 0; i < Math.max(va.core.length, vb.core.length); i++) {
    const d = (va.core[i] || 0) - (vb.core[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  // Même cœur numérique : une release finale est plus récente qu'une pré-version.
  if (!va.pre.length && !vb.pre.length) return 0;
  if (!va.pre.length) return 1;
  if (!vb.pre.length) return -1;
  for (let i = 0; i < Math.max(va.pre.length, vb.pre.length); i++) {
    const xa = va.pre[i];
    const xb = vb.pre[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    if (xa === xb) continue;
    if (typeof xa === 'number' && typeof xb === 'number') return xa > xb ? 1 : -1;
    if (typeof xa === 'number') return -1;
    if (typeof xb === 'number') return 1;
    return xa > xb ? 1 : -1;
  }
  return 0;
}

const installed = () => chrome.runtime.getManifest().version;

/** Mise à jour connue et plus récente que la version installée, sinon null. */
export async function getUpdate() {
  const { [KEY]: u } = await chrome.storage.local.get(KEY);
  return u?.version && compareVersions(u.version, installed()) > 0 ? u : null;
}

async function saveUpdate(version, ready) {
  const { [KEY]: u = {} } = await chrome.storage.local.get(KEY);
  // Ne jamais rétrograder une mise à jour déjà prête ou plus récente.
  const keepExisting = u.version && compareVersions(u.version, version) > 0 && (u.ready || !ready);
  const nextVersion = keepExisting ? u.version : version;
  const nextReady = keepExisting ? !!u.ready : (ready || (u.version === version && !!u.ready));
  await chrome.storage.local.set({ [KEY]: { ...u, version: nextVersion, ready: nextReady, checkedTs: Date.now() } });
}

async function touchCheckedTs() {
  const { [KEY]: u = {} } = await chrome.storage.local.get(KEY);
  await chrome.storage.local.set({ [KEY]: { ...u, checkedTs: Date.now() } });
}

/** Mise à jour téléchargée par le navigateur (Chrome) : prête à être installée. */
export const markReady = (version) => saveUpdate(version, true);

/** Demande au navigateur ou à addons.mozilla.org s'il y a une nouvelle version (au plus toutes les 6 h). */
export async function checkForUpdate({ force = false, isFirefox = isFirefoxEnv() } = {}) {
  const { [KEY]: u } = await chrome.storage.local.get(KEY);
  if (!force && u?.checkedTs && Date.now() - u.checkedTs < EVERY_MS) return getUpdate();
  try {
    if (isFirefox) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      let res;
      try {
        res = await fetch(AMO_API, { cache: 'no-store', signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
      // Sur erreur HTTP (!res.ok), ne pas écraser une mise à jour déjà détectée.
      if (!res.ok) return getUpdate();
      const version = (await res.json())?.current_version?.version;
      if (typeof version === 'string' && version.trim()) {
        await saveUpdate(version.trim(), false);
      }
    } else {
      if (typeof chrome.runtime?.requestUpdateCheck !== 'function') return getUpdate();
      const check = await new Promise((resolve) => {
        try {
          chrome.runtime.requestUpdateCheck((status, details) => {
            if (chrome.runtime?.lastError) return resolve({ status: 'error' });
            resolve({ status, details });
          });
        } catch {
          resolve({ status: 'error' });
        }
      });
      if (check.status === 'update_available' && check.details?.version) {
        await saveUpdate(check.details.version, false);
      } else if (check.status === 'no_update') {
        // Ne pas écraser une mise à jour déjà téléchargée (ready), sinon noter la version courante.
        if (u?.ready && u.version && compareVersions(u.version, installed()) > 0) {
          await touchCheckedTs();
        } else {
          await saveUpdate(installed(), false);
        }
      } else if (check.status === 'throttled') {
        // Ne pas écraser une mise à jour déjà détectée sur throttled.
        await touchCheckedTs();
      }
      // Sur 'error' (ou lastError) : conserver l'état précédent sans rien écraser.
    }
  } catch {
    // Hors ligne, timeout ou vérification impossible : conserver l'état précédent.
  }
  return getUpdate();
}
