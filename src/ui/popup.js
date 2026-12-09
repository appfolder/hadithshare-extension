import { send, fmtTime, esc, historyLabel, postLink, connectAccount, accountTotals } from './common.js';
import { t, applyI18n } from '../lib/i18n.js';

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
  $('next').textContent = state.running ? t('runningNow') : settings.enabled && !paused ? fmtTime(state.nextAt) : '–';
  $('toggle').textContent = t(settings.enabled && !paused ? 'pause' : 'start');
  $('toggle').dataset.action = settings.enabled && !paused ? 'pause' : 'start';

  // Compte HadithShare : résumé et lien vers toutes les statistiques, ou invitation à se connecter.
  const account = await send('accountStatus');
  $('accountLine').innerHTML = account
    ? `<b>${esc(account.name)}</b> · <span class="muted">${esc(accountTotals(account))}</span>`
    : `<span class="muted">${esc(t('popupAccountCta'))}</span>`;
  $('accountAction').textContent = account ? t('accountViewStatsShort') : t('accountConnectShort');
  $('accountAction').dataset.url = account ? (account.accountUrl || `${settings.siteUrl}/${settings.locale}/account`) : '';

  const items = state.history.slice(-5).reverse();
  $('history').innerHTML = items.length
    ? items.map((h) => `<li>${historyLabel(h)} ${fmtTime(h.ts)} · <b>${esc(h.groupName)}</b>${postLink(h)}${h.ok ? '' : `<div class="error">${esc(h.error)}</div>`}</li>`).join('')
    : `<li class="muted">${esc(t('noneYet'))}</li>`;
}

function say(text, isError = false) {
  $('msg').textContent = text;
  $('msg').className = 'small' + (isError ? ' error' : ' muted');
}

$('toggle').addEventListener('click', async () => {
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
  const url = $('accountAction').dataset.url;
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

render();
renderUpdate();
setInterval(render, 5000);
