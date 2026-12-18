// Injecté par l'extension dans l'onglet d'un groupe Facebook, uniquement au moment
// d'une publication. Il fait ce que ferait l'utilisateur : ouvrir la zone
// « Écrivez quelque chose… », coller le texte, joindre l'image, cliquer « Publier ».
// Facebook change souvent son interface : on cherche les éléments par rôle et par
// libellé (14 langues : ar, fr, en, ur, id, tr, es, bn, ru, zh, fa, hi, pt, de + it)
// plutôt que par classes CSS.

(() => {
  const t = (k, ...s) => globalThis.chrome?.i18n?.getMessage?.(k, s.map(String)) || k; // textes traduits (_locales)
  if (globalThis.__hadithpostPost) return;

  const COMPOSER_LABELS = [
    // Groupes (14 langues + it)
    'écrivez quelque chose', 'exprimez-vous', 'créer une publication',
    'write something', 'create a public post', 'create post',
    'اكتب شيئًا', 'اكتب شيئا', 'إنشاء منشور',
    'escribe algo', 'crear publicación', 'crea una publicación pública',
    'escreva algo', 'criar publicação', 'criar uma publicação pública',
    'schreib etwas', 'schreibe etwas', 'beitrag erstellen', 'öffentlichen beitrag erstellen',
    'scrivi qualcosa', 'crea un post',
    'bir şeyler yaz', 'gönderi oluştur', 'herkese açık gönderi oluştur',
    'tulis sesuatu', 'buat postingan', 'buat postingan publik',
    'напишите что-нибудь', 'создать публикацию',
    'چیزی بنویسید', 'ایجاد پست', 'ایجاد پست عمومی',
    'کچھ لکھیں', 'پوسٹ بنائیں', 'عوامی پوسٹ بنائیں',
    'কিছু লিখুন', 'পোস্ট তৈরি করুন', 'পাবলিক পোস্ট তৈরি করুন',
    'कुछ लिखें', 'पोस्ट बनाएँ', 'पोस्ट बनाएं', 'सार्वजनिक पोस्ट बनाएँ',
    '写点什么', '寫點什麼', '创建帖子', '建立貼文',
    // Fil d'accueil (« Quoi de neuf, Prénom ? »)
    'quoi de neuf', "what's on your mind", 'what’s on your mind',
    'بم تفكر', 'ما الذي يدور في ذهنك',
    '¿qué estás pensando', 'qué estás pensando',
    'no que você está pensando', 'o que você está pensando',
    'was machst du gerade', 'a cosa stai pensando',
    'ne düşünüyorsun', 'apa yang anda pikirkan',
    'что у вас нового',
    'به چه چیزی فکر می‌کنید', 'در ذهن شما چیست',
    'آپ کے ذہن میں کیا ہے',
    'আপনার মনে কী আছে',
    'आपके दिमाग में क्या है',
    '你在想什么', '你在想什麼',
  ];

  const POST_LABELS = [
    'publier', // fr
    'post', // en
    'نشر', // ar
    'publicar', // es, pt
    'posten', // de
    'pubblica', // it
    'paylaş', 'gönder', // tr
    'posting', 'kirim', // id
    'опубликовать', // ru
    'ارسال', 'انتشار', 'پست کردن', // fa
    'پوسٹ کریں', // ur
    'পোস্ট করুন', // bn
    'पोस्ट करें', // hi
    '发布', '發佈', '发帖', '發帖', // zh (simplifié & traditionnel)
  ];

  // Limite anti-spam de Facebook (« Nous limitons le nombre de fois que vous pouvez publier… »)
  // ou blocage temporaire du compte : on arrête tout, sans accuser le groupe.
  const RATE_LIMIT_TEXTS = [
    'nous limitons le nombre de fois', 'vous êtes temporairement bloqué', 'temporairement bloqué',
    'we limit how often', "you're temporarily blocked", 'you’re temporarily blocked', 'temporarily blocked',
    'نحن نحد من عدد المرات', 'نحدّ من عدد المرات', 'تم حظرك مؤقتًا', 'تم حظرك مؤقتا', 'محظور مؤقتًا',
    'limitamos la frecuencia', 'limitamos la cantidad de veces', 'estás bloqueado temporalmente',
    'limitamos a frequência', 'limitamos o número de vezes', 'bloqueado temporariamente',
    'wir begrenzen, wie oft', 'vorübergehend blockiert',
    'limitiamo la frequenza', 'bloccato temporaneamente', 'temporaneamente bloccato',
    'ne sıklıkla', 'geçici olarak engellendin',
    'kami membatasi seberapa sering', 'diblokir sementara',
    'мы ограничиваем частоту', 'временно заблокированы',
    'تعداد دفعاتی که می‌توانید', 'موقتا مسدود', 'موقتاً مسدود',
    'ہم اس بات کو محدود کرتے ہیں', 'عارضی طور پر بلاک',
    'আমরা সীমিত করি', 'সাময়িকভাবে ব্লক', 'সাময়িকভাবে ব্লক',
    'हम इस बात को सीमित करते हैं', 'अस्थायी रूप से ब्लॉक',
    '我们限制了你', '我們限制了你', '暂时被屏蔽', '暫時遭到封鎖', '暂时无法使用', '暫時無法使用',
  ];

  // Boutons trouvés par leur libellé : langues reconnues = celles de l'extension (+ italien).
  // Réseau affiché dans une autre langue : on le dit, plutôt qu'un « bouton introuvable » sans explication.
  const UI_LANGS = ['fr', 'en', 'ar', 'es', 'pt', 'de', 'it', 'tr', 'id', 'ru', 'fa', 'ur', 'bn', 'hi', 'zh'];
  const LABEL_STEPS = ['composer', 'dialog', 'publish', 'button', 'next', 'share', 'media', 'confirm'];
  const withLangHint = (stepName, message) => {
    const lang = String(document.documentElement.lang || '').slice(0, 2).toLowerCase();
    return lang && !UI_LANGS.includes(lang) && LABEL_STEPS.includes(stepName) ? `${message} ${t('errUiLanguage', lang)}` : message;
  };

  // Exposé pour vérification par les tests automatisés (aucun effet fonctionnel).
  globalThis.__hadithpostLabels = { COMPOSER_LABELS, POST_LABELS, RATE_LIMIT_TEXTS };

  function rateLimited() {
    const texts = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="alert"]')].filter(visible)
      .map((d) => (d.innerText || '').toLowerCase());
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

  // Détecte une alerte ou une fenêtre de confirmation/erreur bloquant la publication.
  function findBlockingDialog(composerDialog) {
    const alertDialog = [...document.querySelectorAll('[role="alertdialog"]')].find((el) => shown(el) && (el.innerText || '').trim().length > 0);
    if (alertDialog) return alertDialog;
    if (composerDialog && shown(composerDialog)) {
      const innerAlert = [...composerDialog.querySelectorAll('[role="alert"]')].find((el) => shown(el) && (el.innerText || '').trim().length > 0);
      if (innerAlert) return innerAlert;
      const otherDialog = [...document.querySelectorAll('[role="dialog"]')].find(
        (d) => d !== composerDialog && !composerDialog.contains(d) && !d.contains(composerDialog) && shown(d) && (d.innerText || '').trim().length > 0,
      );
      if (otherDialog) return otherDialog;
    }
    return null;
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

  // Firefox : les événements, DataTransfer et File créés dans le script de contenu ne sont pas
  // lisibles par la page sous Xray ; on les crée donc côté page (wrappedJSObject + cloneInto).
  const pageWin = globalThis.wrappedJSObject || window;
  const pageOpts = (o) => (typeof cloneInto === 'function' ? cloneInto(o, window, { wrapReflectors: true }) : o);
  const newDataTransfer = () => new pageWin.DataTransfer();
  const pasteEvent = (dt) => new pageWin.ClipboardEvent('paste', pageOpts({ clipboardData: dt, bubbles: true, cancelable: true }));

  function makePageFile(bytes, name, mime) {
    if (pageWin !== window && typeof pageWin.File === 'function') {
      try {
        let pageBytes;
        if (typeof pageWin.Uint8Array === 'function') {
          pageBytes = new pageWin.Uint8Array(bytes.length);
          pageBytes.set(bytes);
        } else {
          pageBytes = typeof cloneInto === 'function' ? cloneInto(bytes, window) : bytes;
        }
        const parts = typeof pageWin.Array === 'function' ? new pageWin.Array(pageBytes) : [pageBytes];
        return new pageWin.File(parts, name, pageOpts({ type: mime }));
      } catch {
        // Repli vers le constructeur File standard.
      }
    }
    return new File([bytes], name, { type: mime });
  }

  function dataUrlToFile(dataUrl, name) {
    const comma = String(dataUrl || '').indexOf(',');
    if (comma === -1) throw new StepError('image', t('errShareInvalid'));
    const head = dataUrl.slice(0, comma);
    const b64 = dataUrl.slice(comma + 1);
    const m = head.match(/^data:(image\/(?:png|jpeg|webp));base64$/i);
    if (!m) throw new StepError('image', t('errShareInvalid'));
    const mime = m[1].toLowerCase();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return makePageFile(bytes, name, mime);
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

  /** Lien direct à partir de l'identifiant lu dans la réponse de Facebook (post-id-hook.js). */
  async function capturedPostUrl() {
    const id = await waitFor(() => {
      const v = document.documentElement.getAttribute('data-hs-post-id');
      return v && /^\d{5,25}$/.test(v) ? v : null;
    }, 5000, 250);
    const group = location.pathname.match(/^\/groups\/([^/?#]+)/)?.[1];
    return id && group ? `https://www.facebook.com/groups/${group}/posts/${id}/` : null;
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
  globalThis.__hadithpostPost = async function post({ text, imageDataUrl, imageName = 'hadithpost.png', dryRun = false, fast = false, needFocus: nf = false, expectedUser = null, checkUser = false, kind = 'group' }) {
    needFocus = nf;
    // Partage lancé par l'utilisateur depuis le site : pas de pauses « humaines » longues.
    // Focus emprunté (Firefox) : pauses raccourcies pour le rendre au plus vite.
    const pause = (min, max) => (fast ? sleep(150) : needFocus ? human(min / 3, max / 3) : human(min, max));
    try {
      if (/\/(login|checkpoint)/.test(location.pathname)) {
        throw new StepError('session', t('errSession'));
      }
      await waitFor(() => document.readyState === 'complete', 20000);
      // Bon compte ? On ne publie qu'avec le compte Facebook attendu (celui des groupes importés).
      let fbUser = null;
      if (checkUser) {
        fbUser = globalThis.__hadithpostFbUser ? await globalThis.__hadithpostFbUser() : null;
        if (!fbUser) throw new StepError('account', t('errFbAccountUnknown'));
        if (expectedUser && fbUser.id !== String(expectedUser)) {
          throw Object.assign(new StepError('account', t('errFbWrongAccount')), { fbUser });
        }
      }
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

      if (dryRun) return { ok: true, dryRun: true, fbUser };

      const button = await waitFor(() => {
        const b = findPostButton(dialog);
        return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled ? b : null;
      }, 20000);
      if (!button) throw new StepError('publish', t('errPublishButton'));
      await pause(500, 1500);
      try { await chrome.runtime.sendMessage({ type: 'publishClicked' }); } catch {}
      document.documentElement.removeAttribute('data-hs-post-id');
      button.click(); // un simple clic : c'est ce qui publiait déjà correctement

      // Facebook ne retire pas toujours la fenêtre du DOM : elle peut rester, vidée, masquée
      // (opacité, aria-hidden) ou sortie de l'écran. On vérifie aussi qu'aucune alerte ou
      // boîte de confirmation ne bloque la publication avant de la considérer partie.
      const snip = snippetOf(text);
      const outcome = await waitFor(() => {
        if (rateLimited()) return 'ratelimit';
        if (snip && feedHas(snip)) return 'feed';
        if (findBlockingDialog(dialog)) return 'blocked';
        if (composerGone(dialog, text)) return 'gone';
        return null;
      }, 60000, 500);
      checkRateLimit();
      if (outcome === 'blocked') {
        await sleep(500);
        checkRateLimit();
        if (!(snip && feedHas(snip)) && findBlockingDialog(dialog)) {
          throw new StepError('confirm', t('errConfirmBlocked'));
        }
      }
      if (!outcome) {
        throw new StepError('confirm', t('errNotSent'));
      }
      if (outcome === 'gone') {
        await sleep(500);
        checkRateLimit();
        if (!(snip && feedHas(snip)) && findBlockingDialog(dialog)) {
          throw new StepError('confirm', t('errConfirmBlocked'));
        }
      }
      await returnFocus();
      await pause(1500, 2500);
      // Profil : Facebook ne donne pas de lien simple vers le post ; seulement pour les groupes.
      const postUrl = kind === 'group' ? (await capturedPostUrl()) || (await findPostUrl(text).catch(() => null)) : null;
      return { ok: true, postUrl, fbUser };
    } catch (e) {
      return { ok: false, step: e.step || 'script', error: withLangHint(e.step, e.message || String(e)), fbUser: e.fbUser || null };
    } finally {
      await returnFocus();
    }
  };
})();
