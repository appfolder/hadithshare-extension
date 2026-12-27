// Pinterest : outil de création d'épingle (/pin-creation-tool/). Image, titre, description,
// lien vers la carte, choix du tableau par son nom exact, puis « Publier ».
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled, norm } = K;
  const PUBLISH = ['publish', 'publier', 'نشر', 'publicar', 'veröffentlichen', 'yayınla', 'publikasikan', 'опубликовать', '发布', 'انتشار',
    'प्रकाशित करें', 'প্রকাশ করুন', 'شائع کریں'];
  const PUBLISHED = ['your pin has been published', 'votre épingle a été publiée', 'épingle publiée', 'pin published', 'تم نشر', 'se publicó tu pin',
    'seu pin foi publicado', 'dein pin wurde veröffentlicht', 'pin\'in yayınlandı', 'pin anda telah dipublikasikan', 'пин опубликован', '已发布', 'see your pin', 'voir votre épingle', 'view pin', "voir l'épingle"];

  const q = (sel) => [...document.querySelectorAll(sel)].find(K.visible) || null;

  async function chooseBoard(name, pause) {
    const dd = await waitFor(() => q('[data-test-id="board-dropdown-select-button"], [data-test-id="board-dropdown-select-btn"]'), 15000);
    if (!dd) throw new StepError('board', t('errBoardNotFound', name));
    if (norm(dd.innerText) === norm(name)) return;
    dd.click();
    await pause(600, 1200);
    const search = await waitFor(() => q('#pickerSearchField, input[aria-label*="search" i], input[placeholder*="earch"], input[placeholder*="echerch"]'), 8000);
    if (search) { K.setValue(search, name); await pause(800, 1500); }
    const row = await waitFor(() => q(`[data-test-id="board-row-${CSS.escape(name)}"]`)
      || [...document.querySelectorAll('[data-test-id^="board-row-"], [role="listbox"] [role="option"], [role="dialog"] [role="button"]')].filter(K.visible)
        .find((el) => norm(el.getAttribute('title') || el.innerText).split('\n')[0] === norm(name)), 8000);
    if (!row) throw new StepError('board', t('errBoardNotFound', name));
    row.click();
    if (!(await waitFor(() => norm(dd.innerText).includes(norm(name)), 5000))) throw new StepError('board', t('errBoardNotFound', name));
  }

  globalThis.__hsPost = K.run(async ({ text, shortText, title = '', link = '', board, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    if (/^\/login/.test(location.pathname) || q('[data-test-id="login-button"], [data-test-id="simple-login-button"]')) {
      throw new StepError('session', t('errSessionPlatform', 'Pinterest'));
    }
    if (!imageDataUrl) throw new StepError('image', t('errImageRequired'));
    const input = await waitFor(() => document.querySelector('#storyboard-upload-input, input[type="file"][accept*="image"]'), 25000);
    if (!input) throw new StepError('composer', t('errComposer'));
    await pause(800, 1500);
    K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), { input });
    const ok = await waitFor(() => q('[data-test-id="story-pin-image-block"] img, [data-test-id="storyboard-media-preview"] img, img[src^="blob:"], [data-test-id="pin-draft-image"] img'), 30000);
    if (!ok) throw new StepError('image', t('errImageMissing'));
    await pause(1200, 2400);

    const titleBox = await waitFor(() => { const i = q('#storyboard-selector-title, input[id*="title" i]'); return i && !i.disabled ? i : null; }, 15000);
    if (titleBox && title) { K.setValue(titleBox, title); await pause(400, 900); }
    // Le chargement de l’image et le choix du tableau peuvent remplacer l’éditeur.
    // Deux saisies au maximum pour cette épingle, toujours avant le clic de publication.
    const description = () => q('[data-test-id="storyboard-description-field-container"] [contenteditable="true"], [data-test-id*="description"] [contenteditable="true"], textarea[id*="description" i]');
    const clean = (s) => String(s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
    const read = (el) => clean(el?.value ?? el?.innerText);
    const complete = (el) => el && read(el) === clean(text);
    const canShorten = () => shortText && shortText.length < text.length;
    const isTruncated = (box) => {
      const actual = read(box);
      return canShorten() && actual && actual !== clean(text) && clean(text).startsWith(actual);
    };
    let attempts = 0;
    async function ensureDescription() {
      while (!complete(description()) && attempts < 2) {
        attempts++;
        const box = await waitFor(() => {
          const el = description();
          return el && !el.disabled && !el.readOnly ? el : null;
        }, 6000);
        if (!box) continue;
        const limit = Number(box.getAttribute('maxlength') || box.getAttribute('aria-maxlength'));
        if (limit > 0 && text.length > limit) {
          if (!canShorten() || shortText.length > limit) throw new StepError('text', t('errTextIncomplete'));
          text = shortText;
        }
        try {
          await K.insertText(box, text, { isTruncated });
        } catch (e) {
          if (e.step !== 'text' && box.isConnected) throw e;
        }
        await pause(500, 900);
        if (isTruncated(description())) text = shortText;
      }
      const current = description();
      if (!complete(current)) throw new StepError('text', t('errTextIncomplete'));
      return current;
    }
    await ensureDescription();
    const linkBox = q('#WebsiteField, input[id*="link" i], input[name="link"]');
    if (linkBox && link) {
      K.setValue(linkBox, link);
      // Pinterest ne valide le lien (et réactive « Publier ») qu'en quittant le champ.
      linkBox.focus();
      linkBox.blur();
      await pause(800, 1500);
    }
    await chooseBoard(board, pause);
    await ensureDescription();
    if (dryRun) return { dryRun: true };

    const publishBtn = () => q('[data-test-id="storyboard-creation-nav-done"] button') || q('[data-test-id="storyboard-creation-nav-done"]') || findButton(PUBLISH);
    let btn = await waitFor(() => (enabled(publishBtn()) ? publishBtn() : null), 20000);
    if (!btn && linkBox && link) {
      // Pinterest garde « Publier » désactivé pendant qu'il vérifie le lien (parfois longtemps) :
      // on quitte encore le champ et on attend un peu plus.
      linkBox.focus();
      linkBox.blur();
      btn = await waitFor(() => (enabled(publishBtn()) ? publishBtn() : null), 25000);
    }
    if (!btn && linkBox && link && !K.pageSays(K.RATE_LIMIT)) {
      // Dernier recours : Pinterest refuse ou n'arrive pas à vérifier le lien. Mieux vaut une épingle
      // sans lien que pas d'épingle du tout.
      K.setValue(linkBox, '');
      linkBox.focus();
      linkBox.blur();
      await pause(800, 1500);
      btn = await waitFor(() => (enabled(publishBtn()) ? publishBtn() : null), 12000);
    }
    if (!btn) {
      // Raison affichée par Pinterest (champ trop long, lien refusé, limite…), pour le journal.
      if (K.pageSays(K.RATE_LIMIT)) throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Pinterest'));
      const b = publishBtn();
      const why = [...document.querySelectorAll('[role="alert"], [id*="error" i], [class*="error" i], [data-test-id*="error" i]')]
        .filter(K.visible).map((e) => (e.innerText || '').trim()).filter((x) => x && x.length < 200);
      const state = b ? (b.disabled || b.getAttribute('aria-disabled') === 'true' ? 'disabled' : 'enabled') : 'absent';
      throw new StepError('publish', `${t('errPublishButton')} [${state}${why.length ? ' · ' + [...new Set(why)].slice(0, 3).join(' · ') : ''}]`);
    }
    await pause(600, 1400);
    const desc = await ensureDescription();
    btn = publishBtn();
    if (!enabled(btn)) throw new StepError('publish', t('errPublishButton'));
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(K.RATE_LIMIT)) return 'ratelimit';
      const body = norm(document.body.innerText);
      if (PUBLISHED.some((p) => body.includes(norm(p)))) return 'sent';
      if (!desc.isConnected) return 'sent';
      return null;
    }, 60000, 700);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Pinterest'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    const a = await waitFor(() => [...document.querySelectorAll('a[href*="/pin/"]')].filter(K.visible).pop(), 6000);
    return { postUrl: a ? new URL(a.getAttribute('href'), location.origin).href : null };
  });
})();
