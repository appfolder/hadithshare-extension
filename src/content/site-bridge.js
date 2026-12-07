// Script de l'extension sur hadithshare.com : signale au site que l'extension est
// installée (attribut data-hadithshare-ext sur <html>) et relaie ses demandes de
// partage vers l'extension. Seuls les messages de la page elle-même sont acceptés.

(() => {
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  const version = chrome.runtime.getManifest().version;
  document.documentElement.setAttribute('data-hadithshare-ext', version);

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (event.source !== window || event.origin !== location.origin) return;
    if (!msg || msg.source !== 'hadithshare-site' || msg.type !== 'share') return;

    const reply = (result) => window.postMessage({ source: 'hadithshare-ext', type: 'share-result', id: msg.id, ...result }, location.origin);
    if (msg.net !== 'facebook' || typeof msg.imageDataUrl !== 'string' || !msg.imageDataUrl.startsWith('data:image/png;base64,')) {
      reply({ ok: false, error: t('errShareInvalid') });
      return;
    }
    chrome.runtime.sendMessage({
      type: 'shareFromSite',
      text: String(msg.text || '').slice(0, 5000),
      imageDataUrl: msg.imageDataUrl,
      imageName: /^[\w.-]{1,120}\.png$/.test(msg.imageName || '') ? msg.imageName : 'hadithshare.png',
    }).then((res) => reply(res?.ok ? { ok: true } : { ok: false, error: res?.error || t('errUnknown') }))
      .catch((e) => reply({ ok: false, error: e.message }));
  });
})();
