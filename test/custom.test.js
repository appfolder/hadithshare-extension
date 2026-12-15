import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCustom, withCustom, customParts } from '../src/lib/custom.js';
import { clampSettings, DEFAULT_SETTINGS } from '../src/lib/settings.js';

const base = { ...structuredClone(DEFAULT_SETTINGS), template: 'défaut {texte}', hashtags: '#hadith', mode: 'image' };

test('personnalisation : rien de personnalisé → réglages par défaut', () => {
  assert.equal(sanitizeCustom(undefined), undefined);
  assert.equal(sanitizeCustom({}), undefined);
  assert.equal(withCustom(base, { id: '1' }), base);
});

test('personnalisation : texte seul, la carte reste celle par défaut', () => {
  const e = { custom: sanitizeCustom({ text: { mode: 'link', template: 'groupe {texte}', hashtags: '#g' } }) };
  const s = withCustom(base, e);
  assert.equal(s.template, 'groupe {texte}');
  assert.equal(s.hashtags, '#g');
  assert.equal(s.mode, 'link');
  assert.deepEqual(s.cardStyle, base.cardStyle);
  // Modèle laissé vide : celui par défaut.
  assert.equal(withCustom(base, { custom: sanitizeCustom({ text: { mode: 'text', template: '  ' } }) }).template, base.template);
});

test('personnalisation : carte seule, bornée', () => {
  const c = sanitizeCustom({ style: { font: 'kufi', size: 999, color: '#ABCDEF', bg: 'night', hide: ['title', '<script>'] }, translateImage: 1 });
  assert.deepEqual(c, { style: { font: 'kufi', size: 130, color: 'abcdef', bg: 'night', hide: ['title'] }, translateImage: true });
  const s = withCustom(base, { custom: c });
  assert.equal(s.cardStyle.font, 'kufi');
  assert.equal(s.template, base.template);
  assert.equal(s.translateImage, true);
});

test('personnalisation : gardée par le nettoyage des réglages (groupes et cibles)', () => {
  const s = clampSettings({
    ...structuredClone(DEFAULT_SETTINGS),
    groups: [{ id: '123', name: 'G', enabled: true, custom: { text: { mode: 'image', template: 'x', hashtags: '' } } }],
    targets: [{ platform: 'x', id: 'me', name: 'Moi', enabled: true, custom: { style: { font: 'modern' } } }, { platform: 'bluesky', id: 'me', name: 'Moi', enabled: true, custom: { bad: 1 } }],
  });
  assert.equal(s.groups[0].custom.text.template, 'x');
  assert.equal(s.targets[0].custom.style.font, 'modern');
  assert.equal(s.targets[1].custom, undefined);
});

test('personnalisation : catégories propres à une ligne', () => {
  const c = sanitizeCustom({ categories: ['3', 7, 7, -1, 'x'] });
  assert.deepEqual(c.categories, [3, 7]);
  assert.deepEqual(withCustom({ ...base, categories: [1] }, { custom: c }).categories, [3, 7]);
  // [] = toutes les catégories pour cette ligne, même si les réglages par défaut en limitent.
  assert.deepEqual(withCustom({ ...base, categories: [1] }, { custom: sanitizeCustom({ categories: [] }) }).categories, []);
  assert.deepEqual(withCustom({ ...base, categories: [1] }, { custom: sanitizeCustom({ text: { mode: 'text', template: 'x' } }) }).categories, [1]);
});

test('personnalisation : sections personnalisées d\'une ligne', () => {
  assert.deepEqual(customParts({}), []);
  assert.deepEqual(customParts({ custom: { text: {}, categories: [] }, plan: { days: [] } }), ['categories', 'plan', 'text']);
  assert.deepEqual(customParts({ custom: { style: {} } }), ['style']);
});

test('langue des cartes propre à une cible (avec sa carte personnalisée)', async () => {
  const { sanitizeCustom, withCustom } = await import('../src/lib/custom.js');
  const c = sanitizeCustom({ style: { font: 'kufi' }, locale: 'de' });
  assert.equal(c.locale, 'de');
  assert.equal(sanitizeCustom({ style: {}, locale: 'xx' }).locale, undefined);
  assert.equal(sanitizeCustom({ locale: 'de', categories: [] }).locale, undefined, 'sans carte personnalisée, pas de langue propre');
  assert.equal(withCustom({ locale: 'fr', template: 'T' }, { custom: c }).locale, 'de');
  assert.equal(withCustom({ locale: 'fr', template: 'T' }, { custom: { categories: [1] } }).locale, 'fr');
});
