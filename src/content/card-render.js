// Injecté dans la page de rendu du site
// {site}/render/card/{slug}?font=…&size=…&color=…&bg=…&hide=…&lang=…&labels=…
// Rend la carte en PNG 1080 × 1080 et renvoie son data URL. La page applique elle-même les
// réglages de l'adresse : police, taille, couleurs… n'ont pas à être connus ici.
// Dans le cadre invisible de l'extension (voir lib/frame-render.js), le rendu part tout seul.

(() => {
  if (globalThis.__hadithpostRenderCard) return;
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  const SIZE = 1080;
  const within = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(res, ms))]);

  // ---------- Image ----------
  // La carte est redessinée avec sa vraie feuille de style dans un SVG (foreignObject), puis copiée
  // dans un canvas. Le texte est donc mis en page par le navigateur comme sur la page : la
  // bibliothèque html-to-image, utilisée avant, réduisait toutes les polices (retours à la ligne
  // différents, degré hors du cadre) et perdait la source d'une @font-face sur deux.
  // Une police ou une image illisible fait échouer le rendu : le serveur prend alors le relais.
  async function dataUrl(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${url.split('/').pop()}`);
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const family = (name) => name.trim().replace(/["']/g, '');
  /** « U+0-FF, U+131, U+6?? » → [[début, fin], …] ; sans plage, tout Unicode. */
  const ranges = (value) => (value || 'U+0-10FFFF').split(',').map((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
    return [parseInt(from.replace(/\?/g, '0'), 16), parseInt((to || from).replace(/\?/g, 'F'), 16)];
  });
  /** Les @font-face utiles au texte de la carte, fichiers inclus (même tri que resources/js/lib/fontEmbed.js du site). */
  async function fontEmbedCss(node) {
    const used = new Set();
    for (const el of [node, ...node.querySelectorAll('*')]) getComputedStyle(el).fontFamily.split(',').forEach((f) => used.add(family(f)));
    const chars = [...new Set(node.textContent)].map((c) => c.codePointAt(0));
    const faces = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; } // feuille d'un autre domaine
      for (const rule of rules) {
        if (!(rule instanceof CSSFontFaceRule) || !used.has(family(rule.style.getPropertyValue('font-family')))) continue;
        const range = rule.style.getPropertyValue('unicode-range');
        if (!ranges(range).some(([from, to]) => chars.some((c) => c >= from && c <= to))) continue;
        const src = rule.style.getPropertyValue('src').match(/url\(\s*["']?([^"')]+)["']?\s*\)/)?.[1]; // première source : le woff2
        if (!src) continue;
        faces.push(dataUrl(new URL(src, sheet.href || document.baseURI).href).then((data) => '@font-face{'
          + `font-family:"${family(rule.style.getPropertyValue('font-family'))}";`
          + `font-style:${rule.style.getPropertyValue('font-style') || 'normal'};`
          + `font-weight:${rule.style.getPropertyValue('font-weight') || '400'};`
          + (range ? `unicode-range:${range};` : '')
          + `src:url(${data}) format("woff2");}`));
      }
    }
    return (await Promise.all(faces)).join('\n');
  }

  /** Texte des feuilles de style de la page, sans les polices ; « :root » désigne ici le SVG. */
  async function pageCss() {
    const parts = await Promise.all([...document.styleSheets].map(async (sheet) => {
      if (!sheet.href) return sheet.ownerNode?.textContent || '';
      if (new URL(sheet.href).origin !== location.origin) return '';
      const res = await fetch(sheet.href);
      if (!res.ok) throw new Error(`css ${res.status}`);
      return res.text();
    }));
    return parts.join('\n').replace(/@font-face\s*\{[^}]*\}/g, '').replace(/:root\b/g, 'html');
  }

  const loadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('svg'));
    img.src = src;
  });

  async function cardToPng(node, width) {
    const root = document.documentElement.cloneNode(false); // réglages de la carte : data-hp-*, --hp-*
    const body = document.createElement('body');
    body.style.margin = '0'; // la carte remplit l'image, même si la feuille de style ne remet pas la marge à zéro
    const frame = (node.closest('.hp-frame') || node).cloneNode(true);
    // Le logo est copié à part, à sa place : Safari ne dessine pas toujours les images d'un SVG.
    const images = [...node.querySelectorAll('img')];
    // (img.decode() ne répond jamais dans le cadre invisible de l'extension.)
    await Promise.all(images.map((img) => img.complete || within(new Promise((res) => { img.onload = res; img.onerror = res; }), 5000)));
    if (images.some((img) => !img.naturalWidth)) throw new Error('image');
    frame.querySelectorAll('img').forEach((img) => { img.removeAttribute('src'); img.style.visibility = 'hidden'; });
    const [fonts, css] = await Promise.all([fontEmbedCss(node), pageCss()]);
    const style = document.createElement('style');
    style.textContent = `${fonts}\n${css}`;
    body.append(style, frame);
    root.append(body);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${width} ${width}">`
      + `<foreignObject x="0" y="0" width="${width}" height="${width}">${new XMLSerializer().serializeToString(root)}</foreignObject></svg>`;
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); // sans carte graphique : Safari rend parfois une image vide
    const box = node.getBoundingClientRect();
    const scale = SIZE / width;
    const draw = () => {
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(img, 0, 0, SIZE, SIZE);
      for (const el of images) {
        const r = el.getBoundingClientRect();
        if (r.width) ctx.drawImage(el, (r.left - box.left) * scale, (r.top - box.top) * scale, r.width * scale, r.height * scale);
      }
      return canvas.toDataURL('image/png');
    };
    // Safari peut dessiner le SVG avant d'en avoir lu les polices : l'image n'est gardée que si
    // deux dessins de suite sont identiques.
    let last = draw();
    if (!last.startsWith('data:image/png') || ctx.getImageData(SIZE / 2, 10, 1, 1).data[3] !== 255) throw new Error('canvas');
    for (let i = 0; i < 8; i++) {
      await new Promise((res) => setTimeout(res, 120));
      const next = draw();
      if (next === last) return next;
      last = next;
    }
    throw new Error('unstable');
  }

  globalThis.__hadithpostRenderCard = async function renderCard() {
    try {
      await within(document.fonts.ready, 5000);
      await new Promise((res) => setTimeout(res, 300));
      const node = document.querySelector('[data-card-face]') || document.querySelector('.hp-card');
      if (!node) return { ok: false, error: t('errCardNotFound') };
      const width = node.offsetWidth || node.getBoundingClientRect().width;
      if (!width || !Number.isFinite(width) || width <= 0) {
        return { ok: false, error: t('errCardNotFound') };
      }
      // Navigateur trop ancien pour la feuille de style du site : la carte serait mal dessinée, sans erreur.
      if (!CSS.supports('width', '1cqw') || !CSS.supports('color', 'color-mix(in srgb, red, red)')) return { ok: false, error: t('errRenderDetail', 'css') };
      // La carte est carrée : sinon, sa feuille de style n'a pas été chargée.
      if (Math.abs(node.offsetHeight - width) > 2) return { ok: false, error: t('errRenderDetail', 'style') };
      const image = await Promise.race([
        cardToPng(node, width),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000)),
      ]);
      return { ok: true, dataUrl: image };
    } catch (e) {
      return { ok: false, error: t('errRenderDetail', e.message || e) };
    }
  };

  // Cadre créé par l'extension (son nom le dit) : la réponse ne peut être lue que par l'extension.
  if (window.parent !== window && window.name.startsWith('hadithshare-render-')) {
    const reply = (data) => window.parent.postMessage({ hadithshareRender: window.name, ...data }, new URL(chrome.runtime.getURL('')).origin);
    reply({ started: true });
    globalThis.__hadithpostRenderCard().then((result) => reply({ result }));
  }
})();
