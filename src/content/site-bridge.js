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

  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  const version = chrome.runtime.getManifest().version;
  document.documentElement.setAttribute('data-hadithshare-ext', version);
  document.documentElement.setAttribute('data-hadithshare-ext-features', 'import sync control'); // ce que le site peut demander en plus du partage

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (event.source !== window || event.origin !== location.origin) return;
    if (!msg || msg.source !== 'hadithshare-site') return;

    // Compte HadithShare : la page « Mon compte » remet le jeton de l'extension (ou le retire).
    if (msg.type === 'link' || msg.type === 'unlink') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: `${msg.type}-result`, id: msg.id, ...result }, location.origin);
      chrome.runtime.sendMessage(msg.type === 'link'
        ? { type: 'linkAccount', token: String(msg.token || ''), name: String(msg.name || '').slice(0, 80) }
        : { type: 'unlinkAccount' })
        .then((res) => answer(res?.ok ? { ok: true } : { ok: false, error: res?.error || t('errUnknown') }))
        .catch((e) => answer({ ok: false, error: e.message }));
      return;
    }
    // « Réglages de l'extension » du site : import des groupes, Pages, tableaux ou discussions d'un réseau.
    if (msg.type === 'import') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'import-result', id: msg.id, ...result }, location.origin);
      const platform = String(msg.platform || '');
      if (!['fbgroup', 'fbpage', 'pinterest', 'whatsapp', 'telegram'].includes(platform)) { answer({ ok: false, error: t('errUnknown') }); return; }
      chrome.runtime.sendMessage({ type: 'importFromSite', platform })
        .then((res) => answer(res?.ok ? { ok: true, count: Number(res.count) || 0 } : { ok: false, error: res?.error || t('errUnknown') }))
        .catch((e) => answer({ ok: false, error: e.message }));
      return;
    }
    // Bouton « Démarrer / Mettre en pause » du site : état de l'extension, démarrage ou pause.
    if (msg.type === 'control') {
      const answer = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'control-result', id: msg.id, ...result }, location.origin);
      const action = ['status', 'start', 'pause'].includes(msg.action) ? msg.action : 'status';
      chrome.runtime.sendMessage({ type: 'controlFromSite', action })
        .then((res) => answer(res || { ok: false, error: t('errUnknown') }))
        .catch((e) => answer({ ok: false, error: e.message }));
      return;
    }
    // Réglages enregistrés sur le site (dont Démarrer / Pause) : l'extension les relit tout de suite.
    if (msg.type === 'sync') {
      chrome.runtime.sendMessage({ type: 'syncFromSite' }).catch(() => {});
      return;
    }
    if (msg.type !== 'share') return;

    const reply = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'share-result', id: msg.id, ...result }, location.origin);
    if (msg.net !== 'facebook' || !isValidImageDataUrl(msg.imageDataUrl)) {
      reply({ ok: false, error: t('errShareInvalid') });
      return;
    }
    chrome.runtime.sendMessage({
      type: 'shareFromSite',
      text: String(msg.text || '').slice(0, 5000),
      imageDataUrl: msg.imageDataUrl,
      imageName: IMAGE_NAME_RE.test(msg.imageName || '') ? msg.imageName : 'hadithshare.png',
    }).then((res) => reply(res?.ok ? { ok: true } : { ok: false, error: res?.error || t('errUnknown') }))
      .catch((e) => reply({ ok: false, error: e.message }));
  });
})();
