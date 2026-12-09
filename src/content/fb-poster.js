// Injecté par l'extension dans l'onglet d'un groupe Facebook, uniquement au moment
// d'une publication. Il fait ce que ferait l'utilisateur : ouvrir la zone
// « Écrivez quelque chose… », coller le texte, joindre l'image, cliquer « Publier ».
// Facebook change souvent son interface : on cherche les éléments par rôle et par
// libellé (fr, en, ar…) plutôt que par classes CSS.

(() => {
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  if (globalThis.__hadithpostPost) return;

  const COMPOSER_LABELS = [
    'écrivez quelque chose', 'exprimez-vous', 'write something', 'create a public post', 'create post',
    'créer une publication', 'اكتب شيئًا', 'اكتب شيئا', 'إنشاء منشور', 'escribe algo', 'schreib etwas',
    // fil d'accueil (« Quoi de neuf, Prénom ? »)
    'quoi de neuf', "what's on your mind", 'بم تفكر', 'ما الذي يدور في ذهنك', '¿qué estás pensando', 'was machst du gerade',
    'o que você está pensando', 'ne düşünüyorsun', 'apa yang anda pikirkan',
  ];
  const POST_LABELS = ['publier', 'post', 'نشر', 'publicar', 'posten', 'pubblica'];
  // Limite anti-spam de Facebook (« Nous limitons le nombre de fois que vous pouvez publier… »)
  // ou blocage temporaire du compte : on arrête tout, sans accuser le groupe.
  const RATE_LIMIT_TEXTS = [
    'nous limitons le nombre de fois', 'vous êtes temporairement bloqué', 'temporairement bloqué',
    'we limit how often', "you're temporarily blocked", 'you’re temporarily blocked', 'temporarily blocked',
    'نحن نحد من عدد المرات', 'نحدّ من عدد المرات', 'تم حظرك مؤقتًا', 'تم حظرك مؤقتا', 'محظور مؤقتًا',
    'limitamos la frecuencia', 'limitamos la cantidad de veces', 'estás bloqueado temporalmente',
    'limitamos a frequência', 'limitamos o número de vezes', 'bloqueado temporariamente',
    'wir begrenzen, wie oft', 'vorübergehend blockiert',
    'ne sıklıkla', 'geçici olarak engellendin',
    'kami membatasi seberapa sering', 'diblokir sementara',
    'мы ограничиваем частоту', 'временно заблокированы',
  ];
  function rateLimited() {
    const texts = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="alert"]')].filter(visible)
      .map((d) => d.innerText.toLowerCase());
    return texts.some((tx) => RATE_LIMIT_TEXTS.some((p) => tx.includes(p)));
  }
  const checkRateLimit = () => { if (rateLimited()) throw new StepError('ratelimit', t('errRateLimited')); };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const human = (min, max) => sleep(min + Math.random() * (max - min));
  const norm = (s) => (s || '').replace(/[….]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  async function waitFor(fn, timeout = 15000, step = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  class StepError extends Error {
    constructor(step, message) {
      super(message);
      this.step = step;
    }
  }

  function labelOf(el) {
    return norm(el.getAttribute('aria-label') || el.getAttribute('aria-placeholder') || el.innerText);
  }

  function findComposerTrigger() {
    const els = [...document.querySelectorAll('[role="button"], [role="textbox"]')].filter(visible);
    return els.find((el) => {
      if (el.closest('[role="dialog"]')) return false;
      const l = labelOf(el);
      return l.length < 80 && COMPOSER_LABELS.some((p) => l.startsWith(p) || l.includes(p));
    });
  }

  function openDialog() {
    return [...document.querySelectorAll('[role="dialog"]')].filter(visible).find((d) => d.querySelector('[contenteditable="true"][role="textbox"]'));
  }

  function findPostButton(dialog) {
    const buttons = [...dialog.querySelectorAll('[role="button"], button')].filter(visible);
    return buttons.find((b) => {
      const l = norm(b.getAttribute('aria-label') || b.innerText);
      return POST_LABELS.includes(l);
    });
  }

  // Vraiment affiché : dans l'écran, opaque, ni aria-hidden ni inert.
  function shown(el) {
    if (!el || !el.isConnected || !visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('inert')) return false;
      const cs = getComputedStyle(n);
      if (+cs.opacity < 0.1 || cs.display === 'none') return false;
    }
    return true;
  }

  function composerGone(dialog, text) {
    if (!shown(dialog)) return true;
    const box = dialog.querySelector('[contenteditable="true"][role="textbox"]');
    if (!box || !shown(box)) return true;
    return !hasText(box, text);
  }

  function feedHas(snip) {
    return [...document.querySelectorAll('[role="article"]')].slice(0, 6)
      .some((a) => !a.closest('[role="dialog"]') && norm(a.innerText).includes(snip));
  }

  function dataUrlToFile(dataUrl, name) {
    const [head, b64] = dataUrl.split(',');
    const mime = head.match(/data:([^;]+)/)[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: mime });
  }

  // Morceaux du texte qu'on doit retrouver dans la zone de publication (premier et dernier
  // paragraphes non vides), pour vérifier que Facebook a bien tout gardé.
  function textMarkers(text) {
    const lines = String(text).split('\n').map((l) => norm(l)).filter((l) => l.length > 1);
    return [...new Set([lines[0], lines[lines.length - 1]].filter(Boolean).map((l) => l.slice(0, 20)))];
  }
  const hasText = (box, text) => {
    const content = norm(box.innerText);
    return textMarkers(text).every((m) => content.includes(m));
  };

  // Firefox : les événements et DataTransfer créés dans le script de contenu ne sont pas
  // lisibles par la page ; on les crée donc côté page (wrappedJSObject + cloneInto).
  const pageWin = globalThis.wrappedJSObject || window;
  const pageOpts = (o) => (typeof cloneInto === 'function' ? cloneInto(o, window, { wrapReflectors: true }) : o);
  const newDataTransfer = () => new pageWin.DataTransfer();
  const pasteEvent = (dt) => new pageWin.ClipboardEvent('paste', pageOpts({ clipboardData: dt, bubbles: true, cancelable: true }));

  function clearBox(box) {
    box.focus();
    document.execCommand('selectAll');
    document.execCommand('delete');
  }

  function pasteText(box, text) {
    box.focus();
    const dt = newDataTransfer();
    dt.setData('text/plain', text);
    box.dispatchEvent(pasteEvent(dt));
  }

  async function typeLines(box, text, quick = false) {
    box.focus();
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) document.execCommand('insertText', false, lines[i]);
      if (i < lines.length - 1) document.execCommand('insertLineBreak');
      if (!quick) await human(40, 120);
    }
  }

  // Le texte entier est collé d'un coup (l'éditeur de Facebook, Lexical, gère ainsi les
  // retours à la ligne) ; s'il n'est pas complet, on efface et on le tape ligne par ligne.
  async function insertText(box, text) {
    // Firefox, fenêtre séparée : la saisie exige le focus (normalement déjà emprunté par post()).
    if (needFocus && !document.hasFocus()) {
      await borrowFocus();
      await waitFor(() => document.hasFocus(), 2000);
    }
    return insertTextNow(box, text, needFocus);
  }

  // Firefox, fenêtre séparée : une fenêtre cachée derrière une autre est traitée comme
  // invisible (Windows, macOS) ; Facebook n'y ouvre plus la zone de publication et n'envoie
  // pas le post. Le focus est donc emprunté pendant toute la publication, puis rendu.
  let holding = false;
  async function borrowFocus() {
    if (holding) return;
    holding = true;
    await chrome.runtime.sendMessage({ type: 'postWindowFocus', on: true }).catch(() => {});
  }
  async function returnFocus() {
    if (!holding) return;
    holding = false;
    await chrome.runtime.sendMessage({ type: 'postWindowFocus', on: false }).catch(() => {});
  }

  async function insertTextNow(box, text, quick) {
    box.focus();
    if (!quick) await human(300, 700);
    pasteText(box, text);
    if (await waitFor(() => hasText(box, text), quick ? 600 : 2000)) return;
    clearBox(box);
    await typeLines(box, text, quick);
    if (!(await waitFor(() => hasText(box, text), 2000))) {
      throw new StepError('text', t('errTextIncomplete'));
    }
  }

  async function attachImage(dialog, box, file) {
    const before = dialog.querySelectorAll('img').length;
    const input = [...dialog.querySelectorAll('input[type="file"]')].find((i) => /image/.test(i.accept || 'image'))
      || [...document.querySelectorAll('input[type="file"][accept*="image"]')].pop();
    const dt = newDataTransfer();
    dt.items.add(file);
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new pageWin.Event('change', pageOpts({ bubbles: true })));
    } else {
      box.dispatchEvent(pasteEvent(dt));
    }
    const ok = await waitFor(() => dialog.querySelectorAll('img').length > before || dialog.querySelector('img[src^="blob:"]'), 20000);
    if (!ok) throw new StepError('image', t('errImageMissing'));
  }

  // ---------- Lien du post publié ----------
  // Facebook ne renvoie pas l'adresse du post : on cherche, en haut du fil du groupe,
  // l'article qui contient notre texte, puis le lien de sa date (/groups/…/posts/ID).
  // Facebook ne remplit ce lien qu'au survol : on simule le survol.
  const POST_HREF = /\/groups\/[^/?#]+\/(?:posts|permalink)\/\d+/;

  function snippetOf(text) {
    const lines = String(text).split('\n').map((l) => l.replace(/[«»"“”🔗📚]/g, '').trim()).filter((l) => l.length > 8 && !/^https?:/.test(l));
    const longest = lines.sort((a, b) => b.length - a.length)[0] || '';
    return norm(longest).slice(0, 24);
  }

  function postLinkIn(article) {
    for (const a of article.querySelectorAll('a[href]')) {
      if (!POST_HREF.test(a.href)) {
        a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        a.dispatchEvent(new FocusEvent('focus'));
      }
    }
    for (const a of article.querySelectorAll('a[href]')) {
      const m = a.href.match(POST_HREF);
      if (m) return new URL(m[0], location.origin).href.replace(/\/?$/, '/');
    }
    return null;
  }

  async function findPostUrl(text) {
    const snip = snippetOf(text);
    if (!snip) return null;
    return waitFor(() => {
      const articles = [...document.querySelectorAll('[role="article"]')].slice(0, 8);
      const mine = articles.find((el) => norm(el.innerText).includes(snip));
      return mine ? postLinkIn(mine) : null;
    }, 12000, 1000);
  }

  let needFocus = false;
  globalThis.__hadithpostPost = async function post({ text, imageDataUrl, imageName = 'hadithpost.png', dryRun = false, fast = false, needFocus: nf = false }) {
    needFocus = nf;
    // Partage lancé par l'utilisateur depuis le site : pas de pauses « humaines » longues.
    // Focus emprunté (Firefox) : pauses raccourcies pour le rendre au plus vite.
    const pause = (min, max) => (fast ? sleep(150) : needFocus ? human(min / 3, max / 3) : human(min, max));
    try {
      if (/\/(login|checkpoint)/.test(location.pathname)) {
        throw new StepError('session', t('errSession'));
      }
      await waitFor(() => document.readyState === 'complete', 20000);
      if (needFocus && !dryRun) {
        await borrowFocus();
        await waitFor(() => document.hasFocus() && document.visibilityState === 'visible', 3000);
      }
      await pause(1500, 3500);

      checkRateLimit();
      const trigger = await waitFor(() => rateLimited() || findComposerTrigger(), 20000);
      checkRateLimit();
      if (!trigger) throw new StepError('composer', t('errComposer'));
      trigger.scrollIntoView({ block: 'center' });
      await pause(500, 1200);
      trigger.click();

      const dialog = await waitFor(() => rateLimited() || openDialog(), 15000);
      checkRateLimit();
      if (!dialog) throw new StepError('dialog', t('errDialog'));
      const box = dialog.querySelector('[contenteditable="true"][role="textbox"]');
      await pause(600, 1400);

      await insertText(box, text);
      await pause(800, 1600);

      if (imageDataUrl) {
        await attachImage(dialog, box, dataUrlToFile(imageDataUrl, imageName));
        await pause(1500, 3000);
        // Joindre l'image peut remplacer la zone de texte : on vérifie et on recolle si besoin.
        const current = dialog.querySelector('[contenteditable="true"][role="textbox"]') || box;
        if (!hasText(current, text)) {
          clearBox(current);
          await insertText(current, text);
        }
      } else {
        await pause(2500, 4500); // laisse Facebook générer l'aperçu du lien
      }

      const finalBox = dialog.querySelector('[contenteditable="true"][role="textbox"]') || box;
      if (!hasText(finalBox, text)) throw new StepError('text', t('errTextGone'));

      if (dryRun) return { ok: true, dryRun: true };

      const button = await waitFor(() => {
        const b = findPostButton(dialog);
        return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled ? b : null;
      }, 20000);
      if (!button) throw new StepError('publish', t('errPublishButton'));
      await pause(500, 1500);
      try { await chrome.runtime.sendMessage({ type: 'publishClicked' }); } catch {}
      button.click(); // un simple clic : c'est ce qui publiait déjà correctement

      // Facebook ne retire pas toujours la fenêtre du DOM : elle peut rester, vidée, masquée
      // (opacité, aria-hidden) ou sortie de l'écran. On considère la publication partie dès
      // que la zone de texte avec notre texte n'est plus affichée, ou que le post est dans le fil.
      const snip = snippetOf(text);
      const gone = await waitFor(() => rateLimited() || composerGone(dialog, text) || (snip && feedHas(snip)), 60000, 500);
      checkRateLimit();
      if (!gone) {
        const still = openDialog();
        const box2 = still && still.querySelector('[contenteditable="true"][role="textbox"]');
        if (box2 && hasText(box2, text) && shown(still)) {
          throw new StepError('confirm', t('errNotSent'));
        }
      }
      await returnFocus();
      await pause(1500, 2500);
      const postUrl = await findPostUrl(text).catch(() => null);
      return { ok: true, postUrl, ...(gone ? {} : { unconfirmed: true }) };
    } catch (e) {
      return { ok: false, step: e.step || 'script', error: e.message || String(e) };
    } finally {
      await returnFocus();
    }
  };
})();
