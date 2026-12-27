// Script de l'extension sur hadithshare.com : signale au site que l'extension est
// installée (attribut data-hadithshare-ext sur <html>) et relaie ses demandes de
// partage, de liaison au compte et d'import vers l'extension. Seuls les messages du cadre principal de la page sont acceptés.

(() => {
  if (window !== window.top) return;
  if (location.protocol !== 'https:' || (location.hostname !== 'hadithshare.com' && location.hostname !== 'www.hadithshare.com')) return;

  const MAX_IMAGE_DATA_URL_BYTES = 5 * 1024 * 1024; // 5 Mo max
  const DATA_URL_PREFIX_RE = /^data:image\/(png|jpeg|webp);base64,/;
  const BASE64_BODY_RE = /^[A-Za-z0-9+/]+=*$/;
  const IMAGE_NAME_RE = /^[\w.-]{1,120}\.(png|jpe?g|webp)$/i;

  const isValidImageDataUrl = (raw) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_IMAGE_DATA_URL_BYTES) return false;
    const m = raw.match(DATA_URL_PREFIX_RE);
    if (!m) return false;
    const body = raw.slice(m[0].length);
    return body.length > 0 && BASE64_BODY_RE.test(body);
  };

  const t = (k, ...s) => { try { return globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; } catch { return k; } }; // textes traduits (_locales)
  const version = chrome.runtime.getManifest().version;
  document.documentElement.setAttribute('data-hadithshare-ext', version);
  document.documentElement.setAttribute('data-hadithshare-ext-features', 'import sync control profiles fonts'); // ce que le site peut demander en plus du partage

  // Extension rechargée ou mise à jour : ce script reste dans la page mais ne peut plus lui parler
  // (« Extension context invalidated », y compris pour chrome.i18n). Textes lus dès le chargement,
  // et toute demande du site reçoit une réponse claire au lieu d'une erreur dans la console.
  const RELOAD = t('errExtReloaded');
  const UNKNOWN = t('errUnknown');
  const SHARE_INVALID = t('errShareInvalid');
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const ask = (message) => {
    if (!alive()) return Promise.reject(Object.assign(new Error(RELOAD), { reload: true }));
    try { return chrome.runtime.sendMessage(message); } catch (e) { return Promise.reject(Object.assign(new Error(RELOAD), { reload: true, cause: e })); }
  };
  // Instance de ce script : après une mise à jour, l'extension en injecte une nouvelle dans les
  // pages déjà ouvertes ; l'ancienne se tait alors et laisse la nouvelle répondre.
  const gen = Math.random().toString(36).slice(2);
  document.documentElement.setAttribute('data-hadithshare-ext-gen', gen);
  const replaced = () => document.documentElement.getAttribute('data-hadithshare-ext-gen') !== gen;
  const failure = (e) => ({ ok: false, error: e?.reload ? RELOAD : (e?.message || UNKNOWN), ...(e?.reload ? { reload: true } : {}) });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (event.source !== window || event.origin !== location.origin) return;
    if (!msg || msg.source !== 'hadithshare-site') return;
    if (!alive() && replaced()) return; // une instance plus récente répond

    if (msg.type === 'profile') {
      ask({ type: 'profileFromSite' }).then((result) => {
        window.postMessage({ source: 'hadithshare-ext', type: 'profile-result', id: msg.id,
          ok: !!result?.ok, deviceId: result?.deviceId, linked: !!result?.linked }, location.origin);
      }).catch(() => {});
      return;
    }
    // Compte HadithShare : la page « Mon compte » remet le jeton de l'extension (ou le retire).
    if (msg.type === 'link' || msg.type === 'unlink') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: `${msg.type}-result`, id: msg.id, ...result }, location.origin);
      ask(msg.type === 'link'
        ? { type: 'linkAccount', deviceId: msg.deviceId, token: String(msg.token || ''), name: String(msg.name || '').slice(0, 80) }
        : { type: 'unlinkAccount' })
        .then((res) => answer(res?.ok ? { ok: true } : { ok: false, error: res?.error || UNKNOWN }))
        .catch((e) => answer(failure(e)));
      return;
    }
    // « Réglages de l'extension » du site : import des groupes, Pages, tableaux ou discussions d'un réseau.
    if (msg.type === 'import') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'import-result', id: msg.id, ...result }, location.origin);
      const platform = String(msg.platform || '');
      if (!['fbgroup', 'fbpage', 'pinterest', 'whatsapp', 'telegram'].includes(platform)) { answer({ ok: false, error: UNKNOWN }); return; }
      ask({ type: 'importFromSite', platform })
        .then((res) => answer(res?.ok ? { ok: true, count: Number(res.count) || 0 } : { ok: false, error: res?.error || UNKNOWN }))
        .catch((e) => answer(failure(e)));
      return;
    }
    // Bouton « Démarrer / Mettre en pause » du site : état de l'extension, démarrage ou pause.
    if (msg.type === 'control') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'control-result', id: msg.id, ...result }, location.origin);
      const action = ['status', 'start', 'pause'].includes(msg.action) ? msg.action : 'status';
      ask({ type: 'controlFromSite', action })
        .then((res) => answer(res || { ok: false, error: UNKNOWN }))
        .catch((e) => answer(failure(e)));
      return;
    }
    // Réglages enregistrés sur le site (dont Démarrer / Pause) : l'extension les relit tout de suite.
    if (msg.type === 'sync') {
      ask({ type: 'syncFromSite' }).catch(() => {});
      return;
    }
    if (msg.type !== 'share') return;

    const reply = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'share-result', id: msg.id, ...result }, location.origin);
    if (msg.net !== 'facebook' || !isValidImageDataUrl(msg.imageDataUrl)) {
      reply({ ok: false, error: SHARE_INVALID });
      return;
    }
    ask({
      type: 'shareFromSite',
      text: String(msg.text || '').slice(0, 5000),
      imageDataUrl: msg.imageDataUrl,
      imageName: IMAGE_NAME_RE.test(msg.imageName || '') ? msg.imageName : 'hadithshare.png',
    }).then((res) => reply(res?.ok ? { ok: true } : { ok: false, error: res?.error || UNKNOWN }))
      .catch((e) => reply(failure(e)));
  });
})();
