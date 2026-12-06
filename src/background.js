// Service worker : planification et publication.
import { getSettings, saveSettings, getState, saveState } from './lib/settings.js';
import { isActiveNow, postsToday, pickGroup, pickCard, computeNextAt, renderTemplate, styleQuery } from './lib/scheduler.js';

const TICK = 'hadithpost-tick';
const LOCK_MS = 5 * 60000;

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  if (reason === 'install') chrome.runtime.openOptionsPage();
  updateBadge();
});
chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  updateBadge();
});
chrome.alarms.onAlarm.addListener((a) => a.name === TICK && tick());

// ---------- Flux de cartes ----------

let feedCache = null; // { key, at, data }

async function fetchFeed(settings, force = false) {
  const key = `${settings.siteUrl}|${settings.locale}`;
  if (!force && feedCache && feedCache.key === key && Date.now() - feedCache.at < 10 * 60000) return feedCache.data;
  const res = await fetch(`${settings.siteUrl}/api/extension/cards?locale=${encodeURIComponent(settings.locale)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Site HadithPost injoignable (HTTP ${res.status})`);
  const data = await res.json();
  feedCache = { key, at: Date.now(), data };
  return data;
}

async function toDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Image introuvable (HTTP ${res.status})`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${res.headers.get('content-type') || 'image/png'};base64,${btoa(bin)}`;
}

// Image de la carte : le PNG du serveur si le style est celui par défaut, sinon
// rendu de la carte personnalisée dans un onglet de la page de rendu du site.
async function renderCardImage(settings, slug, { active = false } = {}) {
  const url = `${settings.siteUrl}/render/card/${encodeURIComponent(slug)}${styleQuery(settings.cardStyle)}`;
  const { tab, result } = await runInTab(url, ['vendor/html-to-image.js', 'src/content/card-render.js'], '__hadithpostRenderCard', {}, { active });
  chrome.tabs.remove(tab.id).catch(() => {});
  if (!result?.ok) throw Object.assign(new Error(result?.error || 'Rendu de la carte impossible.'), { step: 'render' });
  return result.dataUrl;
}

async function cardImage(settings, card) {
  if (!styleQuery(settings.cardStyle) && card.image_url) return toDataUrl(card.image_url);
  try {
    return await renderCardImage(settings, card.slug);
  } catch (e) {
    if (card.image_url) return toDataUrl(card.image_url); // repli : design par défaut
    throw e;
  }
}

// ---------- Onglets ----------

function waitTabComplete(tabId, timeout = 45000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('La page Facebook ne se charge pas.')); }, timeout);
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') { cleanup(); resolve(); } };
    const cleanup = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && (cleanup(), resolve())).catch(() => {});
  });
}

async function runInTab(url, files, fnName, arg, { active = false } = {}) {
  const tab = await chrome.tabs.create({ url, active });
  try {
    await waitTabComplete(tab.id);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [].concat(files) });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (name, a) => globalThis[name](a),
      args: [fnName, arg],
    });
    return { tab, result };
  } catch (e) {
    return { tab, result: { ok: false, step: 'tab', error: e.message } };
  }
}

// ---------- Mode serveur (panneau admin du site) ----------

// Récupère la config depuis le panneau admin et l'applique localement. Le partage
// reste fait ici, dans la session Facebook de l'utilisateur ; le serveur ne fait
// que fournir le plan (groupes, planning, légende, style). Erreur réseau ignorée.
async function syncFromServer(settings) {
  if (!settings.serverSync || !settings.serverToken) return settings;
  try {
    const res = await fetch(`${settings.siteUrl}/api/sharing/config`, {
      headers: { 'X-HadithPost-Token': settings.serverToken },
      cache: 'no-store',
    });
    if (!res.ok) return settings;
    const c = await res.json();
    const next = {
      ...settings,
      enabled: !!c.enabled,
      locale: c.locale ?? settings.locale,
      categories: Array.isArray(c.categories) ? c.categories : settings.categories,
      groups: Array.isArray(c.groups) ? c.groups : settings.groups,
      mode: c.mode ?? settings.mode,
      template: c.template ?? settings.template,
      hashtags: c.hashtags ?? settings.hashtags,
      avoidRepeatDays: c.avoidRepeatDays ?? settings.avoidRepeatDays,
      cardStyle: c.cardStyle ?? settings.cardStyle,
      schedule: { ...settings.schedule, ...(c.schedule || {}) },
    };
    await saveSettings(next);
    return await getSettings();
  } catch {
    return settings; // hors ligne : on garde la dernière config connue
  }
}

// Explication du hadith pour la variable {explication} (mode serveur uniquement,
// l'API est protégée par le jeton). Vide en cas d'échec : la ligne disparaît.
async function fetchExplanation(settings, card) {
  if (!settings.serverToken) return '';
  try {
    const res = await fetch(`${settings.siteUrl}/api/sharing/card/${encodeURIComponent(card.slug)}?locale=${encodeURIComponent(settings.locale)}`, {
      headers: { 'X-HadithPost-Token': settings.serverToken },
      cache: 'no-store',
    });
    if (!res.ok) return '';
    return (await res.json()).explanation || '';
  } catch {
    return '';
  }
}

// Remonte une ligne de journal au panneau admin. Sans effet si le mode serveur est off.
async function reportToServer(settings, entry) {
  if (!settings.serverSync || !settings.serverToken) return;
  try {
    await fetch(`${settings.siteUrl}/api/sharing/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HadithPost-Token': settings.serverToken },
      body: JSON.stringify({ entries: [entry] }),
    });
  } catch {
    // Pas grave : le journal local reste la source de vérité.
  }
}

// ---------- Publication ----------

async function runPost({ manual = false, groupId = null } = {}) {
  const settings = await getSettings();
  const state = await getState();
  const now = Date.now();

  if (state.running && now - state.running.since < LOCK_MS) return { ok: false, error: 'Une publication est déjà en cours.' };

  const groups = groupId ? settings.groups.filter((g) => g.id === groupId) : settings.groups;
  const group = groupId ? groups[0] : pickGroup(groups, state.history, now, settings.schedule.perGroupPerDay);
  if (!group) return { ok: false, error: manual ? 'Aucun groupe disponible (activez-en un, ou quota du jour atteint).' : null };

  state.running = { since: now, groupId: group.id };
  await saveState(state);

  let entry = { ts: now, groupId: group.id, groupName: group.name, manual };
  try {
    const feed = await fetchFeed(settings);
    let mode = settings.mode;
    let card = pickCard(feed.cards, {
      categories: settings.categories, history: state.history, groupId: group.id, now,
      avoidRepeatDays: settings.avoidRepeatDays,
    });
    if (!card) throw Object.assign(new Error('Aucune carte dans les catégories choisies.'), { step: 'feed' });

    entry = { ...entry, cardId: card.id, cardSlug: card.slug, mode };
    if (settings.template.includes('{explication}')) {
      card = { ...card, explanation: await fetchExplanation(settings, card) };
    }
    const text = renderTemplate(settings.template, card, { hashtags: settings.hashtags, includeLink: mode !== 'text' });
    const imageDataUrl = mode === 'image' ? await cardImage(settings, card) : null;

    const { tab, result } = await runInTab(group.url, 'src/content/fb-poster.js', '__hadithpostPost',
      { text, imageDataUrl, imageName: `${card.slug}.png`, dryRun: settings.safety.dryRun },
      { active: settings.safety.foreground || settings.safety.dryRun });

    if (!settings.safety.dryRun && result?.ok) chrome.tabs.remove(tab.id).catch(() => {});
    if (!result?.ok && !settings.safety.dryRun) setTimeout(() => chrome.tabs.remove(tab.id).catch(() => {}), 60000);
    entry = { ...entry, ...(result || { ok: false, error: 'Pas de réponse du script.' }) };
  } catch (e) {
    entry = { ...entry, ok: false, step: e.step || 'extension', error: e.message };
  }

  const fresh = await getState();
  fresh.running = null;
  fresh.history.push(entry);
  if (entry.ok) {
    fresh.consecutiveErrors = 0;
  } else {
    fresh.consecutiveErrors += 1;
    const fatal = entry.step === 'session';
    if (fatal || fresh.consecutiveErrors >= settings.safety.maxConsecutiveErrors) {
      fresh.pausedReason = fatal
        ? 'Facebook demande une vérification du compte.'
        : `${fresh.consecutiveErrors} erreurs de suite : ${entry.error}`;
      notify('HadithPost mis en pause', fresh.pausedReason);
    }
  }
  fresh.nextAt = computeNextAt(Date.now(), settings.schedule, postsToday(fresh.history, Date.now()));
  await saveState(fresh);
  updateBadge();
  reportToServer(settings, entry); // remonte au panneau admin si le mode serveur est actif
  return entry;
}

async function tick() {
  let settings = await getSettings();
  settings = await syncFromServer(settings); // le panneau admin peut piloter la config
  const state = await getState();
  if (!settings.enabled || state.pausedReason) return updateBadge();

  const now = Date.now();
  if (!state.nextAt) {
    state.nextAt = computeNextAt(now, settings.schedule, postsToday(state.history, now));
    await saveState(state);
    return updateBadge();
  }
  if (now < state.nextAt) return;

  if (isActiveNow(now, settings.schedule) && postsToday(state.history, now) < settings.schedule.postsPerDay) {
    const r = await runPost();
    if (r && r.error === null) {
      // Aucun groupe disponible : on réessaiera au prochain créneau.
      const s = await getState();
      s.running = null;
      s.nextAt = computeNextAt(Date.now(), settings.schedule, settings.schedule.postsPerDay);
      await saveState(s);
    }
  } else {
    state.nextAt = computeNextAt(now, settings.schedule, postsToday(state.history, now));
    await saveState(state);
  }
}

// ---------- Divers ----------

function notify(title, message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title, message });
}

async function updateBadge() {
  const settings = await getSettings();
  const state = await getState();
  if (state.pausedReason) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
  } else if (!settings.enabled) {
    chrome.action.setBadgeText({ text: '' });
  } else {
    chrome.action.setBadgeText({ text: String(postsToday(state.history, Date.now())) });
    chrome.action.setBadgeBackgroundColor({ color: '#1f7a5a' });
  }
}

async function importGroups() {
  const { tab, result } = await runInTab('https://www.facebook.com/groups/joins/', 'src/content/fb-groups.js', '__hadithpostListGroups', {}, { active: true });
  chrome.tabs.remove(tab.id).catch(() => {});
  if (!Array.isArray(result)) throw new Error(result?.error || 'Lecture de la liste des groupes impossible. Êtes-vous connecté à Facebook ?');
  return result;
}

const handlers = {
  async feed({ force }) { return fetchFeed(await getSettings(), force); },
  async status() {
    let settings = await getSettings();
    settings = await syncFromServer(settings);
    const state = await getState();
    return { settings, state, today: postsToday(state.history, Date.now()) };
  },
  async start() {
    const settings = await getSettings();
    if (!settings.groups.some((g) => g.enabled)) throw new Error('Choisissez au moins un groupe dans les réglages.');
    settings.enabled = true;
    await saveSettings(settings);
    const state = await getState();
    state.pausedReason = null;
    state.consecutiveErrors = 0;
    state.nextAt = computeNextAt(Date.now(), settings.schedule, postsToday(state.history, Date.now()));
    await saveState(state);
    updateBadge();
    return true;
  },
  async pause() {
    const settings = await getSettings();
    settings.enabled = false;
    await saveSettings(settings);
    const state = await getState();
    state.nextAt = null;
    await saveState(state);
    updateBadge();
    return true;
  },
  async postNow({ groupId }) { return runPost({ manual: true, groupId }); },
  importGroups,
  async renderTest({ slug }) { return renderCardImage(await getSettings(), slug); },
  async clearHistory() {
    const state = await getState();
    state.history = [];
    await saveState(state);
    updateBadge();
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const fn = handlers[msg?.type];
  if (!fn) return false;
  Promise.resolve(fn(msg))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
