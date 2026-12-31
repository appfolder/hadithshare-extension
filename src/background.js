// Service worker : planification et publication.
import { migrateTargetKeys, getSettings, saveSettings, getState, saveState, getFbAccount, saveFbAccount, fbAccountLabel, getPlatformAccounts, savePlatformAccount, accountLabel } from './lib/settings.js';
import { t } from './lib/i18n.js';
import { log, getLogs, clearLogs, formatLogs } from './lib/logs.js';
import { withCustom } from './lib/custom.js';
import { renderCardLocally } from './lib/frame-render.js';
import { getCachedImage, putCachedImage } from './lib/image-cache.js';
import { getRemote, saveRemote, applyRemoteConfig, toRemoteConfig, deviceReport, getDeviceId } from './lib/remote.js';
import {
  getAccount, saveAccount, pendingPosts, toApiPost,
  hasDataSharingConsent, prepareLinkedAccount, mergeAccountProfile,
} from './lib/account.js';
import { checkForUpdate, markReady, getUpdate, STORE_URL } from './lib/update.js';
import {
  postsToday, pickGroup, pickCard, nextRound, computeNextAt,
  renderTemplate, pinterestDescription, styleQuery, isGroupError, recordPlatformResult,
  planSchedule, planTick, netTick, netSchedule, netPlan, netPostsToday, pickNetTarget,
  plannedPerDay, nextPostAt,
} from './lib/scheduler.js';
import {
  PLATFORMS, isPlatformUrl, POST_URL_HOSTS, fitText, shortTitle, parseTarget,
} from './lib/platforms.js';
import {
  ALLOWED_SITE_HOSTS, FB_URL_HOSTS, isAllowedSiteOrigin, isTrustedSiteSender,
  isValidImageDataUrl, safeHttpsUrl, sanitizeImageName,
} from './lib/security.js';

const TICK = 'hadithpost-tick';
// Firefox ne laisse pas saisir de texte dans un onglet en arrière-plan : l'onglet du groupe y est toujours ouvert au premier plan.
const IS_FIREFOX = chrome.runtime.getURL('').startsWith('moz-extension:');
const IS_SAFARI = chrome.runtime.getURL('').startsWith('safari-web-extension:');
// Safari, comme Firefox, traite une page cachée comme invisible : la publication s'y fait au premier plan.
const NEEDS_FRONT = IS_FIREFOX || IS_SAFARI;
const LOCK_MS = 5 * 60000;
const FETCH_TIMEOUT_MS = 20000;
const IMAGE_TIMEOUT_MS = 25000;
const MAX_DOWNLOAD_IMAGE_BYTES = 10 * 1024 * 1024;

// Verrou synchrone en mémoire (en plus de state.running en stockage) pour éliminer
// la race condition entre deux appels concurrents à runPost().
let postInFlight = false;

async function fetchWithTimeout(url, opts = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Mise à jour téléchargée (Chrome) : elle attend que l'utilisateur clique « Mettre à jour » dans le popup.
chrome.runtime.onUpdateAvailable?.addListener(({ version }) => { markReady(version); });

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  checkForUpdate({ force: true });
  log('info', 'system', t(reason === 'update' ? 'logUpdated' : 'logInstalled', chrome.runtime.getManifest().version));
  if (reason === 'install') chrome.runtime.openOptionsPage();
  if (reason === 'update') await fixFalseFailures();
  if (reason === 'update' || reason === 'install') reinjectSiteBridge();
  updateBadge();
});

// Pages hadithshare.com déjà ouvertes : leur ancien pont ne parle plus à l'extension après une
// mise à jour (« Extension context invalidated ») ; on y remet le pont, sans recharger la page.
async function reinjectSiteBridge() {
  const tabs = await chrome.tabs.query({ url: ['https://hadithshare.com/*', 'https://www.hadithshare.com/*'] }).catch(() => []);
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/site-bridge.js'] }).catch(() => {});
  }
}

// Versions ≤ 1.1.3 : des publications bien parties étaient notées en échec
// (« fenêtre toujours ouverte ») et le groupe sauté 24 h ; et la redirection
// www → web.facebook.com faisait échouer l'injection. On corrige l'historique.
async function fixFalseFailures() {
  const state = await getState();
  let changed = migrateTargetKeys(state, (await getSettings()).targets);
  for (const h of state.history) {
    if (h.ok || h.dryRun) continue;
    if (h.step === 'confirm' && /fenêtre toujours ouverte/.test(h.error || '')) {
      Object.assign(h, { ok: true, unconfirmed: true, skipped: false, error: undefined, step: undefined,
        contentUrl: `https://www.facebook.com/groups/${h.groupId}/my_posted_content` });
      changed = true;
    } else if (h.step === 'tab' && /frame with id \d+ was removed/i.test(h.error || '')) {
      Object.assign(h, { step: 'redirect', skipped: false });
      changed = true;
    }
  }
  if (changed) await saveState(state);
}
// Safari n'annonce pas toujours l'installation (onInstalled) : sans cette alarme, rien ne serait planifié.
if (IS_SAFARI) chrome.alarms.get(TICK).then((a) => a || chrome.alarms.create(TICK, { periodInMinutes: 1 })).catch(() => {});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  log('debug', 'system', t('logStartup'));
  updateBadge();
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== TICK) return;
  sweepTabs();
  tick();
  checkForUpdate(); // au plus toutes les 6 h
});

// ---------- Onglets ouverts par l'extension ----------
// Chaque onglet de publication est noté dans storage.session avec l'heure à laquelle
// le fermer. Un setTimeout ne suffit pas : Chrome arrête le service worker au bout
// de ~30 s d'inactivité et le minuteur est perdu (les onglets s'accumulaient).
const TAB_MAX_AGE = 10 * 60000; // filet de sécurité : un onglet de publication ne vit pas plus

async function ownedTabs() {
  return (await chrome.storage.session.get('ownedTabs')).ownedTabs || {};
}
async function setOwnedTabs(map) {
  await chrome.storage.session.set({ ownedTabs: map });
}
async function trackTab(tabId) {
  const map = await ownedTabs();
  map[tabId] = { openedAt: Date.now(), closeAt: Date.now() + TAB_MAX_AGE };
  await setOwnedTabs(map);
}
/** Laisse l'onglet à l'utilisateur (mode essai, partage depuis le site). */
async function releaseTab(tabId) {
  const map = await ownedTabs();
  delete map[tabId];
  await setOwnedTabs(map);
}
async function closeTab(tabId, delayMs = 0) {
  if (delayMs <= 0) {
    await releaseTab(tabId);
    return chrome.tabs.remove(tabId).catch(() => {});
  }
  const map = await ownedTabs();
  map[tabId] = { ...(map[tabId] || { openedAt: Date.now() }), closeAt: Date.now() + delayMs };
  await setOwnedTabs(map);
}
async function sweepTabs() {
  const map = await ownedTabs();
  const now = Date.now();
  let changed = false;
  for (const [id, tabInfo] of Object.entries(map)) {
    if (tabInfo.closeAt <= now) {
      chrome.tabs.remove(Number(id)).catch(() => {});
      delete map[id];
      changed = true;
    }
  }
  if (changed) await setOwnedTabs(map);
}
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await ownedTabs();
  if (map[tabId]) { delete map[tabId]; await setOwnedTabs(map); }
});

// ---------- Flux de cartes ----------

const feedCache = new Map(); // « site|langue » → { at, data }

async function fetchFeed(settings, force = false) {
  // Une entrée par langue : des cibles peuvent publier dans des langues différentes.
  const key = `${settings.siteUrl}|${settings.locale}`;
  const hit = feedCache.get(key);
  if (!force && hit && Date.now() - hit.at < 10 * 60000) return hit.data;
  const res = await fetchWithTimeout(`${settings.siteUrl}/api/extension/cards?locale=${encodeURIComponent(settings.locale)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(t('errSiteUnreachable', res.status));
  const data = await res.json();
  feedCache.set(key, { at: Date.now(), data });
  return data;
}

async function toDataUrl(url) {
  const safe = safeHttpsUrl(url, ALLOWED_SITE_HOSTS);
  if (!safe) throw new Error(t('errImageNotFound', 'URL'));
  const res = await fetchWithTimeout(safe, {}, IMAGE_TIMEOUT_MS);
  if (!res.ok) throw new Error(t('errImageNotFound', res.status));
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_DOWNLOAD_IMAGE_BYTES) throw new Error(t('errImageNotFound', 'size'));
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const rawMime = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
  const mime = /^image\/(png|jpeg|webp)$/.test(rawMime) ? rawMime : 'image/png';
  return `data:${mime};base64,${btoa(bin)}`;
}

function cardQuery(settings) {
  return styleQuery(settings.cardStyle, { translate: settings.translateImage, locale: settings.locale });
}

// Image d'une carte (style, langue, sans arabe…), dans l'ordre :
// 1. le cache de l'extension (IndexedDB) : la même carte n'est pas refaite ;
// 2. ce navigateur, dans un cadre invisible (lib/frame-render.js) ;
// 3. en secours, le serveur HadithShare (API publique /api/v1/hadiths/{carte}/image) ;
// 4. en dernier recours, un rendu dans un onglet de ce navigateur.
async function serverCardImage(settings, slug, query) {
  try {
    return await toDataUrl(`${settings.siteUrl}/api/v1/hadiths/${encodeURIComponent(slug)}/image${query}`);
  } catch {
    return null; // serveur occupé (503) ou injoignable
  }
}

async function renderCardImage(settings, slug, { active = false } = {}) {
  const query = cardQuery(settings);
  const url = `${settings.siteUrl}/render/card/${encodeURIComponent(slug)}${query}`;
  const cached = await getCachedImage(url);
  if (cached) return cached;
  try {
    if (!safeHttpsUrl(url, ALLOWED_SITE_HOSTS)) throw new Error('URL');
    const local = await renderCardLocally(url);
    await putCachedImage(url, local);
    return local;
  } catch (e) {
    log('warn', 'system', t('logImageFallback', e.message));
  }
  const stored = await serverCardImage(settings, slug, query);
  if (stored) { await putCachedImage(url, stored); return stored; }
  // Onglet de rendu fermé avant la fin (Chrome peut le jeter en arrière-plan) : un second essai, affiché
  // (dans la fenêtre de publication s'il y en a une, sinon au premier plan).
  let run;
  try {
    run = await runInTab(url, ['src/content/card-render.js'], '__hadithpostRenderCard', {}, { active });
  } catch (e) {
    if (e.message !== t('errTabClosed')) throw e;
    run = await runInTab(url, ['src/content/card-render.js'], '__hadithpostRenderCard', {},
      usesPostWindow(settings) ? { quietWindow: true } : { active: true });
  }
  const { tab, result } = run;
  await closeTab(tab.id);
  if (!result?.ok) throw Object.assign(new Error(result?.error || t('errRender')), { step: 'render' });
  await putCachedImage(url, result.dataUrl);
  return result.dataUrl;
}

async function cardImage(settings, card) {
  try {
    return await renderCardImage(settings, card.slug);
  } catch (e) {
    // Repli : design par défaut (texte arabe seul), sauf si le texte original doit être retiré.
    if (!(settings.cardStyle?.hide || []).includes('arabic') && card.image_url) return toDataUrl(card.image_url);
    throw e;
  }
}

// ---------- Onglets ----------

// Cohérent avec host_permissions dans manifest.json : uniquement www.facebook.com et web.facebook.com.
const FB_HOST = /^https:\/\/(www|web)\.facebook\.com\//;

// Attend que la page soit utilisable. Facebook n'atteint pas toujours l'état « complete »
// (onglet en arrière-plan ralenti par Chrome, connexions qui restent ouvertes) : dès que le
// document est interactif, on continue ; fb-poster.js attend ensuite lui-même ses éléments.
async function waitTabReady(tabId, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error(t('errTabClosed'));
    if (tab.status === 'complete') return;
    // Seulement pour Facebook : la page de rendu du site doit être complète (images, polices).
    if (tab.url && isPlatformUrl(tab.url)) {
      const state = await chrome.scripting.executeScript({ target: { tabId }, func: () => document.readyState })
        .then(([r]) => r?.result).catch(() => null);
      if (state === 'interactive' || state === 'complete') return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(t('errPageNotLoading'));
}

// Facebook redirige parfois www.facebook.com vers web.facebook.com (selon le pays du
// compte) par un script, juste après le chargement : si on injecte trop tôt, la page
// disparaît sous nos pieds (« Frame with ID 0 was removed »). On attend que l'adresse
// de l'onglet ne bouge plus, et on retient l'hôte final pour les fois suivantes.
async function waitUrlSettled(tabId, stableMs = 2500, timeout = 20000) {
  const end = Date.now() + timeout;
  let last = null;
  let since = Date.now();
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error(t('errTabClosed'));
    const url = tab.pendingUrl || tab.url;
    if (url !== last) { last = url; since = Date.now(); }
    else if (Date.now() - since >= stableMs && tab.status !== 'loading') return url;
    await new Promise((r) => setTimeout(r, 400));
  }
  return last;
}

async function preferredFbUrl(url) {
  const { fbHost } = await chrome.storage.local.get('fbHost');
  const validHost = fbHost === 'www.facebook.com' || fbHost === 'web.facebook.com' ? fbHost : null;
  return validHost && FB_HOST.test(url) ? url.replace(FB_HOST, `https://${validHost}/`) : url;
}

async function rememberFbHost(url) {
  const m = String(url || '').match(/^https:\/\/((?:www|web)\.facebook\.com)\//);
  if (m) await chrome.storage.local.set({ fbHost: m[1] });
}

// Chrome : une seule fenêtre de publication, réutilisée, qui ne prend jamais le focus.
// Une page d'attente (publish.html) la garde ouverte entre deux publications : l'utilisateur
// la place une fois sur un autre bureau ou écran.
const POST_WINDOW_URL = chrome.runtime.getURL('src/ui/publish.html');

async function postWindow() {
  const owned = await ownedTabs();
  const isIdle = (tab) => (tab.pendingUrl || tab.url) === POST_WINDOW_URL;
  let found = null;
  for (const idle of await chrome.tabs.query({ url: POST_WINDOW_URL })) {
    const win = await chrome.windows.get(idle.windowId, { populate: true }).catch(() => null);
    if (!win) continue;
    // Des onglets de l'utilisateur s'y trouvent : cette fenêtre est devenue la sienne.
    const ours = win.tabs.every((tab) => isIdle(tab) || owned[tab.id]);
    if (!found && ours && win.state !== 'minimized') { found = win; continue; }
    // Réduite, les réseaux n'y réagissent plus et la rétablir prendrait le focus : on en ouvre une autre.
    if (ours) await chrome.windows.remove(win.id).catch(() => {});
    else await chrome.tabs.remove(idle.id).catch(() => {});
  }
  if (found) {
    if (found.state === 'normal') {
      const { left, top, width, height } = found;
      await chrome.storage.local.set({ postWindowBounds: { left, top, width, height } });
    }
    return found.id;
  }
  const { postWindowBounds } = await chrome.storage.local.get('postWindowBounds');
  const options = { url: POST_WINDOW_URL, focused: false, type: 'normal' };
  // Position refusée par Chrome si l'écran où elle se trouvait n'est plus branché.
  const win = await chrome.windows.create({ ...options, width: 1000, height: 800, ...postWindowBounds })
    .catch(() => chrome.windows.create({ ...options, width: 1000, height: 800 }));
  return win.id;
}

/** Publication dans la fenêtre unique : Chrome, réglage « Fenêtre séparée », hors mode essai. */
const usesPostWindow = (settings) => !NEEDS_FRONT && settings.safety.ownWindow && !settings.safety.dryRun;

async function openInPostWindow(url) {
  const windowId = await postWindow();
  // En deux temps : tabs.create({ active: true }) met la fenêtre au premier plan (et change
  // même de bureau sous Linux) ; tabs.update({ active: true }) ne change que l'onglet affiché.
  const tab = await chrome.tabs.create({ windowId, url, active: false });
  await trackTab(tab.id);
  await chrome.tabs.update(tab.id, { active: true });
  return tab;
}

// Fenêtre à part propre à une publication : Firefox, et mode essai (laissée à l'utilisateur).
// Elle n'est pas réduite (Facebook cesse alors de réagir) mais reste derrière la fenêtre
// courante, qui reprend le focus. Elle se ferme avec son unique onglet (closeTab).
async function openInOwnWindow(url, focused) {
  const current = await chrome.windows.getLastFocused().catch(() => null);
  const win = await chrome.windows.create({ url, focused: true, type: 'normal', width: 1000, height: 800 });
  if (!focused && current?.id != null) await chrome.windows.update(current.id, { focused: true }).catch(() => {});
  return win.tabs[0];
}

// Firefox traite une fenêtre cachée derrière une autre comme invisible : Facebook n'y publie
// pas. Le script de publication demande le focus pendant la publication, puis on le rend.
let focusReturn = null; // fenêtre à qui rendre le focus
async function focusPostWindow(tab, on) {
  if (on) {
    const current = await chrome.windows.getLastFocused().catch(() => null);
    if (current?.id != null && current.id !== tab.windowId) focusReturn = current.id;
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } else if (focusReturn != null) {
    const id = focusReturn;
    focusReturn = null;
    await chrome.windows.update(id, { focused: true }).catch(() => {});
  }
}

// Le script de publication prévient juste avant de cliquer « Publier » : si l'onglet
// disparaît ou change de page ensuite, la publication est partie.
const clickedTabs = new Set();
const isFrameGone = (e) => /frame|removed|navigat|closed|no tab|receiving end/i.test(e?.message || '');

async function runInTab(url, files, fnName, arg, { active = false, ownWindow = false, quietWindow = false, mainFiles = null } = {}) {
  const isFb = FB_HOST.test(url);
  const isSocial = isPlatformUrl(url);
  const target = isFb ? await preferredFbUrl(url) : url;
  let tab;
  if (quietWindow) tab = await openInPostWindow(target);
  else if (ownWindow) tab = await openInOwnWindow(target, active);
  else tab = await chrome.tabs.create({ url: target, active });
  await trackTab(tab.id);
  clickedTabs.delete(tab.id);
  try {
    await waitTabReady(tab.id);
    if (isFb) await rememberFbHost(await waitUrlSettled(tab.id));
    else if (isSocial) await waitUrlSettled(tab.id);
    for (let attempt = 1; ; attempt++) {
      try {
        if (mainFiles) await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', files: [].concat(mainFiles) });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [].concat(files) });
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (name, a) => globalThis[name](a),
          args: [fnName, arg],
        });
        return { tab, result };
      } catch (e) {
        if (clickedTabs.has(tab.id)) {
          return { tab, result: { ok: true, unconfirmed: true } };
        }
        // Page remplacée avant d'avoir publié : on attend qu'elle se stabilise et on recommence.
        if (attempt < 3 && isFrameGone(e)) {
          await waitTabReady(tab.id);
          if (isSocial) await waitUrlSettled(tab.id);
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    return { tab, result: { ok: false, step: 'tab', error: e.message } };
  } finally {
    clickedTabs.delete(tab.id);
    if (focusReturn != null) await focusPostWindow(tab, false);
  }
}

// ---------- Explication du hadith ----------

// Explication du hadith pour la variable {explication}, lue sur le site (données
// publiques, comme sur la page de la carte). Propage aussi ai_unreviewed si présent.
async function fetchExplanation(settings, card) {
  try {
    const res = await fetchWithTimeout(
      `${settings.siteUrl}/api/extension/cards/${encodeURIComponent(card.slug)}/explanation?locale=${encodeURIComponent(settings.locale)}`,
      { cache: 'no-store' },
      15000,
    );
    if (!res.ok) return { explanation: '', ai_unreviewed: false };
    const data = await res.json();
    return {
      explanation: typeof data?.explanation === 'string' ? data.explanation : '',
      ai_unreviewed: !!data?.ai_unreviewed,
    };
  } catch {
    return { explanation: '', ai_unreviewed: false };
  }
}

// ---------- Publication ----------

// Garde le script d'arrière-plan éveillé pendant une publication (jusqu'à 1 à 2 min) :
// Chrome et Firefox l'arrêtent après ~30 s sans appel d'API.
function runPost(opts) {
  if (postInFlight) return Promise.resolve({ ok: false, error: t('errBusy') });
  postInFlight = true;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  return runPostInner(opts).finally(() => {
    clearInterval(keepAlive);
    postInFlight = false;
  });
}

/** Prochain créneau d'un réseau, d'après ses publications du jour. */
const netNextAt = (settings, history, now, platform) =>
  computeNextAt(now, netSchedule(settings.schedule, platform), netPostsToday(history, now, allTargets(settings), platform));

/** Créneaux de tous les réseaux et des plannings propres recalculés depuis zéro. */
function replanAll(settings, state, now = Date.now()) {
  const entries = allTargets(settings);
  state.nextAt = null;
  state.netNext = netTick(entries, state.history, now, {}, settings.schedule, tickOpts(state, settings)).netNext;
  state.planNext = planTick(entries, state.history, now, {}, settings.schedule, tickOpts(state, settings)).planNext;
}

/** Groupes Facebook et cibles des autres réseaux, dans une seule liste pour le planning. */
function allTargets(settings) {
  return [
    ...settings.groups.map((g) => ({ id: g.id, platform: 'fbgroup', name: g.name, enabled: g.enabled, plan: g.plan, group: g })),
    ...settings.targets.map((tg) => ({ id: tg.key, platform: tg.platform, name: tg.name, enabled: tg.enabled, plan: tg.plan, target: tg })),
  ];
}

const PLATFORM_MAX = Object.fromEntries(Object.entries(PLATFORMS).map(([k, v]) => [k, v.dailyMax]));
const platformOpts = (state) => ({ pausedPlatforms: state.pausedPlatforms || {}, platformMax: PLATFORM_MAX });
// Pour le planning : en plus, l'écart minimum s'applique à tout le réseau (cibles à planning propre
// comprises), pour ne jamais publier sur deux cibles d'un même réseau en même temps.
const tickOpts = (state, settings) => ({ ...platformOpts(state), minGap: (settings.schedule.minGapMinutes || 0) * 60000 });
const isFacebookFamily = (platform) => platform === 'fbgroup' || PLATFORMS[platform]?.family === 'facebook';
// Nom affiché d'un réseau (les noms de marque ne se traduisent pas, sauf « Profil / Page Facebook »).
const platformName = (platform) => t(`platform_${platform}`);

async function hasHostPermission(platform) {
  const hosts = PLATFORMS[platform]?.hosts || [];
  if (!hosts.length) return true;
  return chrome.permissions.contains({ origins: hosts }).catch(() => false);
}

// Texte court pour les réseaux limités (X : 280, Bluesky : 300…) : texte du hadith raccourci,
// mais source, degré, lien et hashtags gardés.
const SHORT_TAIL = '📚 {source}\n{degre}\n{lien}';
function platformText(settings, card, platform, { includeLink }) {
  const opts = { hashtags: settings.hashtags, includeLink, locale: settings.locale,
    // Langue autre que l'arabe : tout le texte dans cette langue (traduction, intro, référence,
    // degré, explication), sur tous les réseaux.
    original: settings.locale === 'ar' };
  if (platform === 'pinterest') return pinterestDescription(settings.template, card, opts);
  const full = renderTemplate(settings.template, card, opts);
  if (!PLATFORMS[platform]?.textMax) return { text: full };
  const fitted = fitText(platform, full);
  if (fitted === full) return { text: full };
  const tail = renderTemplate(SHORT_TAIL, card, opts);
  return { text: fitText(platform, renderTemplate(`{texte}\n\n${SHORT_TAIL}`, card, opts), { keepTail: tail }) };
}

// Page Facebook ajoutée par son nom (facebook.com/ma-page) : l'identifiant numérique, nécessaire
// à Business Suite, est lu sur la page publique.
async function resolveFbPageId(id) {
  const { tab, result } = await runInTab(`https://www.facebook.com/${encodeURIComponent(id)}`,
    ['src/content/poster-kit.js', 'src/content/platforms/fbpage.js'], '__hsFbPageId', {}, { active: false });
  await closeTab(tab.id);
  if (!result?.ok) throw Object.assign(new Error(result?.error || t('errPageNotFound')), { step: 'page' });
  return { id: result.id, name: result.name };
}

async function runPostInner({ manual = false, groupId = null, planned = false, platform: net = null, cardId = null } = {}) {
  const base = await getSettings();
  let settings = base;
  const state = await getState();
  const now = Date.now();

  if (state.running && now - state.running.since < LOCK_MS) return { ok: false, error: t('errBusy') };

  const all = allTargets(base);
  const group = groupId
    ? all.find((g) => g.id === groupId) || null
    : net
      ? pickNetTarget(all, state.history, now, net, settings.schedule, platformOpts(state))
      : pickGroup(all.filter((g) => !g.plan), state.history, now, (g) => netPlan(settings.schedule, g.platform).perTarget, platformOpts(state));
  if (!group) return { ok: false, error: manual ? t('errNoGroup') : null };
  const platform = group.platform;
  // Texte et carte propres à cette cible s'ils sont personnalisés, sinon les réglages par défaut.
  settings = withCustom(base, group.group || group.target);
  const custom = !!(group.group || group.target)?.custom;

  state.running = { since: now, groupId: group.id };
  await saveState(state);
  const started = Date.now();

  const label = platform === 'fbgroup' ? group.name : `${platformName(platform)} · ${group.name}`;
  let entry = { ts: now, groupId: group.id, groupName: label, manual, platform, extensionVersion: chrome.runtime.getManifest().version };
  try {
    if (!(await hasHostPermission(platform))) {
      throw Object.assign(new Error(t('errPermission', platformName(platform))), { step: 'permission' });
    }
    const feed = await fetchFeed(settings);
    const P = PLATFORMS[platform];
    const mode = P?.needsImage ? 'image' : settings.mode;
    // Tour des cartes de cette cible (au hasard, sans répéter avant d'avoir tout publié).
    // « Réessayer » : la même carte que la publication ratée, si elle est toujours dans le flux.
    // Langue autre que l'arabe : seulement les cartes traduites dans cette langue.
    const pool = settings.locale === 'ar' ? feed.cards : feed.cards.filter((c) => c.translation);
    let card = (cardId && feed.cards.find((c) => c.id === cardId)) || pickCard(pool, {
      categories: settings.categories, history: state.history, groupId: group.id, now,
      avoidRepeatDays: settings.avoidRepeatDays, used: state.cardRounds?.[group.id] || null,
    });
    if (!card) throw Object.assign(new Error(t('errNoCard')), { step: 'feed' });
    // Compte Facebook attendu (celui des groupes importés) : vérifié dans l'onglet avant de publier.
    const expectedFb = isFacebookFamily(platform) ? await getFbAccount() : null;
    // Autres réseaux : compte détecté à l'ajout du réseau (ou à la première publication).
    const expectedAcc = isFacebookFamily(platform) ? null : (await getPlatformAccounts())[platform] || null;

    entry = { ...entry, cardId: card.id, cardSlug: card.slug, mode };
    if (settings.template.includes('{explication}')) {
      const exp = await fetchExplanation(settings, card);
      card = {
        ...card,
        explanation: exp.explanation,
        ai_unreviewed: !!(card.ai_unreviewed || exp.ai_unreviewed),
      };
    }
    // Pinterest : le lien de la carte va dans le champ « lien » de l'épingle, pas dans le texte.
    const { text, shortText } = platformText(settings, card, platform, { includeLink: mode !== 'text' && platform !== 'pinterest' });
    log('info', 'post', t('logPostStart', label, card.slug), { platform, details: [
      `${t('logMode')} : ${mode}${settings.safety.dryRun ? ' · ' + t('dryRun') : ''}${manual ? ' · ' + t('logManual') : ''}${custom ? ' · ' + t('logCustom') : ''}`,
      `${t('logTextLength')} : ${text.length}`,
    ] });
    const imageDataUrl = mode === 'image' ? await cardImage(settings, card) : null;
    const common = { text, imageDataUrl, imageName: `${card.slug}.png`, dryRun: settings.safety.dryRun,
      needFocus: NEEDS_FRONT && settings.safety.ownWindow && !settings.safety.dryRun };
    const tabOpts = usesPostWindow(settings) ? { quietWindow: true } : settings.safety.ownWindow
      ? { ownWindow: true, active: settings.safety.dryRun }
      : { active: NEEDS_FRONT || settings.safety.foreground || settings.safety.dryRun };

    let url;
    let files;
    let fn = '__hsPost';
    let arg = common;
    if (platform === 'fbgroup' || platform === 'fbprofile') {
      url = platform === 'fbgroup' ? group.group.url : P.url(group.target);
      files = ['src/content/fb-account.js', 'src/content/fb-poster.js'];
      fn = '__hadithpostPost';
      arg = { ...common, checkUser: true, expectedUser: expectedFb?.id || null, kind: platform === 'fbgroup' ? 'group' : 'profile' };
    } else {
      let tg = group.target;
      if (platform === 'fbpage' && !tg.pageId && !/^\d+$/.test(tg.id)) {
        const page = await resolveFbPageId(tg.id);
        tg = { ...tg, pageId: page.id };
        const s2 = await getSettings();
        const found = s2.targets.find((x) => x.key === tg.key);
        if (found) { found.pageId = page.id; await saveSettings(s2); }
        if (await isRemoteManaged()) reportToAccount({ targets: [{ ...tg, custom: undefined }] }).catch(() => {});
      }
      url = P.url(tg, text);
      files = platform === 'fbpage'
        ? ['src/content/fb-account.js', 'src/content/poster-kit.js', P.script]
        : ['src/content/poster-kit.js', 'src/content/platform-account.js', P.script];
      arg = {
        ...common,
        shortText,
        board: platform === 'pinterest' ? tg.id : undefined,
        chat: platform === 'whatsapp' ? tg.id : undefined,
        title: platform === 'pinterest' ? shortTitle(card, 100, { original: settings.locale === 'ar' }) : undefined,
        link: platform === 'pinterest' ? card.url || '' : undefined,
        expectedUser: platform === 'fbpage' ? expectedFb?.id || null : undefined,
        platform: platform === 'fbpage' ? undefined : platform,
        platformName: platformName(platform),
        expectedAccount: expectedAcc ? { id: expectedAcc.id, name: expectedAcc.name } : null,
      };
    }

    // Lien direct vers le post : identifiant ou adresse lus dans la réponse du réseau à la publication.
    if (['fbgroup', 'fbpage', 'instagram', 'bluesky'].includes(platform)) tabOpts.mainFiles = ['src/content/post-id-hook.js'];
    const { tab, result } = await runInTab(url, files, fn, arg, tabOpts);

    if (settings.safety.dryRun) await releaseTab(tab.id); // l'utilisateur vérifie, puis ferme lui-même
    else await closeTab(tab.id, result?.ok ? 0 : 60000); // en échec : visible 1 min pour comprendre
    const { fbUser = null, account: seen = null, trace = null, ...outcome } = result || { ok: false, error: t('errNoScriptReply') };
    if (trace?.length) entry.trace = trace;
    entry = { ...entry, ...outcome };
    // Pas encore de compte attendu (groupes importés avant cette vérification) : le compte
    // de cette première publication devient la référence.
    if (isFacebookFamily(platform) && !expectedFb && fbUser && entry.ok) await saveFbAccount(fbUser);
    if (!isFacebookFamily(platform) && !expectedAcc && seen && entry.ok) {
      const saved = await savePlatformAccount(platform, { ...seen, since: Date.now() });
      if (saved) log('info', 'account', t('logPlatformAccount', platformName(platform), accountLabel(saved)), { platform });
    }
    if (entry.step === 'account') {
      entry.error = expectedFb && fbUser
        ? t('errFbWrongAccountNamed', fbAccountLabel(fbUser), fbAccountLabel(expectedFb))
        : entry.error;
    }
    if (entry.postUrl) entry.postUrl = safeHttpsUrl(entry.postUrl, POST_URL_HOSTS) || null;
    // Post introuvable dans le fil (souvent : en attente de validation par un admin) :
    // on garde au moins le lien vers « Votre contenu » dans ce groupe.
    if (platform === 'fbgroup' && entry.ok && !entry.dryRun && !entry.postUrl) entry.contentUrl = `https://www.facebook.com/groups/${group.id}/my_posted_content`;
  } catch (e) {
    entry = { ...entry, ok: false, step: e.step || 'extension', error: e.message };
  }

  const trace = entry.trace || null;
  delete entry.trace; // les étapes vont dans le journal, pas dans l'historique
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  if (entry.ok) {
    log(entry.unconfirmed ? 'warn' : 'info', 'post', entry.unconfirmed ? label + ' · ' + t('pillUnconfirmed') : t(entry.dryRun ? 'logPostDry' : 'logPostOk', label, secs), { platform, details: [entry.postUrl, ...(trace || [])].filter(Boolean) });
  } else {
    log('error', 'post', t('logPostFail', label, entry.step || '?', entry.error || ''), { platform, details: trace });
  }

  const fresh = await getState();
  fresh.running = null;
  fresh.history.push(entry);
  if (entry.ok && !entry.dryRun && entry.cardId != null) {
    // Tour de cartes : à défaut d'un tour enregistré, il part de l'historique de la cible.
    const rounds = fresh.cardRounds || {};
    const prev = rounds[group.id] || fresh.history.filter((h) => h !== entry && h.ok && !h.dryRun && h.groupId === group.id).map((h) => h.cardId);
    fresh.cardRounds = { ...rounds, [group.id]: nextRound(prev, entry.cardId) };
  }
  const facebook = isFacebookFamily(entry.platform);
  const failures = facebook ? 0 : recordPlatformResult(fresh, entry, settings.safety.maxConsecutiveErrors);
  if (entry.ok) {
    if (facebook) fresh.consecutiveErrors = 0;
  } else if (failures) {
    const reason = failures > 1 ? t('pausedErrors', failures, entry.error) : entry.error;
    const name = platformName(entry.platform);
    const already = !!fresh.pausedPlatforms?.[entry.platform];
    fresh.pausedPlatforms = { ...(fresh.pausedPlatforms || {}), [entry.platform]: {
      reason, since: Date.now(), until: entry.step === 'ratelimit' ? Date.now() + 24 * 3600000 : null,
    } };
    entry.skipped = true;
    if (!already) notify(t('notifPlatformPausedTitle', name), reason, `paused-${entry.platform}`);
    log('warn', 'schedule', t('logPausedPlatform', name, reason || ''), { platform: entry.platform });
  } else if (isGroupError(entry)) {
    // Refus propre à ce groupe : il est mis de côté 24 h et on passe au suivant
    // (sans compter l'erreur pour la pause automatique).
    entry.skipped = true;
    log('warn', 'schedule', t('logSkipped', label), { platform });
  } else if (facebook && entry.step === 'ratelimit') {
    // Limite anti-spam de Facebook : tout s'arrête et reprend seul plus tard (24 h, 48 h si la
    // précédente date de moins de 3 jours, 72 h au plus). Le groupe n'y est pour rien.
    // Déjà en pause pour cette raison (« Tester » pendant la pause…) : ni nouvelle notification, ni pause allongée.
    if (fresh.pausedUntil > Date.now()) {
      entry.whilePaused = true;
    } else {
      const recent = fresh.history.filter((h) => h.step === 'ratelimit' && isFacebookFamily(h.platform || 'fbgroup') && !h.whilePaused && h !== entry && Date.now() - h.ts < 3 * 86400000).length;
      fresh.pausedUntil = Date.now() + Math.min(24 * (recent + 1), 72) * 3600000;
      fresh.pausedReason = t('pausedRateLimit', fmtDateTime(fresh.pausedUntil));
      notify(t('notifPausedTitle'), fresh.pausedReason, 'paused');
      log('error', 'schedule', t('logPausedAll', fresh.pausedReason));
    }
  } else if (facebook) {
    fresh.consecutiveErrors += 1;
    // Session à vérifier ou mauvais compte Facebook : pause immédiate, rien n'est publié.
    const fatal = entry.step === 'session' || entry.step === 'account';
    if (fatal || fresh.consecutiveErrors >= settings.safety.maxConsecutiveErrors) {
      fresh.pausedReason = entry.step === 'account'
        ? t('pausedFbAccount', entry.error)
        : fatal
          ? t('pausedVerify')
          : t('pausedErrors', fresh.consecutiveErrors, entry.error);
      notify(t('notifPausedTitle'), fresh.pausedReason, 'paused');
      log('error', 'schedule', t('logPausedAll', fresh.pausedReason));
    }
  }
  if (planned && group.plan) {
    // Planning propre à la cible : seul son prochain créneau change.
    const at = computeNextAt(Date.now(), planSchedule(group.plan, base.schedule), postsToday(fresh.history, Date.now(), group.id));
    fresh.planNext = { ...(fresh.planNext || {}), [group.id]: at };
    await saveState(fresh);
    updateBadge();
    syncAccount().catch(() => {});
    return entry;
  }
  let at = null;
  if (!group.plan) {
    // Planning du réseau : seul son prochain créneau change.
    at = netNextAt(base, fresh.history, Date.now(), platform);
    // Cible sautée : essai de la cible suivante dans 3 à 6 minutes, sans attendre le créneau suivant.
    if (entry.skipped && !manual && at) at = Math.min(at, Date.now() + (3 + Math.random() * 3) * 60000);
    fresh.netNext = { ...(fresh.netNext || {}), [platform]: at };
  }
  await saveState(fresh);
  if (at && !manual) log('debug', 'schedule', t('logNextAt', fmtDateTime(at)));
  updateBadge();
  syncAccount().catch(() => {}); // statistiques du compte (si lié), sans bloquer
  return entry;
}

async function tick() {
  retrySyncIfDue().catch(() => {});
  await syncConfigIfDue().catch(() => {}); // réglages du compte appliqués avant de publier
  const settings = await getSettings();
  const state = await getState();
  // Pause pour limite Facebook terminée : reprise automatique.
  if (state.pausedUntil && Date.now() >= state.pausedUntil) {
    Object.assign(state, { pausedUntil: null, pausedReason: null, consecutiveErrors: 0, nextAt: null, netNext: {} });
    await saveState(state);
    log('info', 'schedule', t('logAutoResume'));
  }
  if (!settings.enabled || state.pausedReason) return updateBadge();

  const now = Date.now();
  const entries = allTargets(settings);
  // Cibles à planning propre : chacune son créneau.
  const plans = planTick(entries, state.history, now, state.planNext || {}, settings.schedule, tickOpts(state, settings));
  if (JSON.stringify(plans.planNext) !== JSON.stringify(state.planNext || {})) {
    state.planNext = plans.planNext;
    await saveState(state);
  }
  if (plans.due) {
    log('debug', 'schedule', t('logPlanDue', plans.due.name));
    await runPost({ groupId: plans.due.id, planned: true });
    return;
  }
  // Planning par réseau, pour les autres cibles : chaque réseau a son créneau.
  const nets = netTick(entries, state.history, now, state.netNext || {}, settings.schedule, tickOpts(state, settings));
  if (JSON.stringify(nets.netNext) !== JSON.stringify(state.netNext || {}) || state.nextAt) {
    state.netNext = nets.netNext;
    state.nextAt = null;
    await saveState(state);
  }
  if (nets.due) {
    log('debug', 'schedule', t('logNetDue', t(`platform_${nets.due}`)));
    const r = await runPost({ platform: nets.due });
    if (r && r.error === null) {
      // Aucune cible disponible finalement : créneau suivant du réseau.
      const s = await getState();
      s.running = null;
      s.netNext = { ...(s.netNext || {}), [nets.due]: netNextAt(settings, s.history, Date.now(), nets.due) };
      await saveState(s);
    }
    return;
  }
  return updateBadge();
}

// ---------- Compte HadithShare ----------

let syncing = null;

/** Envoie au compte les publications pas encore transmises (file : historique + curseur). */
function syncAccount() {
  syncing ||= syncAccountInner().finally(() => { syncing = null; });
  return syncing;
}

async function syncAccountInner() {
  const account = await getAccount();
  if (!account?.token) return null;
  if (!(await hasDataSharingConsent(IS_FIREFOX))) return account;
  const settings = await getSettings();
  if (!isAllowedSiteOrigin(settings.siteUrl)) return account;
  const state = await getState();
  const pending = pendingPosts(state.history, account.syncedTs || 0);
  const headers = { Authorization: `Bearer ${account.token}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  try {
    for (let i = 0; i < pending.length; i += 200) {
      const chunk = pending.slice(i, i + 200);
      const res = await fetchWithTimeout(`${settings.siteUrl}/api/extension/posts`, {
        method: 'POST', headers, body: JSON.stringify({ posts: chunk.map((h) => toApiPost(h, settings.locale)) }),
      });
      if (res.status === 401) return unlinked(account);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      account.syncedTs = Math.max(account.syncedTs || 0, ...chunk.map((h) => h.ts));
    }
    const me = await fetchWithTimeout(`${settings.siteUrl}/api/extension/me`, { headers, cache: 'no-store' });
    if (me.status === 401) return unlinked(account);
    if (!me.ok) throw new Error(`HTTP ${me.status}`);
    mergeAccountProfile(account, await me.json());
    account.lastSyncAt = Date.now();
    account.lastError = null;
    if (pending.length) log('info', 'account', t('logSynced', pending.length));
  } catch (e) {
    account.lastError = e.message; // hors ligne ou site indisponible : nouvel essai plus tard
    log('warn', 'account', t('logSyncError', e.message));
  }
  return accountWrite(async () => {
    if (!(await sameSession(account))) return null;
    await saveAccount(account);
    return account;
  });
}

// Les vérifications de session et les écritures associées sont indivisibles
// côté service worker. Aucune requête réseau ne bloque cette file.
let accountWrites = Promise.resolve();
function accountWrite(operation) {
  const result = accountWrites.then(operation);
  accountWrites = result.catch(() => {});
  return result;
}

async function sameSession(account) {
  const current = await getAccount();
  return !!current && current.token === account.token && current.linkedAt === account.linkedAt;
}

function unlinked(account, { revoked = true } = {}) {
  return accountWrite(async () => {
    if (!(await sameSession(account))) return null;
    cancelPush();
    // Un profil supprimé ne doit pas continuer à publier hors connexion.
    // Laisser les imports locaux disponibles pour une liaison ultérieure explicite.
    if (revoked) await pausePosting();
    await chrome.storage.local.remove('uploadOnLink');
    await saveAccount(null);
    await saveRemote(null);
    return { ...account, token: null, revoked: true };
  });
}

async function retrySyncIfDue() {
  const account = await getAccount();
  if (!account?.token) return;
  const state = await getState();
  const due = pendingPosts(state.history, account.syncedTs || 0).length > 0 || Date.now() - (account.lastSyncAt || 0) > 6 * 3600000;
  if (due && Date.now() - (account.lastTryAt || 0) > 10 * 60000) {
    await accountWrite(async () => {
      if (await sameSession(account)) await saveAccount({ ...(await getAccount()), lastTryAt: Date.now() });
    });
    await syncAccount();
  }
}

/** Jeton remis par le site (page « Mon compte ») : vérifie consentement Firefox et bloque l'usurpation de compte. */
async function linkAccount({ token, name, deviceId }) {
  if (!(await hasDataSharingConsent(IS_FIREFOX))) {
    throw new Error(t('errConsentRequired'));
  }
  try {
    await accountWrite(async () => {
      const previous = await getAccount();
      const linked = prepareLinkedAccount({ token, name, previous, now: Date.now() });
      // Le site a reconnu le profil après réinstallation. Une mise à jour garde son identifiant local.
      if (!previous?.token && typeof deviceId === 'string' && /^[0-9a-f-]{36}$/i.test(deviceId)) {
        await chrome.storage.local.set({ deviceId });
      }
      // Protéger les imports avant même que les alarmes puissent voir la connexion.
      const local = await getSettings();
      if (local.groups.length || local.targets.length) {
        await saveRemote({ ...(await getRemote()), pendingChoice: true });
      }
      await saveAccount(linked);
    });
  } catch (e) {
    if (e.code === 'ALREADY_LINKED') throw new Error(t('errAccountAlreadyLinked'));
    throw new Error(t('errUnknown'));
  }
  await syncAccount();
  if ((await getAccount())?.token !== token) return false;
  // Le compte a déjà des réglages et l'extension aussi : l'utilisateur choisit lesquels garder.
  const { uploadOnLink } = await chrome.storage.local.get('uploadOnLink');
  if ((await getRemote()).pendingChoice) {
    const server = await configApi('').catch(() => null);
    if ((await getAccount())?.token !== token) return false;
    if (server && (uploadOnLink || (!server.data.config && !server.data.revision))) {
      // Une erreur ou un conflit conserve les deux versions pour un choix explicite.
      if (await uploadLocalChoice(server.data).catch(() => false)) {
        await reportDevice().catch(() => {});
        return true;
      }
    }
    await chrome.storage.local.remove('uploadOnLink');
    log('info', 'account', t('logLinkChoice'));
    chrome.runtime.openOptionsPage?.().catch?.(() => {});
    await reportDevice().catch(() => {});
    return true;
  }
  await syncConfigNow(); // réglages du compte (ou premier envoi de ceux de l'extension)
  return true;
}

/** Déliage demandé par le site : n'efface le compte local que si le jeton est bien révoqué (401) côté serveur. */
async function unlinkFromSite() {
  const account = await getAccount();
  if (!account?.token) return true;
  const settings = await getSettings();
  if (!isAllowedSiteOrigin(settings.siteUrl)) return false;
  try {
    const res = await fetchWithTimeout(`${settings.siteUrl}/api/extension/me`, {
      headers: { Authorization: `Bearer ${account.token}`, Accept: 'application/json' },
      cache: 'no-store',
    }, 15000);
    if (res.status === 401) {
      await unlinked(account);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function revoke(token) {
  const settings = await getSettings();
  if (!isAllowedSiteOrigin(settings.siteUrl)) return;
  await fetchWithTimeout(`${settings.siteUrl}/api/extension/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  }, 15000).catch(() => {});
}

// ---------- Réglages gérés depuis le compte ----------
// Le site garde les réglages (page « Réglages de l'extension ») ; l'extension les lit toutes
// les 5 minutes et les applique dès que leur version augmente.

const CONFIG_EVERY_MS = 5 * 60000;
const CONFIG_TIMEOUT_MS = 60000;
const DEVICE_EVERY_MS = 60 * 60000;
let configSyncing = null;
let lastSiteSync = 0;

/** Appel authentifié à l'API des réglages ; null si pas de compte lié ou pas de consentement. */
async function configApi(path, { method = 'GET', body } = {}) {
  const account = await getAccount();
  if (!account?.token) return null;
  if (!(await hasDataSharingConsent(IS_FIREFOX))) return null;
  const settings = await getSettings();
  if (!isAllowedSiteOrigin(settings.siteUrl)) return null;
  const res = await fetchWithTimeout(`${settings.siteUrl}/api/extension/config${path}`, {
    method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: `Bearer ${account.token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'X-Extension-Device': await getDeviceId(), 'X-Extension-Profiles': '1' },
  }, CONFIG_TIMEOUT_MS); // le site (Cloudflare) peut répondre lentement : 20 s coupaient la synchro
  if (res.status === 401) { await unlinked(account); return null; }
  if (!res.ok && res.status !== 409) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!(await sameSession(account))) return null;
  if (data.retired) {
    await unlinked(account);
    return null;
  }
  return { status: res.status, data };
}

/** Applique la réponse du site si sa version est plus récente que celle déjà appliquée. */
async function applyConfigResponse(data, { force = false, chooseServer = false } = {}) {
  if (!data || !data.config) return false;
  const remote = await getRemote();
  // Les réponses de /report arrivent aussi hors de la synchronisation périodique.
  if (remote.pendingChoice && !chooseServer) return false;
  const rev = Number(data.revision) || 0;
  const mainDevice = data.mainDevice || null;
  // Nouvelle version, ou appareil principal connu / changé : les liens de cet appareil changent.
  if (!force && !remote.claimed && rev <= (remote.rev || 0) && mainDevice === (remote.mainDevice || null)) return false;
  const before = await getSettings();
  const device = { deviceId: await getDeviceId(), mainDevice };
  const next = applyRemoteConfig(before, data.config, device);
  next.enabled = before.enabled; // Démarrer / Pause passe par startPosting / pausePosting
  await saveSettings(next);
  await saveRemote({ ...remote, rev, mainDevice, pendingChoice: false, claimed: false, appliedAt: Date.now(), error: null });
  log('info', 'account', t('logConfigApplied', rev));
  if (data.config.enabled && !before.enabled) {
    await startPosting().catch((e) => log('warn', 'schedule', e.message));
  } else if (!data.config.enabled && before.enabled) {
    await pausePosting();
  } else if (before.enabled) {
    await handlers.reschedule();
  }
  return true;
}

async function uploadLocalChoice(data) {
  if (data.retired) return false;
  const up = await configApi('', { method: 'PUT', body: {
    config: toRemoteConfig(await getSettings()), baseRevision: Number(data.revision) || 0, replace: true,
  } });
  if (up?.status !== 200 || up.data.retired) return false;
  await chrome.storage.local.remove('uploadOnLink');
  await saveRemote({ ...(await getRemote()), pendingChoice: false, rev: up.data.revision,
    mainDevice: up.data.mainDevice || null, appliedAt: Date.now(), error: null });
  log('info', 'account', t('logConfigUploaded'));
  return true;
}

function syncConfig(force = false) {
  configSyncing ||= syncConfigInner(force).finally(() => { configSyncing = null; });
  return configSyncing;
}

/** Synchro qui voit l'état actuel : une synchro déjà en cours a pu partir avant la liaison du compte. */
async function syncConfigNow(force = false) {
  if (configSyncing) await configSyncing.catch(() => {});
  return syncConfig(force);
}

async function syncConfigInner(force = false) {
  const remote = await getRemote();
  try {
    let r = await configApi('');
    if (!r) return null;
    // Vérifier la révocation même en attente du choix, sans appliquer de réglages.
    if (remote.pendingChoice) {
      const current = await getRemote();
      if (current.pendingChoice) await saveRemote({ ...current, checkedAt: Date.now() });
      return current;
    }
    // « Sauvegarder ma config dans le cloud » : les réglages de l'extension remplacent ceux du compte.
    const { uploadOnLink } = await chrome.storage.local.get('uploadOnLink');
    if (uploadOnLink) {
      const up = await configApi('', { method: 'PUT', body: { config: toRemoteConfig(await getSettings()), baseRevision: Number(r.data.revision) || 0, replace: true } });
      if (up?.status === 200) {
        await chrome.storage.local.remove('uploadOnLink');
        await saveRemote({ ...(await getRemote()), rev: up.data.revision, mainDevice: up.data.mainDevice || null, appliedAt: Date.now(), error: null });
        log('info', 'account', t('logConfigUploaded'));
        r = null;
      }
    }
    // Compte sans réglages : les réglages actuels de l'extension deviennent ceux du compte.
    if (r && !r.data.config && !r.data.revision) {
      r = await configApi('', { method: 'PUT', body: { config: toRemoteConfig(await getSettings()), baseRevision: 0 } });
      if (r?.status === 200) {
        await saveRemote({ ...remote, rev: r.data.revision, appliedAt: Date.now(), error: null });
        log('info', 'account', t('logConfigUploaded'));
        r = null;
      }
    }
    if (r) await applyConfigResponse(r.data, { force });
    const now = await getRemote();
    await saveRemote({ ...now, checkedAt: Date.now(), error: null });
    await reportDevice();
    return getRemote();
  } catch (e) {
    await saveRemote({ ...(await getRemote()), checkedAt: Date.now(), error: e.message });
    log('warn', 'account', t('logConfigError', e.message));
    return null;
  }
}

// Une promesse par lot, y compris pour les appels remplacés pendant le délai.
let pushTimer = null;
let batch = null;
let pushing = Promise.resolve();
function cancelPush() {
  clearTimeout(pushTimer);
  batch?.resolve(false);
  batch = null;
}
function schedulePush(delay = 2000) {
  clearTimeout(pushTimer);
  if (!batch) {
    const current = {};
    current.promise = new Promise((resolve, reject) => Object.assign(current, { resolve, reject }));
    batch = current;
  }
  pushTimer = setTimeout(() => {
    const current = batch;
    batch = null;
    pushing = pushing.then(pushConfigNow).then(current.resolve, current.reject);
  }, delay);
  return batch.promise;
}
async function pushConfigNow() {
  if (configSyncing) await configSyncing.catch(() => {});
  const remote = await getRemote();
  if (remote.pendingChoice) return false;
  const settings = await getSettings();
  const body = (base) => ({ config: toRemoteConfig(settings), baseRevision: base, replace: true });
  const r = await configApi('', { method: 'PUT', body: body(remote.rev || 0) });
  if (r?.status === 409) {
    // Ne jamais réessayer avec une révision que l'utilisateur n'a pas vue.
    if (!r.data.config) return false;
    await applyConfigResponse(r.data);
    log('warn', 'account', t('configConflict'));
    throw new Error(t('configConflict'));
  }
  if (r?.status !== 200) return false;
  await saveRemote({ ...(await getRemote()), rev: r.data.revision, mainDevice: r.data.mainDevice || null, appliedAt: Date.now(), error: null });
  log('info', 'account', t('logConfigPushed', r.data.revision));
  return true;
}

async function syncConfigIfDue() {
  const account = await getAccount();
  if (!account?.token) return;
  const remote = await getRemote();
  if (Date.now() - (remote.checkedAt || 0) >= CONFIG_EVERY_MS) await syncConfig();
}

async function grantedPlatforms() {
  const out = [];
  for (const p of Object.keys(PLATFORMS)) if (await hasHostPermission(p)) out.push(p);
  return out;
}

// Nom de cet appareil sur le site : Chrome ne donne pas le nom du profil aux extensions,
// d'où un nom réglable dans les options, « Chrome · Linux » par défaut.
const OS_NAMES = { linux: 'Linux', win: 'Windows', mac: 'macOS', cros: 'ChromeOS', android: 'Android', openbsd: 'OpenBSD' };
async function defaultDeviceName() {
  const os = await chrome.runtime.getPlatformInfo().then((p) => OS_NAMES[p.os] || p.os).catch(() => '');
  return [IS_FIREFOX ? 'Firefox' : IS_SAFARI ? 'Safari' : 'Chrome', os].filter(Boolean).join(' · ');
}
async function getDeviceName() {
  const { deviceName } = await chrome.storage.local.get('deviceName');
  return { name: String(deviceName || '').trim().slice(0, 40), fallback: await defaultDeviceName() };
}

/** État de l'appareil, envoyé s'il a changé (ou au moins une fois par heure). */
async function reportDevice({ force = false } = {}) {
  const device = deviceReport({
    accounts: { facebook: await getFbAccount(), ...(await getPlatformAccounts()) },
    granted: await grantedPlatforms(),
    version: chrome.runtime.getManifest().version,
    browser: IS_FIREFOX ? 'firefox' : IS_SAFARI ? 'safari' : 'chrome',
    name: await getDeviceName().then((d) => d.name || d.fallback),
    settings: await getSettings(),
    state: await getState(),
  });
  const sig = JSON.stringify(device);
  const remote = await getRemote();
  if (!force && sig === remote.deviceSig && Date.now() - (remote.deviceAt || 0) < DEVICE_EVERY_MS) return;
  const r = await configApi('/report', { method: 'POST', body: { device } });
  if (!r) return;
  await saveRemote({ ...(await getRemote()), deviceSig: sig, deviceAt: Date.now() });
  await applyConfigResponse(r.data);
}

/** Envoie au compte ce que l'extension a trouvé (groupes, Pages) ou Démarrer / Pause ; applique la réponse. */
async function reportToAccount(body) {
  const r = await configApi('/report', { method: 'POST', body });
  if (r) await applyConfigResponse(r.data);
  return !!r;
}

/** Réglages gérés par le compte : vrai dès qu'une version a été appliquée ou envoyée. */
async function isRemoteManaged() {
  const account = await getAccount();
  const remote = await getRemote();
  return !!account?.token && !remote.pendingChoice && remote.rev > 0;
}

/**
 * Bouton « Démarrer / Mettre en pause » du site : état de l'extension de ce navigateur, et
 * démarrage ou pause directs. Seulement si l'extension est liée à un compte (le site vérifie
 * ensuite que c'est le même, avec le nom de l'appareil).
 */
async function controlFromSite(action) {
  if (!(await isRemoteManaged())) return { ok: true, linked: false };
  if (action === 'start') await handlers.start();
  else if (action === 'pause') await handlers.pause();
  const settings = await getSettings();
  const state = await getState();
  const now = Date.now();
  return {
    ok: true, linked: true, deviceId: await getDeviceId(),
    enabled: !!settings.enabled, pausedReason: state.pausedReason || null,
    nextAt: settings.enabled && !state.pausedReason ? nextPostAt(state) : null,
    today: postsToday(state.history.filter((h) => !h.unconfirmed), now), perDay: plannedPerDay(allTargets(settings), settings.schedule),
  };
}

async function startPosting() {
  const settings = await getSettings();
  if (!allTargets(settings).some((g) => g.enabled)) throw new Error(t('errChooseGroup'));
  settings.enabled = true;
  await saveSettings(settings);
  const state = await getState();
  state.pausedReason = null;
  state.pausedUntil = null;
  state.platformErrors = {};
  state.pausedPlatforms = {}; // « Démarrer » relance aussi les réseaux mis en pause
  state.consecutiveErrors = 0;
  replanAll(settings, state);
  await saveState(state);
  updateBadge();
  const first = nextPostAt(state);
  log('info', 'schedule', t('logStarted', first ? fmtDateTime(first) : '–'));
}

async function pausePosting() {
  const settings = await getSettings();
  settings.enabled = false;
  await saveSettings(settings);
  const state = await getState();
  state.nextAt = null;
  state.netNext = {};
  await saveState(state);
  updateBadge();
  log('info', 'schedule', t('logStopped'));
}

// ---------- Divers ----------

const fmtDateTime = (ts) => new Date(ts).toLocaleString(chrome.i18n.getUILanguage(), { weekday: 'long', hour: '2-digit', minute: '2-digit' });

// Même identifiant = la notification précédente est remplacée au lieu de s'empiler.
function notify(title, message, id = '') {
  if (!chrome.notifications?.create) return; // Safari : pas de notifications d'extension, la pastille et les logs suffisent
  chrome.notifications.create(id ? `hp-${id}` : '', { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title, message });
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
    chrome.action.setBadgeText({ text: String(postsToday(state.history.filter((h) => !h.unconfirmed), Date.now())) });
    chrome.action.setBadgeBackgroundColor({ color: '#1f7a5a' });
  }
}

// Les groupes importés appartiennent au compte Facebook connecté à ce moment-là :
// ce compte devient celui avec lequel l'extension a le droit de publier.
// Page d'accueil où lire le compte connecté sur chaque réseau.
const ACCOUNT_HOME = {
  x: 'https://x.com/home', bluesky: 'https://bsky.app/', instagram: 'https://www.instagram.com/',
  threads: 'https://www.threads.com/', linkedin: 'https://www.linkedin.com/feed/', pinterest: 'https://www.pinterest.com/',
  whatsapp: 'https://web.whatsapp.com/', telegram: 'https://web.telegram.org/k/',
};

/**
 * Lit le compte connecté sur un réseau (onglet en arrière-plan, refermé aussitôt).
 * replace : l'utilisateur a demandé « Changer de compte » ; sinon le compte n'est retenu que
 * s'il n'y en a pas encore. Renvoie { account, expected, changed }.
 */
async function detectPlatformAccount({ platform, replace = false }) {
  if (isFacebookFamily(platform)) {
    const previous = await getFbAccount();
    if (previous && !replace) return { account: previous, expected: previous, changed: false };
    const { tab, result } = await runInTab('https://www.facebook.com/', ['src/content/fb-account.js'], '__hadithpostFbUser', { timeout: 15000 }, { active: false });
    await closeTab(tab.id);
    const seen = result && result.id ? result : null;
    if (!seen) throw new Error(t('errAccountNotDetected', platformName(platform)));
    const saved = await saveFbAccount({ ...seen, since: Date.now() });
    if (previous?.id !== saved.id) log('info', 'account', t('logPlatformAccount', 'Facebook', fbAccountLabel(saved)));
    reportDevice().catch(() => {});
    return { account: saved, expected: saved, changed: !!(previous && previous.id !== saved.id) };
  }
  if (!ACCOUNT_HOME[platform]) throw new Error(t('errBadTarget'));
  if (!(await hasHostPermission(platform))) throw new Error(t('errPermission', platformName(platform)));
  const { tab, result } = await runInTab(ACCOUNT_HOME[platform], ['src/content/platform-account.js'], '__hsDetectAccount', { platform, timeout: 30000 }, { active: false });
  await closeTab(tab.id);
  const previous = (await getPlatformAccounts())[platform] || null;
  if (!result?.ok || !result.account) throw new Error(t('errAccountNotDetected', platformName(platform)));
  let expected = previous;
  if (!previous || replace) {
    expected = await savePlatformAccount(platform, { ...result.account, since: Date.now() });
    if (previous?.id !== expected.id) log('info', 'account', t('logPlatformAccount', platformName(platform), accountLabel(expected)), { platform });
    // Nouveau compte choisi : la pause « mauvais compte » de ce réseau n'a plus lieu d'être.
    const state = await getState();
    if (state.pausedPlatforms?.[platform]) {
      delete state.platformErrors?.[platform];
      delete state.pausedPlatforms[platform];
      await saveState(state);
    }
  }
  reportDevice().catch(() => {}); // compte affiché dans « Réglages de l'extension » du site
  return { account: result.account, expected, changed: !!(previous && previous.id !== expected.id) };
}

// « Importer mes Pages » : Pages gérées par le compte Facebook connecté.
async function importFbPages() {
  const { tab, result } = await runInTab('https://www.facebook.com/pages/?category=your_pages', ['src/content/fb-account.js', 'src/content/fb-pages.js'], '__hadithpostListPages', {}, { active: true });
  await closeTab(tab.id);
  if (!result || !Array.isArray(result.pages)) throw new Error(result?.error || t('errNoScriptReply'));
  const expected = await getFbAccount();
  // Pages d'un autre compte que celui des groupes : on refuse, pour ne pas mélanger les comptes.
  if (expected && result.account && result.account.id !== expected.id) {
    throw new Error(t('errFbWrongAccountNamed', fbAccountLabel(result.account), fbAccountLabel(expected)));
  }
  const account = expected || (result.account ? await saveFbAccount({ ...result.account, since: Date.now() }) : null);
  const pages = result.pages.map((p) => ({ parsed: parseTarget('fbpage', p.id), name: String(p.name || '').slice(0, 120) }))
    .filter((p) => p.parsed).map((p) => ({ id: p.parsed.id, name: p.name || p.parsed.id, vanity: !!p.parsed.vanity }));
  log('info', 'system', t('logImportPages', pages.length), { platform: 'fbpage', details: account ? fbAccountLabel(account) : null });
  const remote = await isRemoteManaged() && await reportToAccount({
    targets: pages.map((p) => ({ platform: 'fbpage', id: p.id, name: p.name, ...(p.vanity ? {} : { pageId: p.id }) })),
  }).catch(() => false);
  return { pages, account, remote };
}

// Tableaux Pinterest, groupes WhatsApp, groupes et chaînes Telegram : lus dans la page du réseau,
// avec la session déjà ouverte. Seuls le nom et l'identifiant sont gardés.
const LIST_FILE = 'src/content/import-lists.js';
async function importList({ platform }) {
  if (!['pinterest', 'whatsapp', 'telegram'].includes(platform)) throw new Error(t('errNoScriptReply'));
  if (!(await hasHostPermission(platform))) throw new Error(t('permissionDenied', platformName(platform)));
  let result;
  if (platform === 'pinterest') {
    const home = await runInTab('https://www.pinterest.com/', LIST_FILE, '__hsPinterestUser', {}, { active: true });
    await closeTab(home.tab.id);
    if (home.result?.error === 'session') throw new Error(t('errSessionPlatform', 'Pinterest'));
    if (!home.result?.user) throw new Error(home.result?.error && home.result.error !== 'user' ? home.result.error : t('errImportList', 'Pinterest'));
    const prof = await runInTab(`https://www.pinterest.com/${encodeURIComponent(home.result.user)}/_saved/`, LIST_FILE, '__hsPinterestBoards', { user: home.result.user }, { active: true });
    await closeTab(prof.tab.id);
    result = prof.result;
  } else {
    const url = platform === 'whatsapp' ? 'https://web.whatsapp.com/' : 'https://web.telegram.org/k/';
    const run = await runInTab(url, LIST_FILE, platform === 'whatsapp' ? '__hsWhatsAppGroups' : '__hsTelegramChats', {}, { active: true });
    await closeTab(run.tab.id);
    result = run.result;
  }
  if (result?.error === 'session') throw new Error(t('errSessionPlatform', platformName(platform)));
  if (!Array.isArray(result?.items)) throw new Error(result?.error || t('errImportList', platformName(platform)));
  const items = result.items.map((x) => ({ parsed: parseTarget(platform, x.id), name: String(x.name || '').slice(0, 120) }))
    .filter((x) => x.parsed).map((x) => ({ id: x.parsed.id, name: x.name || x.parsed.id }));
  // WhatsApp sans filtre « Groupes » : toutes les discussions, à cocher soi-même.
  const enabled = platform !== 'whatsapp' || result.groupsOnly !== false;
  log('info', 'system', t('logImportList', platformName(platform), items.length), { platform });
  const remote = await isRemoteManaged() && await reportToAccount({
    targets: items.map((x) => ({ platform, id: x.id, name: x.name })),
  }).catch(() => false);
  return { items, enabled, remote };
}

async function importGroups() {
  const { tab, result } = await runInTab('https://www.facebook.com/groups/joins/', ['src/content/fb-account.js', 'src/content/fb-groups.js'], '__hadithpostListGroups', {}, { active: true });
  await closeTab(tab.id);
  if (!Array.isArray(result?.groups)) throw new Error(result?.error || t('errImportGroups'));
  const previous = await getFbAccount();
  const account = result.account ? await saveFbAccount({ ...result.account, since: Date.now() }) : previous;
  log('info', 'system', t('logImport', result.groups.length), { details: account ? fbAccountLabel(account) : null });
  const remote = await isRemoteManaged() && await reportToAccount({
    groups: result.groups.map((g) => ({ id: String(g?.id || ''), name: String(g?.name || '') })),
  }).catch(() => false);
  return { groups: result.groups, account, changed: !!(previous && account && previous.id !== account.id), remote };
}

// Partage demandé depuis la page d'une carte sur le site (ordinateur) : Facebook s'ouvre
// au premier plan avec l'image et l'explication dans la fenêtre de publication.
// L'extension ne clique pas sur « Publier » : l'utilisateur vérifie et publie lui-même.
async function shareFromSite({ text, imageDataUrl, imageName }) {
  if (!isValidImageDataUrl(imageDataUrl)) throw new Error(t('errShareInvalid'));
  const cleanText = String(text || '').slice(0, 5000);
  const cleanName = sanitizeImageName(imageName);
  const { tab, result } = await runInTab('https://www.facebook.com/', 'src/content/fb-poster.js', '__hadithpostPost',
    { text: cleanText, imageDataUrl, imageName: cleanName, dryRun: true, fast: true }, { active: true });
  await releaseTab(tab.id); // fenêtre pré-remplie : c'est l'utilisateur qui publie
  log(result?.ok ? 'info' : 'error', 'share', result?.ok ? t('logShareSite') : t('logShareSiteFail', result?.error || ''));
  if (!result?.ok) throw new Error(result?.error || t('errFbNoReply'));
  return true;
}

// Import demandé depuis « Réglages de l'extension » du site : mêmes imports que les boutons des options,
// résultat envoyé au compte (l'extension doit y être liée). Un seul import à la fois.
const SITE_IMPORTS = ['fbgroup', 'fbpage', 'pinterest', 'whatsapp', 'telegram'];
let siteImportRunning = false;
async function importFromSite({ platform }) {
  if (!SITE_IMPORTS.includes(platform)) throw new Error(t('errNoScriptReply'));
  if (!(await isRemoteManaged())) throw new Error(t('errImportNotLinked'));
  if (siteImportRunning) throw new Error(t('errImportBusy'));
  siteImportRunning = true;
  try {
    let count = 0;
    let reported = false;
    if (platform === 'fbgroup') { const r = await importGroups(); count = r.groups.length; reported = r.remote; }
    else if (platform === 'fbpage') { const r = await importFbPages(); count = r.pages.length; reported = r.remote; }
    else {
      // L'accès au site du réseau ne peut être demandé que depuis l'extension (clic de l'utilisateur).
      if (!(await hasHostPermission(platform))) throw new Error(t('errImportGrant', platformName(platform)));
      const r = await importList({ platform }); count = r.items.length; reported = r.remote;
    }
    if (!reported) throw new Error(t('errImportNotSent'));
    return { count };
  } finally {
    siteImportRunning = false;
  }
}

function fromSite(sender) {
  return isTrustedSiteSender(sender, chrome.runtime.id);
}

const handlers = {
  sweepTabs,
  async updateStatus() { return (await checkForUpdate()) || null; },
  // Prête (Chrome) : on recharge l'extension, ce qui l'installe ; jamais pendant une publication.
  // Sinon (Firefox) : la fiche du store, d'où la nouvelle version s'installe par-dessus.
  async applyUpdate() {
    const u = await getUpdate();
    if (!u) return { done: false };
    if (u.ready) {
      if (postInFlight || (await getState()).running) throw new Error(t('updateWhilePosting'));
      setTimeout(() => chrome.runtime.reload(), 300);
      return { done: true };
    }
    await chrome.tabs.create({ url: STORE_URL });
    return { done: false, store: true };
  },
  async feed({ force }) { return fetchFeed(await getSettings(), force); },
  async status() {
    const settings = await getSettings();
    const state = await getState();
    return { settings, state, today: postsToday(state.history.filter((h) => !h.unconfirmed), Date.now()), perDay: plannedPerDay(allTargets(settings), settings.schedule) };
  },
  async reschedule() {
    const settings = await getSettings();
    const state = await getState();
    if (!settings.enabled || state.pausedReason) return nextPostAt(state);
    replanAll(settings, state);
    await saveState(state);
    updateBadge();
    return nextPostAt(state);
  },
  async start() {
    await startPosting();
    if (await isRemoteManaged()) reportToAccount({ enabled: true }).catch(() => {});
    return true;
  },
  async pause() {
    await pausePosting();
    if (await isRemoteManaged()) reportToAccount({ enabled: false }).catch(() => {});
    return true;
  },
  async postNow({ groupId, cardId = null, retryOf = null }) {
    // Limite anti-spam de Facebook en cours : un « Tester » sur Facebook l'aggraverait.
    const state = await getState();
    const target = allTargets(await getSettings()).find((g) => g.id === groupId);
    if (state.pausedUntil > Date.now() && (!target || isFacebookFamily(target.platform))) return { ok: false, error: state.pausedReason };
    // « Réessayer » : l'échec d'origine est marqué, son bouton ne revient plus.
    const isFailed = (h) => h.ts === retryOf && h.groupId === groupId && !h.ok;
    if (retryOf) {
      const failed = state.history.find(isFailed);
      if (failed) { failed.retried = true; await saveState(state); }
    }
    const r = await runPost({ manual: true, groupId, cardId });
    if (retryOf) {
      // Le nouvel essai remplace l'échec dans l'historique ; s'il n'a pas eu lieu (déjà occupé…),
      // l'échec retrouve son bouton.
      const fresh = await getState();
      const i = fresh.history.findIndex(isFailed);
      if (i >= 0) {
        if (r?.ts) fresh.history.splice(i, 1); else delete fresh.history[i].retried;
        await saveState(fresh);
      }
    }
    return r;
  },
  importGroups,
  async fbAccount() { return getFbAccount(); },
  // Comptes attendus, réseau par réseau (Facebook pour le profil et les Pages).
  async platformAccounts() { return { facebook: await getFbAccount(), ...(await getPlatformAccounts()) }; },
  detectPlatformAccount,
  importFbPages,
  importList,
  // Page Facebook ajoutée par son nom : identifiant numérique et nom, lus sur la page publique.
  async resolveFbPage({ input }) {
    const parsed = parseTarget('fbpage', input);
    if (!parsed) throw new Error(t('errBadTarget'));
    if (!parsed.vanity) return { id: parsed.id, pageId: parsed.id };
    const page = await resolveFbPageId(parsed.id);
    return { id: parsed.id, pageId: page.id, name: page.name };
  },
  async resumePlatform({ platform }) {
    const state = await getState();
    if (state.pausedPlatforms?.[platform]) {
      delete state.platformErrors?.[platform];
      delete state.pausedPlatforms[platform];
      await saveState(state);
      log('info', 'schedule', t('logResumedPlatform', platformName(platform)), { platform });
    }
    return true;
  },
  async renderTest({ slug, key = null }) {
    const settings = await getSettings();
    const entry = key ? allTargets(settings).find((g) => g.id === key) : null;
    return renderCardImage(withCustom(settings, entry?.group || entry?.target), slug);
  },
  // Réglages modifiés dans la page des options : envoyés au compte.
  async pushConfig({ now = false } = {}) { return schedulePush(now ? 0 : 2000); },
  // Après la connexion : garder les réglages du compte, ou envoyer ceux de cette extension.
  async resolveLinkChoice({ choice }) {
    if (!(await getRemote()).pendingChoice || !['local', 'server'].includes(choice)) throw new Error(t('configConflict'));
    const r = await configApi('');
    if (!r || r.data.retired) throw new Error(t('accountRevoked'));
    if (choice === 'local') {
      if (!await uploadLocalChoice(r.data)) throw new Error(t('configConflict'));
    } else {
      await chrome.storage.local.remove('uploadOnLink');
      if (!await applyConfigResponse(r.data, { force: true, chooseServer: true })) throw new Error(t('configConflict'));
    }
    return true;
  },
  async accountStatus() {
    const account = await getAccount();
    if (!account) return null;
    const state = await getState();
    const { token, ...rest } = account; // le jeton ne sort pas du service worker
    const remote = await getRemote();
    return {
      ...rest, pending: pendingPosts(state.history, account.syncedTs || 0).length,
      remote: { managed: (remote.rev || 0) > 0, rev: remote.rev || 0, checkedAt: remote.checkedAt || null, error: remote.error || null, pendingChoice: !!remote.pendingChoice },
    };
  },
  // Ouvre « Mon compte » sur le site : connexion ou inscription, puis liaison automatique.
  async accountConnect() {
    const settings = await getSettings();
    const url = safeHttpsUrl(`${settings.siteUrl}/${settings.locale}/account?connect=extension`, ALLOWED_SITE_HOSTS);
    if (!url) throw new Error(t('errUnknown'));
    await chrome.tabs.create({ url, active: true });
    return true;
  },
  async listProfiles() {
    const current = await getDeviceId();
    const r = await configApi('?profiles=1');
    if (!r || r.data.retired) throw new Error(t('accountRevoked'));
    const profiles = r.data.profiles || [];
    if (!profiles.some((p) => p.id === current)) {
      profiles.unshift({ id: current, name: (await getDeviceName()).fallback, accounts: {}, count: 0 });
    }
    return { current, profiles, revision: r.data.revision };
  },
  async copyProfile({ source, baseRevision }) {
    if (postInFlight || configSyncing || pushTimer && batch) throw new Error(t('errBusy'));
    postInFlight = true;
    try {
      await pushing.catch(() => {});
      if ((await getRemote()).pendingChoice) throw new Error(t('linkChoiceTitle'));
      const r = await configApi('/copy', { method: 'POST', body: { source, baseRevision } });
      if (!r || r.data.retired) throw new Error(t('accountRevoked'));
      if (r.status === 409) {
        await applyConfigResponse(r.data);
        throw new Error(t('configConflict'));
      }
      if (r.data.config?.enabled !== false) throw new Error(t('errUnknown'));
      await applyConfigResponse(r.data, { force: true });
      await reportDevice({ force: true }).catch(() => {});
      return true;
    } finally {
      postInFlight = false;
    }
  },
  async accountSync() {
    const a = await syncAccount();
    if (a && !a.revoked) await syncConfigNow(true); // clic sur « Charger la config » : on réapplique même à version égale
    return a ? { lastError: a.lastError || (await getRemote()).error || null, revoked: !!a.revoked } : null;
  },
  // Réseaux autorisés : renvoyé au compte juste après un clic « Autoriser » dans la fenêtre.
  async permissionsChanged() { await reportDevice(); return true; },
  deviceName: () => getDeviceName(),
  async setDeviceName({ name = '' } = {}) {
    await chrome.storage.local.set({ deviceName: String(name).trim().slice(0, 40) });
    if (await getAccount()) await reportDevice({ force: true }).catch(() => {});
    return getDeviceName();
  },
  async accountLogout() {
    const account = await getAccount();
    if (account?.token) {
      await unlinked(account, { revoked: false });
      await revoke(account.token);
    }
    return true;
  },
  async logs() { return getLogs(); },
  async clearLogs() { await clearLogs(); return true; },
  async logsText() { return formatLogs(await getLogs(), (ts) => new Date(ts).toLocaleString(chrome.i18n.getUILanguage())); },
  async clearHistory() {
    const state = await getState();
    state.history = [];
    state.cardRounds = {};
    await saveState(state);
    updateBadge();
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Le site ne peut demander qu'un partage, une liaison ou un import ; les autres actions viennent des pages de l'extension.
  const viaSite = !!sender?.tab && !sender.url?.startsWith(chrome.runtime.getURL(''));
  if (viaSite && msg?.type === 'publishClicked' && sender.frameId === 0 && isPlatformUrl(sender.url || '')) {
    clickedTabs.add(sender.tab.id);
    sendResponse({ ok: true });
    return false;
  }
  if (viaSite && msg?.type === 'postWindowFocus' && sender.frameId === 0 && isPlatformUrl(sender.url || '')) {
    focusPostWindow(sender.tab, !!msg.on).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'profileFromSite') {
    Promise.all([getDeviceId(), getAccount()]).then(([deviceId, account]) =>
      sendResponse({ ok: true, deviceId, linked: !!account?.token })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'linkAccount') {
    linkAccount(msg).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'importFromSite') {
    importFromSite(msg).then((data) => sendResponse({ ok: true, ...data })).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'controlFromSite') {
    controlFromSite(msg.action).then(sendResponse).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'syncFromSite') {
    // Au plus une relecture toutes les 5 s, quoi que demande la page.
    const now = Date.now();
    if (now - lastSiteSync >= 5000) { lastSiteSync = now; syncConfigNow().catch(() => {}); }
    sendResponse({ ok: true });
    return false;
  }
  if (viaSite && fromSite(sender) && msg?.type === 'unlinkAccount') {
    unlinkFromSite().then((ok) => sendResponse({ ok })).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (viaSite) {
    if (msg?.type !== 'shareFromSite' || !fromSite(sender)) return false;
    shareFromSite(msg).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  const fn = handlers[msg?.type];
  if (!fn) return false;
  Promise.resolve(fn(msg))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
