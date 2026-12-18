import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitText, platformLength, shortTitle } from '../src/lib/platforms.js';

test('Pinterest compte les caractères comme Pinterest (unités UTF-16, signes combinants compris)', () => {
  const hindi = 'रसूलुल्लाह ने फ़रमाया '.repeat(40);
  assert.ok(platformLength('pinterest', hindi) === hindi.length);
  const fitted = fitText('pinterest', hindi + '\n\nhttps://hadithshare.com/hi/card/x');
  assert.ok(fitted.length <= 500, `longueur ${fitted.length}`);
  const ar = 'قَالَ رَسُولُ اللَّهِ ﷺ '.repeat(40);
  assert.ok(fitText('pinterest', ar).length <= 500);
  // Bluesky garde les graphèmes
  assert.equal(platformLength('bluesky', 'क़ि'), 1);
});

test('Titre Pinterest : 100 caractères au plus, sans couper un graphème', () => {
  const t = shortTitle({ title: 'रसूलुल्लाह ने फ़रमाया: '.repeat(10) });
  assert.ok(t.length <= 100, `longueur ${t.length}`);
  assert.ok(t.endsWith('…'));
  assert.equal(shortTitle({ title: 'Court' }), 'Court');
});

test('Sans texte original : titre et texte dans la langue de la cible, rien en arabe', async () => {
  const { renderTemplate } = await import('../src/lib/scheduler.js');
  const card = { intro: 'قال رسول الله ﷺ:', text: 'إنما الأعمال بالنيات', translation: 'Les actes ne valent que par les intentions.',
    attribution: 'متفق عليه', grade: 'صحيح', local: { intro: "Le Messager d'Allah ﷺ a dit :", attribution: 'Rapporté par Al-Bukhârî et Muslim', grade: 'Authentique' } };
  const tpl = '{intro}\n\n{texte}\n\n{explication}\n\n📚 {source}\n{degre}';
  const out = renderTemplate(tpl, card, { locale: 'fr', original: false, includeLink: false });
  assert.ok(!/[؀-ۿ]/.test(out), out);
  assert.ok(out.includes('Les actes') && out.includes('Authentique') && out.includes("Messager d'Allah"));
  // Sans champ local (ancien site) : pas d'arabe non plus
  const { local, ...old } = card;
  assert.ok(!/[؀-ۿ]/.test(renderTemplate(tpl, old, { locale: 'fr', original: false })));
  // Avec le texte original : inchangé
  assert.ok(renderTemplate(tpl, card, { locale: 'fr' }).includes('إنما'));
  assert.equal(shortTitle(card, 100, { original: false }), 'Les actes ne valent que par les intentions.');
  assert.equal(shortTitle(card), 'قال رسول الله ﷺ:');
});
