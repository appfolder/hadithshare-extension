// Monde de la page (MAIN) : lit la réponse de Facebook à la création du post pour en garder
// l'identifiant. fb-poster.js en fait un lien direct vers le post (même en attente d'approbation,
// où le post n'apparaît pas dans le fil). Seuls des chiffres sont gardés, dans un attribut du document.
(() => {
  if (window.__hsPostIdHook) return;
  window.__hsPostIdHook = true;
  const root = document.documentElement;
  const IS_CREATE = /StoryCreate|story_create/;
  const ID_RES = [
    /"post_id"\s*:\s*"(\d{5,})"/,
    /\\?\/groups\\?\/[^"\\/]+\\?\/(?:posts|permalink)\\?\/(\d{5,})/,
    /"legacy_story_hideable_id"\s*:\s*"(\d{5,})"/,
  ];
  function inspect(body, text) {
    try {
      if (typeof text !== 'string' || !text.includes('story_create')) return;
      if (body != null && typeof body === 'string' && !IS_CREATE.test(body) && !IS_CREATE.test(decodeURIComponent(body))) return;
      for (const re of ID_RES) {
        const m = text.match(re);
        if (m) { root.setAttribute('data-hs-post-id', m[1]); return; }
      }
    } catch { /* réponse illisible : lien de repli */ }
  }
  const bodyText = (b) => (typeof b === 'string' ? b : b instanceof URLSearchParams ? b.toString() : null);

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hsGraphql = /\/api\/graphql/.test(String(url));
    return open.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__hsGraphql) {
      const b = bodyText(body);
      if (b === null || IS_CREATE.test(b)) {
        this.addEventListener('load', () => {
          if (this.responseType === '' || this.responseType === 'text') inspect(b, this.responseText);
        });
      }
    }
    return send.call(this, body);
  };

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input?.url;
      const b = bodyText(init?.body);
      if (/\/api\/graphql/.test(String(url)) && (b === null || IS_CREATE.test(b))) {
        p.then((r) => r.clone().text()).then((txt) => inspect(b, txt)).catch(() => {});
      }
    } catch { /* rien */ }
    return p;
  };
})();
