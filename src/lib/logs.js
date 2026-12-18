// Journal de l'extension (onglet « Logs » des réglages) : ce que fait l'extension, quand et
// avec quel résultat (publications, planning, pauses, compte, mises à jour), plus les étapes
// des scripts de publication. Gardé en local (chrome.storage.local), jamais envoyé ailleurs.

export const LOGS_KEY = 'logs';
export const LOGS_MAX = 1000;
export const LEVELS = ['info', 'warn', 'error', 'debug'];
export const CATEGORIES = ['post', 'schedule', 'account', 'system', 'share'];

/** Entrée propre et bornée (rien d'inattendu n'entre dans le stockage). */
export function makeEntry({ level = 'info', cat = 'system', msg = '', details = null, platform = null, ts = Date.now() } = {}) {
  const e = {
    ts: Number(ts) || Date.now(),
    level: LEVELS.includes(level) ? level : 'info',
    cat: CATEGORIES.includes(cat) ? cat : 'system',
    msg: String(msg || '').slice(0, 500),
  };
  if (platform) e.platform = String(platform).slice(0, 20);
  if (details != null) {
    const d = Array.isArray(details) ? details.map(String).join('\n') : typeof details === 'string' ? details : JSON.stringify(details);
    e.details = d.slice(0, 4000);
  }
  return e;
}

/** Ajoute en gardant les LOGS_MAX dernières entrées. */
export function pushLog(list, entry, max = LOGS_MAX) {
  const out = Array.isArray(list) ? list.concat(entry) : [entry];
  return out.length > max ? out.slice(out.length - max) : out;
}

/** Filtre de l'onglet : all | errors (avertissements et erreurs) | post (publications). */
export function filterLogs(list, filter = 'all', platform = '') {
  return (list || []).filter((e) => (filter === 'errors' ? e.level === 'error' || e.level === 'warn' : filter === 'post' ? e.cat === 'post' : true)
    && (!platform || e.platform === platform));
}

/** Texte brut (copie ou export) : une ligne par entrée, détails indentés. */
export function formatLogs(list, fmt = (ts) => new Date(ts).toISOString()) {
  return (list || []).map((e) => {
    const head = `${fmt(e.ts)}  ${e.level.toUpperCase().padEnd(5)}  ${e.cat}${e.platform ? '/' + e.platform : ''}  ${e.msg}`;
    return e.details ? `${head}\n${e.details.split('\n').map((l) => '    ' + l).join('\n')}` : head;
  }).join('\n');
}

// Écritures en série : deux journaux simultanés ne s'écrasent pas.
let chain = Promise.resolve();

/** Écrit une entrée (service d'arrière-plan). Ne lève jamais d'erreur. */
export function log(level, cat, msg, extra = {}) {
  const entry = makeEntry({ level, cat, msg, ...extra });
  chain = chain.then(async () => {
    const { [LOGS_KEY]: list } = await chrome.storage.local.get(LOGS_KEY);
    await chrome.storage.local.set({ [LOGS_KEY]: pushLog(list, entry) });
  }).catch(() => {});
  return chain;
}

export async function getLogs() {
  return (await chrome.storage.local.get(LOGS_KEY))[LOGS_KEY] || [];
}

export async function clearLogs() {
  await chain;
  await chrome.storage.local.remove(LOGS_KEY);
}
