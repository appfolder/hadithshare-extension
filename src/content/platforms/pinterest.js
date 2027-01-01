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

  // Pinterest garde 50 brouillons au plus. Liste pleine : il verrouille tous les champs de l'épingle.
  const MAX_DRAFTS = 50;
  const draftCount = () => {
    const m = (document.querySelector('[data-test-id="storyboard-drafts-sidebar-header-title"]')?.innerText || '').match(/\d+/);
    return Math.max(m ? +m[0] : 0, document.querySelectorAll('[data-test-id^="pinDraft-"]').length);
  };
  const draftIds = () => [...document.querySelectorAll('[data-test-id^="pinDraft-"]')].map((e) => e.getAttribute('data-test-id'));
  const pinLinks = () => [...document.querySelectorAll('a[href*="/pin/"]')].filter(K.visible)
    .map((a) => new URL(a.getAttribute('href'), location.origin)).filter((u) => /^\/pin\/\d+/.test(u.pathname)).map((u) => u.href);
  const checkDrafts = () => { if (draftCount() >= MAX_DRAFTS) throw new StepError('drafts', t('errPinterestDrafts', MAX_DRAFTS)); };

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
    // La liste des brouillons s'affiche un peu après la page.
    await waitFor(() => draftCount() > 0, 4000);
    checkDrafts();
    await pause(800, 1500);
    const draftsBefore = new Set(draftIds());
    K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), { input });
    // Pinterest déverrouille le titre et la description une fois l'image reçue (parfois long sur une
    // connexion lente). Ne pas se fier à une image de la page : les brouillons ont chacun la leur.
    const titleField = () => q('#storyboard-selector-title, input[id*="title" i]');
    const description = () => q('[data-test-id="storyboard-description-field-container"] [contenteditable="true"], [data-test-id*="description"] [contenteditable="true"], textarea[id*="description" i]');
    const editable = (el) => el && !el.disabled && !el.readOnly;
    const ready = await waitFor(() => editable(description()) && (!titleField() || editable(titleField())), 90000);
    if (!ready) { checkDrafts(); throw new StepError('image', t('errImageMissing')); }
    await pause(1200, 2400);

    const titleBox = titleField();
    if (titleBox && title) { K.setValue(titleBox, title); await pause(400, 900); }
    // Le chargement de l’image et le choix du tableau peuvent remplacer l’éditeur.
    // Deux saisies au maximum pour cette épingle, toujours avant le clic de publication.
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
    await ensureDescription();
    btn = publishBtn();
    if (!enabled(btn)) throw new StepError('publish', t('errPublishButton'));
    // Preuve de publication : message de Pinterest, ou retrait du brouillon, apparus
    // APRÈS le clic. L'éditeur qui disparaît ne prouve rien : Pinterest le retire dès le clic, et
    // fermer l'onglet à ce moment laissait l'épingle en brouillon.
    const said = () => { const body = norm(document.body.innerText); return PUBLISHED.filter((p) => body.includes(norm(p))); };
    const saidBefore = new Set(said());
    const linksBefore = new Set(pinLinks());
    const newLink = () => pinLinks().filter((u) => !linksBefore.has(u)).pop() || null;
    const ownDraft = draftIds().find((id) => !draftsBefore.has(id)) || null;
    // Retiré de la liste pendant 5 s d'affilée : la liste peut se vider un instant en se redessinant.
    // Si c'était le seul brouillon, la liste reste affichée, mais vide et sans nombre.
    let goneSince = 0;
    const draftGone = () => {
      const listed = !!document.querySelector('[data-test-id="storyboard-drafts-sidebar"]');
      if (!ownDraft || !listed || draftIds().includes(ownDraft)) { goneSince = 0; return false; }
      goneSince ||= Date.now();
      return Date.now() - goneSince >= 5000;
    };
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(K.RATE_LIMIT)) return 'ratelimit';
      return said().some((p) => !saidBefore.has(p)) || draftGone() ? 'sent' : null;
    }, 60000, 700);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Pinterest'));
    if (!out) throw new StepError('confirm', t('errPinterestNotConfirmed'));
    return { postUrl: await waitFor(newLink, 6000) };
  });
})();
