// Instagram (version web) : « Créer » → « Publication », image (champ fichier de la fenêtre),
// « Suivant » (recadrage) → « Suivant » (filtres) → légende → « Partager ».
// Interface très changeante : en cas d'échec, c'est la liste des libellés qu'il faut compléter.
(() => {
  const K = globalThis.__hsKit;
  const { t, waitFor, StepError, findButton, enabled, norm } = K;
  const CREATE = ['new post', 'create', 'nouvelle publication', 'créer', 'منشور جديد', 'إنشاء', 'nueva publicación', 'crear', 'nova publicação', 'criar',
    'neuer beitrag', 'erstellen', 'yeni gönderi', 'oluştur', 'postingan baru', 'buat', 'новая публикация', 'создать', '新帖子', '创建', 'پست جدید', 'ایجاد',
    'नई पोस्ट', 'बनाएँ', 'নতুন পোস্ট', 'তৈরি করুন', 'نئی پوسٹ', 'بنائیں'];
  const POST_MENU = ['post', 'publication', 'منشور', 'publicación', 'publicação', 'beitrag', 'gönderi', 'postingan', 'публикация', '帖子', 'پست', 'पोस्ट', 'পোস্ট', 'پوسٹ'];
  const NEXT = ['next', 'suivant', 'التالي', 'siguiente', 'avançar', 'weiter', 'ileri', 'berikutnya', 'далее', '下一步', 'بعدی', 'आगे', 'পরবর্তী', 'اگلا'];
  const SHARE = ['share', 'partager', 'مشاركة', 'compartir', 'compartilhar', 'partilhar', 'teilen', 'paylaş', 'bagikan', 'поделиться', '分享', 'اشتراک‌گذاری',
    'शेयर करें', 'শেয়ার করুন', 'شیئر کریں'];
  const SHARED = ['your post has been shared', 'votre publication a été partagée', 'تمت مشاركة منشورك', 'se compartió tu publicación', 'sua publicação foi compartilhada',
    'dein beitrag wurde geteilt', 'gönderin paylaşıldı', 'postingan anda telah dibagikan', 'ваша публикация опубликована', '你的帖子已分享', 'post shared', 'publication partagée'];
  const LIMIT = [...K.RATE_LIMIT, 'we restrict certain activity', 'nous limitons certaines activités', 'action blocked', 'action bloquée'];

  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(K.visible).pop();
  const dialogSays = (d, phrases) => { const x = norm(d?.innerText); return phrases.some((p) => x.includes(norm(p))); };

  globalThis.__hsPost = K.run(async ({ text, imageDataUrl, imageName = 'hadithshare.png', dryRun, pause }) => {
    if (/^\/accounts\/login/.test(location.pathname) || document.querySelector('input[name="username"][type="text"]')) {
      throw new StepError('session', t('errSessionPlatform', 'Instagram'));
    }
    if (!imageDataUrl) throw new StepError('image', t('errImageRequired'));
    const create = await waitFor(() => {
      const svgs = [...document.querySelectorAll('svg[aria-label]')];
      // Nouvelle barre latérale : l'entrée « Créer » est libellée « Publication » (lien href="#").
      const svg = svgs.find((s) => CREATE.includes(norm(s.getAttribute('aria-label'))))
        || svgs.find((s) => POST_MENU.includes(norm(s.getAttribute('aria-label'))) && s.closest('a[href="#"], [role="button"]'));
      return svg?.closest('a, [role="button"], [role="link"]') || findButton(CREATE);
    }, 25000);
    if (!create) throw new StepError('composer', t('errComposer'));
    await pause(800, 1600);
    create.click();
    // Menu « Publication / En direct / Publicité » (interfaces récentes).
    let input = await waitFor(() => K.imageInput(dialog() || document) || findButton(POST_MENU), 10000);
    if (input && input.tagName !== 'INPUT') {
      input.click();
      input = await waitFor(() => K.imageInput(dialog() || document), 10000);
    }
    if (!input) throw new StepError('dialog', t('errDialog'));
    K.attachFile(K.dataUrlToFile(imageDataUrl, imageName), { input });
    // Recadrage puis filtres (« Modifier ») : « Suivant » jusqu'à la légende. Après chaque clic, on
    // attend que l'étape change (titre de la fenêtre) : sinon le 2e clic tombait encore sur la 1re
    // étape et la fenêtre restait sur « Modifier ».
    const caption = () => (dialog() || document).querySelector('[contenteditable="true"][role="textbox"], textarea');
    const stepTitle = () => norm((dialog() || document).querySelector('h1, h2, [role="heading"]')?.innerText);
    for (let i = 0; i < 4 && !caption(); i++) {
      const next = await waitFor(() => { const b = findButton(NEXT, dialog() || document); return enabled(b) ? b : null; }, 20000);
      if (!next) {
        if (caption()) break;
        throw new StepError('image', t('errImageMissing'));
      }
      await pause(900, 1800);
      const before = stepTitle();
      next.click();
      await waitFor(() => caption() || (stepTitle() !== before ? true : null), 8000, 300);
    }
    const box = await waitFor(() => caption(), 15000);
    if (!box) throw new StepError('text', t('errTextIncomplete'));
    await pause(600, 1200);
    await K.insertText(box, text);
    if (dryRun) return { dryRun: true };
    const btn = await waitFor(() => { const b = findButton(SHARE, dialog() || document); return enabled(b) ? b : null; }, 15000);
    if (!btn) throw new StepError('publish', t('errPublishButton'));
    await pause(800, 1600);
    await K.publishClicked();
    btn.click();
    const out = await waitFor(() => {
      if (K.pageSays(LIMIT)) return 'ratelimit';
      const d = dialog();
      if (d && dialogSays(d, SHARED)) return 'sent';
      if (!d) return 'gone';
      return null;
    }, 90000, 700);
    if (out === 'ratelimit') throw new StepError('ratelimit', t('errRateLimitedPlatform', 'Instagram'));
    if (!out) throw new StepError('confirm', t('errNotSent'));
    return { postUrl: await K.capturedPostUrl() };
  });
})();
