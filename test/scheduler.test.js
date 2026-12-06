import test from 'node:test';
import assert from 'node:assert/strict';
import { isActiveNow, postsToday, pickGroup, groupCoolingDown, isGroupError, pickCard, computeNextAt, renderTemplate, styleQuery, parseStyleUrl } from '../src/lib/scheduler.js';

const sched = { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '21:00', postsPerDay: 3, perGroupPerDay: 1, minGapMinutes: 60, jitterPct: 30 };
const at = (h, m = 0, day = 7) => new Date(2026, 11, day, h, m).getTime();

test('plage horaire', () => {
  assert.equal(isActiveNow(at(8, 59), sched), false);
  assert.equal(isActiveNow(at(9), sched), true);
  assert.equal(isActiveNow(at(21), sched), false);
  assert.equal(isActiveNow(at(23), { ...sched, start: '22:00', end: '02:00' }), true);
  assert.equal(isActiveNow(at(12), { ...sched, days: [1] }), true); // 07/12/2026 = lundi
  assert.equal(isActiveNow(at(12), { ...sched, days: [2] }), false);
});

test('quotas et choix du groupe', () => {
  const groups = [{ id: 'a', enabled: true }, { id: 'b', enabled: true }, { id: 'c', enabled: false }];
  const history = [{ ts: at(10), groupId: 'a', ok: true }, { ts: at(10, 5, 6), groupId: 'b', ok: true }];
  assert.equal(postsToday(history, at(12)), 1);
  assert.equal(pickGroup(groups, history, at(12), 1).id, 'b');
  assert.equal(pickGroup(groups, [...history, { ts: at(11), groupId: 'b', ok: true }], at(12), 1), null);
  assert.equal(pickGroup(groups, [{ ts: at(11), groupId: 'b', ok: false }], at(12), 1).id, 'a');
});

test('choix de la carte', () => {
  const cards = [
    { id: 1, category_ids: [5, 50], image_url: 'x' },
    { id: 2, category_ids: [5], image_url: null },
    { id: 3, category_ids: [4], image_url: 'y' },
  ];
  const opts = { groupId: 'g', now: at(12), random: () => 0 };
  assert.equal(pickCard(cards, { ...opts, categories: [4] }).id, 3);
  assert.equal(pickCard(cards, { ...opts, categories: [5], needImage: true }).id, 1);
  const history = [{ ts: at(11), groupId: 'g', cardId: 1, ok: true }];
  assert.equal(pickCard(cards, { ...opts, categories: [5], history }).id, 2);
  // Tout déjà posté : la plus ancienne revient.
  const h2 = [{ ts: at(11), groupId: 'g', cardId: 1, ok: true }, { ts: at(10), groupId: 'g', cardId: 2, ok: true }];
  assert.equal(pickCard(cards, { ...opts, categories: [5], history: h2 }).id, 2);
  assert.equal(pickCard(cards, { ...opts, categories: [99] }), null);
});

test('prochain créneau', () => {
  const r = () => 0.5;
  // avant la plage : dans les 30 premières minutes
  const n1 = computeNextAt(at(7), sched, 0, r);
  assert.ok(n1 >= at(9) && n1 <= at(9, 30));
  // en journée : au moins l'écart minimum, avant la fin
  const n2 = computeNextAt(at(12), sched, 1, r);
  assert.ok(n2 >= at(13) && n2 < at(21));
  // quota atteint : demain matin
  const n3 = computeNextAt(at(12), sched, 3, r);
  assert.ok(n3 >= at(9, 0, 8) && n3 <= at(9, 30, 8));
  // trop tard pour l'écart minimum : demain
  const n4 = computeNextAt(at(20, 30), sched, 1, r);
  assert.ok(n4 >= at(9, 0, 8));
  // jamais sous l'écart minimum même avec beaucoup de publications
  const n5 = computeNextAt(at(12), { ...sched, postsPerDay: 20, jitterPct: 80 }, 0, () => 0);
  assert.ok(n5 - at(12) >= 60 * 60000);
});

test('modèle de texte', () => {
  const card = { intro: 'قال رسول الله ﷺ:', text: 'نص', translation: null, attribution: 'رواه مسلم', url: 'https://h/c' };
  const t = '{intro}\n{texte}\n\n« {traduction} »\n\n📚 {source}\n🔗 {lien}';
  assert.equal(renderTemplate(t, card, { hashtags: '#hadith' }), 'قال رسول الله ﷺ:\nنص\n\n📚 رواه مسلم\n🔗 https://h/c\n\n#hadith');
  assert.equal(renderTemplate(t, card, { includeLink: false }), 'قال رسول الله ﷺ:\nنص\n\n📚 رواه مسلم');
});

test('personnalisation : paramètres GET', () => {
  assert.equal(styleQuery({}), '');
  assert.equal(styleQuery({ font: 'kufi', size: 120, color: '#A34728', bg: 'night', hide: ['title', 'intro', 'bad'] }), '?font=kufi&size=120&color=a34728&bg=night&hide=title,intro');
  assert.equal(styleQuery({ size: 500 }), '?size=130');
  const s = parseStyleUrl('http://hadithpost.local/fr?font=kufi&size=120&color=a34728&bg=night&hide=title,intro');
  assert.deepEqual(s, { font: 'kufi', size: 120, color: 'a34728', bg: 'night', hide: ['title', 'intro'] });
  assert.equal(styleQuery(s), '?font=kufi&size=120&color=a34728&bg=night&hide=title,intro');
});

test('groupe refusé : on passe au suivant pendant 24 h', () => {
  const groups = [{ id: 'a', enabled: true }, { id: 'b', enabled: true }];
  // « a » jamais servi passerait en premier, mais sa dernière tentative vient d'échouer.
  const refused = [{ ts: at(10), groupId: 'a', ok: false, step: 'publish' }, { ts: at(9, 0, 6), groupId: 'b', ok: true }];
  assert.equal(isGroupError(refused[0]), true);
  assert.equal(groupCoolingDown(refused, 'a', at(12)), true);
  assert.equal(pickGroup(groups, refused, at(12), 1).id, 'b');
  // Après 24 h, le groupe revient dans la rotation.
  assert.equal(groupCoolingDown(refused, 'a', at(10, 1, 8)), false);
  // Tous les groupes en échec : rien à publier, pas de boucle sur le même groupe.
  const all = [{ ts: at(10), groupId: 'a', ok: false, step: 'composer' }, { ts: at(10, 5), groupId: 'b', ok: false, step: 'confirm' }];
  assert.equal(pickGroup(groups, all, at(12), 1), null);
  // Erreur de session Facebook : ce n'est pas le groupe, il n'est pas mis de côté.
  const session = [{ ts: at(10), groupId: 'a', ok: false, step: 'session' }];
  assert.equal(groupCoolingDown(session, 'a', at(12)), false);
  // Une réussite après l'échec efface la mise de côté.
  assert.equal(groupCoolingDown([...refused, { ts: at(11), groupId: 'a', ok: true }], 'a', at(12)), false);
});
