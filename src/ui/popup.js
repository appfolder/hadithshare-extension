import { send, fmtTime, esc, historyLabel, postLink } from './common.js';

const $ = (id) => document.getElementById(id);

async function render() {
  const { settings, state, today } = await send('status');
  const paused = !!state.pausedReason;
  $('status').textContent = paused ? 'en pause (erreur)' : settings.enabled ? 'actif' : 'arrêté';
  $('status').className = 'pill' + (paused ? ' err' : settings.enabled ? '' : ' off');
  $('paused').hidden = !paused;
  $('paused').textContent = paused ? `Mis en pause automatiquement : ${state.pausedReason}. Vérifiez votre compte Facebook puis cliquez « Démarrer ».` : '';
  $('today').textContent = today;
  $('perDay').textContent = settings.schedule.postsPerDay;
  $('next').textContent = state.running ? 'en cours…' : settings.enabled && !paused ? fmtTime(state.nextAt) : '–';
  $('toggle').textContent = settings.enabled && !paused ? 'Pause' : 'Démarrer';
  $('toggle').dataset.action = settings.enabled && !paused ? 'pause' : 'start';

  const items = state.history.slice(-5).reverse();
  $('history').innerHTML = items.length
    ? items.map((h) => `<li>${historyLabel(h)} ${fmtTime(h.ts)} · <b>${esc(h.groupName)}</b>${postLink(h)}${h.ok ? '' : `<div class="error">${esc(h.error)}</div>`}</li>`).join('')
    : '<li class="muted">Aucune pour l\'instant.</li>';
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
  say('Publication en cours… (un onglet Facebook va s\'ouvrir)');
  try {
    const r = await send('postNow');
    say(r.ok ? (r.dryRun ? 'Essai terminé : vérifiez l\'onglet ouvert.' : `Publié dans « ${r.groupName} ».`) : r.error, !r.ok);
  } catch (e) { say(e.message, true); }
  $('postNow').disabled = false;
  render();
});

$('options').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });

render();
setInterval(render, 5000);
