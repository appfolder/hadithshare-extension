// LinkedIn : /feed/?shareActive=true ouvre la fenêtre « Commencer un post ». Texte dans l'éditeur
// (Quill, .ql-editor), image par « Ajouter un média » (champ fichier), « Suivant », puis « Publier ».
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled } = K;
  const START = ['start a post', 'commencer un post', 'commencez un post', 'ابدأ منشورًا', 'empezar una publicación', 'comece uma publicação',
    'beitrag beginnen', 'gönderi başlat', 'mulai posting', 'начать публикацию', '发布动态', 'ایجاد پست', 'पोस्ट शुरू करें'];
  const MEDIA = ['add media', 'ajouter un média', 'ajouter une photo', 'add a photo', 'إضافة وسائط', 'añadir contenido multimedia', 'adicionar mídia',
    'medien hinzufügen', 'medya ekle', 'tambahkan media', 'добавить медиафайл', '添加媒体', 'افزودن رسانه', 'मीडिया जोड़ें'];
  const NEXT = ['next', 'suivant', 'التالي', 'siguiente', 'avançar', 'próximo', 'weiter', 'ileri', 'berikutnya', 'далее', '下一步', 'بعدی', 'आगे'];
  const POST = ['post', 'publier', 'نشر', 'publicar', 'veröffentlichen', 'posten', 'yayınla', 'paylaş', 'posting', 'опубликовать', '发布',
    'ارسال', 'انتشار', 'पोस्ट करें'];
  const LIMIT = [...K.RATE_LIMIT, 'reached the limit', 'atteint la limite'];

  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(K.visible).find((d) => d.querySelector('.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]'));
  const editorIn = (d) => d && d.querySelector('.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]');

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    if (/^\/(login|authwall|checkpoint|uas\/login)/.test(location.pathname)) throw new StepError('session', t('errSessionPlatform', 'LinkedIn'));
    let dlg = await waitFor(() => dialog(), 12000);
    if (!dlg) {
      const start = await waitFor(() => findButton(START, document, { prefix: true }), 15000);
      if (!start) throw new StepError('composer', t('errComposer'));
      start.click();
      dlg = await waitFor(() => dialog(), 15000);
    }
    if (!dlg) throw new StepError('dialog', t('errDialog'));
    await pause(600, 1400);
    await K.insertText(editorIn(dlg), text);
    if (imageDataUrl) {
      const file = K.dataUrlToFile(imageDataUrl, imageName);
      let input = K.imageInput(dlg) || K.imageInput();
      if (!input) {
        const media = findButton(MEDIA, dlg, { prefix: true });
        if (media) { media.click(); input = await waitFor(() => K.imageInput(), 8000); }
      }
      K.attachFile(file, input ? { input } : { pasteTarget: editorIn(dlg) });
      // Éditeur d'image : « Suivant » ramène à la fenêtre du post, avec l'image.
      const next = await waitFor(() => { const b = findButton(NEXT); return enabled(b) ? b : null; }, 15000);
      if (next) { await pause(800, 1500); next.click(); }
      dlg = await waitFor(() => { const d = dialog(); return d && d.querySelector('img') ? d : null; }, 20000);
      if (!dlg) throw new StepError('image', t('errImageMissing'));
      await pause(1000, 2000);
    }
    if (!K.hasText(editorIn(dlg), text)) throw new StepError('text', t('errTextGone'));
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => {
      const b = dlg.querySelector('button.share-actions__primary-action') || findButton(POST, dlg);
      return enabled(b) ? b : null;
    }, 20000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(500, 1200);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(LIMIT)) return 'ratelimit';
      if (!dlg.isConnected || !K.visible(dlg)) return 'sent';
      return null;
    }, 60000, 500);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'LinkedIn'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    const a = await waitFor(() => [...document.querySelectorAll('[role="alert"] a[href*="/feed/update/"], .artdeco-toast-item a[href*="/feed/update/"]')].pop(), 6000);
    return { postUrl: a ? a.href : null };
  });
})();
