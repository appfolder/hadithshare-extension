// X (x.com) : la page « intent/post » ouvre l'éditeur avec le texte déjà rempli ; on vérifie
// le texte, on joint l'image, puis on clique « Poster ». Attributs data-testid stables de X.
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled, norm } = K;
  // Éditeur : l'ancien (data-testid, contenteditable) ou le nouveau (fin 2026 : textarea dans
  // le formulaire de la fenêtre « Poster », sans data-testid).
  const BOX = '[data-testid="tweetTextarea_0"][contenteditable="true"], [data-testid="tweetTextarea_0"] [contenteditable="true"]';
  // La fenêtre « Poster » passe avant la zone de saisie de l'accueil, qui reste visible derrière.
  const findBox = () => [...document.querySelectorAll(`[role="dialog"] :is(${BOX}), [role="dialog"] form textarea`)].find(K.visible)
    || document.querySelector(BOX)
    || [...document.querySelectorAll('form textarea[aria-multiline="true"]')].find(K.visible) || null;
  const scope = (box) => box.closest('form, [role="dialog"]') || document;
  const POST = ['post', 'poster', 'publier', 'نشر', 'postear', 'publicar', 'postar', 'posten', 'gönder', 'posting', 'опубликовать',
    '发帖', '發佈', 'پست', 'ارسال', 'پوسٹ کریں', 'পোস্ট করুন', 'पोस्ट करें'];
  const LIMIT = [...K.RATE_LIMIT, 'daily limit', 'limite quotidienne', 'over the daily limit', 'automated', 'automatisé',
    'already said that', 'déjà dit', 'whoops! you already said that'];

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    if (/\/(i\/flow\/login|login|logout)\b/.test(location.pathname)) throw new StepError('session', t('errSessionPlatform', 'X'));
    const box = await waitFor(() => findBox()
      || (document.querySelector('[data-testid="loginButton"], a[href="/login"]') ? 'login' : null), 25000);
    if (box === 'login') throw new StepError('session', t('errSessionPlatform', 'X'));
    if (!box) throw new StepError('composer', t('errComposer'));
    await pause(600, 1400);
    if (!K.hasText(box, text)) await K.insertText(box, text);
    if (imageDataUrl) {
      const input = document.querySelector('input[data-testid="fileInput"]') || K.imageInput(scope(box)) || K.imageInput();
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), input ? { input } : { pasteTarget: box });
      const ok = await waitFor(() => document.querySelector('[data-testid="attachments"] img, [data-testid="attachments"] [style*="blob:"]')
        || scope(box).querySelector('img[src^="blob:"]'), 25000);
      if (!ok) throw new StepError('image', t('errImageMissing'));
      await pause(1500, 3000);
    }
    if (!K.hasText(box, text)) throw new StepError('text', t('errTextGone'));
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => {
      const b = document.querySelector('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]')
        || [...scope(box).querySelectorAll('button')].find((x) => POST.includes(norm(x.innerText))) || findButton(POST);
      return enabled(b) ? b : null;
    }, 20000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(500, 1200);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(LIMIT)) return 'ratelimit';
      if (!box.isConnected || K.isEmptyBox(box)) return 'sent';
      return null;
    }, 45000, 500);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'X'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    // Lien du post : X affiche une notification « Votre post a été envoyé » avec « Voir ».
    const a = await waitFor(() => [...document.querySelectorAll('[data-testid="toast"] a[href*="/status/"]')].pop(), 5000);
    return { postUrl: a ? new URL(a.getAttribute('href'), location.origin).href : null };
  });
})();
