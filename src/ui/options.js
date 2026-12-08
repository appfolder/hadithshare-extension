import { getSettings, saveSettings, getState, DEFAULT_TEMPLATE, POST_LOCALES } from '../lib/settings.js';
import { renderTemplate, styleQuery, parseStyleUrl, DEFAULT_STYLE } from '../lib/scheduler.js';
import { send, fmtTime, esc, historyLabel, postLink, connectAccount, accountTotals } from './common.js';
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

async function persist() {
  settings.enabled = (await getSettings()).enabled; // Démarrer/Pause se gère depuis la fenêtre de l'extension
  await saveSettings(settings);
  settings = await getSettings(); // valeurs bornées
  toast();
}

// ---------- Groupes ----------

function groupIdFromUrl(url) {
  const m = String(url).match(/facebook\.com\/groups\/([^/?#]+)/);
  return m ? m[1] : null;
}

async function renderGroups() {
  const state = await getState();
  const last = (id) => Math.max(0, ...state.history.filter((h) => h.groupId === id && h.ok).map((h) => h.ts));
  $('groups').innerHTML = settings.groups.length
    ? settings.groups.map((g, i) => `
      <tr>
        <td><input type="checkbox" data-i="${i}" class="g-enable" ${g.enabled ? 'checked' : ''}></td>
        <td><a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.name)}</a></td>
        <td class="muted">${last(g.id) ? fmtTime(last(g.id)) : '–'}</td>
        <td class="row" style="justify-content:end"><button data-i="${i}" class="g-test">${esc(t('testGroup'))}</button><button data-i="${i}" class="g-del danger">${esc(t('removeGroup'))}</button></td>
      </tr>`).join('')
    : `<tr><td></td><td class="muted" colspan="3">${esc(t('noGroups'))}</td></tr>`;
  syncAllGroups();
}

/** Case « tout sélectionner » : cochée, décochée ou intermédiaire selon les groupes. */
function syncAllGroups() {
  const total = settings.groups.length;
  const on = settings.groups.filter((g) => g.enabled).length;
  $('allGroups').checked = total > 0 && on === total;
  $('allGroups').indeterminate = on > 0 && on < total;
  $('allGroups').disabled = total === 0;
  $('groupCount').textContent = total ? t('groupsChecked', on, total) : '';
  $('removeAllGroups').disabled = total === 0;
}

// « Tout retirer » : un premier clic demande confirmation, le second vide la liste.
let removeAllArmed = null;
$('removeAllGroups').addEventListener('click', async () => {
  const btn = $('removeAllGroups');
  if (!removeAllArmed) {
    btn.textContent = t('confirmRemoveAll', settings.groups.length);
    removeAllArmed = setTimeout(() => { removeAllArmed = null; btn.textContent = t('removeAll'); }, 5000);
    return;
  }
  clearTimeout(removeAllArmed);
  removeAllArmed = null;
  btn.textContent = t('removeAll');
  const n = settings.groups.length;
  settings.groups = [];
  await persist();
  renderGroups();
  groupMsg(t('groupsRemoved', n));
});

$('allGroups').addEventListener('change', async () => {
  const on = $('allGroups').checked;
  settings.groups.forEach((g) => { g.enabled = on; });
  await persist();
  renderGroups();
});

function groupMsg(text, isError = false) {
  $('groupMsg').textContent = text;
  $('groupMsg').className = 'small ' + (isError ? 'error' : 'muted');
}

$('groups').addEventListener('change', async (e) => {
  if (!e.target.classList.contains('g-enable')) return;
  settings.groups[+e.target.dataset.i].enabled = e.target.checked;
  syncAllGroups();
  await persist();
});
$('groups').addEventListener('click', async (e) => {
  const i = +e.target.dataset.i;
  if (e.target.classList.contains('g-del')) {
    settings.groups.splice(i, 1);
    await persist();
    renderGroups();
  } else if (e.target.classList.contains('g-test')) {
    const g = settings.groups[i];
    e.target.disabled = true;
    groupMsg(t('testPosting', g.name));
    try {
      const r = await send('postNow', { groupId: g.id });
      groupMsg(r.ok ? (r.dryRun ? t('dryRunFilled') : t('posted')) : t('failedStep', r.step, r.error), !r.ok);
    } catch (err) { groupMsg(err.message, true); }
    e.target.disabled = false;
    renderGroups();
    renderHistory();
  }
});

$('addGroup').addEventListener('click', async () => {
  const url = $('groupUrl').value.trim();
  const id = groupIdFromUrl(url);
  if (!id) return groupMsg(t('badGroupUrl'), true);
  if (settings.groups.some((g) => g.id === id)) return groupMsg(t('groupExists'), true);
  settings.groups.push({ id, name: $('groupName').value.trim() || id, url: `https://www.facebook.com/groups/${id}/`, enabled: true });
  $('groupUrl').value = $('groupName').value = '';
  groupMsg('');
  await persist();
  renderGroups();
});

$('importGroups').addEventListener('click', async () => {
  $('importGroups').disabled = true;
  groupMsg(t('readingGroups'));
  try {
    const list = await send('importGroups');
    let added = 0;
    for (const g of list) {
      if (!settings.groups.some((x) => x.id === g.id)) { settings.groups.push({ ...g, enabled: false }); added++; }
    }
    await persist();
    groupMsg(t('groupsImported', list.length, added));
  } catch (e) { groupMsg(e.message, true); }
  $('importGroups').disabled = false;
  renderGroups();
});

// ---------- Catégories ----------

function renderCats() {
  if (!feed) return;
  const roots = feed.categories.filter((c) => !c.parent_id);
  const chosen = new Set(settings.categories);
  $('allCats').checked = !chosen.size;
  $('cats').innerHTML = roots.map((r) => {
    const kids = feed.categories.filter((c) => c.parent_id === r.id);
    const box = (c, cls = '') => `<label class="${cls}"><input type="checkbox" value="${c.id}" ${chosen.has(c.id) ? 'checked' : ''}> ${esc(c.title)} <span class="muted small">(${c.count})</span></label>`;
    return box(r) + kids.map((k) => box(k, 'child')).join('');
  }).join('');
}

$('cats').addEventListener('change', async () => {
  settings.categories = [...$('cats').querySelectorAll('input:checked')].map((i) => +i.value);
  $('allCats').checked = !settings.categories.length;
  await persist();
  pickPreview();
});
$('allCats').addEventListener('change', async () => {
  if ($('allCats').checked) settings.categories = [];
  renderCats();
  await persist();
  pickPreview();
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
    $('cats').innerHTML = `<span class="error">${esc(t('catsLoadFailed'))}</span>`;
  }
}
$('reloadFeed').addEventListener('click', () => loadFeed(true));

// ---------- Aperçu ----------

function pickPreview() {
  if (!feed) return;
  const wanted = new Set(settings.categories);
  const pool = feed.cards.filter((c) => !wanted.size || c.category_ids.some((id) => wanted.has(id)));
  previewCard = pool[Math.floor(Math.random() * pool.length)] || null;
  renderPreview();
  updateStylePreview();
}

function renderPreview() {
  if (!previewCard) { $('preview').textContent = t('noCardsInCats'); return; }
  const text = renderTemplate(settings.template, previewCard, { hashtags: settings.hashtags, includeLink: settings.mode !== 'text' });
  const img = settings.mode === 'image' ? '\n\n' + t('imageAttached') : '';
  $('preview').textContent = text + img;
}
$('shuffle').addEventListener('click', (e) => { e.preventDefault(); pickPreview(); });

// ---------- Champs simples ----------

function bindFields() {
  $('sitePreset').value = settings.siteUrl;
  if ($('sitePreset').value !== settings.siteUrl) {
    $('sitePreset').add(new Option(settings.siteUrl, settings.siteUrl));
    $('sitePreset').value = settings.siteUrl;
  }
  $('locale').replaceChildren(...Object.entries(POST_LOCALES).map(([code, name]) => new Option(name, code)));
  $('locale').value = settings.locale;
  const sc = settings.schedule;
  $('days').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label><input type="checkbox" value="${d}" ${sc.days.includes(d) ? 'checked' : ''}> ${DAYS[d]}</label>`).join('');
  for (const k of ['start', 'end', 'postsPerDay', 'perGroupPerDay', 'minGapMinutes', 'jitterPct']) $(k).value = sc[k];
  document.querySelector(`input[name=mode][value=${settings.mode}]`).checked = true;
  $('template').value = settings.template;
  $('hashtags').value = settings.hashtags;
  $('avoidRepeatDays').value = settings.avoidRepeatDays;
  $('dryRun').checked = settings.safety.dryRun;
  $('foreground').checked = settings.safety.foreground;
  $('ownWindow').checked = settings.safety.ownWindow;
  $('foregroundField').hidden = settings.safety.ownWindow;
  // Firefox : toujours au premier plan (voir IS_FIREFOX dans background.js).
  if (chrome.runtime.getURL('').startsWith('moz-extension:')) { $('foreground').checked = true; $('foreground').disabled = true; }
  $('maxConsecutiveErrors').value = settings.safety.maxConsecutiveErrors;
}

$('sitePreset').addEventListener('change', async () => { settings.siteUrl = $('sitePreset').value; await persist(); loadFeed(true); });
$('locale').addEventListener('change', async () => {
  const old = settings.locale;
  settings.locale = $('locale').value;
  if (settings.template === DEFAULT_TEMPLATE[old]) settings.template = DEFAULT_TEMPLATE[settings.locale];
  $('template').value = settings.template;
  await persist();
  loadFeed(true);
});
$('days').addEventListener('change', async () => {
  settings.schedule.days = [...$('days').querySelectorAll('input:checked')].map((i) => +i.value);
  await persist();
});
for (const k of ['start', 'end', 'postsPerDay', 'perGroupPerDay', 'minGapMinutes', 'jitterPct']) {
  $(k).addEventListener('change', async () => {
    settings.schedule[k] = $(k).type === 'number' ? +$(k).value : $(k).value;
    await persist();
    $(k).value = settings.schedule[k];
  });
}
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', async () => {
  settings.mode = r.value;
  await persist();
  renderPreview();
}));
let typing;
for (const k of ['template', 'hashtags']) {
  $(k).addEventListener('input', () => {
    settings[k] = $(k).value;
    renderPreview();
    clearTimeout(typing);
    typing = setTimeout(persist, 600);
  });
}
$('resetTemplate').addEventListener('click', async (e) => {
  e.preventDefault();
  settings.template = DEFAULT_TEMPLATE[settings.locale];
  $('template').value = settings.template;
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
  const st = { ...DEFAULT_STYLE, ...settings.cardStyle };
  $('st-font').value = st.font;
  $('st-size').value = st.size;
  $('st-size-label').textContent = st.size + ' %';
  $('st-color-default').checked = !st.color;
  $('st-color').value = '#' + (st.color || 'a34728');
  $('st-color').disabled = !st.color;
  $('st-bg').value = st.bg;
  $('st-show').querySelectorAll('input').forEach((c) => (c.checked = !st.hide.includes(c.value)));
  updateStylePreview();
}

function updateStylePreview() {
  const slug = previewCard?.slug || feed?.cards?.[0]?.slug;
  const q = styleQuery(settings.cardStyle);
  if (slug) {
    const src = `${settings.siteUrl}/render/card/${encodeURIComponent(slug)}${q}`;
    if ($('st-preview').src !== src) $('st-preview').src = src;
    $('st-open').href = `${settings.siteUrl}/${settings.locale}/card/${encodeURIComponent(slug)}${q || '?font=amiri'}`;
  }
}

let styleTimer;
async function saveStyle(patch) {
  settings.cardStyle = { ...DEFAULT_STYLE, ...settings.cardStyle, ...patch };
  bindStyle();
  clearTimeout(styleTimer);
  styleTimer = setTimeout(persist, 300);
}

$('st-font').addEventListener('change', () => saveStyle({ font: $('st-font').value }));
$('st-size').addEventListener('input', () => saveStyle({ size: +$('st-size').value }));
$('st-color-default').addEventListener('change', () => saveStyle({ color: $('st-color-default').checked ? '' : $('st-color').value.slice(1) }));
$('st-color').addEventListener('input', () => saveStyle({ color: $('st-color').value.slice(1) }));
$('st-bg').addEventListener('change', () => saveStyle({ bg: $('st-bg').value }));
$('st-show').addEventListener('change', () => saveStyle({ hide: [...$('st-show').querySelectorAll('input:not(:checked)')].map((c) => c.value) }));
$('st-reset').addEventListener('click', (e) => { e.preventDefault(); saveStyle({ ...DEFAULT_STYLE, hide: [] }); });
$('st-import-btn').addEventListener('click', () => {
  try {
    saveStyle(parseStyleUrl($('st-import').value.trim()));
    $('st-import').value = '';
    $('st-msg').textContent = t('styleApplied');
  } catch { $('st-msg').textContent = t('invalidLink'); }
});
$('st-test').addEventListener('click', async (e) => {
  e.preventDefault();
  const slug = previewCard?.slug || feed?.cards?.[0]?.slug;
  if (!slug) return;
  $('st-msg').textContent = t('renderingImage');
  try {
    await persist();
    $('st-rendered').src = await send('renderTest', { slug });
    $('st-rendered').hidden = false;
    $('st-msg').textContent = t('renderedInfo');
  } catch (err) { $('st-msg').textContent = err.message; }
});

// ---------- Historique ----------

async function renderHistory() {
  const state = await getState();
  const rows = state.history.slice(-100).reverse();
  $('history').innerHTML = rows.length
    ? rows.map((h) => `<tr><td>${fmtTime(h.ts)}</td><td>${esc(h.groupName)}</td><td class="small">${esc(h.cardSlug || '–')}</td><td>${historyLabel(h)}${postLink(h)}${h.ok ? '' : ` <span class="error small">${esc(h.step || '')} : ${esc(h.error)}</span>`}</td></tr>`).join('')
    : `<tr><td colspan="4" class="muted">${esc(t('nothingYet'))}</td></tr>`;
}
$('clearHistory').addEventListener('click', async () => { await send('clearHistory'); renderHistory(); renderGroups(); });

// ---------- Démarrage ----------

settings = await getSettings();
bindFields();
bindStyle();
renderGroups();
renderHistory();
loadFeed();
chrome.storage.onChanged.addListener((changes) => { if (changes.state) { renderHistory(); renderGroups(); } });

// ---------- Compte HadithShare ----------

async function renderAccount() {
  const a = await send('accountStatus');
  $('accountOut').hidden = !!a;
  $('accountIn').hidden = !a;
  $('accountPill').textContent = a ? t('accountConnectedPill') : t('accountNotConnected');
  $('accountPill').className = 'pill' + (a ? '' : ' off');
  if (!a) return;
  $('accountName').textContent = t('accountConnected', a.name || '');
  $('accountTotals').textContent = accountTotals(a);
  $('accountStats').href = a.accountUrl || `${settings.siteUrl}/${settings.locale}/account`;
  $('accountSyncInfo').textContent = [
    a.lastSyncAt ? t('accountLastSync', fmtTime(a.lastSyncAt)) : '',
    a.pending ? t('accountPending', a.pending) : '',
    a.lastError ? t('accountSyncError', a.lastError) : '',
  ].filter(Boolean).join(' · ');
}

$('accountConnect').addEventListener('click', () => connectAccount().catch((e) => toast(e.message)));
$('accountSync').addEventListener('click', async () => {
  $('accountSync').disabled = true;
  try {
    const r = await send('accountSync');
    toast(r?.revoked ? t('accountRevoked') : r?.lastError ? t('accountSyncError', r.lastError) : t('accountSynced'));
  } catch (e) { toast(e.message); }
  $('accountSync').disabled = false;
  renderAccount();
});
$('accountLogout').addEventListener('click', async () => { await send('accountLogout'); renderAccount(); });
// Liaison faite dans un onglet du site : mise à jour sans recharger la page.
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.account) renderAccount(); });
getSettings().then((s) => { settings ||= s; renderAccount(); });
