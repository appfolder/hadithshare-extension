import { t, uiLang } from '../lib/i18n.js';
import { FB_URL_HOSTS, safeHttpsUrl } from '../lib/security.js';
import { POST_URL_HOSTS, PLATFORMS } from '../lib/platforms.js';
import { missingPermissions } from '../lib/remote.js';

const imports = new Set(['importGroups', 'importFbPages', 'importList']);

// Firefox peut réveiller la page d'arrière-plan après le premier message.
// Ne renvoyer qu'un import explicitement non livré, jamais une publication
// ni une commande déjà reçue dont la réponse a été perdue.
async function deliver(message) {
  const delays = [200, 500, 1000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (!imports.has(message.type)) throw error;
      if (/extension context invalidated/i.test(error.message)) throw new Error(t('errExtReloaded'));
      if (!/receiving end does not exist/i.test(error.message)) throw error;
      if (attempt >= delays.length) throw new Error(t('noResponse') + ' ' + t('errExtReloaded'));
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }
}

export async function send(type, payload = {}) {
  const res = await deliver({ type, ...payload });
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

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
    else if (k === 'checked' || k === 'disabled' || k === 'indeterminate') node[k] = !!v;
    else if (k === 'value' && ('value' in node)) node.value = String(v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function historyLabelEl(h) {
  if (h.unconfirmed) return el('span', { className: 'pill off', textContent: t('pillUnconfirmed') });
  if (h.ok && h.dryRun) return el('span', { className: 'pill off', textContent: t('pillDry') });
  if (h.ok) return el('span', { className: 'pill', textContent: t('pillPosted') });
  if (h.skipped) return el('span', { className: 'pill err', title: t('pillSkippedTitle'), textContent: t('pillSkipped') });
  return el('span', { className: 'pill err', textContent: t('pillFailed') });
}

/**
 * Bouton « Réessayer » d'une publication ratée : relance tout de suite la même cible avec la
 * même carte (sans attendre la fin de la mise de côté de 24 h). onDone(résultat) après l'essai.
 */
export function retryButtonEl(h, onDone) {
  if (h.ok || !h.groupId) return null;
  // Nouvel essai en cours (l'échec sera remplacé par son résultat).
  if (h.retried) return el('span', { className: 'small muted retrying', textContent: t('retrying') });
  const btn = el('button', { type: 'button', className: 'secondary small retry', textContent: t('retry') });
  btn.addEventListener('click', async () => {
    // Un seul essai par échec : le bouton disparaît au clic.
    const status = el('span', { className: 'small muted retrying', textContent: t('retrying') });
    btn.replaceWith(status);
    let r;
    try { r = await send('postNow', { groupId: h.groupId, cardId: h.cardId || null, retryOf: h.ts }); } catch (err) { r = { ok: false, error: err.message }; }
    status.remove();
    onDone?.(r);
  });
  return btn;
}

/** Lien sûr (https://facebook.com uniquement) vers le post publié ou « Votre contenu ». */
export function postLinkEl(h) {
  const postHref = safeHttpsUrl(h.postUrl, POST_URL_HOSTS);
  if (postHref) {
    return el('a', { href: postHref, target: '_blank', rel: 'noopener noreferrer', textContent: t('viewPost') });
  }
  const contentHref = safeHttpsUrl(h.contentUrl, FB_URL_HOSTS);
  if (contentHref) {
    return el('a', {
      href: contentHref, target: '_blank', rel: 'noopener noreferrer',
      className: 'muted', title: t('myGroupPostsTitle'), textContent: t('myGroupPosts'),
    });
  }
  return null;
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

/**
 * Boutons « Autoriser X » pour les réseaux cochés sur le site dont l'accès n'est pas encore
 * autorisé : la demande de permission exige un clic dans une page de l'extension.
 */
export async function renderPermissionButtons(container, settings, onDone = () => {}) {
  const granted = [];
  for (const [p, P] of Object.entries(PLATFORMS)) {
    if (!P.hosts.length || (await chrome.permissions.contains({ origins: P.hosts }).catch(() => false))) granted.push(p);
  }
  const missing = missingPermissions(settings, granted);
  container.hidden = !missing.length;
  container.replaceChildren(...(missing.length ? [
    el('div', { className: 'small', textContent: t('permsNeeded') }),
    el('div', { className: 'row', style: 'margin-top:6px;flex-wrap:wrap' }, ...missing.map((p) => {
      const b = el('button', { className: 'primary', textContent: t('allowPlatform', t(`platform_${p}`)) });
      b.addEventListener('click', async () => {
        const ok = await chrome.permissions.request({ origins: PLATFORMS[p].hosts }).catch(() => false);
        if (ok) await send('permissionsChanged').catch(() => {});
        onDone();
      });
      return b;
    })),
  ] : []));
}
