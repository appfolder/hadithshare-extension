// Injecté avant fb-groups.js et fb-poster.js. Repère le compte Facebook connecté dans la
// page (identifiant numérique + nom affiché), pour que l'extension ne publie qu'avec le
// compte qui a servi à importer les groupes. Rien n'est envoyé ailleurs : la valeur reste
// dans chrome.storage.local.

(() => {
  if (globalThis.__hadithpostFbUser) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const validId = (v) => (/^\d{4,20}$/.test(String(v || '')) ? String(v) : null);

  function fromCookie() {
    const m = document.cookie.match(/(?:^|;\s*)c_user=(\d+)/);
    return validId(m && m[1]);
  }

  // Données « CurrentUserInitialData » que Facebook place dans les scripts de la page.
  function fromScripts() {
    for (const s of document.querySelectorAll('script:not([src])')) {
      const txt = s.textContent || '';
      if (!txt.includes('CurrentUserInitialData') && !txt.includes('"USER_ID"')) continue;
      const id = validId((txt.match(/"USER_ID":"(\d+)"/) || [])[1]) || validId((txt.match(/"ACCOUNT_ID":"(\d+)"/) || [])[1]);
      if (!id || id === '0') continue;
      let name = (txt.match(/"NAME":"((?:[^"\\]|\\.){1,120})"/) || [])[1] || '';
      try { name = JSON.parse(`"${name}"`); } catch { name = ''; }
      return { id, name: name.slice(0, 80) };
    }
    return null;
  }

  /** Compte connecté : { id, name } ou null si on ne le trouve pas (déconnecté, page pas prête). */
  globalThis.__hadithpostFbUser = async function fbUser({ timeout = 10000 } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
      const s = fromScripts();
      const c = fromCookie();
      // Le cookie fait foi s'il existe ; les scripts donnent le nom (et l'id à défaut).
      if (c) return { id: c, name: s && s.id === c ? s.name : '' };
      if (s) return s;
      if (Date.now() > end) return null;
      await sleep(500);
    }
  };
})();
