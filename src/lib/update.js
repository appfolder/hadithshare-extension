// Mises à jour : la nouvelle version est signalée dans le popup, avec un bouton pour l'installer.
// Chrome télécharge la mise à jour tout seul (requestUpdateCheck) puis la signale (onUpdateAvailable) :
// un simple rechargement de l'extension l'installe. Firefox n'a pas requestUpdateCheck : on lit la
// version publiée sur addons.mozilla.org, et le bouton ouvre la fiche, d'où elle s'installe.

export const IS_FIREFOX = !!globalThis.chrome?.runtime?.getURL?.('')?.startsWith('moz-extension:');
export const STORE_URL = IS_FIREFOX
  ? 'https://addons.mozilla.org/firefox/addon/hadithshare-sharing-in-groups/'
  : 'https://chromewebstore.google.com/detail/ijagonleiihkfbgbedgmlhliccflbfen';
const AMO_API = 'https://addons.mozilla.org/api/v5/addons/addon/hadithshare-sharing-in-groups/';
const KEY = 'update';
const EVERY_MS = 6 * 3600000;

/** -1, 0 ou 1 selon que a est plus ancienne, égale ou plus récente que b (« 1.2.10 » > « 1.2.9 »). */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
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
  await chrome.storage.local.set({ [KEY]: { ...u, version, ready: ready || (u.version === version && !!u.ready), checkedTs: Date.now() } });
}

/** Mise à jour téléchargée par le navigateur (Chrome) : prête à être installée. */
export const markReady = (version) => saveUpdate(version, true);

/** Demande au navigateur ou à addons.mozilla.org s'il y a une nouvelle version (au plus toutes les 6 h). */
export async function checkForUpdate({ force = false } = {}) {
  const { [KEY]: u } = await chrome.storage.local.get(KEY);
  if (!force && u?.checkedTs && Date.now() - u.checkedTs < EVERY_MS) return getUpdate();
  try {
    if (IS_FIREFOX) {
      const res = await fetch(AMO_API, { cache: 'no-store' });
      const version = res.ok ? (await res.json())?.current_version?.version : null;
      await saveUpdate(version || installed(), false);
    } else {
      const [status, details] = await new Promise((resolve) => chrome.runtime.requestUpdateCheck((s, d) => resolve([s, d])));
      await saveUpdate(status === 'update_available' ? details?.version : installed(), false);
    }
  } catch {
    // Hors ligne ou vérification trop fréquente (Chrome) : on réessaiera plus tard.
  }
  return getUpdate();
}
