// Cache des images de cartes générées (rendu personnalisé : style, langue, sans arabe…).
// Une carte n'est fabriquée qu'une fois par adresse de rendu ; les suivantes viennent d'ici.
// IndexedDB plutôt que chrome.storage.local : les images (quelques centaines de Ko chacune)
// dépasseraient vite son quota.

export const IMAGE_CACHE_MAX = 400; // images gardées au plus
export const IMAGE_CACHE_MAX_AGE = 30 * 24 * 3600 * 1000; // la carte a pu être corrigée sur le site entre-temps

const DB = 'hadithshare-images';
const STORE = 'images'; // { key, dataUrl }
const META = 'meta'; // { key, createdAt, usedAt } : lu en entier pour faire de la place, sans les images

/** Clés à supprimer : trop anciennes, puis les moins récemment utilisées au-delà du maximum. */
export function evictions(entries, now, { max = IMAGE_CACHE_MAX, maxAge = IMAGE_CACHE_MAX_AGE } = {}) {
  const old = new Set(entries.filter((e) => now - e.createdAt > maxAge).map((e) => e.key));
  const kept = entries.filter((e) => !old.has(e.key)).sort((a, b) => b.usedAt - a.usedAt);
  return [...old, ...kept.slice(max).map((e) => e.key)];
}

let dbPromise = null;
function db() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  dbPromise ||= new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'key' });
      req.result.createObjectStore(META, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

/** Image en cache (data URL) ou null. */
export async function getCachedImage(key, now = Date.now()) {
  try {
    const d = await db();
    if (!d) return null;
    const tx = d.transaction([STORE, META], 'readwrite');
    const meta = await done(tx.objectStore(META).get(key));
    if (!meta) return null;
    if (now - meta.createdAt > IMAGE_CACHE_MAX_AGE) {
      tx.objectStore(META).delete(key);
      tx.objectStore(STORE).delete(key);
      return null;
    }
    const row = await done(tx.objectStore(STORE).get(key));
    if (!row?.dataUrl) return null;
    tx.objectStore(META).put({ ...meta, usedAt: now });
    return row.dataUrl;
  } catch {
    return null;
  }
}

/** Garde une image générée, puis fait de la place si besoin. */
export async function putCachedImage(key, dataUrl, now = Date.now()) {
  try {
    const d = await db();
    if (!d || !dataUrl) return;
    const tx = d.transaction([STORE, META], 'readwrite');
    tx.objectStore(STORE).put({ key, dataUrl });
    tx.objectStore(META).put({ key, createdAt: now, usedAt: now });
    const all = await done(tx.objectStore(META).getAll());
    for (const k of evictions(all, now)) {
      tx.objectStore(META).delete(k);
      tx.objectStore(STORE).delete(k);
    }
  } catch {
    // Cache facultatif : en cas d'erreur, l'image sera simplement refaite la prochaine fois.
  }
}

/** Vide le cache (images à refaire, par exemple après un changement du design sur le site). */
export async function clearImageCache() {
  try {
    const d = await db();
    if (!d) return;
    const tx = d.transaction([STORE, META], 'readwrite');
    tx.objectStore(META).clear();
    await done(tx.objectStore(STORE).clear());
  } catch { /* rien */ }
}
