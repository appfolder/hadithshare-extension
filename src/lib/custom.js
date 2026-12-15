// Personnalisation par cible (un groupe, une Page, un profil, un tableau…). Module pur, testable avec Node.
//
// Chaque cible peut avoir son propre texte (format, modèle, hashtags) et/ou sa propre carte
// (style de l'image). Ce qui n'est pas personnalisé suit les réglages par défaut.
//   custom: { text?: { mode, template, hashtags }, style?: { font, size, color, bg, hide }, translateImage? }

const MODES = ['image', 'link', 'text'];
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
  const style = sanitizeStyle(c.style);
  if (style) {
    out.style = style;
    out.translateImage = !!c.translateImage;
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
  return { days, start: hm(p.start, '09:00'), end: hm(p.end, '22:00'), perDay: Math.min(10, Math.max(1, Math.round(+p.perDay || 1))) };
}

/**
 * Réglages effectifs pour une cible : ceux par défaut, remplacés par sa personnalisation.
 * Le modèle vide d'une personnalisation reprend le modèle par défaut.
 */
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
  }
  return out;
}
