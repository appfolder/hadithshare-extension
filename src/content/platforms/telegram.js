// Telegram Web (version K) : web.telegram.org/k/#@nom ou #-100… ouvre la discussion choisie.
// L'image est collée dans la zone de message (fenêtre « Envoyer une photo » avec légende),
// ou le texte est saisi, puis « Envoyer ». Les chaînes exigent d'en être administrateur.
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, norm } = K;
  const SEND = ['send', 'envoyer', 'إرسال', 'enviar', 'senden', 'gönder', 'kirim', 'отправить', '发送', 'ارسال', 'भेजें', 'পাঠান', 'بھیجیں'];

  const loggedOut = () => !!document.querySelector('#auth-pages:not(.hide), .page-sign, .page-signQR, .auth-image canvas');
  const messageBox = () => [...document.querySelectorAll('.chat-input .input-message-input[contenteditable="true"], .chat-input [contenteditable="true"]')]
    .filter(K.visible).find((b) => !b.closest('.popup'));
  const popup = () => [...document.querySelectorAll('.popup-send-photo, .popup-new-media, .popup.active')].find(K.visible);

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    const ready = await waitFor(() => (loggedOut() ? 'login' : messageBox() || document.querySelector('.chat-input .btn-primary, .chat-join, .chat-input-control')), 45000, 500);
    if (ready === 'login') throw new StepError('session', t('errSessionPlatform', 'Telegram'));
    const box = messageBox();
    if (!box) throw new StepError('composer', t('errCannotWrite', location.hash.slice(1)));
    await pause(800, 1600);
    let target = box;
    if (imageDataUrl) {
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), { pasteTarget: box });
      const p = await waitFor(() => popup(), 15000);
      if (!p) throw new StepError('image', t('errImageMissing'));
      target = await waitFor(() => p.querySelector('[contenteditable="true"]'), 5000);
      if (!target) throw new StepError('text', t('errTextIncomplete'));
      await pause(700, 1400);
    }
    await K.insertText(target, text);
    if (dryRun) return { dryRun: true };
    const p = imageDataUrl ? popup() : null;
    const btn = p
      ? p.querySelector('.popup-footer .btn-primary, .btn-primary') || findButton(SEND, p)
      : document.querySelector('.chat-input .btn-send') || findButton(SEND);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(600, 1400);
    await K.publishClicked();
    btn.click();
    const marker = K.textMarkers(text)[0] || '';
    const out = await waitFor(() => {
      if (p && K.visible(p)) return null;
      const outs = [...document.querySelectorAll('.bubbles .bubble.is-out')].slice(-3);
      return outs.some((m) => norm(m.innerText).includes(marker)) ? 'sent' : null;
    }, 45000, 500);
    if (!out) throw new StepError('confirm', t('errNotSent'));
    return { postUrl: null };
  });
})();
