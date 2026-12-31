import { getSettings, saveSettings, getState, DEFAULT_TEMPLATE, POST_LOCALES } from '../lib/settings.js';
import { renderTemplate, styleQuery, DEFAULT_STYLE, netPlan, plannedPerDay } from '../lib/scheduler.js';
import { mergePending } from '../lib/pending.js';
import { customParts } from '../lib/custom.js';
import { ALLOWED_SITE_HOSTS, FB_URL_HOSTS, groupIdFromUrl, isValidGroupId, safeHttpsUrl } from '../lib/security.js';
import { PLATFORMS, PLATFORM_IDS, parseTarget, targetKey } from '../lib/platforms.js';
import { filterLogs, formatLogs, LOGS_KEY } from '../lib/logs.js';
import { send, fmtTime, el, historyLabelEl, retryButtonEl, postLinkEl, connectAccount, accountTotals, renderPermissionButtons } from './common.js';
import { t, uiLang, applyI18n } from '../lib/i18n.js';

applyI18n();

const $ = (id) => document.getElementById(id);
// Noms courts des jours dans la langue du navigateur (2024-01-07 était un dimanche).
const DAYS = [0, 1, 2, 3, 4, 5, 6].map((d) => new Date(2024, 0, 7 + d).toLocaleDateString(uiLang(), { weekday: 'short' }));
let settings;
let feed = null;
let previewCard = null;

function toast(text = t('saved')) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('toast').classList.remove('show'), 1200);
}

const pName = (p) => t(`platform_${p}`);
const LIST_IMPORT = ['pinterest', 'whatsapp', 'telegram']; // réseaux dont la liste s'importe
// Réseau choisi dans la liste : seules ses lignes sont affichées (« Tous les réseaux » : toutes).
const netFilter = () => $('tPlatform')?.value || 'all';
const shownNet = (p) => netFilter() === 'all' || netFilter() === p;
// Cases du tableau : sélection pour « Retirer la sélection » (pas enregistrée). Toute ligne de la liste publie.
const selected = new Set();
const rowKey = (x) => (x.key ? x.key : 'g:' + x.id);
const visibleRows = () => [...(shownNet('fbgroup') ? settings.groups : []), ...settings.targets.filter((x) => shownNet(x.platform))];
let accounts = {};
const acctLabel = (a) => (a ? (a.name && a.name !== a.id ? `${a.name} (${a.id})` : a.id) : '');
let scope = ''; // '' = par défaut ; 'g:<id>' = groupe ; sinon clé d'une cible (« x:me »…)

const isRemote = () => !!document.body.dataset.remote;

// Rien n'est enregistré avant un clic sur « Enregistrer » : les changements restent dans la page.
let base; // réglages enregistrés, tels qu'ils étaient au dernier chargement
let dirty = false;
let saving = false;
let needReschedule = false;

function setDirty(on) {
  dirty = on;
  if (!on) needReschedule = false;
  $('saveBar').hidden = !on;
}
/** Réglages enregistrés relus ; les changements en attente sont abandonnés. */
async function reload() {
  settings = await getSettings(); // valeurs bornées
  base = structuredClone(settings);
  setDirty(false);
}
function redraw() {
  bindFields(); bindStyle(); renderCats(); renderGroups(); renderTargets(); refreshScoped();
}
/** Actions qui lisent les réglages enregistrés (essai, import, compte) : enregistrer ou annuler d'abord. */
function blockedByUnsaved(say) {
  if (dirty) say(t('saveFirst'), true);
  return dirty;
}

/** Change les réglages de la page ; now : enregistre tout de suite (imports). */
async function persist({ reschedule = false, now = false } = {}) {
  needReschedule ||= reschedule;
  if (now) await commit(); else setDirty(true);
}

async function commit() {
  saving = true;
  let reschedule;
  try {
    const stored = await getSettings();
    const next = mergePending(base, settings, stored);
    next.enabled = stored.enabled; // Démarrer/Pause se gère depuis la fenêtre de l'extension
    await saveSettings(next);
    reschedule = needReschedule;
    await reload();
  } finally { saving = false; }
  // Extension liée à un compte : la modification part aussi sur le site (après quelques secondes).
  if (isRemote()) send('pushConfig').catch((e) => toast(e.message));
  if (reschedule) await send('reschedule').catch(() => {});
  toast();
}

$('saveSettings').addEventListener('click', async () => {
  $('saveSettings').disabled = $('cancelSettings').disabled = true;
  try { await commit(); redraw(); } catch (e) { toast(e.message); }
  $('saveSettings').disabled = $('cancelSettings').disabled = false;
});
$('cancelSettings').addEventListener('click', async () => {
  await reload();
  groupMsg(''); targetMsg('');
  redraw();
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

// ---------- Groupes ----------

// Essais en cours (« Tester ») : les listes sont redessinées pendant la publication, le bouton
// doit donc retrouver son état « en cours » à chaque dessin.
const testing = new Set();
function setBusy(btn, busy, label) {
  btn.classList.toggle('busy', busy);
  btn.setAttribute('aria-busy', String(busy));
  if ('disabled' in btn) btn.disabled = busy; else btn.setAttribute('aria-disabled', String(busy));
  btn.textContent = busy ? t('runningNow') : label;
}
function testButton(className, i, key) {
  const btn = el('button', { className, dataset: { i: String(i) }, textContent: t('testGroup') });
  if (testing.has(key)) setBusy(btn, true);
  return btn;
}
/** Publie tout de suite sur une cible ; le bouton redevient normal même en cas d'échec. */
async function runTest(btn, key, name, say, rerender) {
  if (testing.has(key) || blockedByUnsaved(say)) return;
  testing.add(key);
  setBusy(btn, true);
  say(t('testPosting', name));
  try {
    const r = await send('postNow', { groupId: key });
    say(r.unconfirmed ? t('pillUnconfirmed') : r.ok ? (r.dryRun ? t('dryRunFilled') : t('posted')) : t('failedStep', r.step, r.error), !r.ok);
  } catch (err) { say(err.message, true); } finally {
    testing.delete(key);
    setBusy(btn, false, t('testGroup'));
  }
  rerender();
  renderHistory();
}

async function renderGroups() {
  const state = await getState();
  renderNets();
  const last = (id) => Math.max(0, ...state.history.filter((h) => h.groupId === id && h.ok && !h.unconfirmed && !h.dryRun).map((h) => h.ts));
  const tbody = $('groups');
  if (!settings.groups.length) {
    tbody.replaceChildren();
    syncAllGroups();
    renderTargets(); // message « aucune cible » si tout est vide
    return;
  }
  const fb = accounts.facebook;
  const rows = settings.groups.map((g, i) => {
    const href = safeHttpsUrl(g.url, FB_URL_HOSTS) || `https://www.facebook.com/groups/${encodeURIComponent(g.id)}/`;
    const lastTs = last(g.id);
    return el(
      'tr',
      { hidden: !shownNet('fbgroup') },
      el('td', {}, el('input', { type: 'checkbox', className: 'g-enable', checked: selected.has('g:' + g.id), dataset: { k: 'g:' + g.id } })),
      el('td', { textContent: pName('fbgroup') }),
      el('td', {}, el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: g.name }), partsEl(g)),
      el('td', { dir: 'auto' },
        el('span', { className: fb ? '' : 'muted', textContent: fb ? acctLabel(fb) : t('accountNotDetected') })),
      el('td', { className: 'muted', textContent: lastTs ? fmtTime(lastTs) : '–' }),
      el(
        'td',
        { className: 'row', style: 'justify-content:end' },
        customBtn('g-custom', 'g:' + g.id, g),
        testButton('g-test', i, g.id),
        el('button', { className: 'g-del danger', dataset: { i: String(i) }, textContent: t('removeGroup') }),
      ),
    );
  });
  tbody.replaceChildren(...rows);
  syncAllGroups();
  fillScopes();
}

/** Case « Tous » de l'en-tête : cochée, décochée ou intermédiaire selon les lignes affichées sélectionnées. */
function syncAllGroups() {
  for (const k of [...selected]) if (!settings.groups.some((g) => 'g:' + g.id === k) && !settings.targets.some((x) => x.key === k)) selected.delete(k);
  const rows = visibleRows();
  const on = rows.filter((x) => selected.has(rowKey(x))).length;
  $('allGroups').checked = rows.length > 0 && on === rows.length;
  $('allGroups').indeterminate = on > 0 && on < rows.length;
  $('allGroups').disabled = rows.length === 0;
  $('groupCount').textContent = selected.size ? t('rowsSelected', selected.size) : '';
  $('removeAllGroups').disabled = selected.size === 0;
  const signature = JSON.stringify([...selected]);
  if (removeAllArmed && armedSelection !== signature) {
    clearTimeout(removeAllArmed);
    removeAllArmed = null;
  }
  if (!removeAllArmed) $('removeAllGroups').textContent = t('removeGroup');
}

// « Retirer la sélection » : un premier clic demande confirmation, le second retire les lignes cochées.
let removeAllArmed = null;
let armedSelection = '';
$('removeAllGroups').addEventListener('click', async () => {
  const btn = $('removeAllGroups');
  if (!selected.size) return;
  if (!removeAllArmed) {
    armedSelection = JSON.stringify([...selected]);
    btn.textContent = uiLang() === 'fr' ? `Retirer ${selected.size} destination${selected.size > 1 ? 's' : ''} ?` : t('confirmRemoveSelected', selected.size);
    removeAllArmed = setTimeout(() => { removeAllArmed = null; btn.textContent = t('removeGroup'); }, 5000);
    return;
  }
  clearTimeout(removeAllArmed);
  removeAllArmed = null;
  btn.textContent = t('removeGroup');
  const n = selected.size;
  settings.groups = settings.groups.filter((g) => !selected.has('g:' + g.id));
  settings.targets = settings.targets.filter((x) => !selected.has(x.key));
  selected.clear();
  await persist({ reschedule: true });
  renderGroups();
  renderTargets();
  groupMsg(t('rowsRemoved', n));
});

$('allGroups').addEventListener('change', () => {
  const on = $('allGroups').checked;
  visibleRows().forEach((x) => { if (on) selected.add(rowKey(x)); else selected.delete(rowKey(x)); }); // lignes affichées seulement
  renderGroups();
  renderTargets();
});

// Compte Facebook avec lequel l'extension publie (celui des groupes importés).
async function renderFbAccount(account) {
  if (account === undefined) account = await send('fbAccount').catch(() => null);
  $('fbAccount').textContent = account
    ? t('fbAccountIs', account.name ? `${account.name} (${account.id})` : account.id)
    : t('fbAccountNone');
}
renderFbAccount();
// Ce compte est retenu, pas relu en continu : se connecter à un autre compte sur Facebook ne le
// change pas. Ce bouton le relit sans réimporter les groupes.
$('fbAccountChange').addEventListener('click', async () => {
  $('fbAccountChange').disabled = true;
  await detectAccount('fbgroup', true, groupMsg);
  $('fbAccountChange').disabled = false;
});

function groupMsg(text, isError = false) {
  $('groupMsg').textContent = text;
  $('groupMsg').className = 'small ' + (isError ? 'error' : 'muted');
}

$('groups').addEventListener('change', async (e) => {
  if (!e.target.classList.contains('g-enable')) return;
  if (e.target.checked) selected.add(e.target.dataset.k); else selected.delete(e.target.dataset.k);
  syncAllGroups();
});
$('groups').addEventListener('click', async (e) => {
  const i = +e.target.dataset.i;
  if (e.target.classList.contains('g-del')) {
    settings.groups.splice(i, 1);
    await persist({ reschedule: true });
    renderGroups();
  } else if (e.target.classList.contains('g-test')) {
    const g = settings.groups[i];
    await runTest(e.target, g.id, g.name, groupMsg, renderGroups);
  }
});

$('addGroup').addEventListener('click', async () => {
  const url = $('groupUrl').value.trim();
  const id = groupIdFromUrl(url);
  if (!id) return groupMsg(t('badGroupUrl'), true);
  if (settings.groups.some((g) => g.id === id)) return groupMsg(t('groupExists'), true);
  settings.groups.push({ id, name: $('groupName').value.trim().slice(0, 120) || id, url: `https://www.facebook.com/groups/${id}/`, enabled: true });
  $('groupUrl').value = $('groupName').value = '';
  groupMsg('');
  await persist({ reschedule: true });
  renderGroups();
});

$('importGroups').addEventListener('click', async () => {
  if (blockedByUnsaved(groupMsg)) return;
  $('importGroups').disabled = true;
  groupMsg(t('readingGroups'));
  try {
    const res = await send('importGroups');
    const list = res.groups;
    let added = 0;
    if (res.remote) {
      const before = settings.groups.length;
      await reload();
      added = settings.groups.length - before;
    }
    for (const g of res.remote ? [] : list) {
      const id = String(g?.id || '');
      if (!isValidGroupId(id)) continue;
      const name = String(g.name || id).slice(0, 120);
      const known = settings.groups.find((x) => x.id === id);
      if (known) { known.name = name; continue; } // nom corrigé si Facebook l'affiche autrement
      // Groupes importés cochés d'office : la case « Tous » de la liste les décoche d'un coup.
      settings.groups.push({ id, name, url: `https://www.facebook.com/groups/${id}/`, enabled: true });
      added++;
    }
    await persist({ reschedule: true, now: true });
    groupMsg(t('groupsImported', list.length, added) + (res.changed ? ' ' + t('fbAccountChanged') : ''));
    renderFbAccount(res.account);
  } catch (e) { groupMsg(e.message, true); }
  $('importGroups').disabled = false;
  renderGroups();
});

// ---------- Autres réseaux ----------
// Le geste utilisateur reste nécessaire. On ne demande que les domaines des réseaux pris en charge.
const BASE_ORIGINS = chrome.runtime.getManifest().host_permissions;
async function refreshAccess() {
  const pending = [];
  for (const [key, network] of Object.entries(PLATFORMS)) {
    if (network.hosts.length && !await chrome.permissions.contains({ origins: network.hosts })) pending.push(key);
  }
  // Safari n'accorde rien à l'installation, pas même Facebook et hadithshare.com.
  const base = await chrome.permissions.contains({ origins: BASE_ORIGINS });
  $('networkAccess').hidden = base && !pending.length;
  $('accessList').textContent = [...(base ? [] : ['HadithShare', 'Facebook']), ...pending.map(pName)].join(' · ');
}
$('allowNetworks').addEventListener('click', async () => {
  const origins = [...new Set([...BASE_ORIGINS, ...Object.values(PLATFORMS).flatMap((p) => p.hosts)])];
  const ok = await chrome.permissions.request({ origins }).catch(() => false);
  if (ok) {
    await refreshAccess();
    send('permissionsChanged').catch(() => {});
    renderAccount();
  } else toast(t('permissionDenied', t('allNetworks')));
});
chrome.permissions.onAdded?.addListener(refreshAccess);
chrome.permissions.onRemoved?.addListener(refreshAccess);
refreshAccess();

function targetMsg(text, isError = false) {
  $('tMsg').textContent = text;
  $('tMsg').className = 'small ' + (isError ? 'error' : 'muted');
}

function syncTargetForm() {
  const p = $('tPlatform').value;
  $('targetsCard').dataset.p = p;
  if (settings) { renderGroups(); renderTargets(); } // lignes du réseau choisi
  if (p === 'all') {
    $('tHelp').textContent = t('allNetworksHelp');
    $('tImportPages').hidden = true;
    $('tImportList').hidden = true;
    return;
  }
  if (p === 'fbgroup') {
    $('tHelp').textContent = t('targetHelp_fbgroup');
    $('tImportPages').hidden = true;
    $('tImportList').hidden = true;
    return;
  }
  const P = PLATFORMS[p];
  $('tValue').hidden = !P.multi;
  $('tValue').value = '';
  $('tValue').placeholder = P.multi ? t(`targetPh_${p}`) : '';
  $('tHelp').textContent = t(`targetHelp_${p}`);
  $('tImportPages').hidden = p !== 'fbpage';
  $('tImportList').hidden = !LIST_IMPORT.includes(p);
  if (LIST_IMPORT.includes(p)) $('tImportList').textContent = t(`importList_${p}`);
}

// Compte attendu sur chaque réseau (Facebook pour le profil et les Pages).
const acctKey = (p) => (PLATFORMS[p]?.family === 'facebook' ? 'facebook' : p);
async function loadAccounts() { accounts = (await send('platformAccounts').catch(() => null)) || {}; }

/** Lit le compte connecté sur le réseau et dit à l'utilisateur lequel sera utilisé. */
async function detectAccount(p, replace = false, say = targetMsg) {
  say(t('detectingAccount', pName(p)));
  try {
    const r = await send('detectPlatformAccount', { platform: p, replace });
    await loadAccounts();
    if (r.expected && r.account && r.expected.id !== r.account.id) {
      say(t('accountMismatch', pName(p), acctLabel(r.account), acctLabel(r.expected)), true);
    } else {
      say(t('accountDetected', pName(p), acctLabel(r.expected || r.account)));
    }
  } catch (e) { say(e.message, true); }
  renderTargets();
}

async function renderTargets() {
  const state = await getState();
  renderNets();
  const last = (key) => Math.max(0, ...state.history.filter((h) => h.groupId === key && h.ok && !h.unconfirmed && !h.dryRun).map((h) => h.ts));
  const paused = Object.entries(state.pausedPlatforms || {});
  $('tPaused').replaceChildren(...paused.map(([p, info]) => el(
    'div', { className: 'notice small', style: 'margin:6px 0' },
    t('platformPausedLine', pName(p), String(info?.reason || '')), ' ',
    el('button', { className: 't-resume', dataset: { p }, textContent: t('resumePlatform') }),
  )));
  const tbody = $('targets');
  syncAllGroups();
  // Même sans cible, il reste le choix par défaut et les éventuels groupes.
  fillScopes();
  if (!settings.targets.length) {
    const msg = !settings.groups.length ? 'noTargets' : !visibleRows().length ? 'noTargetsNet' : null;
    tbody.replaceChildren(msg ? el('tr', {}, el('td'), el('td', { className: 'muted', colspan: '5', textContent: t(msg) })) : '');
    return;
  }
  const none = !visibleRows().length && netFilter() !== 'all'
    ? [el('tr', {}, el('td'), el('td', { className: 'muted', colspan: '5', textContent: t('noTargetsNet') }))] : [];
  tbody.replaceChildren(...none, ...settings.targets.map((tg, i) => {
    const lastTs = last(tg.key);
    const acct = accounts[acctKey(tg.platform)];
    return el(
      'tr', { hidden: !shownNet(tg.platform) },
      el('td', {}, el('input', { type: 'checkbox', className: 't-enable', checked: selected.has(tg.key), dataset: { k: tg.key } })),
      el('td', { textContent: pName(tg.platform) }),
      el('td', { dir: 'auto' }, tg.name, partsEl(tg)),
      el('td', { dir: 'auto' },
        el('span', { className: acct ? '' : 'muted', textContent: acct ? acctLabel(acct) : t('accountNotDetected') }), ' ',
        el('button', { className: 't-acct small', dataset: { p: tg.platform }, title: t('changeAccountTitle'), textContent: t('changeAccount') })),
      el('td', { className: 'muted', textContent: lastTs ? fmtTime(lastTs) : '–' }),
      el('td', { className: 'row', style: 'justify-content:end' },
        customBtn('t-custom', tg.key, tg),
        testButton('t-test', i, tg.key),
        el('button', { className: 't-del danger', dataset: { i: String(i) }, textContent: t('removeGroup') })),
    );
  }));
}

$('tPlatform').replaceChildren(new Option(t('allNetworks'), 'all'), ...['fbgroup', ...PLATFORM_IDS].map((p) => new Option(pName(p), p)));
$('tPlatform').addEventListener('change', () => {
  selected.clear();
  syncTargetForm();
});
syncTargetForm();

$('tAdd').addEventListener('click', async () => {
  const p = $('tPlatform').value;
  const P = PLATFORMS[p];
  // Demande de permission en premier : elle exige le clic de l'utilisateur.
  if (P.hosts.length) {
    const granted = await chrome.permissions.request({ origins: P.hosts }).catch(() => false);
    if (!granted) return targetMsg(t('permissionDenied', pName(p)), true);
  }
  const value = $('tValue').value.trim();
  // Pages Facebook : plusieurs d'un coup, séparées par des virgules ou des retours à la ligne.
  const raws = p === 'fbpage' ? value.split(/[\s,;]+/).filter(Boolean) : [value];
  const added = [];
  $('tAdd').disabled = true;
  try {
    for (const raw of raws.length ? raws : ['']) {
      const parsed = parseTarget(p, raw);
      if (!parsed) { targetMsg(t('errBadTarget'), true); continue; }
      const key = targetKey(p, parsed.id);
      if (settings.targets.some((x) => x.key === key)) { targetMsg(t('targetExists'), true); continue; }
      const target = { platform: p, id: parsed.id, key, name: P.multi ? parsed.id : t('myAccount'), enabled: true };
      if (p === 'fbpage') {
        targetMsg(t('readingPage'));
        try {
          const page = await send('resolveFbPage', { input: raw });
          target.pageId = page.pageId;
          if (page.name) target.name = page.name;
        } catch (e) { targetMsg(e.message, true); continue; }
      }
      settings.targets.push(target);
      added.push(target);
    }
  } finally { $('tAdd').disabled = false; }
  if (!added.length) return;
  await persist({ reschedule: true });
  syncTargetForm();
  renderTargets();
  targetMsg(t('targetAdded', pName(p)));
  // Compte connecté sur ce réseau : retenu (s'il n'y en a pas encore) et affiché.
  await detectAccount(p);
});

$('tImportPages').addEventListener('click', async () => {
  if (blockedByUnsaved(targetMsg)) return;
  $('tImportPages').disabled = true;
  targetMsg(t('readingPages'));
  try {
    const granted = await chrome.permissions.request({ origins: PLATFORMS.fbpage.hosts }).catch(() => false);
    if (!granted) throw new Error(t('permissionDenied', pName('fbpage')));
    const res = await send('importFbPages');
    let added = 0;
    if (res.remote) {
      const before = settings.targets.length;
      await reload();
      added = settings.targets.length - before;
    }
    for (const pg of res.remote ? [] : res.pages) {
      const key = targetKey('fbpage', pg.id);
      const known = settings.targets.find((x) => x.key === key);
      if (known) { if (pg.name) known.name = pg.name; continue; }
      const target = { platform: 'fbpage', id: pg.id, key, name: pg.name || pg.id, enabled: true };
      if (!pg.vanity) target.pageId = pg.id; // nom de Page : l'identifiant numérique est lu à la première publication
      settings.targets.push(target);
      added++;
    }
    await persist({ reschedule: true, now: true });
    await loadAccounts();
    targetMsg(t('pagesImported', res.pages.length, added));
  } catch (e) { targetMsg(e.message, true); }
  $('tImportPages').disabled = false;
  renderTargets();
});

// Tableaux Pinterest, groupes WhatsApp, groupes et chaînes Telegram : lus dans la page du réseau.
async function importListFor(p) {
  if (blockedByUnsaved(targetMsg)) return;
  $('tImportList').disabled = true;
  targetMsg(t('readingList', pName(p)));
  try {
    const granted = await chrome.permissions.request({ origins: PLATFORMS[p].hosts }).catch(() => false);
    if (!granted) throw new Error(t('permissionDenied', pName(p)));
    const res = await send('importList', { platform: p });
    let added = 0;
    if (res.remote) {
      const before = settings.targets.length;
      await reload();
      added = settings.targets.length - before;
    }
    for (const it of res.remote ? [] : res.items) {
      const key = targetKey(p, it.id);
      const known = settings.targets.find((x) => x.key === key);
      if (known) { if (it.name) known.name = it.name; continue; }
      settings.targets.push({ platform: p, id: it.id, key, name: it.name || it.id, enabled: true });
      added++;
    }
    await persist({ reschedule: true, now: true });
    const done = t('listImported', String(res.items.length), String(added));
    // Compte connecté sur ce réseau : lu tout de suite (colonne « Compte »), comme à l'ajout d'une cible.
    if (!accounts[p]) await detectAccount(p);
    const acct = accounts[p];
    if (acct) targetMsg(`${done} ${t('accountDetected', pName(p), acctLabel(acct))}`);
    else targetMsg(`${done} ${$('tMsg').textContent}`, true); // compte non lu : raison affichée
  } catch (e) { targetMsg(e.message, true); }
  $('tImportList').disabled = false;
  renderTargets();
}
$('tImportList').addEventListener('click', () => importListFor($('tPlatform').value));

$('targets').addEventListener('change', async (e) => {
  if (!e.target.classList.contains('t-enable')) return;
  if (e.target.checked) selected.add(e.target.dataset.k); else selected.delete(e.target.dataset.k);
  syncAllGroups();
});
$('targets').addEventListener('click', async (e) => {
  if (e.target.classList.contains('t-acct')) {
    e.target.disabled = true;
    await detectAccount(e.target.dataset.p, true);
    return;
  }
  const i = +e.target.dataset.i;
  if (e.target.classList.contains('t-del')) {
    settings.targets.splice(i, 1);
    await persist({ reschedule: true });
    renderTargets();
  } else if (e.target.classList.contains('t-test')) {
    const tg = settings.targets[i];
    await runTest(e.target, tg.key, `${pName(tg.platform)} · ${tg.name}`, targetMsg, renderTargets);
  }
});
$('tPaused').addEventListener('click', async (e) => {
  if (!e.target.classList.contains('t-resume')) return;
  await send('resumePlatform', { platform: e.target.dataset.p });
  renderTargets();
});

// ---------- Catégories ----------

function renderCats() {
  if (!feed) return;
  const roots = feed.categories.filter((c) => !c.parent_id);
  // Aucune catégorie choisie = toutes : toutes les cases sont alors cochées.
  const cats = catsOf();
  const all = !cats.length;
  const chosen = new Set(cats);
  const locked = !catsEditable();
  const nodes = [];
  const makeBox = (c, cls = '') => el(
    'label',
    { className: cls || undefined },
    el('input', { type: 'checkbox', value: String(c.id), checked: all || chosen.has(c.id), disabled: locked }),
    ` ${String(c.title ?? '')} `,
    el('span', { className: 'muted small', textContent: `(${Number(c.count) || 0})` }),
  );
  for (const r of roots) {
    nodes.push(makeBox(r));
    for (const k of feed.categories.filter((c) => c.parent_id === r.id)) {
      nodes.push(makeBox(k, 'child'));
    }
  }
  $('cats').replaceChildren(...nodes);
  $('allCats').disabled = locked;
  syncAllCats();
}

/** Case « Toutes » : cochée si toutes les catégories le sont, intermédiaire si une partie. */
function syncAllCats() {
  const boxes = [...$('cats').querySelectorAll('input')];
  const on = boxes.filter((b) => b.checked).length;
  $('allCats').checked = boxes.length > 0 && on === boxes.length;
  $('allCats').indeterminate = on > 0 && on < boxes.length;
}

// Enregistre les cases cochées. Toutes cochées = [] (toutes, y compris les catégories ajoutées
// plus tard sur le site). Aucune cochée : rien n'est enregistré tant qu'on n'en coche pas une.
async function saveCats() {
  const boxes = [...$('cats').querySelectorAll('input')];
  const checked = boxes.filter((b) => b.checked).map((b) => +b.value);
  syncAllCats();
  if (!checked.length || !catsEditable()) return;
  const value = checked.length === boxes.length ? [] : checked;
  const e = scopeEntry();
  if (e) e.custom.categories = value;
  else settings.categories = value;
  await persist();
  pickPreview();
}
$('cats').addEventListener('change', saveCats);
$('allCats').addEventListener('change', () => {
  const on = $('allCats').checked;
  $('cats').querySelectorAll('input').forEach((b) => { b.checked = on; });
  saveCats();
});

async function loadFeed(force = false) {
  $('feedInfo').textContent = t('loading');
  try {
    feed = await send('feed', { force });
    const withImage = feed.cards.filter((c) => c.image_url).length;
    $('feedInfo').textContent = t('cardsCount', feed.cards.length, withImage);
    $('feedInfo').className = 'small muted';
    renderCats();
    pickPreview();
  } catch (e) {
    feed = null;
    $('feedInfo').textContent = e.message;
    $('feedInfo').className = 'small error';
    $('cats').replaceChildren(el('span', { className: 'error', textContent: t('catsLoadFailed') }));
  }
}

// ---------- Aperçu ----------

function pickPreview() {
  if (!feed) return;
  const wanted = new Set(catsOf());
  const pool = feed.cards.filter((c) => !wanted.size || c.category_ids.some((id) => wanted.has(id)));
  previewCard = pool[Math.floor(Math.random() * pool.length)] || null;
  renderPreview();
  updateStylePreview();
}

function renderPreview() {
  if (!previewCard) { $('preview').textContent = t('noCardsInCats'); return; }
  const c = txt();
  const text = renderTemplate(c.template, previewCard, {
    hashtags: c.hashtags,
    includeLink: c.mode !== 'text',
    locale: settings.locale,
    original: settings.locale === 'ar',
  });
  const img = c.mode === 'image' ? '\n\n' + t('imageAttached') : '';
  $('preview').textContent = text + img;
}
$('shuffle').addEventListener('click', (e) => { e.preventDefault(); pickPreview(); });

// ---------- Champs simples ----------

function bindFields() {
  $('locale').replaceChildren(...Object.entries(POST_LOCALES).map(([code, name]) => new Option(name, code)));
  $('locale').value = settings.locale;
  bindPlan();
  bindText();
  $('avoidRepeatDays').value = settings.avoidRepeatDays;
  $('dryRun').checked = settings.safety.dryRun;
  $('foreground').checked = settings.safety.foreground;
  $('ownWindow').checked = settings.safety.ownWindow;
  $('foregroundField').hidden = settings.safety.ownWindow;
  // Firefox et Safari : toujours au premier plan (voir IS_FIREFOX dans background.js).
  if (/^(moz|safari-web)-extension:/.test(chrome.runtime.getURL(''))) { $('foreground').checked = true; $('foreground').disabled = true; $('postWindowHelp').hidden = true; }
  $('maxConsecutiveErrors').value = settings.safety.maxConsecutiveErrors;
  syncTranslateImageField();
}

// ---------- Personnalisation par cible ----------
// « Réglages pour » : par défaut (toutes les cibles) ou une cible précise (groupe, Page, profil…).
// Une cible sans personnalisation suit les réglages par défaut ; cocher « Texte personnalisé » ou
// « Carte personnalisée » part d'une copie des réglages par défaut, modifiable ensuite.

function scopeEntry() {
  if (!scope) return null;
  return scope.startsWith('g:') ? settings.groups.find((g) => 'g:' + g.id === scope) || null : settings.targets.find((x) => x.key === scope) || null;
}
/** Objet modifié par l'éditeur de texte : { mode, template, hashtags }. */
const txt = () => scopeEntry()?.custom?.text || settings;
/** Style de carte modifié par l'éditeur : { style, translate }. */
function sty() {
  const c = scopeEntry()?.custom;
  return c?.style ? { style: c.style, translate: !!c.translateImage } : { style: settings.cardStyle, translate: !!settings.translateImage };
}
const textEditable = () => !scope || !!scopeEntry()?.custom?.text;
const styleEditable = () => !scope || !!scopeEntry()?.custom?.style;
/** Langue des cartes de la ligne choisie (avec sa carte personnalisée), sinon celle par défaut. */
const curLocale = () => (scopeEntry()?.custom?.style && scopeEntry().custom.locale) || settings.locale;
/** Catégories de la ligne choisie si elle en a, sinon celles par défaut ([] = toutes). */
const catsOf = () => (Array.isArray(scopeEntry()?.custom?.categories) ? scopeEntry().custom.categories : settings.categories);
const catsEditable = () => !scope || Array.isArray(scopeEntry()?.custom?.categories);
const planEditable = () => !scope || !!scopeEntry()?.plan;

const PART_KEYS = { style: 'partStyle', categories: 'partCats', plan: 'partPlan', text: 'partText' };
const partsLabel = (entry) => customParts(entry).map((p) => t(PART_KEYS[p])).join(' · ');
/** Sous le nom d'une ligne : ce qu'elle personnalise (carte, catégories, planning, contenu). */
function partsEl(entry) {
  const label = partsLabel(entry);
  return label ? el('span', { className: 'parts small muted', textContent: `★ ${label}` }) : '';
}
function customBtn(cls, key, entry) {
  const on = customParts(entry).length > 0;
  return el('button', { className: cls + (on ? ' on' : ''), dataset: { key }, title: t('customizeTitle'), textContent: on ? t('customized') : t('customize') });
}
/** Personnalisation vide : retirée, la ligne suit de nouveau les réglages par défaut. */
function tidyCustom(e) {
  if (e.custom && !Object.keys(e.custom).length) delete e.custom;
}

function fillScopes(rebind = false) {
  if (scope && !scopeEntry()) {
    scope = '';
    rebind = true;
  }
  const star = (e) => (customParts(e).length ? ' ★' : '');
  $('scope').replaceChildren(
    new Option(t('scopeDefault'), ''),
    ...settings.groups.map((g) => new Option(`${t('scopeGroup')} · ${g.name}${star(g)}`, 'g:' + g.id)),
    ...settings.targets.map((x) => new Option(`${pName(x.platform)} · ${x.name}${star(x)}`, x.key)),
  );
  $('scope').value = scope;
  if (scope) document.body.dataset.scope = scope; else delete document.body.dataset.scope;
  const label = scope ? partsLabel(scopeEntry()) : '';
  $('scopeSummary').textContent = scope ? (label ? t('scopeCustomized', label) : t('scopeInherits')) : '';
  if (rebind) bindScopeFields();
}

function setScope(key) {
  scope = key || '';
  fillScopes(true);
}

function bindScopeFields() {
  bindText();
  bindStyle();
  bindPlan();
  renderCats();
  pickPreview();
}

/** Après un changement de personnalisation : lignes, sélecteur et résumé à jour. */
function refreshScoped() {
  renderGroups(); renderTargets(); fillScopes();
}

function bindText() {
  const c = txt();
  const e = scopeEntry();
  $('customText').checked = !!e?.custom?.text;
  $('textFields').disabled = !textEditable();
  document.querySelector(`input[name=mode][value=${c.mode}]`).checked = true;
  $('template').value = c.template;
  $('hashtags').value = c.hashtags;
  renderPreview();
}

$('scope').addEventListener('change', () => setScope($('scope').value));

$('customText').addEventListener('change', async () => {
  const e = scopeEntry();
  if (!e) return;
  if ($('customText').checked) e.custom = { ...e.custom, text: { mode: settings.mode, template: settings.template, hashtags: settings.hashtags } };
  else if (e.custom) { delete e.custom.text; tidyCustom(e); }
  await persist();
  refreshScoped(); bindText();
});
$('customStyle').addEventListener('change', async () => {
  const e = scopeEntry();
  if (!e) return;
  if ($('customStyle').checked) e.custom = { ...e.custom, style: { ...DEFAULT_STYLE, ...settings.cardStyle }, translateImage: !!settings.translateImage, locale: settings.locale };
  else if (e.custom) { delete e.custom.style; delete e.custom.translateImage; delete e.custom.locale; tidyCustom(e); }
  await persist();
  refreshScoped(); bindStyle();
});
$('customCats').addEventListener('change', async () => {
  const e = scopeEntry();
  if (!e) return;
  if ($('customCats').checked) e.custom = { ...e.custom, categories: [...settings.categories] };
  else if (e.custom) { delete e.custom.categories; tidyCustom(e); }
  await persist();
  refreshScoped(); renderCats(); pickPreview();
});
$('customPlan').addEventListener('change', async () => {
  const e = scopeEntry();
  if (!e) return;
  const sc = settings.schedule;
  if ($('customPlan').checked) e.plan = { days: [...sc.days], start: sc.start, end: sc.end, perDay: 1 };
  else delete e.plan;
  await persist({ reschedule: true });
  refreshScoped(); bindPlan();
});

// Bouton « Personnaliser » d'une ligne : ouvre les réglages de cette cible.
document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('.g-custom, .t-custom');
  if (!b) return;
  setScope(b.dataset.key);
  $('scopeBar').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

function syncTranslateImageField() {
  $('st-arabic').checked = !(sty().style?.hide || []).includes('arabic');
  $('st-translate-field').hidden = curLocale() === 'ar';
}

$('locale').addEventListener('change', async () => {
  const e = scopeEntry();
  if (e) {
    // Langue propre à la cible (section « Carte » personnalisée).
    if (!e.custom?.style) return;
    e.custom.locale = $('locale').value;
    syncTranslateImageField();
    await persist();
    updateStylePreview();
    renderTargets(); renderGroups();
    return;
  }
  const old = settings.locale;
  settings.locale = $('locale').value;
  if (settings.template === DEFAULT_TEMPLATE[old]) settings.template = DEFAULT_TEMPLATE[settings.locale];
  $('template').value = settings.template;
  syncTranslateImageField();
  await persist();
  updateStylePreview();
  loadFeed(true);
});
// Planning : celui par défaut, ou le planning propre de la ligne choisie (jours, horaires, par jour).
const planObj = () => scopeEntry()?.plan || settings.schedule;
function bindPlan() {
  const sc = settings.schedule;
  const p = planObj();
  $('customPlan').checked = !!scopeEntry()?.plan;
  $('planFields').disabled = !planEditable();
  $('days').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((d) => el(
    'label',
    {},
    el('input', { type: 'checkbox', value: String(d), checked: p.days.includes(d) }),
    ` ${DAYS[d]}`,
  )));
  for (const k of ['start', 'end']) $(k).value = p[k];
  for (const k of ['minGapMinutes', 'jitterPct']) $(k).value = sc[k];
  $('planPerDay').value = scopeEntry()?.plan?.perDay || 1;
  renderNets();
}

// Planning par réseau : publications par jour et par cible, pour les réseaux qui ont des cibles
// (sans planning propre). Les réseaux à une seule cible (mon compte) n'ont que le total par jour.
function planEntries() {
  return [
    ...settings.groups.map((g) => ({ platform: 'fbgroup', enabled: g.enabled, plan: g.plan })),
    ...settings.targets.map((tg) => ({ platform: tg.platform, enabled: tg.enabled, plan: tg.plan })),
  ];
}
function renderNets() {
  const used = new Set(planEntries().filter((e) => !e.plan).map((e) => e.platform));
  const nets = ['fbgroup', ...PLATFORM_IDS.filter((p) => p !== 'fbgroup')].filter((p) => used.has(p));
  const sc = settings.schedule;
  const num = (p, k, v, max) => el('input', { type: 'number', min: '1', max: String(max), value: String(v), className: 'net-in', dataset: { p, k } });
  $('nets').replaceChildren(...nets.map((p) => {
    const n = netPlan(sc, p);
    const multi = p === 'fbgroup' || PLATFORMS[p]?.multi;
    return el('tr', {},
      el('td', {}, pName(p)),
      el('td', {}, num(p, 'perDay', n.perDay, n.max), ' ', el('span', { className: 'small muted', textContent: t('maxN', String(n.max)) })),
      el('td', {}, multi ? num(p, 'perTarget', n.perTarget, n.perDay) : el('span', { className: 'muted', textContent: '–' })),
    );
  }));
  $('netTable').hidden = !nets.length;
  $('netEmpty').hidden = !!nets.length;
  $('netTotal').textContent = nets.length ? t('netTotal', String(plannedPerDay(planEntries(), sc))) : '';
}
$('nets').addEventListener('change', async (e) => {
  const i = e.target.closest('.net-in');
  if (!i) return;
  const { p, k } = i.dataset;
  const sc = settings.schedule;
  const cur = netPlan(sc, p);
  sc.networks = { ...(sc.networks || {}), [p]: { perDay: cur.perDay, perTarget: cur.perTarget, [k]: +i.value || 1 } };
  if (p === 'fbgroup') Object.assign(sc, { postsPerDay: sc.networks.fbgroup.perDay, perGroupPerDay: sc.networks.fbgroup.perTarget });
  await persist({ reschedule: true });
  renderNets();
});
$('days').addEventListener('change', async () => {
  if (!planEditable()) return;
  planObj().days = [...$('days').querySelectorAll('input:checked')].map((i) => +i.value);
  await persist({ reschedule: true });
});
for (const k of ['start', 'end']) {
  $(k).addEventListener('change', async () => {
    if (!planEditable()) return;
    planObj()[k] = $(k).value;
    await persist({ reschedule: true });
    bindPlan();
  });
}
$('planPerDay').addEventListener('change', async () => {
  const e = scopeEntry();
  if (!e?.plan) return;
  e.plan.perDay = +$('planPerDay').value || 1;
  await persist({ reschedule: true });
  bindPlan();
});
for (const k of ['minGapMinutes', 'jitterPct']) {
  $(k).addEventListener('change', async () => {
    settings.schedule[k] = +$(k).value;
    await persist({ reschedule: true });
    $(k).value = settings.schedule[k];
  });
}
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', async () => {
  if (!textEditable()) return;
  txt().mode = r.value;
  await persist();
  renderPreview();
}));
for (const k of ['template', 'hashtags']) {
  $(k).addEventListener('input', () => {
    if (!textEditable()) return;
    txt()[k] = $(k).value;
    renderPreview();
    persist();
  });
}
$('resetTemplate').addEventListener('click', async (e) => {
  e.preventDefault();
  if (!textEditable()) return;
  txt().template = DEFAULT_TEMPLATE[settings.locale];
  $('template').value = txt().template;
  await persist();
  renderPreview();
});
$('avoidRepeatDays').addEventListener('change', async () => { settings.avoidRepeatDays = Math.max(1, +$('avoidRepeatDays').value || 30); await persist(); });
for (const k of ['dryRun', 'foreground', 'ownWindow']) {
  $(k).addEventListener('change', async () => {
    settings.safety[k] = $(k).checked;
    $('foregroundField').hidden = settings.safety.ownWindow;
    await persist();
  });
}
$('maxConsecutiveErrors').addEventListener('change', async () => { settings.safety.maxConsecutiveErrors = +$('maxConsecutiveErrors').value; await persist(); });

// ---------- Personnalisation ----------

function bindStyle() {
  $('customStyle').checked = !!scopeEntry()?.custom?.style;
  $('styleFields').disabled = !styleEditable();
  $('locale').value = curLocale();
  $('locale').disabled = !styleEditable();
  const st = { ...DEFAULT_STYLE, ...sty().style };
  $('st-font').value = st.font;
  $('st-size').value = st.size;
  $('st-size-label').textContent = st.size + ' %';
  $('st-color-default').checked = !st.color;
  $('st-color').value = '#' + (st.color || 'a34728');
  $('st-color').disabled = !st.color;
  $('st-bg').value = st.bg;
  $('st-show').querySelectorAll('input').forEach((c) => (c.checked = !st.hide.includes(c.value)));
  syncTranslateImageField();
  updateStylePreview();
}

function updateStylePreview() {
  const slug = previewCard?.slug || feed?.cards?.[0]?.slug;
  const { style, translate } = sty();
  const renderQ = styleQuery(style, { translate, locale: curLocale() });
  const siteQ = styleQuery(style);
  if (slug) {
    const src = `${settings.siteUrl}/render/card/${encodeURIComponent(slug)}${renderQ}`;
    if ($('st-preview').src !== src) $('st-preview').src = src;
    $('st-open').href = `${settings.siteUrl}/${curLocale()}/card/${encodeURIComponent(slug)}${siteQ || '?font=amiri'}`;
  }
}

async function saveStyle(patch) {
  if (!styleEditable()) return;
  const e = scopeEntry();
  if (e) e.custom.style = { ...DEFAULT_STYLE, ...e.custom.style, ...patch };
  else settings.cardStyle = { ...DEFAULT_STYLE, ...settings.cardStyle, ...patch };
  bindStyle();
  persist();
}

$('st-font').addEventListener('change', () => saveStyle({ font: $('st-font').value }));
$('st-size').addEventListener('input', () => saveStyle({ size: +$('st-size').value }));
$('st-color-default').addEventListener('change', () => saveStyle({ color: $('st-color-default').checked ? '' : $('st-color').value.slice(1) }));
$('st-color').addEventListener('input', () => saveStyle({ color: $('st-color').value.slice(1) }));
$('st-bg').addEventListener('change', () => saveStyle({ bg: $('st-bg').value }));
// Éléments masqués : cases « Afficher » décochées, et le texte arabe (case sous la traduction).
const hiddenParts = () => [...$('st-show').querySelectorAll('input:not(:checked)')].map((c) => c.value).concat($('st-arabic').checked ? [] : ['arabic']);
$('st-show').addEventListener('change', () => saveStyle({ hide: hiddenParts() }));
$('st-arabic').addEventListener('change', () => saveStyle({ hide: hiddenParts() }));
$('st-reset').addEventListener('click', (e) => {
  e.preventDefault();
  if (!styleEditable()) return;
  const entry = scopeEntry();
  if (entry) entry.custom.translateImage = false;
  else settings.translateImage = false;
  saveStyle({ ...DEFAULT_STYLE, hide: [] });
});
$('st-test').addEventListener('click', async (e) => {
  e.preventDefault();
  const slug = previewCard?.slug || feed?.cards?.[0]?.slug;
  const link = $('st-test');
  if (!slug || link.classList.contains('busy') || blockedByUnsaved((m) => { $('st-msg').textContent = m; })) return;
  setBusy(link, true);
  $('st-msg').textContent = t('renderingImage');
  try {
    $('st-rendered').src = await send('renderTest', { slug, key: scope.startsWith('g:') ? scope.slice(2) : scope || null });
    $('st-rendered').hidden = false;
    $('st-msg').textContent = t('renderedInfo');
  } catch (err) { $('st-msg').textContent = err.message; } finally { setBusy(link, false, t('testRender')); }
});

// ---------- Historique ----------

async function renderHistory() {
  const state = await getState();
  const rows = state.history.slice(-100).reverse();
  const tbody = $('history');
  if (!rows.length) {
    tbody.replaceChildren(el('tr', {}, el('td', { colspan: '4', className: 'muted', textContent: t('nothingYet') })));
    return;
  }
  const trs = rows.map((h) => {
    const resultCell = el('td', {}, historyLabelEl(h));
    const link = postLinkEl(h);
    if (link) resultCell.append(' ', link);
    if (!h.ok) {
      resultCell.append(' ', el('span', { className: 'error small', textContent: `${h.step || ''} : ${h.error || ''}` }));
      const retry = retryButtonEl(h, (r) => {
        $('histMsg').textContent = r.unconfirmed ? t('pillUnconfirmed') : r.ok ? (r.dryRun ? t('dryRunFilled') : t('posted')) : (r.error || '');
        $('histMsg').className = 'small ' + (r.ok ? 'muted' : 'error');
        renderHistory(); renderGroups(); renderTargets();
      });
      if (retry) resultCell.append(' ', retry);
    }
    return el(
      'tr',
      {},
      el('td', { textContent: fmtTime(h.ts) }),
      el('td', { textContent: String(h.groupName || '') }),
      el('td', { className: 'small', textContent: String(h.cardSlug || '–') }),
      resultCell,
    );
  });
  tbody.replaceChildren(...trs);
}
$('clearHistory').addEventListener('click', async () => { await send('clearHistory'); renderHistory(); renderGroups(); });

// ---------- Démarrage ----------

await reload();
bindFields();
bindStyle();
renderGroups();
loadAccounts().then(() => { renderGroups(); renderTargets(); });
renderHistory();
loadFeed();
chrome.storage.onChanged.addListener((changes) => { if (changes.state) { renderHistory(); renderGroups(); renderTargets(); } });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.platformAccounts || changes.fbAccount)) loadAccounts().then(() => { renderFbAccount(accounts.facebook || null); renderGroups(); renderTargets(); });
});


// ---------- Onglet « Logs » ----------
// Journal de ce que fait l'extension (publications, planning, pauses, compte, mises à jour),
// avec les étapes des scripts de publication en « détails techniques ».

function showTab(tab) {
  document.body.dataset.tab = tab;
  $('tabSettings').setAttribute('aria-selected', String(tab !== 'logs'));
  $('tabLogs').setAttribute('aria-selected', String(tab === 'logs'));
  if (tab === 'logs') renderLogs();
  history.replaceState(null, '', tab === 'logs' ? '#logs' : '#');
}
$('tabSettings').addEventListener('click', () => showTab('settings'));
$('tabLogs').addEventListener('click', () => showTab('logs'));

$('logsPlatform').replaceChildren(new Option(t('logsAllNetworks'), ''), new Option(pName('fbgroup'), 'fbgroup'),
  ...PLATFORM_IDS.map((p) => new Option(pName(p), p)));

async function visibleLogs() {
  const all = await send('logs');
  const list = filterLogs(all, $('logsFilter').value, $('logsPlatform').value).filter((e) => $('logsDebug').checked || e.level !== 'debug');
  return { all, list };
}

async function renderLogs() {
  if (document.body.dataset.tab !== 'logs') return;
  const { all, list } = await visibleLogs();
  $('logsCount').textContent = t('logsCount', list.length, all.length);
  const rows = list.slice(-300).reverse();
  if (!rows.length) {
    $('logs').replaceChildren(el('tr', {}, el('td', { colspan: '4', className: 'muted', textContent: t('logsEmpty') })));
    return;
  }
  $('logs').replaceChildren(...rows.map((e) => {
    const msg = e.details
      ? el('details', {}, el('summary', { textContent: e.msg, dir: 'auto' }), el('pre', { textContent: e.details, dir: 'auto' }))
      : el('span', { textContent: e.msg, dir: 'auto' });
    const pill = e.level === 'error' ? 'pill err' : e.level === 'warn' ? 'pill warn' : e.level === 'debug' ? 'pill debug' : 'pill';
    return el('tr', {},
      el('td', { textContent: fmtTime(e.ts) }),
      el('td', {}, el('span', { className: pill, textContent: t(`logLevel_${e.level}`) })),
      el('td', { className: 'small', textContent: t(`logCat_${e.cat}`) + (e.platform ? ` · ${pName(e.platform)}` : '') }),
      el('td', {}, msg));
  }));
}

for (const id of ['logsFilter', 'logsPlatform', 'logsDebug']) $(id).addEventListener('change', renderLogs);
$('logsCopy').addEventListener('click', async () => {
  const { list } = await visibleLogs();
  await navigator.clipboard.writeText(formatLogs(list, (ts) => new Date(ts).toLocaleString(uiLang())));
  toast(t('logsCopied'));
});
$('logsExport').addEventListener('click', async () => {
  const text = await send('logsText');
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })),
    download: `hadithshare-logs-${new Date().toISOString().slice(0, 10)}.txt` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
let clearArmed = null;
$('logsClear').addEventListener('click', async () => {
  if (!clearArmed) {
    $('logsClear').textContent = t('logsClearConfirm');
    clearArmed = setTimeout(() => { clearArmed = null; $('logsClear').textContent = t('logsClear'); }, 5000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = null;
  $('logsClear').textContent = t('logsClear');
  await send('clearLogs');
  renderLogs();
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[LOGS_KEY]) renderLogs(); });
if (location.hash === '#logs') showTab('logs');
addEventListener('hashchange', () => showTab(location.hash === '#logs' ? 'logs' : 'settings'));

// ---------- Compte HadithShare ----------

async function renderAccount() {
  const a = await send('accountStatus');
  $('accountOut').hidden = !!a;
  $('accountIn').hidden = !a;
  $('accountPill').textContent = a ? t('accountConnectedPill') : t('accountNotConnected');
  $('accountPill').className = 'pill' + (a ? '' : ' off');
  const managed = !!a; // extension liée : réglages synchronisés avec le compte, dans les deux sens
  if (managed !== isRemote()) {
    if (managed) document.body.dataset.remote = '1'; else delete document.body.dataset.remote;
    if (!dirty) await reload();
    renderGroups(); renderTargets();
  }
  if (!a) return;
  if (managed) {
    $('remoteInfo').textContent = t('remoteSynced', String(a.remote.rev));
    $('linkChoice').hidden = !a.remote.pendingChoice;
    $('remoteInfo').hidden = a.remote.pendingChoice;
    $('accountSync').hidden = a.remote.pendingChoice;
    $('remoteEdit').href = safeHttpsUrl(a.configUrl, ALLOWED_SITE_HOSTS) || `${settings.siteUrl}/${settings.locale}/account/extension/settings`;
    renderPermissionButtons($('optPerms'), settings, renderAccount);
  }
  $('accountName').textContent = t('accountConnected', a.email || a.name || ''); // l'e-mail du compte, sinon son nom
  $('accountTotals').textContent = accountTotals(a);
  const safeAccountUrl = safeHttpsUrl(a.accountUrl, ALLOWED_SITE_HOSTS) || `${settings.siteUrl}/${settings.locale}/account`;
  $('accountStats').href = safeAccountUrl;
  $('accountStats').rel = 'noopener noreferrer';
  $('accountSyncInfo').textContent = [
    a.lastSyncAt ? t('accountLastSync', fmtTime(a.lastSyncAt)) : '',
    a.pending ? t('accountPending', a.pending) : '',
    (a.lastError || a.remote.error) ? t('accountSyncError', a.lastError || a.remote.error) : '',
  ].filter(Boolean).join(' · ');
}

// Nom de cet appareil, affiché dans « Réglages de l'extension » du site (le nom du profil Chrome n'est pas lisible).
async function renderDeviceName() {
  const d = await send('deviceName').catch(() => null);
  if (!d) return;
  $('deviceName').placeholder = d.fallback;
  if (document.activeElement !== $('deviceName')) $('deviceName').value = d.name;
}
$('deviceName').addEventListener('change', async () => {
  await send('setDeviceName', { name: $('deviceName').value });
  toast(t('saved'));
});
renderDeviceName();

$('accountConnect').addEventListener('click', () => connectAccount().catch((e) => toast(e.message)));
// Connexion au compte, puis envoi des réglages de cette extension, qui remplacent ceux du compte.
$('accountSaveCloud').addEventListener('click', async () => {
  if (blockedByUnsaved(toast)) return;
  if (isRemote()) {
    // Déjà connecté : envoi immédiat des réglages de cette extension.
    const ok = await send('pushConfig', { now: true }).catch((e) => { toast(e.message); return null; });
    if (ok) toast(t('configPushedToast'));
    renderAccount();
    return;
  }
  await chrome.storage.local.set({ uploadOnLink: true });
  const ok = await connectAccount().catch((e) => { toast(e.message); return false; });
  if (!ok) await chrome.storage.local.remove('uploadOnLink');
});
let profileChoice;
function updateLoadAction() {
  const selected = $('profileList').querySelector(':checked')?.value;
  const copying = selected !== profileChoice.current;
  $('copyHint').hidden = !copying;
  $('profileLoad').textContent = t(copying ? 'copyPaused' : 'accountSync');
  $('copyError').textContent = '';
}
$('profileList').addEventListener('change', updateLoadAction);
$('profileCancel').addEventListener('click', () => $('profilePicker').close());
$('accountSync').addEventListener('click', async () => {
  if (blockedByUnsaved(toast)) return;
  $('accountSync').disabled = true;
  try {
    profileChoice = await send('listProfiles');
    const { profiles, current } = profileChoice;
    $('profileList').replaceChildren(...profiles.map((p, index) => {
      const accounts = Object.entries(p.accounts || {}).map(([key, a]) =>
        (key === 'facebook' ? 'Facebook' : pName(key)) + ' · ' + (a.name || a.id)).join(' / ');
      return el('label', {},
        el('input', { type: 'radio', name: 'profileChoice', value: p.id, checked: p.id === current }),
        el('span', {}, el('b', { textContent: (index + 1) + '. ' + (p.name || p.browser || 'HadithShare') + (p.id === current ? ' · ' + t('thisProfile') : '') }),
          el('div', { className: 'small', textContent: (accounts || t('accountNotDetected')) + ' · ' + t('profileDestinations') + ' (' + p.count + ')' })));
    }));
    updateLoadAction();
    $('profilePicker').showModal();
  } catch (e) { toast(e.message); }
  finally { $('accountSync').disabled = false; }
});
$('profileLoad').addEventListener('click', async () => {
  const source = $('profileList').querySelector(':checked')?.value;
  if (!source) return;
  $('profileLoad').disabled = $('profileCancel').disabled = true;
  try {
    if (source === profileChoice.current) {
      const r = await send('accountSync');
      if (r?.revoked || r?.lastError) throw new Error(r.revoked ? t('accountRevoked') : r.lastError);
    } else {
      await send('copyProfile', { source, baseRevision: profileChoice.revision });
    }
    $('profilePicker').close();
    toast(t('saved'));
    renderAccount();
  } catch (e) { $('copyError').textContent = e.message; }
  finally { $('profileLoad').disabled = $('profileCancel').disabled = false; }
});
$('accountLogout').addEventListener('click', async () => { await send('accountLogout'); renderAccount(); });
// Liaison faite dans un onglet du site : mise à jour sans recharger la page.
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes.account || changes.remote)) renderAccount(); });
// Réglages reçus du compte pendant que la page est ouverte : toute la page est mise à jour
// (sauf si c'est notre propre enregistrement qui revient).
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !changes.settings || saving) return;
  const next = changes.settings.newValue;
  if (!next || JSON.stringify({ ...next, enabled: 0 }) === JSON.stringify({ ...settings, enabled: 0 })) return;
  if (dirty) {
    // Modifications en attente : gardées par-dessus les réglages reçus.
    const stored = await getSettings();
    settings = mergePending(base, settings, stored);
    base = structuredClone(stored);
  } else await reload();
  redraw(); renderAccount();
});
// Après la connexion : réglages du compte ou ceux de cette extension.
for (const [id, choice] of [['linkChoiceServer', 'server'], ['linkChoiceLocal', 'local']]) {
  $(id).addEventListener('click', async () => {
    if (blockedByUnsaved(toast)) return;
    $('linkChoiceServer').disabled = $('linkChoiceLocal').disabled = true;
    try {
      await send('resolveLinkChoice', { choice });
      await reload();
      redraw();
      toast(t(choice === 'server' ? 'linkChoiceServerDone' : 'linkChoiceLocalDone'));
    } catch (e) { toast(e.message); }
    $('linkChoiceServer').disabled = $('linkChoiceLocal').disabled = false;
    renderAccount();
  });
}
renderAccount();

document.getElementById('appVersion').textContent = `v${chrome.runtime.getManifest().version}`;
