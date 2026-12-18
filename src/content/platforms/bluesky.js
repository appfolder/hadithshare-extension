// Bluesky (bsky.app) : « intent/compose » ouvre l'éditeur avec le texte ; l'image est collée
// dans l'éditeur (Bluesky accepte les images collées), puis bouton « Publier » (composerPublishBtn).
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, enabled } = K;
  const LIMIT = [...K.RATE_LIMIT, 'rate limit exceeded', 'ratelimitexceeded'];

  const editor = () => [...document.querySelectorAll('[data-testid="composePostView"] .ProseMirror[contenteditable="true"], .ProseMirror[contenteditable="true"]')].find(K.visible);

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    const box = await waitFor(() => editor()
      || (document.querySelector('[data-testid="signInButton"], [data-testid="loggedOutView"]') ? 'login' : null), 25000);
    if (box === 'login') throw new StepError('session', t('errSessionPlatform', 'Bluesky'));
    if (!box) throw new StepError('composer', t('errComposer'));
    await pause(600, 1400);
    if (!K.hasText(box, text)) await K.insertText(box, text);
    const view = box.closest('[data-testid="composePostView"]') || document;
    if (imageDataUrl) {
      const before = view.querySelectorAll('img').length;
      const input = K.imageInput(view);
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), input ? { input } : { pasteTarget: box });
      const ok = await waitFor(() => view.querySelectorAll('img').length > before, 25000);
      if (!ok) throw new StepError('image', t('errImageMissing'));
      await pause(1500, 3000);
    }
    if (!K.hasText(editor() || box, text)) throw new StepError('text', t('errTextGone'));
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => {
      const b = document.querySelector('[data-testid="composerPublishBtn"]');
      return enabled(b) ? b : null;
    }, 20000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(500, 1200);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(LIMIT)) return 'ratelimit';
      if (!document.querySelector('[data-testid="composePostView"]') || !editor()) return 'sent';
      return null;
    }, 60000, 500);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Bluesky'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    return { postUrl: await K.capturedPostUrl() };
  });
})();
