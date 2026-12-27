// Outils communs aux scripts de publication des réseaux (src/content/platforms/*.js).
// Injecté juste avant eux, uniquement au moment d'une publication. Comme pour Facebook,
// on fait ce que ferait l'utilisateur : ouvrir l'éditeur, coller le texte, joindre l'image,
// cliquer sur le bouton. Les éléments sont trouvés par rôle, attribut stable et libellé
// (14 langues) plutôt que par classes CSS, qui changent souvent.

(() => {
  if (globalThis.__hsKit) return;
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const human = (min, max) => sleep(min + Math.random() * (max - min));
  const norm = (s) => (s || '').replace(/[….:]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  async function waitFor(fn, timeout = 15000, step = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      let v = null;
      try { v = fn(); } catch { v = null; }
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  // Étapes de la publication en cours, renvoyées à l'extension pour l'onglet « Logs ».
  let trace = [];
  let t0 = Date.now();
  const step = (m) => { trace.push(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${m}`); };

  class StepError extends Error {
    constructor(step, message) {
      super(message);
      this.step = step;
    }
  }

  // Boutons trouvés par leur libellé : langues reconnues = celles de l'extension (+ italien).
  // Réseau affiché dans une autre langue : on le dit, plutôt qu'un « bouton introuvable » sans explication.
  const UI_LANGS = ['fr', 'en', 'ar', 'es', 'pt', 'de', 'it', 'tr', 'id', 'ru', 'fa', 'ur', 'bn', 'hi', 'zh'];
  const LABEL_STEPS = ['composer', 'dialog', 'publish', 'button', 'next', 'share', 'media', 'confirm'];
  const withLangHint = (stepName, message) => {
    const lang = String(document.documentElement.lang || '').slice(0, 2).toLowerCase();
    return lang && !UI_LANGS.includes(lang) && LABEL_STEPS.includes(stepName) ? `${message} ${t('errUiLanguage', lang)}` : message;
  };

  const labelOf = (el) => norm(el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('aria-placeholder')
    || el.getAttribute('placeholder') || el.innerText || el.textContent);

  /** Bouton visible dont le libellé correspond exactement (ou commence par) l'un des libellés. */
  function findButton(labels, root = document, { prefix = false, enabledOnly = false } = {}) {
    const wanted = labels.map(norm);
    const els = [...root.querySelectorAll('button, [role="button"], a[role="link"], [role="menuitem"], [role="option"]')].filter(visible);
    return els.find((b) => {
      if (enabledOnly && (b.disabled || b.getAttribute('aria-disabled') === 'true')) return false;
      const l = labelOf(b);
      const txt = norm(b.innerText || b.textContent);
      return wanted.some((w) => l === w || txt === w || (prefix && (l.startsWith(w) || txt.startsWith(w))));
    }) || null;
  }

  const enabled = (b) => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';

  // Firefox : les événements, DataTransfer et File créés dans le script de contenu ne sont pas
  // lisibles par la page sous Xray ; on les crée donc côté page (wrappedJSObject + cloneInto).
  const pageWin = globalThis.wrappedJSObject || window;
  const pageOpts = (o) => (typeof cloneInto === 'function' ? cloneInto(o, window, { wrapReflectors: true }) : o);
  const newDataTransfer = () => new pageWin.DataTransfer();

  function makePageFile(bytes, name, mime) {
    if (pageWin !== window && typeof pageWin.File === 'function') {
      try {
        const pageBytes = new pageWin.Uint8Array(bytes.length);
        pageBytes.set(bytes);
        return new pageWin.File(new pageWin.Array(pageBytes), name, pageOpts({ type: mime }));
      } catch { /* repli ci-dessous */ }
    }
    return new File([bytes], name, { type: mime });
  }

  function dataUrlToFile(dataUrl, name) {
    const comma = String(dataUrl || '').indexOf(',');
    const m = comma > 0 && dataUrl.slice(0, comma).match(/^data:(image\/(?:png|jpeg|webp));base64$/i);
    if (!m) throw new StepError('image', t('errShareInvalid'));
    const bin = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return makePageFile(bytes, name, m[1].toLowerCase());
  }

  // ---------- Texte ----------

  /** Morceaux du texte qu'on doit retrouver dans l'éditeur (premier et dernier paragraphes). */
  function textMarkers(text) {
    const lines = String(text).split('\n').map((l) => norm(l.replace(/https?:\/\/\S+/g, ''))).filter((l) => l.length > 1);
    return [...new Set([lines[0], lines[lines.length - 1]].filter(Boolean).map((l) => l.slice(0, 16)))];
  }
  const boxText = (box) => norm(box.value !== undefined && box.tagName !== 'DIV' ? box.value : box.innerText || box.textContent);
  const hasText = (box, text) => !!box && textMarkers(text).every((m) => boxText(box).includes(m));
  const isEmptyBox = (box) => !box || !box.isConnected || boxText(box).length === 0;

  function pasteData(target, dt) {
    target.focus?.();
    const ev = new pageWin.ClipboardEvent('paste', pageOpts({ clipboardData: dt, bubbles: true, cancelable: true }));
    target.dispatchEvent(ev);
  }

  function clearBox(box) {
    box.focus();
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') { setValue(box, ''); return; }
    document.execCommand('selectAll');
    document.execCommand('delete');
  }

  /** Valeur d'un champ géré par React : passe par le setter natif puis signale le changement. */
  function setValue(input, value) {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    input.focus();
    if (setter) setter.call(input, value); else input.value = value;
    input.dispatchEvent(new pageWin.Event('input', pageOpts({ bubbles: true })));
    input.dispatchEvent(new pageWin.Event('change', pageOpts({ bubbles: true })));
  }

  async function typeLines(box, text) {
    box.focus();
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) document.execCommand('insertText', false, lines[i]);
      if (i < lines.length - 1 && !document.execCommand('insertLineBreak')) document.execCommand('insertParagraph');
      await human(20, 60);
    }
  }

  /**
   * Met le texte dans l'éditeur (zone contenteditable ou textarea) : collage d'abord
   * (les éditeurs Lexical, Draft.js, ProseMirror, Quill le gèrent avec les retours à la
   * ligne), sinon saisie ligne par ligne. Vérifie que le texte est bien là.
   */
  async function insertText(box, text, { replace = true, isTruncated } = {}) {
    if (!box) throw new StepError('composer', t('errComposer'));
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
      setValue(box, text);
      if (await waitFor(() => hasText(box, text), 1500)) { step(t('traceText', text.length)); return; }
      throw new StepError('text', t('errTextIncomplete'));
    }
    box.focus();
    if (replace && !isEmptyBox(box)) clearBox(box);
    await human(150, 350);
    const dt = newDataTransfer();
    dt.setData('text/plain', text);
    pasteData(box, dt);
    if (await waitFor(() => hasText(box, text), 1500)) { step(t('traceText', text.length)); return; }
    // Laisser le réseau réessayer avec une description courte si le collage a été coupé.
    if (isTruncated?.(box)) throw new StepError('text', t('errTextIncomplete'));
    clearBox(box);
    await typeLines(box, text);
    if (!(await waitFor(() => hasText(box, text), 2000))) throw new StepError('text', t('errTextIncomplete'));
    step(t('traceTextTyped', text.length));
  }

  // ---------- Image ----------

  /** Joint un fichier : champ <input type=file> si présent, sinon collage, sinon dépôt (drag & drop). */
  function attachFile(file, { input = null, pasteTarget = null, dropTarget = null } = {}) {
    const dt = newDataTransfer();
    dt.items.add(file);
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new pageWin.Event('input', pageOpts({ bubbles: true })));
      input.dispatchEvent(new pageWin.Event('change', pageOpts({ bubbles: true })));
      step(t('traceImage', file.size));
      return 'input';
    }
    if (pasteTarget) { pasteData(pasteTarget, dt); step(t('traceImage', file.size)); return 'paste'; }
    if (dropTarget) {
      for (const type of ['dragenter', 'dragover', 'drop']) {
        dropTarget.dispatchEvent(new pageWin.DragEvent(type, pageOpts({ dataTransfer: dt, bubbles: true, cancelable: true })));
      }
      step(t('traceImage', file.size));
      return 'drop';
    }
    throw new StepError('image', t('errImageMissing'));
  }

  const imageInput = (root = document) => [...root.querySelectorAll('input[type="file"]')]
    .find((i) => !i.accept || /image|\*/.test(i.accept)) || null;

  // ---------- Focus (Firefox, fenêtre séparée) ----------
  async function tell(msg) {
    try { await globalThis.chrome?.runtime?.sendMessage?.(msg); } catch { /* extension rechargée, page de test */ }
  }
  let holding = false;
  async function borrowFocus() {
    if (holding) return;
    holding = true;
    await tell({ type: 'postWindowFocus', on: true });
    await waitFor(() => document.hasFocus(), 2000);
  }
  async function returnFocus() {
    if (!holding) return;
    holding = false;
    await tell({ type: 'postWindowFocus', on: false });
  }
  /** Prévient l'extension juste avant le clic final : si l'onglet change ensuite, c'est parti. */
  /** Avant le clic « Publier » : oublie l'identifiant d'un post précédent (post-id-hook.js). */
  function forgetCapturedPost() {
    document.documentElement.removeAttribute('data-hs-post-id');
    document.documentElement.removeAttribute('data-hs-post-url');
  }
  const publishClicked = () => { forgetCapturedPost(); step(t('tracePublishClick')); return tell({ type: 'publishClicked' }); };

  /**
   * Lien direct vers le post, d'après la réponse du réseau lue par post-id-hook.js : son adresse,
   * ou son identifiant passé à toUrl(id). null si rien n'a été lu dans le délai.
   */
  async function capturedPostUrl(toUrl = null, timeout = 6000) {
    return waitFor(() => {
      const u = document.documentElement.getAttribute('data-hs-post-url');
      if (u && /^https:\/\/[a-z0-9.-]+\/[\w\-./:%@]*$/i.test(u)) return u;
      const id = document.documentElement.getAttribute('data-hs-post-id');
      return id && toUrl && /^\d{5,25}$/.test(id) ? toUrl(id) : null;
    }, timeout, 250);
  }

  /** Une alerte de limite ou de blocage visible (textes propres à chaque réseau). */
  function pageSays(phrases) {
    const txt = [...document.querySelectorAll('[role="alert"], [role="alertdialog"], [role="dialog"], [role="status"], [data-testid="toast"]')]
      .filter(visible).map((d) => norm(d.innerText)).join(' \n ');
    return phrases.some((p) => txt.includes(norm(p)));
  }

  // Textes de limite / blocage communs (anglais, français, arabe, espagnol…) ; chaque réseau ajoute les siens.
  const RATE_LIMIT = [
    'try again later', 'réessayez plus tard', 'حاول مرة أخرى لاحقًا', 'inténtalo de nuevo más tarde', 'tente novamente mais tarde',
    'versuche es später erneut', 'daha sonra tekrar dene', 'coba lagi nanti', 'повторите попытку позже', '稍后再试',
    'rate limit', 'too many requests', 'limite atteinte', 'temporarily blocked', 'temporairement bloqué',
  ];

  /**
   * Enveloppe commune : erreurs → { ok:false, step, error }, focus emprunté puis rendu,
   * pauses raccourcies (essai ou partage manuel).
   */
  function run(impl) {
    return async function post(opts = {}) {
      const fast = !!opts.fast;
      const needFocus = !!opts.needFocus;
      const pause = (min, max) => (fast ? sleep(150) : needFocus ? human(min / 3, max / 3) : human(min, max));
      trace = [];
      t0 = Date.now();
      let account = null;
      step(t('tracePage', `${location.origin}${location.pathname}`));
      try {
        await waitFor(() => document.readyState !== 'loading', 20000);
        // Compte connecté sur ce réseau (platform-account.js) : vérifié avant de toucher à quoi que ce soit.
        if (opts.platform && globalThis.__hsAccount) {
          account = await globalThis.__hsAccount(opts.platform, { timeout: opts.expectedAccount ? 15000 : 3000 });
          step(t('traceAccount', account ? (account.name || account.id) : '?'));
          const exp = opts.expectedAccount;
          if (exp && !account) throw new StepError('account', t('errAccountUnknown', opts.platformName || opts.platform));
          if (exp && account.id !== exp.id) {
            throw new StepError('account', t('errWrongAccountPlatform', opts.platformName || opts.platform,
              account.name || account.id, exp.name || exp.id));
          }
        }
        if (needFocus && !opts.dryRun) await borrowFocus();
        const r = await impl({ ...opts, pause });
        step(t(r?.dryRun ? 'traceDry' : 'traceDone'));
        return { ok: true, ...(r || {}), account, trace };
      } catch (e) {
        step(t('traceStop', e.step || 'script', e.message || String(e)));
        return { ok: false, step: e.step || 'script', error: withLangHint(e.step, e.message || String(e)), account, trace };
      } finally {
        await returnFocus();
      }
    };
  }

  globalThis.__hsKit = {
    t, step, sleep, human, norm, visible, waitFor, StepError, labelOf, findButton, enabled,
    dataUrlToFile, makePageFile, textMarkers, hasText, isEmptyBox, insertText, clearBox, setValue, pasteData,
    attachFile, imageInput, borrowFocus, returnFocus, publishClicked, capturedPostUrl, pageSays, RATE_LIMIT, run,
  };
})();
