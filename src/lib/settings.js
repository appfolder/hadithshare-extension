// Réglages et état de l'extension, dans chrome.storage.local.
// Les valeurs par défaut sont volontairement prudentes : Facebook limite
// (voire restreint) les comptes qui publient trop souvent ou à intervalles réguliers.

export const LIMITS = {
  postsPerDayMax: 20, // plafond dur, quel que soit le réglage
  minGapMinutesMin: 10, // écart minimum dur entre deux publications
  historyMax: 500,
};

export const DEFAULT_TEMPLATE = {
  ar: '{intro}\n{texte}\n\n📚 {source}\n🔗 {lien}',
  fr: '{intro}\n{texte}\n\n« {traduction} »\n\n📚 {source}\n🔗 {lien}',
  en: '{intro}\n{texte}\n\n“{traduction}”\n\n📚 {source}\n🔗 {lien}',
};

export const DEFAULT_SETTINGS = {
  enabled: false, // rien ne part tant que l'utilisateur n'a pas cliqué « Démarrer »
  siteUrl: 'http://hadithpost.local', // passer à https://hadithpost.com à la mise en ligne
  serverSync: false, // piloter la config depuis le panneau admin du site (le serveur devient le « cerveau »)
  serverToken: '', // jeton affiché dans le panneau admin (SHARING_API_TOKEN)
  locale: 'fr',
  categories: [], // vide = toutes les catégories
  groups: [], // [{ id, name, url, enabled }]
  schedule: {
    days: [0, 1, 2, 3, 4, 5, 6], // 0 = dimanche
    start: '09:00',
    end: '22:00',
    postsPerDay: 3,
    perGroupPerDay: 1,
    minGapMinutes: 60,
    jitterPct: 30,
  },
  mode: 'image', // image | link | text
  cardStyle: { font: 'amiri', size: 100, color: '', bg: 'cream', hide: [] }, // mêmes réglages que « Personnaliser » sur le site
  template: DEFAULT_TEMPLATE.fr,
  hashtags: '',
  avoidRepeatDays: 30, // ne pas reposter la même carte dans le même groupe avant N jours
  safety: {
    maxConsecutiveErrors: 3,
    dryRun: false, // remplit la publication sans cliquer sur « Publier »
    foreground: false, // ouvre l'onglet du groupe au premier plan
  },
};

export const DEFAULT_STATE = {
  history: [], // [{ ts, groupId, groupName, cardId, cardSlug, ok, dryRun, error }]
  nextAt: null,
  consecutiveErrors: 0,
  pausedReason: null,
  running: null, // { since, groupId } pendant une publication
};

function merge(defaults, value) {
  if (Array.isArray(defaults) || typeof defaults !== 'object' || defaults === null) {
    return value === undefined ? defaults : value;
  }
  const out = { ...defaults };
  for (const key of Object.keys(value || {})) {
    out[key] = key in defaults ? merge(defaults[key], value[key]) : value[key];
  }
  return out;
}

export function clampSettings(s) {
  const sc = s.schedule;
  sc.postsPerDay = Math.min(LIMITS.postsPerDayMax, Math.max(1, Math.round(+sc.postsPerDay || 1)));
  sc.perGroupPerDay = Math.max(1, Math.round(+sc.perGroupPerDay || 1));
  sc.minGapMinutes = Math.max(LIMITS.minGapMinutesMin, Math.round(+sc.minGapMinutes || LIMITS.minGapMinutesMin));
  sc.jitterPct = Math.min(80, Math.max(0, Math.round(+sc.jitterPct || 0)));
  s.safety.maxConsecutiveErrors = Math.max(1, Math.round(+s.safety.maxConsecutiveErrors || 3));
  s.siteUrl = String(s.siteUrl || DEFAULT_SETTINGS.siteUrl).replace(/\/+$/, '');
  return s;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return clampSettings(merge(structuredClone(DEFAULT_SETTINGS), settings));
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings: clampSettings(settings) });
}

export async function getState() {
  const { state } = await chrome.storage.local.get('state');
  return merge(structuredClone(DEFAULT_STATE), state);
}

export async function saveState(state) {
  state.history = state.history.slice(-LIMITS.historyMax);
  await chrome.storage.local.set({ state });
}
