import { send, fmtTime, el, historyLabelEl, postLinkEl, connectAccount, accountTotals, renderPermissionButtons } from './common.js';
import { t, applyI18n } from '../lib/i18n.js';
import { ALLOWED_SITE_HOSTS, safeHttpsUrl } from '../lib/security.js';
import { nextPostAt } from '../lib/scheduler.js';

applyI18n();

const $ = (id) => document.getElementById(id);

async function render() {
  const { settings, state, today } = await send('status');
  const paused = !!state.pausedReason;
  $('status').textContent = t(paused ? 'statusPaused' : settings.enabled ? 'statusActive' : 'statusStopped');
  $('status').className = 'pill' + (paused ? ' err' : settings.enabled ? '' : ' off');
  $('paused').hidden = !paused;
  $('paused').textContent = paused ? (state.pausedUntil ? state.pausedReason : t('pausedNotice', state.pausedReason)) : '';
  $('today').textContent = today;
  $('perDay').textContent = settings.schedule.postsPerDay;
  $('next').textContent = state.running ? t('runningNow') : settings.enabled && !paused ? fmtTime(nextPostAt(state)) : '–';
  $('toggle').textContent = t(settings.enabled && !paused ? 'pause' : 'start');
  $('toggle').dataset.action = settings.enabled && !paused ? 'pause' : 'start';

  // Compte HadithShare : résumé et lien vers toutes les statistiques, ou invitation à se connecter.
  const account = await send('accountStatus');
  if (!account) {
    // Compte obligatoire : rien ne part sans compte.
    $('status').textContent = t('statusNoAccount');
    $('status').className = 'pill off';
    $('toggle').textContent = t('accountConnectShort');
    $('toggle').dataset.action = 'connect';
    $('postNow').hidden = true;
  } else {
    $('postNow').hidden = false;
  }
  if (account) {
    $('accountLine').replaceChildren(
      el('b', { textContent: String(account.name || '') }),
      ' · ',
      el('span', { className: 'muted', textContent: accountTotals(account) }),
    );
  } else {
    $('accountLine').replaceChildren(el('span', { className: 'muted', textContent: t('popupAccountCta') }));
  }
  // Réglages du compte : réseaux cochés sur le site mais pas encore autorisés ici.
  if (account) renderPermissionButtons($('perms'), settings, render);
  else $('perms').hidden = true;
  $('accountAction').textContent = account ? t('accountViewStatsShort') : t('accountConnectShort');
  const safeAccountUrl = account
    ? (safeHttpsUrl(account.accountUrl, ALLOWED_SITE_HOSTS) || `${settings.siteUrl}/${settings.locale}/account`)
    : '';
  $('accountAction').dataset.url = safeAccountUrl;

  const items = state.history.slice(-5).reverse();
  if (!items.length) {
    $('history').replaceChildren(el('li', { className: 'muted', textContent: t('noneYet') }));
    return;
  }
  const lis = items.map((h) => {
    const li = el(
      'li',
      {},
      historyLabelEl(h),
      ` ${fmtTime(h.ts)} · `,
      el('b', { textContent: String(h.groupName || '') }),
    );
    const link = postLinkEl(h);
    if (link) li.append(' ', link);
    if (!h.ok) li.append(el('div', { className: 'error', textContent: String(h.error || '') }));
    return li;
  });
  $('history').replaceChildren(...lis);
}

function say(text, isError = false) {
  $('msg').textContent = text;
  $('msg').className = 'small' + (isError ? ' error' : ' muted');
}

$('toggle').addEventListener('click', async () => {
  if ($('toggle').dataset.action === 'connect') return connectAccount().catch((e) => say(e.message, true));
  try {
    await send($('toggle').dataset.action);
    say('');
  } catch (e) { say(e.message, true); }
  render();
});

$('postNow').addEventListener('click', async () => {
  $('postNow').disabled = true;
  say(t('postingNow'));
  try {
    const r = await send('postNow');
    say(r.ok ? (r.dryRun ? t('dryRunDone') : t('postedIn', r.groupName)) : r.error, !r.ok);
  } catch (e) { say(e.message, true); }
  $('postNow').disabled = false;
  render();
});

$('accountAction').addEventListener('click', async (e) => {
  e.preventDefault();
  const url = safeHttpsUrl($('accountAction').dataset.url, ALLOWED_SITE_HOSTS);
  if (url) chrome.tabs.create({ url });
  else await connectAccount().catch((err) => say(err.message, true));
});

// Nouvelle version : avis et bouton « Mettre à jour ».
async function renderUpdate() {
  const u = await send('updateStatus').catch(() => null);
  $('update').hidden = !u;
  if (u) $('updateText').textContent = t(u.ready ? 'updateReady' : 'updateAvailable', u.version);
}

$('updateBtn').addEventListener('click', async () => {
  try {
    const r = await send('applyUpdate');
    if (r?.store) say(t('updateFromStore'));
  } catch (e) { say(e.message, true); }
});

$('options').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
$('logsLink').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/options.html#logs') }); });

render();
renderUpdate();
setInterval(render, 5000);
