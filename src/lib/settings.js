// Réglages et état de l'extension, dans chrome.storage.local.
// Les valeurs par défaut sont volontairement prudentes : Facebook limite
// (voire restreint) les comptes qui publient trop souvent ou à intervalles réguliers.

import { DEFAULT_SITE_URL, isValidGroupId, sanitizeSiteUrl } from './security.js';
import { sanitizeTarget } from './platforms.js';
import { sanitizeCustom, sanitizePlan } from './custom.js';
import { sanitizeNetworks } from './scheduler.js';

export const LIMITS = {
  postsPerDayMax: 20, // plafond dur, quel que soit le réglage
  minGapMinutesMin: 10, // écart minimum dur entre deux publications
  historyMax: 500,
};

/** Langues des cartes, les mêmes que sur hadithshare.com (nom affiché dans la langue elle-même). */
export const POST_LOCALES = {
  ar: 'العربية', fr: 'Français', en: 'English', ur: 'اردو', id: 'Bahasa Indonesia', tr: 'Türkçe', es: 'Español',
  bn: 'বাংলা', ru: 'Русский', zh: '中文', fa: 'فارسی', hi: 'हिन्दी', pt: 'Português', de: 'Deutsch',
};

// Guillemets de la traduction selon la langue.
const QUOTES = { fr: ['« ', ' »'], es: ['«', '»'], ru: ['«', '»'], fa: ['«', '»'], de: ['„', '“'], zh: ['“', '”'] };

// Modèle par défaut : inclut systématiquement le degré d'authenticité ({degre}).
const TEMPLATE = '{intro}\n\n{texte}\n\n{explication}\n\n📚 {source}\n{degre}';
export const DEFAULT_TEMPLATE = Object.fromEntries(Object.keys(POST_LOCALES).map((l) => [l, TEMPLATE]));

// Anciens modèles par défaut : migrés automatiquement s'ils n'ont pas été personnalisés.
const OLD_TEMPLATES = new Set([
  '{intro}\n\n{texte}\n\n{explication}\n\n📚 {source}',
  ...Object.keys(POST_LOCALES).map((l) => {
    if (l === 'ar') return '{texte}\n\n{explication}\n\n📚 {source}';
    const [o, c] = QUOTES[l] || ['“', '”'];
    return `{texte}\n\n${o}{traduction}${c}\n\n{explication}\n\n📚 {source}`;
  }),
]);

/** Langue des publications par défaut : celle du navigateur si le site la propose, sinon le français. */
function defaultLocale() {
  const ui = (globalThis.chrome?.i18n?.getUILanguage?.() || 'fr').slice(0, 2).toLowerCase();
  return ui in POST_LOCALES ? ui : 'fr';
}

export const DEFAULT_SETTINGS = {
  enabled: false, // rien ne part tant que l'utilisateur n'a pas cliqué « Démarrer »
  siteUrl: DEFAULT_SITE_URL,
  locale: defaultLocale(),
  categories: [], // vide = toutes les catégories
  groups: [], // [{ id, name, url, enabled }]
  targets: [], // autres réseaux : [{ platform, id, key, name, enabled, pageId? }] (voir platforms.js)
  schedule: {
    days: [0, 1, 2, 3, 4, 5, 6], // 0 = dimanche
    start: '00:00',
    end: '22:00',
    postsPerDay: 3, // groupes Facebook, par défaut (voir networks)
    perGroupPerDay: 1,
    networks: {}, // par réseau : { fbgroup: { perDay, perTarget }, x: {…} } ; absent = valeurs par défaut
    minGapMinutes: 60,
    jitterPct: 30,
  },
  mode: 'image', // image | link | text
  translateImage: false, // ancien réglage, plus utilisé : la traduction est toujours sur la carte hors arabe
  cardStyle: { font: 'amiri', size: 100, color: '', bg: 'cream', hide: [] }, // mêmes réglages que « Personnaliser » sur le site
  template: DEFAULT_TEMPLATE[defaultLocale()],
  hashtags: '',
  avoidRepeatDays: 30, // ne pas reposter la même carte dans le même groupe avant N jours
  safety: {
    maxConsecutiveErrors: 3,
    dryRun: false, // remplit la publication sans cliquer sur « Publier »
    foreground: false, // ouvre l'onglet du groupe au premier plan
    ownWindow: true, // publie dans une fenêtre à part, laissée derrière celle de l'utilisateur
  },
};

export const DEFAULT_STATE = {
  history: [], // [{ ts, groupId, groupName, cardId, cardSlug, ok, dryRun, error }]
  nextAt: null, // ancien planning général (plus utilisé)
  netNext: {}, // prochain créneau de chaque réseau
  cardRounds: {}, // { [cible]: [ids des cartes] } : cartes déjà publiées dans le tour en cours
  consecutiveErrors: 0,
  pausedReason: null,
  pausedUntil: null, // limite Facebook : reprise automatique à cette heure
  pausedPlatforms: {}, // { x: { reason, until|null } } : un réseau en pause, les autres continuent
  running: null, // { since, groupId } pendant une publication
  planNext: {}, // { [cible]: horodatage } : prochain créneau des cibles à planning propre
};

function merge(defaults, value) {
  if (Array.isArray(defaults) || typeof defaults !== 'object' || defaults === null) {
    return value === undefined ? defaults : value;
  }
  const out = { ...defaults };
  for (const key of Object.keys(value || {})) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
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
  sc.networks = sanitizeNetworks(sc.networks, sc);
  // postsPerDay / perGroupPerDay restent ceux des groupes Facebook (anciens réglages, site).
  if (sc.networks.fbgroup) Object.assign(sc, { postsPerDay: sc.networks.fbgroup.perDay, perGroupPerDay: sc.networks.fbgroup.perTarget });
  s.safety.maxConsecutiveErrors = Math.max(1, Math.round(+s.safety.maxConsecutiveErrors || 3));
  // Restreint strictement siteUrl à https://hadithshare.com ou https://www.hadithshare.com
  // afin d'empêcher tout envoi du jeton Bearer vers un domaine arbitraire.
  s.siteUrl = sanitizeSiteUrl(s.siteUrl, DEFAULT_SETTINGS.siteUrl);
  if (!(s.locale in POST_LOCALES)) s.locale = DEFAULT_SETTINGS.locale;
  s.translateImage = !!s.translateImage;
  if (Array.isArray(s.groups)) {
    s.groups = s.groups
      .filter((g) => g && isValidGroupId(String(g.id || '')))
      .map((g) => {
        const out = {
          id: String(g.id),
          name: String(g.name || g.id).slice(0, 120),
          url: `https://www.facebook.com/groups/${String(g.id)}/`,
          enabled: true, // tout groupe de la liste publie ; on le retire pour l'arrêter
        };
        const custom = sanitizeCustom(g.custom); // texte et carte propres à ce groupe
        if (custom) out.custom = custom;
        const plan = sanitizePlan(g.plan); // planning propre à ce groupe
        if (plan) out.plan = plan;
        return out;
      });
  }
  if (Array.isArray(s.targets)) {
    const seen = new Set();
    s.targets = s.targets.map(sanitizeTarget).filter((t) => t && !seen.has(t.key) && seen.add(t.key)).slice(0, 200);
  } else {
    s.targets = [];
  }
  if (OLD_TEMPLATES.has(s.template)) s.template = TEMPLATE;
  return s;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return clampSettings(merge(structuredClone(DEFAULT_SETTINGS), settings));
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings: clampSettings(settings) });
}

// La version 1.3.5 tronquait les noms à 64 unités UTF-16. Conserver les quotas,
// le tour de cartes et le planning lors de la mise à jour.
export function migrateTargetKeys(state, targets) {
  let changed = false;
  for (const { platform, id, key } of targets) {
    const old = `${platform}:${id}`.slice(0, 64);
    if (old === key) continue;
    for (const h of state.history) {
      if (h.groupId === old) { h.groupId = key; changed = true; }
    }
    for (const map of [state.planNext, state.cardRounds]) {
      if (!Object.hasOwn(map, old)) continue;
      map[key] ??= map[old];
      delete map[old];
      changed = true;
    }
  }
  return changed;
}

export async function getState() {
  const { state } = await chrome.storage.local.get('state');
  return merge(structuredClone(DEFAULT_STATE), state);
}

export async function saveState(state) {
  state.history = state.history.slice(-LIMITS.historyMax);
  await chrome.storage.local.set({ state });
}

// Compte Facebook attendu pour publier : celui qui était connecté lors de l'import des
// groupes (ou, à défaut, lors de la première publication). Clé à part, pour que les
// réglages enregistrés par la page d'options ne l'écrasent pas.
export function sanitizeFbAccount(a) {
  const id = String(a?.id || '');
  if (!/^\d{4,20}$/.test(id)) return null;
  return { id, name: String(a?.name || '').slice(0, 80), since: Number(a?.since) || Date.now() };
}

export async function getFbAccount() {
  return sanitizeFbAccount((await chrome.storage.local.get('fbAccount')).fbAccount);
}

export async function saveFbAccount(account) {
  const clean = sanitizeFbAccount(account);
  if (clean) await chrome.storage.local.set({ fbAccount: clean });
  else await chrome.storage.local.remove('fbAccount');
  return clean;
}

/** Nom lisible d'un compte Facebook : « Nom (id) », ou l'id seul. */
export const fbAccountLabel = (a) => (a ? (a.name ? `${a.name} (${a.id})` : a.id) : '');

// Compte attendu sur chacun des autres réseaux (X, Bluesky, WhatsApp…) : celui détecté à l'ajout
// du réseau (ou, à défaut, lors de la première publication). Même principe que pour Facebook :
// si un autre compte est connecté au moment de publier, rien n'est publié sur ce réseau.
export function sanitizePlatformAccount(a) {
  const id = String(a?.id || '').trim().slice(0, 120);
  if (!id || /[<>]/.test(id)) return null;
  return { id, name: String(a?.name || '').replace(/[<>]/g, '').trim().slice(0, 80), since: Number(a?.since) || Date.now() };
}

export async function getPlatformAccounts() {
  const raw = (await chrome.storage.local.get('platformAccounts')).platformAccounts || {};
  const out = {};
  for (const [p, a] of Object.entries(raw)) {
    const clean = sanitizePlatformAccount(a);
    if (clean && /^[a-z]{1,20}$/.test(p)) out[p] = clean;
  }
  return out;
}

export async function savePlatformAccount(platform, account) {
  const all = await getPlatformAccounts();
  const clean = sanitizePlatformAccount(account);
  if (clean) all[platform] = clean;
  else delete all[platform];
  await chrome.storage.local.set({ platformAccounts: all });
  return clean;
}

/** Nom lisible d'un compte : « Nom (identifiant) », ou l'identifiant seul. */
export const accountLabel = (a) => (a ? (a.name && a.name !== a.id ? `${a.name} (${a.id})` : a.id) : '');
