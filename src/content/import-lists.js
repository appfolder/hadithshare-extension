// Injecté quand l'utilisateur clique « Importer » pour Pinterest, WhatsApp ou Telegram : lit dans
// la page déjà ouverte avec sa session la liste de ses tableaux, groupes ou discussions (nom et
// identifiant). Rien n'est publié et rien ne sort du navigateur, sauf vers l'extension.

(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!el && el.getClientRects().length > 0;
  async function waitFor(fn, timeout = 20000, step = 400) {
    const end = Date.now() + timeout;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(step);
    }
  }

  // ---------- Pinterest ----------
  // 1) Page d'accueil : nom d'utilisateur (lien du profil dans l'en-tête).
  globalThis.__hsPinterestUser = async () => {
    if (/^\/login/.test(location.pathname)) return { error: 'session' };
    // Données de la page (comme pour la détection du compte), sinon le lien du profil.
    for (const sel of ['#__PWS_INITIAL_PROPS__', '#__PWS_DATA__']) {
      const txt = document.querySelector(`script${sel}`)?.textContent || '';
      const u = txt.match(/"viewer":\{[^{}]*?"username":"([A-Za-z0-9_]{3,30})"/)?.[1];
      if (u) return { user: u };
    }
    const a = await waitFor(() => document.querySelector('[data-test-id="header-profile"] a[href], a[data-test-id="header-profile"], [data-test-id="profile-button"] a[href]')
      || [...document.querySelectorAll('header a[href], nav a[href]')].find((x) => /\/[A-Za-z0-9_]{3,30}\/(_saved\/|_created\/)?$/.test(new URL(x.href).pathname)
        && /profil|profile|الملف|perfil|profilin|профиль|个人资料|پروفایل|प्रोफ़ाइल|প্রোফাইল|پروفائل/i.test(x.getAttribute('aria-label') || '')), 15000);
    const m = a && new URL(a.href).pathname.match(/^\/([A-Za-z0-9_]{3,30})\//);
    return m ? { user: m[1] } : { error: 'user' };
  };
  // 2) Profil (onglet « Enregistrés ») : tableaux de l'utilisateur.
  globalThis.__hsPinterestBoards = async ({ user, scrolls = 4 }) => {
    const reserved = new Set(['_saved', '_created', '_profile', 'pins', 'boards', 'following', 'followers', '_tools', 'more_ideas']);
    const found = new Map();
    const collect = () => {
      for (const a of document.querySelectorAll(`a[href^="/${CSS.escape(user)}/"], a[href*="pinterest."][href*="/${user}/"]`)) {
        let u;
        try { u = new URL(a.href); } catch { continue; }
        const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/$/);
        if (!m || m[1].toLowerCase() !== user.toLowerCase() || reserved.has(m[2].toLowerCase())) continue;
        const card = a.closest('[data-test-id="board-card"], [data-test-id*="board"]') || a;
        const name = clean(card.querySelector('h2, [data-test-id="board-card-title"], [title]')?.getAttribute?.('title')
          || card.querySelector('h2, [data-test-id="board-card-title"]')?.innerText || a.getAttribute('aria-label') || a.innerText.split('\n')[0]);
        if (name && name.length <= 100 && !found.has(m[2])) found.set(m[2], name);
      }
    };
    await waitFor(() => document.querySelector(`a[href^="/${CSS.escape(user)}/"]`), 15000);
    for (let i = 0; i < scrolls; i++) {
      collect();
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1200 + Math.random() * 800);
    }
    collect();
    return { items: [...new Set(found.values())].map((name) => ({ id: name, name })) };
  };

  // ---------- WhatsApp Web ----------
  // Groupes seulement (filtre « Groupes » de la liste), pour ne pas importer les contacts.
  const GROUPS = ['groups', 'groupes', 'المجموعات', 'مجموعات', 'grupos', 'gruppen', 'gruplar', 'grup', 'группы', '群组', 'گروه‌ها', 'گروه ها', 'समूह', 'গ্রুপ', 'گروپس', 'grupy'];
  globalThis.__hsWhatsAppGroups = async ({ scrolls = 12 } = {}) => {
    const side = await waitFor(() => document.querySelector('#pane-side') || (document.querySelector('canvas[aria-label], [data-testid="qrcode"]') && 'login'), 60000, 500);
    if (!side || side === 'login') return { error: 'session' };
    await sleep(1500);
    const chip = [...document.querySelectorAll('#side button, #side [role="tab"], #side [role="button"]')].filter(visible)
      .find((b) => GROUPS.includes(clean(b.innerText || b.getAttribute('aria-label')).toLowerCase()));
    if (chip) { chip.click(); await sleep(1500); }
    const found = new Set();
    const pane = document.querySelector('#pane-side');
    const collect = () => {
      for (const s of pane.querySelectorAll('[role="listitem"] span[title], [role="row"] span[title], span[title]')) {
        const row = s.closest('[role="listitem"], [role="row"], [role="gridcell"]');
        if (!row) continue;
        // Premier titre de la ligne : le nom de la discussion (les suivants sont l'aperçu du message).
        if (row.querySelector('span[title]') !== s) continue;
        const name = clean(s.getAttribute('title'));
        if (name && name.length <= 100 && !/[<>]/.test(name)) found.add(name);
      }
    };
    let last = -1;
    for (let i = 0; i < scrolls; i++) {
      collect();
      if (pane.scrollTop === last) break;
      last = pane.scrollTop;
      pane.scrollTop += pane.clientHeight * 0.8;
      await sleep(700 + Math.random() * 500);
    }
    collect();
    return { items: [...found].map((name) => ({ id: name, name })), groupsOnly: !!chip };
  };

  // ---------- Telegram Web (K) ----------
  // Groupes et chaînes (identifiant négatif), pas les discussions privées.
  globalThis.__hsTelegramChats = async ({ scrolls = 12 } = {}) => {
    const list = await waitFor(() => document.querySelector('.chatlist a[data-peer-id], .chatlist .chatlist-chat[data-peer-id]')
      || (document.querySelector('#auth-pages:not(.hide), .page-sign, .page-signQR, .auth-image canvas') && 'login'), 60000, 500);
    if (!list || list === 'login') return { error: 'session' };
    await sleep(1200);
    const found = new Map();
    const collect = () => {
      for (const c of document.querySelectorAll('.chatlist [data-peer-id]')) {
        const id = String(c.getAttribute('data-peer-id') || '');
        if (!/^-\d{5,20}$/.test(id)) continue;
        const name = clean(c.querySelector('.peer-title, .user-title')?.innerText);
        if (name && name.length <= 100 && !found.has(id)) found.set(id, name);
      }
    };
    const scroller = list.closest('.scrollable') || document.querySelector('#chatlist-container .scrollable, .chatlist-container .scrollable');
    let last = -1;
    for (let i = 0; i < scrolls && scroller; i++) {
      collect();
      if (scroller.scrollTop === last) break;
      last = scroller.scrollTop;
      scroller.scrollTop += scroller.clientHeight * 0.8;
      await sleep(700 + Math.random() * 500);
    }
    collect();
    return { items: [...found].map(([id, name]) => ({ id, name })) };
  };
})();
