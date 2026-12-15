// Injecté dans https://www.facebook.com/pages/?category=your_pages quand l'utilisateur clique
// « Importer mes Pages ». Lit la liste des Pages qu'il gère (nom + lien) et le compte connecté.

(() => {
  globalThis.__hadithpostListPages = async function listPages({ scrolls = 5 } = {}) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const hosts = new Set(['facebook.com', 'www.facebook.com', 'web.facebook.com', 'm.facebook.com']);
    // Chemins de facebook.com qui ne sont pas des Pages.
    const reserved = new Set(['groups', 'pages', 'watch', 'marketplace', 'gaming', 'events', 'login', 'home.php', 'me', 'friends',
      'bookmarks', 'notifications', 'messages', 'settings', 'help', 'privacy', 'policies', 'ads', 'business', 'latest', 'reel',
      'reels', 'stories', 'photo', 'photo.php', 'story.php', 'permalink.php', 'hashtag', 'search', 'saved', 'memories', 'fundraisers',
      'privacy_sandbox', 'policy', 'terms', 'legal', 'careers', 'creatorstudio', 'professional_dashboard', 'feeds', 'business_help']);
    const me = globalThis.__hadithpostFbUser ? await globalThis.__hadithpostFbUser({ timeout: 8000 }) : null;
    const found = new Map();

    const collect = () => {
      const root = document.querySelector('[role="main"]') || document.body;
      for (const a of root.querySelectorAll('a[href]')) {
        let u;
        try { u = new URL(a.href); } catch { continue; }
        if (u.protocol !== 'https:' || !hosts.has(u.hostname.toLowerCase())) continue;
        let id = null;
        if (u.pathname === '/profile.php') id = u.searchParams.get('id');
        else {
          const m = u.pathname.match(/^\/([A-Za-z0-9.\-]{3,80})\/?$/) || u.pathname.match(/^\/[^/]+-(\d{5,20})\/?$/);
          if (m && !reserved.has(m[1].toLowerCase())) id = m[1];
        }
        if (!id || !/^(\d{5,20}|[A-Za-z0-9.\-]{3,80})$/.test(id)) continue;
        if (me && (id === me.id)) continue; // son propre profil
        const name = (a.innerText || a.getAttribute('aria-label') || '').split('\n')[0].trim();
        if (!name || name.length > 120) continue;
        if (!found.has(id)) found.set(id, { id, name });
      }
    };

    for (let i = 0; i < scrolls; i++) {
      collect();
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1200 + Math.random() * 800);
    }
    collect();
    return { pages: [...found.values()], account: me };
  };
})();
