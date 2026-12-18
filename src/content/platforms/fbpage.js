// Pages Facebook, par l'éditeur de Meta Business Suite (business.facebook.com/latest/composer) :
// la publication part au nom de la Page sans changer de profil sur facebook.com.
// Texte dans l'éditeur, image par « Ajouter une photo » (champ fichier), puis « Publier ».
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled, norm } = K;
  const PUBLISH = ['publish', 'publier', 'نشر', 'publicar', 'veröffentlichen', 'yayınla', 'publikasikan', 'опубликовать', '发布', '發佈',
    'انتشار', 'प्रकाशित करें', 'প্রকাশ করুন', 'شائع کریں', 'post', 'publish now', 'publier maintenant'];
  const ADD_PHOTO = ['add photo', 'ajouter une photo', 'add photo/video', 'ajouter une photo/vidéo', 'إضافة صورة', 'agregar foto', 'añadir foto', 'adicionar foto',
    'foto hinzufügen', 'fotoğraf ekle', 'tambahkan foto', 'добавить фото', '添加照片', 'افزودن عکس', 'फ़ोटो जोड़ें', 'ফটো যোগ করুন', 'تصویر شامل کریں'];
  const UPLOAD = ['upload from desktop', 'upload from computer', 'importer depuis l\'ordinateur', 'télécharger depuis l\'ordinateur', 'depuis l\'ordinateur',
    'التحميل من سطح المكتب', 'subir desde el ordenador', 'subir desde la computadora', 'carregar do computador', 'vom computer hochladen', 'bilgisayardan yükle',
    'unggah dari komputer', 'загрузить с компьютера', '从电脑上传'];
  const DONE = ['your post was published', 'votre publication a été publiée', 'publication publiée', 'post published', 'تم نشر منشورك', 'se publicó tu publicación',
    'sua publicação foi publicada', 'dein beitrag wurde veröffentlicht', 'gönderin yayınlandı', 'postingan anda dipublikasikan', 'публикация опубликована', '帖子已发布'];

  const editor = () => [...document.querySelectorAll('[contenteditable="true"][role="textbox"], [contenteditable="true"][role="combobox"], [contenteditable="true"]')]
    .filter(K.visible).find((b) => !b.closest('[role="search"]'));

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause, expectedUser = null }) => {
    if (/\/(login|checkpoint)/.test(location.pathname)) throw new StepError('session', t('errSession'));
    const page = new URLSearchParams(location.search).get('asset_id'); // l'adresse change après « Publier »
    // Même règle que pour les groupes : seulement avec le compte Facebook attendu.
    if (expectedUser && globalThis.__hadithpostFbUser) {
      const me = await globalThis.__hadithpostFbUser({ timeout: 8000 });
      if (!me) throw new StepError('account', t('errFbAccountUnknown'));
      if (me.id !== String(expectedUser)) throw new StepError('account', t('errFbWrongAccount'));
    }
    const box = await waitFor(() => editor(), 30000);
    if (!box) throw new StepError('composer', t('errComposer'));
    await pause(1000, 2000);
    await K.insertText(box, text);
    if (imageDataUrl) {
      const before = document.querySelectorAll('img').length;
      let input = K.imageInput();
      if (!input) {
        const add = findButton(ADD_PHOTO, document, { prefix: true });
        if (add) {
          add.click();
          await pause(500, 1000);
          const up = await waitFor(() => findButton(UPLOAD, document, { prefix: true }), 4000);
          if (up) up.click();
          input = await waitFor(() => K.imageInput(), 6000);
        }
      }
      K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), input ? { input } : { pasteTarget: box });
      const ok = await waitFor(() => document.querySelectorAll('img').length > before || document.querySelector('img[src^="blob:"]'), 25000);
      if (!ok) throw new StepError('image', t('errImageMissing'));
      await pause(1500, 3000);
    }
    const current = editor() || box;
    if (!K.hasText(current, text)) throw new StepError('text', t('errTextGone'));
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => { const b = findButton(PUBLISH); return enabled(b) ? b : null; }, 20000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(600, 1400);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      const body = norm(document.body.innerText);
      if (DONE.some((p) => body.includes(norm(p)))) return 'sent';
      if (!/\/composer/.test(location.pathname)) return 'sent';
      if (!current.isConnected || K.isEmptyBox(current)) return 'sent';
      if (K.pageSays(K.RATE_LIMIT)) return 'ratelimit';
      return null;
    }, 60000, 600);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimited'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    // Lien direct : identifiant du post lu dans la réponse de Business Suite (post-id-hook.js).
    const postUrl = await K.capturedPostUrl((id) => (page && /^\d+$/.test(page)
      ? `https://www.facebook.com/${page}/posts/${id}/` : `https://www.facebook.com/${id}`));
    return { postUrl };
  });

  // Identifiant numérique d'une Page à partir de sa page publique (facebook.com/nom-de-la-page).
  globalThis.__hsFbPageId = async () => {
    const meta = await waitFor(() => document.querySelector('meta[property="al:android:url"], meta[property="al:ios:url"]'), 10000);
    const m = String(meta?.content || '').match(/(?:page|profile)\/?\??(?:id=)?(\d{5,20})/);
    const name = (document.querySelector('meta[property="og:title"]')?.content || document.title || '').slice(0, 120);
    return m ? { ok: true, id: m[1], name } : { ok: false, error: t('errPageNotFound') };
  };
})();
