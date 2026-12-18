// Injecté dans https://www.facebook.com/groups/joins/ quand l'utilisateur clique
// « Importer mes groupes ». Lit la liste des groupes affichée (nom + lien) et le compte connecté.

(() => {
  globalThis.__hadithpostListGroups = async function listGroups({ scrolls = 8 } = {}) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const skip = new Set(['joins', 'feed', 'discover', 'create', 'notifications', 'search', 'you', 'requests']);
    const allowedHosts = new Set(['facebook.com', 'www.facebook.com', 'web.facebook.com', 'm.facebook.com']);
    const validId = /^[A-Za-z0-9._-]+$/;
    const found = new Map();

    // Seulement la liste de la page : pas les notifications, menus ou fenêtres ouvertes par-dessus
    // (leurs liens mènent aussi à des groupes, avec « Unread… a aimé votre photo » comme texte).
    const outside = (a) => a.closest('[role="dialog"], [role="banner"], [role="navigation"], [role="complementary"], [aria-label*="otification" i]');
    const scope = () => document.querySelector('[role="main"]') || document;

    const collect = () => {
      for (const a of scope().querySelectorAll('a[href*="/groups/"]')) {
        if (outside(a)) continue;
        let u;
        try { u = new URL(a.href); } catch { continue; }
        if (u.protocol !== 'https:' || !allowedHosts.has(u.hostname.toLowerCase())) continue;
        // Lien vers le groupe lui-même (/groups/<id>/), pas vers une publication ou une photo du groupe.
        const m = u.pathname.match(/^\/groups\/([^/?#]+)\/?$/);
        if (!m) continue;
        const id = m[1];
        if (!validId.test(id) || id === '.' || id === '..' || skip.has(id.toLowerCase())) continue;
        const name = (a.innerText || a.getAttribute('aria-label') || '').split('\n')[0].trim();
        if (!name || name.length > 120) continue;
        if (!found.has(id)) found.set(id, { id, name, url: `https://www.facebook.com/groups/${id}/` });
      }
    };

    for (let i = 0; i < scrolls; i++) {
      collect();
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1200 + Math.random() * 800);
    }
    collect();
    // Compte connecté (fb-account.js) : il devient le compte attendu pour les publications.
    const account = globalThis.__hadithpostFbUser ? await globalThis.__hadithpostFbUser({ timeout: 5000 }) : null;
    return { groups: [...found.values()], account };
  };
})();
