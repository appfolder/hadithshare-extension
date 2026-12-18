// Injecté avec poster-kit.js sur les autres réseaux. Repère le compte connecté dans la page
// (identifiant stable + nom affiché), pour que l'extension ne publie qu'avec le compte choisi
// par l'utilisateur. On lit seulement ce que la page garde déjà dans le navigateur (cookie non
// protégé, stockage local, lien vers son profil) ; rien n'est envoyé ailleurs.

(() => {
  if (globalThis.__hsAccount) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (v, max = 80) => String(v || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const cookie = (name) => {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
  };
  const json = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  const firstSeg = (href, skip = []) => {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== location.origin) return null;
      const m = u.pathname.match(/^\/([^/]+)\/?$/);
      return m && !skip.includes(m[1].toLowerCase()) ? decodeURIComponent(m[1]) : null;
    } catch { return null; }
  };
  const scriptValue = (re) => {
    for (const s of document.querySelectorAll('script:not([src])')) {
      const m = (s.textContent || '').match(re);
      if (m) return m[1];
    }
    return null;
  };

  const IG_SKIP = ['explore', 'reels', 'direct', 'accounts', 'stories', 'p', 'reel', 'create', 'notifications', 'search', 'about', 'legal'];

  const DETECT = {
    // X : cookie « twid » (u=identifiant), pseudo par le lien « Profil » du menu.
    x() {
      const id = (cookie('twid') || '').match(/u=(\d+)/)?.[1];
      const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
      const handle = link ? firstSeg(link.getAttribute('href')) : null;
      const sw = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
      const handle2 = sw?.innerText.match(/@([A-Za-z0-9_]{1,15})/)?.[1];
      const h = handle || handle2;
      if (!id && !h) return null;
      return { id: id || '@' + h, name: h ? '@' + h : '' };
    },
    // Bluesky : session gardée par l'application dans le stockage local.
    bluesky() {
      const s = json('BSKY_STORAGE');
      const acc = s?.session?.currentAccount;
      if (!acc?.did) return null;
      return { id: acc.did, name: acc.handle ? '@' + acc.handle : '' };
    },
    // Instagram et Threads : cookie « ds_user_id », pseudo par le lien vers son profil.
    instagram() {
      const id = cookie('ds_user_id') || scriptValue(/"viewerId":"(\d+)"/) || scriptValue(/"viewer_id":"(\d+)"/);
      let user = null;
      for (const img of document.querySelectorAll('[role="navigation"] a[href] img[alt], nav a[href] img[alt]')) {
        user = firstSeg(img.closest('a').getAttribute('href'), IG_SKIP);
        if (user) break;
      }
      if (!id && !user) return null;
      return { id: id || '@' + user, name: user ? '@' + user : '' };
    },
    threads() {
      const id = cookie('ds_user_id') || scriptValue(/"viewerId":"(\d+)"/) || scriptValue(/"viewer_id":"(\d+)"/);
      let user = null;
      for (const a of document.querySelectorAll('[role="navigation"] a[href^="/@"], nav a[href^="/@"]')) {
        user = firstSeg(a.getAttribute('href'));
        if (user) break;
      }
      user = user ? user.replace(/^@/, '') : null;
      if (!id && !user) return null;
      return { id: id || '@' + user, name: user ? '@' + user : '' };
    },
    // LinkedIn : lien vers son profil (/in/…) dans le bloc d'identité ou le menu « Vous ».
    linkedin() {
      const a = document.querySelector('.feed-identity-module a[href*="/in/"], a.profile-card-profile-link[href*="/in/"], .global-nav__me a[href*="/in/"]');
      const slug = a?.getAttribute('href')?.match(/\/in\/([^/?#]+)/)?.[1];
      const name = clean(document.querySelector('img.global-nav__me-photo')?.getAttribute('alt')
        || document.querySelector('.feed-identity-module .t-16, .profile-card-name')?.innerText);
      if (!slug && !name) return null;
      return { id: slug ? decodeURIComponent(slug) : name, name };
    },
    // Pinterest : données de la page (utilisateur connecté), sinon le lien du profil en en-tête.
    pinterest() {
      let user = null;
      for (const sel of ['#__PWS_INITIAL_PROPS__', '#__PWS_DATA__']) {
        const txt = document.querySelector(`script${sel}`)?.textContent || '';
        user = txt.match(/"viewer":\{[^{}]*?"username":"([A-Za-z0-9_.-]{1,60})"/)?.[1]
          || txt.match(/"context":\{.{0,400}?"user":\{[^{}]*?"username":"([A-Za-z0-9_.-]{1,60})"/s)?.[1] || null;
        if (user) break;
      }
      if (!user) {
        const a = document.querySelector('[data-test-id="header-profile"] a[href], a[data-test-id="header-profile"], [data-test-id="header-avatar"] a[href]');
        user = a ? firstSeg(a.getAttribute('href')) : null;
      }
      return user ? { id: user, name: '@' + user } : null;
    },
    // WhatsApp Web : numéro du téléphone lié (gardé par l'application dans le stockage local).
    whatsapp() {
      const raw = String(localStorage.getItem('last-wid-md') || localStorage.getItem('last-wid') || '').replace(/"/g, '');
      const num = raw.match(/^(\d{6,16})[:@]/)?.[1];
      return num ? { id: num, name: '+' + num } : null;
    },
    // Telegram Web : identifiant du compte connecté (stockage local de l'application).
    telegram() {
      let id = json('user_auth')?.id;
      for (let i = 1; !id && i <= 4; i++) id = json(`account${i}`)?.userId;
      const name = clean(document.querySelector('.sidebar-header .peer-title, #column-left .profile-name')?.textContent);
      return id ? { id: String(id), name } : null;
    },
  };

  /** Compte connecté sur ce réseau : { id, name } ou null (déconnecté, page pas encore prête). */
  globalThis.__hsAccount = async function account(platform, { timeout = 15000 } = {}) {
    const fn = DETECT[platform];
    if (!fn) return null;
    const end = Date.now() + timeout;
    for (;;) {
      let a = null;
      try { a = fn(); } catch { a = null; }
      if (a?.id) return { id: clean(a.id, 120), name: clean(a.name) };
      if (Date.now() > end) return null;
      await sleep(500);
    }
  };

  // Détection seule (ajout d'un réseau, « Changer de compte »).
  globalThis.__hsDetectAccount = async ({ platform, timeout = 25000 } = {}) => {
    const account = await globalThis.__hsAccount(platform, { timeout });
    return account ? { ok: true, account } : { ok: false };
  };
})();
