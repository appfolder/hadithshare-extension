// Logique de planification, sans API Chrome (testable avec Node : npm test).

import { POST_LOCALES } from './settings.js';
import { PLATFORMS, fitText } from './platforms.js';

const DAY = 24 * 3600 * 1000;

/** Mention obligatoire ajoutée lorsqu'une traduction ou explication provient d'une IA non relue. */
export const AI_UNREVIEWED_NOTICE = {
  fr: 'Traduction automatique (IA), non relue',
  en: 'Automatic translation (AI), unreviewed',
  ar: 'ترجمة آلية (ذكاء اصطناعي)، غير مراجعة',
  ur: 'خودکار ترجمہ (AI)، غیر نظر ثانی شدہ',
  id: 'Terjemahan otomatis (AI), belum ditinjau',
  tr: 'Otomatik çeviri (YZ), gözden geçirilmemiş',
  es: 'Traducción automática (IA), sin revisar',
  bn: 'স্বয়ংক্রিয় অনুবাদ (AI), পর্যালোচিত নয়',
  ru: 'Автоматический перевод (ИИ), не проверен',
  zh: '自动翻译（AI），未经审校',
  fa: 'ترجمه خودکار (هوش مصنوعی)، بازبینی‌نشده',
  hi: 'स्वचालित अनुवाद (AI), असमीक्षित',
  pt: 'Tradução automática (IA), não revisada',
  de: 'Automatische Übersetzung (KI), ungeprüft',
};

export function parseHM(hm) {
  const [h, m] = String(hm || '0:0').split(':').map((n) => parseInt(n, 10) || 0);
  return h * 60 + m;
}

function atMinutes(date, minutes) {
  const d = new Date(date);
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return d;
}

function addCalendarDays(date, offset) {
  const d = new Date(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);
}

export function dayKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Bornes de la plage horaire couvrant ou suivant `now` (fin exclue).
 * Pour une plage passant minuit (ex. 22:00 → 02:00), entre 00:00 et 02:00
 * la plage active est celle démarrée la veille (veille 22:00 → aujourd'hui 02:00).
 */
export function windowOf(now, schedule) {
  const d = new Date(now);
  const startMin = parseHM(schedule.start);
  const endMin = parseHM(schedule.end);
  const todayStart = atMinutes(d, startMin);
  const todayEnd = atMinutes(d, endMin);

  if (endMin > startMin) {
    return { start: todayStart, end: todayEnd };
  }
  // Plage passant minuit (ou 24h si endMin === startMin)
  if (d < todayEnd) {
    const yesterday = addCalendarDays(d, -1);
    return { start: atMinutes(yesterday, startMin), end: todayEnd };
  }
  const tomorrow = addCalendarDays(d, 1);
  return { start: todayStart, end: atMinutes(tomorrow, endMin) };
}

export function isActiveNow(now, schedule) {
  const d = new Date(now);
  const { start, end } = windowOf(now, schedule);
  if (!schedule.days.includes(start.getDay())) return false;
  return d >= start && d < end;
}

/** Publications réelles réussies (hors essais à blanc) du jour, toutes ou pour un groupe. */
export function postsToday(history, now, groupId = null) {
  const key = dayKey(now);
  return history.filter(
    (h) => h.ok && !h.dryRun && dayKey(h.ts) === key && (groupId === null || h.groupId === groupId),
  ).length;
}

/**
 * Erreurs propres à un groupe (publication refusée, zone de publication absente,
 * bouton désactivé…) : on passe au groupe suivant au lieu de mettre tout en pause.
 * Les autres (session Facebook, site injoignable, rendu de l'image) concernent tous les groupes.
 */
export const GROUP_ERROR_STEPS = ['tab', 'composer', 'dialog', 'image', 'publish', 'confirm', 'script', 'board', 'chat', 'page'];
// 'text' (texte non saisi) n'est pas propre au groupe : il compte pour la pause automatique.
export const isGroupError = (entry) => !entry.ok && GROUP_ERROR_STEPS.includes(entry.step);

/** Les échecs successifs sont propres au réseau. Un succès ailleurs ne les efface pas. */
export function recordPlatformResult(state, entry, limit) {
  const counts = state.platformErrors ??= {};
  const key = entry.platform;
  if (entry.ok) {
    delete counts[key];
    return 0;
  }
  // Pinterest : chaque échec après l'envoi de l'image laisse un brouillon (50 au plus). Passer au
  // tableau suivant sans jamais s'arrêter remplirait la liste : ces échecs comptent aussi.
  if (isGroupError(entry) && key !== 'pinterest') return 0;
  if (['session', 'permission', 'ratelimit', 'account', 'drafts'].includes(entry.step)) {
    delete counts[key];
    return 1;
  }
  counts[key] = (counts[key] || 0) + 1;
  return counts[key] >= limit ? counts[key] : 0;
}

/** Un groupe dont la dernière tentative a échoué est mis de côté pendant ce délai. */
export const GROUP_COOLDOWN_MS = DAY;

function lastRealGroupAttempt(history, groupId) {
  return history.filter((h) => h.groupId === groupId && !h.dryRun).sort((a, b) => b.ts - a.ts)[0] || null;
}

/** Groupe en pause après un échec : dernière tentative ratée il y a moins de GROUP_COOLDOWN_MS. */
export function groupCoolingDown(history, groupId, now, cooldown = GROUP_COOLDOWN_MS) {
  const last = lastRealGroupAttempt(history, groupId);
  return !!last && isGroupError(last) && now - last.ts < cooldown;
}

/**
 * Horodatage auquel au moins un groupe activé (avec quota journalier restant) sortira de cooldown.
 * Retourne `now` si un groupe est déjà disponible, ou `null` si aucun groupe n'a de quota restant.
 */
export function nextGroupAvailableAt(groups, history, now, perGroupPerDay, cooldown = GROUP_COOLDOWN_MS, platformOpts = null) {
  let earliest = null;
  for (const g of groups) {
    if (!g.enabled) continue;
    if (platformOpts && !platformAvailable(g.platform || 'fbgroup', history, now, platformOpts)) continue;
    if (postsToday(history, now, g.id) >= perGroupPerDay) continue;
    const last = lastRealGroupAttempt(history, g.id);
    if (!last || !isGroupError(last) || now - last.ts >= cooldown) return now;
    const end = last.ts + cooldown;
    if (earliest === null || end < earliest) earliest = end;
  }
  return earliest;
}

/**
 * Groupe activé qui n'a pas atteint son quota du jour, le moins récemment servi.
 * Les groupes qui viennent d'échouer sont sautés pendant 24 h.
 */
export function pickGroup(groups, history, now, perGroupPerDay, { pausedPlatforms = {}, platformMax = {} } = {}) {
  const lastTs = (id) => Math.max(0, ...history.filter((h) => h.groupId === id && !h.dryRun).map((h) => h.ts));
  // perGroupPerDay : un nombre, ou une fonction (cible) => nombre quand il dépend du réseau.
  const cap = typeof perGroupPerDay === 'function' ? perGroupPerDay : () => perGroupPerDay;
  const candidates = groups
    .filter((g) => g.enabled && postsToday(history, now, g.id) < cap(g) && !groupCoolingDown(history, g.id, now))
    .filter((g) => platformAvailable(g.platform || 'fbgroup', history, now, { pausedPlatforms, platformMax }))
    .sort((a, b) => lastTs(a.id) - lastTs(b.id));
  return candidates[0] || null;
}

/** Plateforme d'une entrée d'historique (les anciennes entrées sont des groupes Facebook). */
export const platformOf = (h) => h.platform || 'fbgroup';

/** Publications réelles réussies du jour sur un réseau (toutes cibles). */
export function platformPostsToday(history, now, platform) {
  const key = dayKey(now);
  return history.filter((h) => h.ok && !h.dryRun && dayKey(h.ts) === key && platformOf(h) === platform).length;
}

/** Dernière tentative réelle (réussie ou non, hors essais) sur un réseau, toutes cibles. */
export function lastPlatformAttempt(history, platform) {
  let ts = 0;
  for (const h of history) if (!h.dryRun && platformOf(h) === platform && h.ts > ts) ts = h.ts;
  return ts;
}

/**
 * Réseau utilisable maintenant : pas en pause (session à reconnecter, limite du réseau),
 * sous son plafond journalier et, si `minGap` est donné, sans publication sur ce réseau depuis
 * moins de `minGap` ms. Deux cibles d'un même réseau (deux tableaux Pinterest, une cible à
 * planning propre et une autre…) ne publient ainsi jamais coup sur coup.
 */
export function platformAvailable(platform, history, now, { pausedPlatforms = {}, platformMax = {}, minGap = 0 } = {}) {
  const p = pausedPlatforms[platform];
  if (p && (!p.until || now < p.until)) return false;
  if (minGap > 0 && now - lastPlatformAttempt(history, platform) < minGap) return false;
  const max = platformMax[platform];
  return !max || platformPostsToday(history, now, platform) < max;
}

/**
 * Carte au hasard dans les catégories choisies, en faisant le tour : une carte déjà publiée sur
 * cette cible pendant le tour en cours (`used`) ne revient qu'une fois toutes les autres passées.
 * Au début d'un nouveau tour, on évite encore les cartes postées ici depuis moins de
 * avoidRepeatDays jours et la toute dernière, s'il en reste d'autres. Sans `used`, le tour est
 * déduit de l'historique (publications réelles, hors essais).
 */
export function pickCard(cards, { categories = [], history = [], groupId, now, avoidRepeatDays = 30, needImage = false, used = null, random = Math.random }) {
  const wanted = new Set(categories.map(Number));
  let pool = cards.filter((c) => !wanted.size || c.category_ids.some((id) => wanted.has(id)));
  if (needImage) pool = pool.filter((c) => c.image_url);
  if (!pool.length) return null;

  const mine = history.filter((h) => h.ok && !h.dryRun && h.groupId === groupId);
  const done = new Set(used || mine.map((h) => h.cardId));
  let fresh = pool.filter((c) => !done.has(c.id));
  if (!fresh.length) {
    // Tour terminé : nouveau tour.
    const since = now - avoidRepeatDays * DAY;
    const recent = new Set(mine.filter((h) => h.ts >= since).map((h) => h.cardId));
    const last = [...mine].sort((a, b) => b.ts - a.ts)[0]?.cardId;
    fresh = pool.filter((c) => !recent.has(c.id));
    if (!fresh.length) fresh = pool.filter((c) => c.id !== last);
    if (!fresh.length) fresh = pool;
  }
  return fresh[Math.floor(random() * fresh.length)];
}

/** Tour de cartes d'une cible après une publication : la carte ajoutée, ou un nouveau tour. */
export function nextRound(used, cardId, max = 5000) {
  const list = Array.isArray(used) ? used : [];
  if (list.includes(cardId)) return [cardId];
  return [...list, cardId].slice(-max);
}

function jitter(ms, pct, random) {
  const f = 1 + ((random() * 2 - 1) * pct) / 100;
  return Math.round(ms * f);
}

/**
 * Prochain créneau après une publication (ou au démarrage) : on répartit les
 * publications restantes sur ce qui reste de la plage, jamais sous l'écart minimum,
 * avec un décalage aléatoire pour ne pas publier à heures fixes.
 */
export function computeNextAt(now, schedule, doneToday, random = Math.random) {
  const minGap = schedule.minGapMinutes * 60000;
  const remaining = schedule.postsPerDay - doneToday;
  const { start, end } = windowOf(now, schedule);

  if (remaining > 0 && schedule.days.includes(start.getDay()) && now < end.getTime()) {
    const from = Math.max(now, start.getTime());
    const slot = Math.max(minGap, (end.getTime() - from) / remaining);
    const delay = now < start.getTime() ? random() * Math.min(slot, 30 * 60000) : jitter(slot, schedule.jitterPct, random);
    const at = from + Math.max(minGap * (now < start.getTime() ? 0 : 1), delay);
    if (at < end.getTime()) return at;
  }
  // Sinon : prochaine plage active commençant strictement après `now` (+ 0 à 30 min).
  const startMin = parseHM(schedule.start);
  const nowDayKey = dayKey(now);
  for (let i = 0; i <= 7; i++) {
    const d = addCalendarDays(now, i);
    const dayStart = atMinutes(d, startMin);
    if (dayStart.getTime() <= now) continue;
    if (!schedule.days.includes(d.getDay())) continue;
    if (remaining <= 0 && dayKey(dayStart) === nowDayKey) continue;
    return dayStart.getTime() + Math.round(random() * 30 * 60000);
  }
  return null;
}

/** Texte de la publication à partir du modèle. Les lignes dont la variable est vide disparaissent. */
export function renderTemplate(template, card, { hashtags = '', includeLink = true, locale = 'fr', aiNotice = null, original = true } = {}) {
  // Sans le texte original (langue autre que l'arabe) : tout dans la langue de la cible. {texte} devient la traduction ; intro, référence et degré viennent de card.local
  // (rien plutôt que de l'arabe s'ils manquent).
  const noAr = !original && locale !== 'ar' && !!card.translation;
  const loc = card.local || {};
  const vars = {
    intro: noAr ? loc.intro || '' : card.intro || '',
    texte: noAr ? card.translation : card.text || '',
    traduction: noAr ? '' : card.translation || '',
    source: noAr ? loc.attribution || '' : card.attribution || '',
    degre: noAr ? loc.grade || '' : card.grade || '',
    explication: card.explanation || '',
    lien: includeLink ? card.url || '' : '',
  };
  const lines = template.split('\n').filter((line) => {
    const used = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    return !used.length || used.some((k) => vars[k]);
  });
  let text = lines.join('\n').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (card.ai_unreviewed === true) {
    const notice = aiNotice || AI_UNREVIEWED_NOTICE[locale] || AI_UNREVIEWED_NOTICE.fr;
    if (notice && !text.includes(notice)) {
      text = text ? `${text}\n\n${notice}` : notice;
    }
  }
  if (hashtags.trim()) text += '\n\n' + hashtags.trim();
  return text;
}

// Pinterest peut limiter la saisie plus tôt que prévu. Préparer une deuxième
// description complète plutôt que d'accepter un texte coupé par l'éditeur.
export function pinterestDescription(template, card, opts) {
  const max = PLATFORMS.pinterest.textMax;
  const full = renderTemplate(template, card, opts);
  const without = card.explanation && template.includes('{explication}')
    ? renderTemplate(template, { ...card, explanation: '' }, opts) : full;
  const tail = '📚 {source}\n{degre}';
  const compact = renderTemplate(`{texte}\n\n${tail}`, card, opts);
  const alternatives = [without, compact].filter((s) => s.trim() && s.length <= max);
  const text = full.length <= max ? full : alternatives[0] || fitText('pinterest', compact, {
    keepTail: renderTemplate(tail, card, opts),
  });
  return { text, shortText: alternatives.find((s) => s.length < text.length) };
}

// ---------- Personnalisation des cartes (mêmes paramètres GET que le site) ----------

// Mêmes clés que le site (CardImageOptions::FONTS) ; liste à garder identique dans ui/options.html.
export const STYLE_FONTS = ['amiri', 'amiri-regular', 'kufi', 'modern', 'scheherazade', 'naskh', 'lateef', 'ruqaa', 'tajawal', 'vazirmatn', 'mada', 'marhey'];
export const STYLE_BGS = ['cream', 'white', 'sand', 'night', 'green'];
export const STYLE_HIDE = ['title', 'intro', 'ref', 'grade', 'quotes', 'pattern', 'frame', 'arabic']; // arabic : seulement avec la traduction sur l'image
export const DEFAULT_STYLE = { font: 'amiri', size: 100, color: '', bg: 'cream', hide: [] };

/** « ?font=kufi&size=120…&lang=fr », ou « » si tout est par défaut (et sans traduction sur image). */
export function styleQuery(style = {}, { translate = false, locale = null } = {}) {
  const s = { ...DEFAULT_STYLE, ...style };
  const q = new URLSearchParams();
  if (s.font !== 'amiri' && STYLE_FONTS.includes(s.font)) q.set('font', s.font);
  const size = Math.min(130, Math.max(75, Math.round(+s.size || 100)));
  if (size !== 100) q.set('size', size);
  const color = String(s.color || '').replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(color)) q.set('color', color);
  if (s.bg !== 'cream' && STYLE_BGS.includes(s.bg)) q.set('bg', s.bg);
  const hide = (s.hide || []).filter((h) => STYLE_HIDE.includes(h));
  if (hide.length) q.set('hide', hide.join(','));
  // Langue autre que l'arabe : traduction, titre et degré dans cette langue sur la carte
  // (le texte original se retire avec hide=arabic). « translate » n'est plus utilisé.
  if (locale && locale !== 'ar' && locale in POST_LOCALES) { q.set('lang', locale); q.set('labels', locale); }
  const str = q.toString().replace(/%2C/g, ',');
  return str ? '?' + str : '';
}

// ---------- Planning propre à une cible ----------
// Une cible peut avoir son planning (jours, plage horaire, publications par jour), réglé sur le
// site. Elle ne passe alors plus par le planning général, et ses publications ne comptent pas
// dans le total par jour de celui-ci. L'écart minimum et la variation aléatoire restent communs.

/** Historique du planning général : sans les publications des cibles à planning propre. */
export function generalHistory(history, entries) {
  const own = new Set(entries.filter((g) => g.plan).map((g) => g.id));
  return own.size ? history.filter((h) => !own.has(h.groupId)) : history;
}

export function planSchedule(plan, schedule) {
  return { days: plan.days, start: plan.start, end: plan.end, postsPerDay: plan.perDay, minGapMinutes: schedule.minGapMinutes, jitterPct: schedule.jitterPct };
}

/**
 * Créneaux des cibles à planning propre ({ [id]: horodatage }) mis à jour, et la cible dont le
 * créneau est arrivé (une seule à la fois). Un créneau arrivé alors que la cible ne peut pas
 * publier (hors plage, quota atteint, échec récent, réseau en pause) est replanifié.
 */
export function planTick(entries, history, now, planNext = {}, schedule, opts = {}, random = Math.random) {
  const next = {};
  let due = null;
  for (const g of entries) {
    if (!g.enabled || !g.plan) continue;
    const sch = planSchedule(g.plan, schedule);
    const done = postsToday(history, now, g.id);
    let at = planNext[g.id] || null;
    const ready = !!at && now >= at;
    const canPost = isActiveNow(now, sch) && done < g.plan.perDay && !groupCoolingDown(history, g.id, now)
      && platformAvailable(g.platform || 'fbgroup', history, now, opts);
    if (!at || (ready && !canPost)) at = computeNextAt(now, sch, done, random);
    else if (ready && !due) due = g;
    next[g.id] = at;
  }
  return { due, planNext: next };
}

// ---------- Planning par réseau ----------
// Les jours, la plage horaire, l'écart minimum et la variation aléatoire sont communs. Chaque
// réseau a ses publications par jour et par cible : il a son propre créneau, et l'écart minimum
// s'applique entre deux publications d'un même réseau. Les cibles à planning propre n'en font
// pas partie.

// Plafond par défaut d'un réseau ; un réseau qui déclare son propre plafond (dailyMax) l'utilise.
export const NET_PER_DAY_MAX = 20;
const netMax = (platform) => PLATFORMS[platform]?.dailyMax || NET_PER_DAY_MAX;

/** Réglage d'un réseau : { perDay, perTarget }, ou les valeurs par défaut. */
export function netPlan(schedule, platform) {
  const max = netMax(platform);
  const fb = platform === 'fbgroup';
  const def = fb
    ? { perDay: schedule.postsPerDay || 3, perTarget: schedule.perGroupPerDay || 1 }
    : { perDay: Math.min(3, max), perTarget: max };
  const v = schedule.networks?.[platform] || {};
  const perDay = Math.min(max, Math.max(1, Math.round(+v.perDay || def.perDay)));
  const perTarget = Math.min(perDay, Math.max(1, Math.round(+v.perTarget || def.perTarget)));
  return { perDay, perTarget, max };
}

/** Réglages par réseau nettoyés (réseaux connus seulement). */
export function sanitizeNetworks(networks, schedule) {
  const out = {};
  for (const p of ['fbgroup', ...Object.keys(PLATFORMS)]) {
    if (!networks || typeof networks[p] !== 'object' || !networks[p]) continue;
    const { perDay, perTarget } = netPlan({ ...schedule, networks }, p);
    out[p] = { perDay, perTarget };
  }
  return out;
}

export function netSchedule(schedule, platform) {
  return { ...schedule, postsPerDay: netPlan(schedule, platform).perDay };
}

/** Publications du jour d'un réseau, hors cibles à planning propre. */
export function netPostsToday(history, now, entries, platform) {
  return postsToday(generalHistory(history, entries).filter((h) => platformOf(h) === platform), now);
}

/** Cibles d'un réseau qui suivent le planning par défaut. */
export const netEntries = (entries, platform) => entries.filter((g) => !g.plan && (g.platform || 'fbgroup') === platform);

/** Cible du réseau à publier maintenant (la moins récemment servie), ou null. */
export function pickNetTarget(entries, history, now, platform, schedule, opts = {}) {
  return pickGroup(netEntries(entries, platform), history, now, netPlan(schedule, platform).perTarget, opts);
}

/**
 * Créneaux des réseaux ({ [réseau]: horodatage }) mis à jour, et le réseau dont le créneau est
 * arrivé (un seul à la fois). Un créneau arrivé alors que le réseau ne peut pas publier (hors
 * plage, quota du jour atteint, aucune cible disponible, réseau en pause) est replanifié.
 */
export function netTick(entries, history, now, netNext = {}, schedule, opts = {}, random = Math.random) {
  const next = {};
  let due = null;
  const nets = [...new Set(entries.filter((g) => g.enabled && !g.plan).map((g) => g.platform || 'fbgroup'))];
  for (const p of nets) {
    const sch = netSchedule(schedule, p);
    const done = netPostsToday(history, now, entries, p);
    let at = netNext[p] || null;
    const ready = !!at && now >= at;
    const canPost = isActiveNow(now, sch) && done < sch.postsPerDay
      && !!pickNetTarget(entries, history, now, p, schedule, opts);
    if (!at || (ready && !canPost)) at = computeNextAt(now, sch, done, random);
    else if (ready && !due) due = p;
    next[p] = at;
  }
  return { due, netNext: next };
}

/** Publications qui tiennent dans une plage horaire en respectant l'écart minimum. */
export function windowCap(plan, minGapMinutes) {
  let w = parseHM(plan.end) - parseHM(plan.start);
  if (w <= 0) w += 24 * 60;
  return Math.max(1, Math.floor(w / Math.max(10, +minGapMinutes || 60)));
}

/**
 * Cartes réellement publiées par jour (même calcul que le site) : pour chaque réseau, son réglage
 * limité par le nombre de cibles × le nombre par cible, et par ce que la plage horaire permet
 * avec l'écart minimum ; plus les cibles à planning propre.
 */
export function plannedPerDay(entries, schedule) {
  const cap = windowCap(schedule, schedule.minGapMinutes);
  const count = {};
  for (const g of entries) if (g.enabled && !g.plan) { const p = g.platform || 'fbgroup'; count[p] = (count[p] || 0) + 1; }
  let total = 0;
  for (const [p, n] of Object.entries(count)) {
    const { perDay, perTarget } = netPlan(schedule, p);
    const multi = p === 'fbgroup' || PLATFORMS[p]?.multi;
    total += Math.min(perDay, multi ? perTarget * n : perDay, cap);
  }
  for (const g of entries) if (g.enabled && g.plan) total += Math.min(g.plan.perDay || 1, windowCap(g.plan, schedule.minGapMinutes));
  return total;
}

/** Prochaine publication prévue, réseaux et plannings propres confondus. */
export function nextPostAt(state) {
  const all = [state.nextAt, ...Object.values(state.netNext || {}), ...Object.values(state.planNext || {})].filter((v) => Number.isFinite(v) && v > 0);
  return all.length ? Math.min(...all) : null;
}
