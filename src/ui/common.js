import { t, uiLang } from '../lib/i18n.js';

export async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error(t('noResponse'));
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export function fmtTime(ts) {
  if (!ts) return '–';
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(uiLang(), { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString(uiLang(), { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function historyLabel(h) {
  if (h.ok && h.dryRun) return `<span class="pill off">${esc(t('pillDry'))}</span>`;
  if (h.ok) return `<span class="pill">${esc(t('pillPosted'))}</span>`;
  if (h.skipped) return `<span class="pill err" title="${esc(t('pillSkippedTitle'))}">${esc(t('pillSkipped'))}</span>`;
  return `<span class="pill err">${esc(t('pillFailed'))}</span>`;
}

/** Lien vers le post publié (ou vers « Votre contenu » du groupe à défaut). */
export function postLink(h) {
  if (h.postUrl) return ` <a href="${esc(h.postUrl)}" target="_blank" rel="noopener">${esc(t('viewPost'))}</a>`;
  if (h.contentUrl) return ` <a href="${esc(h.contentUrl)}" target="_blank" rel="noopener" class="muted" title="${esc(t('myGroupPostsTitle'))}">${esc(t('myGroupPosts'))}</a>`;
  return '';
}

// ---------- Compte HadithShare (options et fenêtre) ----------

/** Firefox : la collecte « activité » doit être acceptée avant d'envoyer des données au site. */
export async function allowDataSharing() {
  const api = globalThis.browser?.permissions;
  if (!api?.request || !chrome.runtime.getURL('').startsWith('moz-extension:')) return true;
  try { return await api.request({ data_collection: ['websiteActivity'] }); } catch { return true; } // ancien Firefox : pas de cette permission
}

export async function connectAccount() {
  if (!(await allowDataSharing())) return false;
  await send('accountConnect');
  return true;
}

/** Ligne de résumé : « 12 publications, 1 échec ». */
export function accountTotals(a) {
  return t('accountTotals', a?.stats?.posts ?? 0, a?.stats?.failed ?? 0);
}
