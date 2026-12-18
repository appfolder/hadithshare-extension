// Threads (threads.com) : « intent/post » ouvre la fenêtre de création avec le texte ; on joint
// l'image (champ fichier de la fenêtre, sinon collage), puis bouton « Publier ».
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled } = K;
  const POST = ['post', 'publier', 'نشر', 'publicar', 'postar', 'posten', 'paylaş', 'posting', 'kirim', 'опубликовать',
    '发布', '發佈', 'ارسال', 'انتشار', 'پوسٹ کریں', 'পোস্ট করুন', 'पोस्ट करें'];
  const LOGIN = ['log in', 'se connecter', 'connexion', 'تسجيل الدخول', 'iniciar sesión', 'entrar', 'anmelden', 'giriş yap', 'masuk', 'войти'];

  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(K.visible)
    .find((d) => d.querySelector('[contenteditable="true"][role="textbox"], [contenteditable="true"]'));

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    if (/\/login\b/.test(location.pathname)) throw new StepError('session', t('errSessionPlatform', 'Threads'));
    const dlg = await waitFor(() => dialog() || (findButton(LOGIN, document, { prefix: true }) && !document.querySelector('[contenteditable="true"]') ? 'login' : null), 25000);
    if (dlg === 'login') throw new StepError('session', t('errSessionPlatform', 'Threads'));
    if (!dlg) throw new StepError('composer', t('errComposer'));
    const box = () => dlg.querySelector('[contenteditable="true"][role="textbox"], [contenteditable="true"]');
    await pause(600, 1400);
    if (!K.hasText(box(), text)) await K.insertText(box(), text);
    if (imageDataUrl) {
      const before = dlg.querySelectorAll('img').length;
      const input = K.imageInput(dlg) || K.imageInput();
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), input ? { input } : { pasteTarget: box() });
      const ok = await waitFor(() => dlg.querySelectorAll('img').length > before || dlg.querySelector('img[src^="blob:"]'), 25000);
      if (!ok) throw new StepError('image', t('errImageMissing'));
      await pause(1500, 3000);
    }
    if (!K.hasText(box(), text)) throw new StepError('text', t('errTextGone'));
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => { const b = findButton(POST, dlg); return enabled(b) ? b : null; }, 20000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(500, 1200);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(K.RATE_LIMIT)) return 'ratelimit';
      if (!dlg.isConnected || !K.visible(dlg) || K.isEmptyBox(box())) return 'sent';
      return null;
    }, 60000, 500);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Threads'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    const a = await waitFor(() => [...document.querySelectorAll('a[href*="/post/"]')].find((x) => /view|voir|عرض|ver|anzeigen/i.test(x.innerText || '')), 6000);
    return { postUrl: a ? a.href : null };
  });
})();
