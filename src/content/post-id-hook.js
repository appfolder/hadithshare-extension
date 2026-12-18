// Monde de la page (MAIN) : lit la réponse du réseau à la création du post pour en garder
// l'identifiant ou l'adresse, d'où un lien direct vers le post dans l'historique (même pour un
// post de groupe en attente d'approbation). Rien d'autre n'est lu ni gardé : seulement un
// identifiant (chiffres, lettres) ou une adresse https du réseau, dans un attribut du document.
(() => {
  if (window.__hsPostIdHook) return;
  window.__hsPostIdHook = true;
  const root = document.documentElement;
  const host = location.hostname;
  const setId = (id) => root.setAttribute('data-hs-post-id', id);
  const setUrl = (u) => root.setAttribute('data-hs-post-url', u);

  // Chaque réseau : quelles requêtes regarder, et comment lire leur réponse.
  const RULES = [];
  const fbId = (text) => (text.match(/"post_id"\s*:\s*"(\d{5,25})"/)
    || text.match(/\\?\/(?:posts|permalink)\\?\/(\d{5,25})/)
    || text.match(/"legacy_story_hideable_id"\s*:\s*"(\d{5,25})"/))?.[1];
  if (host === 'www.facebook.com' || host === 'web.facebook.com') {
    // Groupes : seule la mutation de création du post (pas le fil, qui cite d'autres posts).
    RULES.push({
      url: /\/api\/graphql/,
      body: /StoryCreate/,
      read(text) { const id = text.includes('story_create') && fbId(text); if (id) setId(id); },
    });
  }
  if (host === 'business.facebook.com') {
    // Pages (Meta Business Suite) : mutation de publication du compositeur.
    RULES.push({
      url: /\/api\/graphql/,
      body: /Composer[A-Za-z]*(Create|Publish)|Publish[A-Za-z]*Mutation|CreatePost|StoryCreate/,
      read(text) { const id = fbId(text); if (id) setId(id); },
    });
  }
  if (host === 'www.instagram.com') {
    RULES.push({
      // Création du post : /api/v1/media/configure/ (réponse { media: { code } }).
      url: /\/media\/configure/,
      body: null,
      read(text) {
        const m = text.match(/"code"\s*:\s*"([A-Za-z0-9_-]{5,40})"/);
        if (m) setUrl(`https://www.instagram.com/p/${m[1]}/`);
      },
    });
  }
  if (host === 'bsky.app') {
    RULES.push({
      url: /com\.atproto\.repo\.(createRecord|applyWrites)/,
      body: null,
      read(text) {
        const m = text.match(/at:\/\/(did:[a-z]+:[A-Za-z0-9._:%-]{3,80})\/app\.bsky\.feed\.post\/([A-Za-z0-9]{5,20})/);
        if (m) setUrl(`https://bsky.app/profile/${m[1]}/post/${m[2]}`);
      },
    });
  }
  if (!RULES.length) return;

  const bodyText = (b) => {
    if (typeof b === 'string') { try { return decodeURIComponent(b); } catch { return b; } }
    if (b instanceof URLSearchParams) return b.toString();
    if (b instanceof FormData) { try { return [...b.entries()].map(([k, v]) => `${k}=${typeof v === 'string' ? v : ''}`).join('&'); } catch { return ''; } }
    return '';
  };
  const rulesFor = (url, body) => RULES.filter((r) => r.url.test(String(url)) && (!r.body || r.body.test(body)));
  const inspect = (rules, text) => {
    if (typeof text !== 'string') return;
    for (const r of rules) { try { r.read(text); } catch { /* réponse illisible : lien de repli */ } }
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hsUrl = url;
    return open.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const rules = this.__hsUrl ? rulesFor(this.__hsUrl, bodyText(body)) : [];
    if (rules.length) {
      this.addEventListener('load', () => {
        if (this.responseType === '' || this.responseType === 'text') inspect(rules, this.responseText);
        else if (this.responseType === 'json') inspect(rules, JSON.stringify(this.response));
      });
    }
    return send.call(this, body);
  };

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
      const rules = rulesFor(url, bodyText(init?.body));
      if (rules.length) p.then((r) => r.clone().text()).then((txt) => inspect(rules, txt)).catch(() => {});
    } catch { /* rien */ }
    return p;
  };
})();
