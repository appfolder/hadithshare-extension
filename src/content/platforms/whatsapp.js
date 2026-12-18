// WhatsApp Web : ouvre la discussion (groupe, contact ou chaîne) dont le nom est exactement celui
// choisi par l'utilisateur, colle l'image (fenêtre d'aperçu avec légende) ou le texte, puis « Envoyer ».
// Si le nom ne correspond pas exactement à une seule discussion, rien n'est envoyé.
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, norm } = K;
  const SEND = ['send', 'envoyer', 'إرسال', 'enviar', 'senden', 'gönder', 'kirim', 'отправить', '发送', 'ارسال', 'भेजें', 'পাঠান', 'بھیجیں'];

  const side = () => document.querySelector('#side');
  const footerBox = () => document.querySelector('#main footer [contenteditable="true"][role="textbox"], #main footer [contenteditable="true"]');
  // Nom affiché dans l'en-tête de la discussion. Les attributs title de l'en-tête peuvent être
  // ceux d'un bouton (« Infos du groupe ») : on compare donc chaque libellé candidat.
  const headerNames = () => {
    const h = document.querySelector('#main header');
    if (!h) return [];
    return [h.innerText?.split('\n')[0], ...[...h.querySelectorAll('span[dir="auto"], span[title]')].map((s) => s.getAttribute('title') || s.innerText)]
      .map(norm).filter(Boolean);
  };
  const headerIs = (wanted) => headerNames().includes(wanted);
  const sendButton = (root = document) => {
    const icon = [...root.querySelectorAll('[data-icon="send"], [data-icon="wds-ic-send-filled"], [data-icon^="send"]')].find(K.visible);
    const byIcon = icon?.closest('button, [role="button"]');
    if (byIcon) return byIcon;
    // Aperçu d'image : « Envoyer 1 élément sélectionné » (fin 2026), d'où le libellé qui commence par « Envoyer ».
    return [...root.querySelectorAll('button[aria-label], [role="button"][aria-label]')].filter(K.visible)
      .find((b) => { const l = norm(b.getAttribute('aria-label')); return SEND.some((w) => l === w || l.startsWith(`${w} `)); });
  };
  // Zone de légende de l'aperçu d'image : éditeur visible qui n'est ni la recherche ni la zone de message.
  const captionBox = () => [...document.querySelectorAll('[contenteditable="true"][role="textbox"], [contenteditable="true"]')]
    .filter(K.visible).find((b) => !b.closest('#side') && !b.closest('#main footer'));

  async function openChat(name, pause) {
    const search = await waitFor(() => side()?.querySelector('[contenteditable="true"][role="textbox"], [contenteditable="true"], input[type="text"], input[role="textbox"]'), 10000);
    if (!search) throw new StepError('composer', t('errComposer'));
    await K.insertText(search, name);
    await pause(1200, 2200);
    const wanted = norm(name);
    const matches = await waitFor(() => {
      const list = [...document.querySelectorAll('#pane-side span[title], #side span[title]')].filter((s) => K.visible(s) && norm(s.getAttribute('title')) === wanted);
      return list.length ? list : null;
    }, 8000);
    if (!matches) throw new StepError('chat', t('errChatNotFound', name));
    const rows = new Set(matches.map((s) => s.closest('[role="listitem"], [role="row"], [role="gridcell"], [tabindex]') || s));
    if (rows.size > 1) throw new StepError('chat', t('errChatAmbiguous', name));
    const el = matches[0];
    const row = el.closest('[role="listitem"], [role="row"], [role="gridcell"], [tabindex="-1"], [tabindex="0"]') || el;
    for (const type of ['mousedown', 'mouseup', 'click']) row.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    const opened = await waitFor(() => headerIs(wanted) && footerBox(), 10000);
    if (!opened) {
      // Chaîne ou groupe où l'on ne peut pas écrire (seuls les admins publient) : pas de zone de message.
      if (headerIs(wanted)) throw new StepError('composer', t('errCannotWrite', name));
      throw new StepError('chat', t('errChatNotFound', name));
    }
  }

  globalThis.__hsPost = K.run(async ({ text, chat, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    const ready = await waitFor(() => side() || document.querySelector('canvas[aria-label], [data-ref], [data-testid="qrcode"]') && 'login', 60000, 500);
    if (ready === 'login' || !ready) throw new StepError('session', t('errSessionPlatform', 'WhatsApp'));
    await pause(1500, 3000);
    await openChat(chat, pause);
    await pause(800, 1600);
    const box = footerBox();
    let target = box;
    if (imageDataUrl) {
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), { pasteTarget: box });
      target = await waitFor(() => captionBox(), 15000);
      if (!target) throw new StepError('image', t('errImageMissing'));
      await pause(800, 1500);
    }
    await K.insertText(target, text);
    if (dryRun) return { dryRun: true };
    // Image : le bouton « Envoyer » de l'aperçu (le plus proche de la légende), pas celui de la zone de message.
    const scope = () => {
      if (!imageDataUrl) return document.querySelector('#main footer') || document;
      for (let n = target.parentElement; n; n = n.parentElement) if (sendButton(n)) return n;
      return null;
    };
    const btn = await waitFor(() => { const root = scope(); return root && sendButton(root); }, 10000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(600, 1400);
    await K.publishClicked();
    btn.click();
    const marker = K.textMarkers(text)[0] || '';
    const out = await waitFor(() => {
      if (imageDataUrl && captionBox()) return null; // aperçu encore ouvert
      const outs = [...document.querySelectorAll('#main .message-out, #main [data-id^="true_"]')].slice(-3);
      return outs.some((m) => norm(m.innerText).includes(marker)) ? 'sent' : null;
    }, 45000, 500);
    if (!out) throw new StepError('confirm', t('errNotSent'));
    return { postUrl: null };
  });
})();
