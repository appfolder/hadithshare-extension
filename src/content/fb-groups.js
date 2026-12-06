// Injecté dans https://www.facebook.com/groups/joins/ quand l'utilisateur clique
// « Importer mes groupes ». Lit la liste des groupes affichée (nom + lien), rien d'autre.

(() => {
  globalThis.__hadithpostListGroups = async function listGroups({ scrolls = 8 } = {}) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const skip = new Set(['joins', 'feed', 'discover', 'create', 'notifications', 'search', 'you', 'requests']);
    const found = new Map();

    const collect = () => {
      for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
        const m = a.href.match(/facebook\.com\/groups\/([^/?#]+)\/?(?:[?#]|$)/);
        if (!m || skip.has(m[1])) continue;
        const name = (a.innerText || a.getAttribute('aria-label') || '').split('\n')[0].trim();
        if (!name || name.length > 120) continue;
        if (!found.has(m[1])) found.set(m[1], { id: m[1], name, url: `https://www.facebook.com/groups/${m[1]}/` });
      }
    };

    for (let i = 0; i < scrolls; i++) {
      collect();
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1200 + Math.random() * 800);
    }
    collect();
    return [...found.values()];
  };
})();
