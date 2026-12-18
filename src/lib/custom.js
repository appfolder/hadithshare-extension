// Personnalisation par cible (un groupe, une Page, un profil, un tableau…). Module pur, testable avec Node.
//
// Chaque ligne (groupe, profil, Page…) peut remplacer, section par section, les réglages par défaut :
//   carte       custom.style (+ custom.translateImage, custom.locale : langue des cartes)
//   catégories  custom.categories ([] = toutes)
//   planning    plan (à part, voir sanitizePlan)
//   contenu     custom.text { mode, template, hashtags }
// Une section absente suit les réglages par défaut.

const MODES = ['image', 'link', 'text'];
// Langues des cartes (les mêmes que POST_LOCALES dans settings.js).
const LOCALES = ['ar', 'fr', 'en', 'ur', 'id', 'tr', 'es', 'bn', 'ru', 'zh', 'fa', 'hi', 'pt', 'de'];
const word = (v, d) => (/^[a-z][a-z-]{0,19}$/.test(String(v || '')) ? String(v) : d);

export function sanitizeStyle(s) {
  if (!s || typeof s !== 'object') return null;
  const color = String(s.color || '').replace(/^#/, '').toLowerCase();
  const size = Math.round(+s.size || 100);
  return {
    font: word(s.font, 'amiri'),
    size: Math.min(130, Math.max(75, size)),
    color: /^[0-9a-f]{6}$/.test(color) ? color : '',
    bg: word(s.bg, 'cream'),
    hide: Array.isArray(s.hide) ? [...new Set(s.hide.map(String).filter((h) => /^[a-z]{1,12}$/.test(h)))].slice(0, 10) : [],
  };
}

/** Personnalisation propre et bornée, ou undefined s'il n'y a rien de personnalisé. */
export function sanitizeCustom(c) {
  if (!c || typeof c !== 'object') return undefined;
  const out = {};
  if (c.text && typeof c.text === 'object') {
    out.text = {
      mode: MODES.includes(c.text.mode) ? c.text.mode : 'image',
      template: String(c.text.template ?? '').slice(0, 5000),
      hashtags: String(c.text.hashtags ?? '').slice(0, 500),
    };
  }
  if (Array.isArray(c.categories)) {
    out.categories = [...new Set(c.categories.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  }
  const style = sanitizeStyle(c.style);
  if (style) {
    out.style = style;
    out.translateImage = !!c.translateImage;
    if (LOCALES.includes(c.locale)) out.locale = c.locale; // langue des cartes de cette cible
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Planning propre à une cible : { days, start, end, perDay }, ou undefined (planning général).
 * Réglé sur le site (colonne « Planning » des réseaux sociaux).
 */
export function sanitizePlan(p) {
  if (!p || typeof p !== 'object') return undefined;
  const hm = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : d);
  const days = Array.isArray(p.days) ? [...new Set(p.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  return { days, start: hm(p.start, '00:00'), end: hm(p.end, '22:00'), perDay: Math.min(10, Math.max(1, Math.round(+p.perDay || 1))) };
}

/**
 * Réglages effectifs pour une cible : ceux par défaut, remplacés par sa personnalisation.
 * Le modèle vide d'une personnalisation reprend le modèle par défaut.
 */
/** Sections personnalisées d'une ligne, dans l'ordre de la page : style, categories, plan, text. */
export function customParts(entry) {
  const c = entry?.custom || {};
  return [c.style && 'style', Array.isArray(c.categories) && 'categories', entry?.plan && 'plan', c.text && 'text'].filter(Boolean);
}

export function withCustom(settings, entry) {
  const c = entry?.custom;
  if (!c) return settings;
  const out = { ...settings };
  if (c.text) {
    out.mode = c.text.mode;
    out.template = c.text.template.trim() ? c.text.template : settings.template;
    out.hashtags = c.text.hashtags;
  }
  if (c.style) {
    out.cardStyle = c.style;
    out.translateImage = !!c.translateImage;
    if (c.locale) out.locale = c.locale;
  }
  if (Array.isArray(c.categories)) out.categories = c.categories;
  return out;
}
