// Injecté (après vendor/html-to-image.js) dans la page de rendu du site
// {site}/render/card/{slug}?font=…&size=…&color=…&bg=…&hide=…&lang=…&labels=…
// Rend la carte personnalisée en PNG 1080 × 1080 et renvoie son data URL.

(() => {
  const ALLOWED_HIDE = ['title', 'intro', 'ref', 'grade', 'quotes', 'pattern', 'frame', 'arabic'];
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  // html-to-image attend une image (frame) avec requestAnimationFrame, qui ne se déclenche jamais
  // dans un onglet en arrière-plan : le rendu restait bloqué. On le remplace par un minuteur.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    const raf = globalThis.requestAnimationFrame.bind(globalThis);
    globalThis.requestAnimationFrame = (cb) => (document.hidden ? setTimeout(() => cb(performance.now()), 16) : raf(cb));
  }
  const within = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(res, ms))]);

  globalThis.__hadithpostRenderCard = async function renderCard() {
    try {
      // La page applique déjà les paramètres GET ; on les réapplique au cas où
      // le site serait une version plus ancienne qui ne le fait pas.
      const q = new URLSearchParams(location.search);
      const r = document.documentElement;
      const color = (q.get('color') || '').replace(/^#/, '');
      const size = parseInt(q.get('size') || '100', 10);
      if (['amiri-regular', 'kufi', 'modern', 'scheherazade', 'naskh', 'lateef', 'ruqaa', 'tajawal', 'vazirmatn', 'mada', 'marhey'].includes(q.get('font'))) r.dataset.hpFont = q.get('font');
      if (['white', 'sand', 'night', 'green'].includes(q.get('bg'))) r.dataset.hpBg = q.get('bg');
      if (/^[0-9a-fA-F]{6}$/.test(color)) { r.dataset.hpAccent = '1'; r.style.setProperty('--hp-accent', '#' + color); }
      if (!isNaN(size) && size !== 100) r.style.setProperty('--hp-scale', Math.min(1.3, Math.max(0.75, size / 100)));
      const hide = (q.get('hide') || '').split(',').filter((x) => ALLOWED_HIDE.includes(x));
      if (hide.length) r.dataset.hpHide = hide.join(' ');

      await within(document.fonts.ready, 5000);
      await new Promise((res) => setTimeout(res, 300));
      const node = document.querySelector('[data-card-face]') || document.querySelector('.hp-card');
      if (!node) return { ok: false, error: t('errCardNotFound') };
      const width = node.offsetWidth || node.getBoundingClientRect().width;
      if (!width || !Number.isFinite(width) || width <= 0) {
        return { ok: false, error: t('errCardNotFound') };
      }
      const ratio = 1080 / width;
      const dataUrl = await Promise.race([
        htmlToImage.toPng(node, { pixelRatio: ratio, cacheBust: true, style: { borderRadius: '0', margin: '0' } }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000)),
      ]);
      return { ok: true, dataUrl };
    } catch (e) {
      return { ok: false, error: t('errRenderDetail', e.message || e) };
    }
  };
})();
