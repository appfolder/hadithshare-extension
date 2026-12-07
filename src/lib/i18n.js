// Textes de l'interface dans la langue du navigateur (_locales/*/messages.json).

/** Texte traduit ; « $1 », « $2 »… sont remplacés par les arguments. */
export function t(key, ...subs) {
  const msg = globalThis.chrome?.i18n?.getMessage?.(key, subs.map(String));
  return msg || key;
}

/** Langue de l'interface (« fr », « ar »…), pour les dates et le sens d'écriture. */
export function uiLang() {
  const l = t('uiLang');
  return l === 'uiLang' ? globalThis.chrome?.i18n?.getUILanguage?.() || 'fr' : l;
}

/**
 * Traduit la page : data-i18n (texte), data-i18n-title, data-i18n-placeholder.
 * Règle aussi la langue et le sens d'écriture (arabe, persan : de droite à gauche).
 */
export function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  // Clés propres plutôt que @@ui_locale, qui peut différer de la langue réellement choisie.
  document.documentElement.lang = t('uiLang') === 'uiLang' ? 'fr' : t('uiLang');
  document.documentElement.dir = t('uiDir') === 'rtl' ? 'rtl' : 'ltr';
}
