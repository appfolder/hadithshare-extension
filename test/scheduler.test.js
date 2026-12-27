import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_UNREVIEWED_NOTICE,
  computeNextAt,
  groupCoolingDown,
  isActiveNow,
  isGroupError,
  nextGroupAvailableAt,
  pickCard,
  pickGroup,
  postsToday,
  renderTemplate,
  STYLE_FONTS,
  styleQuery,
  windowOf,
} from '../src/lib/scheduler.js';

const sched = { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '21:00', postsPerDay: 3, perGroupPerDay: 1, minGapMinutes: 60, jitterPct: 30 };
const at = (h, m = 0, day = 7) => new Date(2026, 11, day, h, m).getTime(); // 07/12/2026 = lundi (1)

test('plage horaire (normale et passant minuit)', () => {
  assert.equal(isActiveNow(at(8, 59), sched), false);
  assert.equal(isActiveNow(at(9), sched), true);
  assert.equal(isActiveNow(at(21), sched), false);
  assert.equal(isActiveNow(at(12), { ...sched, days: [1] }), true); // 07/12/2026 = lundi
  assert.equal(isActiveNow(at(12), { ...sched, days: [2] }), false);

  // Plage passant minuit (22:00 → 02:00)
  const night = { ...sched, start: '22:00', end: '02:00' };
  assert.equal(isActiveNow(at(21, 59, 7), night), false);
  assert.equal(isActiveNow(at(22, 0, 7), night), true);
  assert.equal(isActiveNow(at(23, 0, 7), night), true);
  assert.equal(isActiveNow(at(0, 30, 8), night), true); // mardi 00:30 dans la plage de lundi
  assert.equal(isActiveNow(at(1, 59, 8), night), true);
  assert.equal(isActiveNow(at(2, 0, 8), night), false);

  // windowOf entre 00:00 et 02:00 renvoie la fenêtre démarrée la veille
  const w = windowOf(at(1, 0, 8), night);
  assert.equal(w.start.getTime(), at(22, 0, 7));
  assert.equal(w.end.getTime(), at(2, 0, 8));

  // Respect du jour de début de la plage (lundi uniquement : actif lundi 23h et mardi 01h, pas lundi 01h)
  const mondayNight = { ...night, days: [1] };
  assert.equal(isActiveNow(at(23, 0, 7), mondayNight), true);
  assert.equal(isActiveNow(at(1, 0, 8), mondayNight), true);
  assert.equal(isActiveNow(at(2, 0, 8), mondayNight), false);
  assert.equal(isActiveNow(at(1, 0, 7), mondayNight), false); // dimanche 22h → lundi 02h : dimanche exclu
});

test('quotas et choix du groupe (dryRun exclu)', () => {
  const groups = [{ id: 'a', enabled: true }, { id: 'b', enabled: true }, { id: 'c', enabled: false }];
  const history = [
    { ts: at(10), groupId: 'a', ok: true },
    { ts: at(10, 5, 6), groupId: 'b', ok: true },
    { ts: at(11), groupId: 'b', ok: true, dryRun: true }, // essai à blanc : ne consomme aucun quota
  ];
  assert.equal(postsToday(history, at(12)), 1);
  assert.equal(postsToday(history, at(12), 'b'), 0);
  assert.equal(pickGroup(groups, history, at(12), 1).id, 'b');
  assert.equal(pickGroup(groups, [...history, { ts: at(11, 30), groupId: 'b', ok: true }], at(12), 1), null);
  assert.equal(pickGroup(groups, [{ ts: at(11), groupId: 'b', ok: false }], at(12), 1).id, 'a');
});

test('choix de la carte (dryRun ne déclenche pas les 30 jours anti-répétition)', () => {
  const cards = [
    { id: 1, category_ids: [5, 50], image_url: 'x' },
    { id: 2, category_ids: [5], image_url: null },
    { id: 3, category_ids: [4], image_url: 'y' },
  ];
  const opts = { groupId: 'g', now: at(12), random: () => 0 };
  assert.equal(pickCard(cards, { ...opts, categories: [4] }).id, 3);
  assert.equal(pickCard(cards, { ...opts, categories: [5], needImage: true }).id, 1);

  // Essai à blanc sur la carte 1 : elle reste éligible (ne consomme pas l'anti-répétition).
  const dryOnly = [{ ts: at(11), groupId: 'g', cardId: 1, ok: true, dryRun: true }];
  assert.equal(pickCard(cards, { ...opts, categories: [5], history: dryOnly }).id, 1);

  const history = [{ ts: at(11), groupId: 'g', cardId: 1, ok: true }];
  assert.equal(pickCard(cards, { ...opts, categories: [5], history }).id, 2);
  // Tout déjà posté : la plus ancienne revient.
  const h2 = [{ ts: at(11), groupId: 'g', cardId: 1, ok: true }, { ts: at(10), groupId: 'g', cardId: 2, ok: true }];
  assert.equal(pickCard(cards, { ...opts, categories: [5], history: h2 }).id, 2);
  assert.equal(pickCard(cards, { ...opts, categories: [99] }), null);
});

test('prochain créneau (y compris plage passant minuit)', () => {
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

  // Plage passant minuit (22:00 → 02:00) : à 00:30 le mardi (lundi actif), créneau avant 02:00
  const night = { ...sched, days: [1], start: '22:00', end: '02:00', minGapMinutes: 15 };
  const n6 = computeNextAt(at(0, 30, 8), night, 0, r);
  assert.ok(n6 >= at(0, 45, 8) && n6 < at(2, 0, 8));
  // Lundi 01:00 (dimanche inactif) : planifie bien lundi 22:00 (sans sauter lundi)
  const n7 = computeNextAt(at(1, 0, 7), night, 0, r);
  assert.ok(n7 >= at(22, 0, 7) && n7 <= at(22, 30, 7));
});

test('modèle de texte, degré et mention IA non relue', () => {
  const card = { intro: 'قال رسول الله ﷺ:', text: 'نص', translation: null, attribution: 'رواه مسلم', grade: 'صحيح', url: 'https://h/c' };
  const tpl = '{intro}\n{texte}\n\n« {traduction} »\n\n📚 {source}\n{degre}\n🔗 {lien}';
  assert.equal(renderTemplate(tpl, card, { hashtags: '#hadith' }), 'قال رسول الله ﷺ:\nنص\n\n📚 رواه مسلم\nصحيح\n🔗 https://h/c\n\n#hadith');
  assert.equal(renderTemplate(tpl, card, { includeLink: false }), 'قال رسول الله ﷺ:\nنص\n\n📚 رواه مسلم\nصحيح');

  // Mention IA non relue propagée si ai_unreviewed === true
  const aiCard = { ...card, translation: 'Traduction IA', ai_unreviewed: true };
  const frText = renderTemplate(tpl, aiCard, { locale: 'fr', hashtags: '#hadith' });
  assert.ok(frText.includes(AI_UNREVIEWED_NOTICE.fr));
  assert.ok(frText.endsWith('#hadith'));
  const urText = renderTemplate(tpl, aiCard, { locale: 'ur' });
  assert.ok(urText.includes(AI_UNREVIEWED_NOTICE.ur));
});

test('personnalisation : paramètres GET et traduction sur image (?lang=)', () => {
  assert.equal(styleQuery({}), '');
  assert.equal(styleQuery({ font: 'kufi', size: 120, color: '#A34728', bg: 'night', hide: ['title', 'intro', 'bad'] }), '?font=kufi&size=120&color=a34728&bg=night&hide=title,intro');
  assert.equal(styleQuery({ size: 500 }), '?size=130');
  // Option traduction sur l'image (?lang=) : active hors arabe uniquement
  assert.equal(styleQuery({}, { translate: true, locale: 'fr' }), '?lang=fr&labels=fr');
  assert.equal(styleQuery({}, { translate: true, locale: 'ur' }), '?lang=ur&labels=ur');
  assert.equal(styleQuery({}, { translate: true, locale: 'ar' }), '');
  assert.equal(styleQuery({}, { translate: false, locale: 'fr' }), '?lang=fr&labels=fr'); // traduction toujours sur la carte hors arabe
  assert.equal(styleQuery({ hide: ['arabic'] }, { translate: true, locale: 'fr' }), '?hide=arabic&lang=fr&labels=fr');
  assert.equal(styleQuery({ bg: 'night' }, { translate: true, locale: 'en' }), '?bg=night&lang=en&labels=en');
});

test('groupe refusé : cooldown 24 h et réveil à la fin du cooldown', () => {
  const groups = [{ id: 'a', enabled: true }, { id: 'b', enabled: true }];
  // « a » jamais servi passerait en premier, mais sa dernière tentative vient d'échouer.
  const refused = [{ ts: at(10), groupId: 'a', ok: false, step: 'publish' }, { ts: at(9, 0, 6), groupId: 'b', ok: true }];
  assert.equal(isGroupError(refused[0]), true);
  assert.equal(groupCoolingDown(refused, 'a', at(12)), true);
  assert.equal(pickGroup(groups, refused, at(12), 1).id, 'b');
  // Après 24 h, le groupe revient dans la rotation.
  assert.equal(groupCoolingDown(refused, 'a', at(10, 1, 8)), false);
  // Tous les groupes en échec : rien à publier, pas de boucle sur le même groupe, mais nextGroupAvailableAt trouve la fin du 1er cooldown.
  const all = [{ ts: at(10, 0, 7), groupId: 'a', ok: false, step: 'composer' }, { ts: at(10, 30, 7), groupId: 'b', ok: false, step: 'confirm' }];
  assert.equal(pickGroup(groups, all, at(12, 0, 7), 1), null);
  assert.equal(nextGroupAvailableAt(groups, all, at(12, 0, 7), 1), at(10, 0, 8));
  // Si tous les groupes ont atteint leur quota du jour : null.
  const maxed = [{ ts: at(10, 0, 7), groupId: 'a', ok: true }, { ts: at(11, 0, 7), groupId: 'b', ok: true }];
  assert.equal(nextGroupAvailableAt(groups, maxed, at(12, 0, 7), 1), null);
  // Erreur de session Facebook : ce n'est pas le groupe, il n'est pas mis de côté.
  const session = [{ ts: at(10), groupId: 'a', ok: false, step: 'session' }];
  assert.equal(groupCoolingDown(session, 'a', at(12)), false);
  // Une réussite après l'échec efface la mise de côté.
  assert.equal(groupCoolingDown([...refused, { ts: at(11), groupId: 'a', ok: true }], 'a', at(12)), false);
});

// ---------- Planning propre à une cible ----------
import { planTick, generalHistory, nextPostAt } from '../src/lib/scheduler.js';
import { sanitizePlan } from '../src/lib/custom.js';

test('planning propre : nettoyé et borné', () => {
  assert.equal(sanitizePlan(null), undefined);
  assert.deepEqual(sanitizePlan({ days: [1, 9, '3', 1], start: '6:00', end: '07:30', perDay: 50 }), { days: [1, 3], start: '00:00', end: '07:30', perDay: 10 });
});

test('planning propre : créneau donné, puis la cible part à son heure, une seule à la fois', () => {
  const sched = { minGapMinutes: 10, jitterPct: 0 };
  const plan = { days: [0, 1, 2, 3, 4, 5, 6], start: '06:00', end: '08:00', perDay: 2 };
  const entries = [
    { id: 'x:me', platform: 'x', enabled: true, plan },
    { id: 'bluesky:me', platform: 'bluesky', enabled: true, plan },
    { id: '111', platform: 'fbgroup', enabled: true },
  ];
  const six = new Date(2026, 11, 15, 6, 0).getTime();
  const first = planTick(entries, [], six, {}, sched, {}, () => 0.5);
  assert.equal(first.due, null, 'premier passage : on planifie seulement');
  assert.deepEqual(Object.keys(first.planNext).sort(), ['bluesky:me', 'x:me']);
  assert.ok(first.planNext['x:me'] >= six && first.planNext['x:me'] < new Date(2026, 11, 15, 8, 0).getTime());
  const later = Math.max(...Object.values(first.planNext)) + 1000;
  const second = planTick(entries, [], later, first.planNext, sched, {}, () => 0.5);
  assert.equal(second.due.id, 'x:me');
  assert.equal(second.planNext['bluesky:me'], first.planNext['bluesky:me'], 'l\'autre attend le passage suivant');
  // Quota atteint : replanifié au lendemain.
  const history = [1, 2].map((i) => ({ ts: six + i * 60000, groupId: 'x:me', ok: true }));
  const third = planTick(entries, history, later, first.planNext, sched, {}, () => 0.5);
  assert.notEqual(third.due?.id, 'x:me');
  assert.ok(third.planNext['x:me'] > new Date(2026, 11, 16, 0, 0).getTime());
});

test('planning propre : hors du total du planning général', () => {
  const entries = [{ id: 'x:me', plan: { days: [1], start: '06:00', end: '08:00', perDay: 1 } }, { id: '111' }];
  const h = [{ groupId: 'x:me' }, { groupId: '111' }];
  assert.deepEqual(generalHistory(h, entries), [{ groupId: '111' }]);
  assert.equal(nextPostAt({ nextAt: 50, planNext: { a: 20, b: null } }), 20);
  assert.equal(nextPostAt({ nextAt: null, planNext: {} }), null);
});

// ---------- Planning par réseau ----------
import { netPlan, netTick, sanitizeNetworks, plannedPerDay, pickNetTarget } from '../src/lib/scheduler.js';

test('planning par réseau : valeurs par défaut, bornes et anciens réglages', () => {
  const sc = { postsPerDay: 4, perGroupPerDay: 2 };
  assert.deepEqual(netPlan(sc, 'fbgroup'), { perDay: 4, perTarget: 2, max: 20 }, 'groupes : anciens réglages');
  assert.deepEqual(netPlan(sc, 'x'), { perDay: 3, perTarget: 3, max: 3 });
  assert.deepEqual(netPlan(sc, 'linkedin'), { perDay: 2, perTarget: 2, max: 2 }, 'plafond du réseau');
  assert.deepEqual(netPlan({ ...sc, networks: { telegram: { perDay: 50, perTarget: 0 } } }, 'telegram'), { perDay: 10, perTarget: 10, max: 10 });
  assert.deepEqual(netPlan({ ...sc, networks: { telegram: { perDay: 6, perTarget: 9 } } }, 'telegram').perTarget, 6, 'par cible ≤ par jour');
  assert.deepEqual(sanitizeNetworks({ x: { perDay: 2 }, nope: { perDay: 2 }, threads: 'a' }, sc), { x: { perDay: 2, perTarget: 2 } });
});

test('planning par réseau : un créneau par réseau, les réseaux ne se retardent pas', () => {
  const sched = { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '21:00', postsPerDay: 2, perGroupPerDay: 1, minGapMinutes: 60, jitterPct: 0 };
  const entries = [
    { id: '111', platform: 'fbgroup', enabled: true },
    { id: '222', platform: 'fbgroup', enabled: true },
    { id: 'x:me', platform: 'x', enabled: true },
    { id: 'tg:a', platform: 'telegram', enabled: false },
    { id: 'bluesky:me', platform: 'bluesky', enabled: true, plan: { days: [1], start: '06:00', end: '08:00', perDay: 1 } },
  ];
  const first = netTick(entries, [], at(9), {}, sched, {}, () => 0.5);
  assert.equal(first.due, null);
  assert.deepEqual(Object.keys(first.netNext).sort(), ['fbgroup', 'x'], 'réseaux utilisés, sans planning propre ni cible désactivée');
  const later = Math.max(...Object.values(first.netNext)) + 1000;
  const second = netTick(entries, [], later, first.netNext, sched, {}, () => 0.5);
  assert.equal(second.due, 'fbgroup');
  // Les groupes ont fait leur quota du jour (2) : seul X peut encore partir.
  const history = [{ ts: at(9, 30), groupId: '111', ok: true }, { ts: at(10), groupId: '222', ok: true }];
  const third = netTick(entries, history, later, first.netNext, sched, {}, () => 0.5);
  assert.equal(third.due, 'x');
  assert.ok(third.netNext.fbgroup > at(23), 'groupes replanifiés au lendemain');
  // Total prévu : 2 (groupes) + 3 (X) + 1 (Bluesky, planning propre).
  assert.equal(plannedPerDay(entries, sched), 6);
  // Par cible : un groupe déjà servi aujourd'hui n'est pas repris.
  assert.equal(pickNetTarget(entries, history.slice(0, 1), at(12), 'fbgroup', sched).id, '222');
});

// ---------- Tour des cartes ----------
import { nextRound } from '../src/lib/scheduler.js';

test('cartes : au hasard, mais tout le tour avant de répéter dans un même groupe', () => {
  const cards = [1, 2, 3, 4, 5].map((id) => ({ id, category_ids: [1] }));
  let used = [];
  let history = [];
  const seen = [];
  let i = 0;
  const rnd = () => [0.7, 0.1, 0.9, 0.4, 0.2, 0.5][i++ % 6];
  for (let n = 0; n < 5; n++) {
    const c = pickCard(cards, { groupId: 'g', now: at(12, n), history, used, random: rnd, avoidRepeatDays: 0 });
    seen.push(c.id);
    history = [...history, { ts: at(12, n), groupId: 'g', cardId: c.id, ok: true }];
    used = nextRound(used, c.id);
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5], 'les 5 cartes passent une fois chacune');
  assert.notDeepEqual(seen, [1, 2, 3, 4, 5], 'dans un ordre aléatoire');
  // Nouveau tour : pas la dernière carte publiée, et le tour repart de zéro.
  const c = pickCard(cards, { groupId: 'g', now: at(13), history, used, random: () => 0.99, avoidRepeatDays: 0 });
  assert.notEqual(c.id, seen[4]);
  assert.deepEqual(nextRound(used, c.id), [c.id]);
  // Un autre groupe a son propre tour.
  assert.ok(pickCard(cards, { groupId: 'h', now: at(13), history, used: null, random: () => 0 }));
});

// ---------- Plusieurs cibles d'un même réseau ----------
import { platformAvailable } from '../src/lib/scheduler.js';

test('Pinterest : 3 cartes par tableau sur 19 tableaux, jamais deux tableaux coup sur coup', () => {
  const sc = { networks: { pinterest: { perDay: 57, perTarget: 3 } } };
  assert.deepEqual(netPlan(sc, 'pinterest'), { perDay: 57, perTarget: 3, max: 60 }, 'plafond Pinterest à 60');
  assert.equal(netPlan(sc, 'fbgroup').max, 20, 'groupes inchangés');
  const history = [{ ts: at(12), platform: 'pinterest', groupId: 'pinterest:a', ok: true }];
  const gap = 15 * 60000;
  assert.equal(platformAvailable('pinterest', history, at(12, 10), { minGap: gap }), false, 'un autre tableau attend l’écart minimum');
  assert.equal(platformAvailable('pinterest', history, at(12, 16), { minGap: gap }), true);
  assert.equal(platformAvailable('x', history, at(12, 1), { minGap: gap }), true, 'les autres réseaux ne sont pas gênés');
  // Une cible à planning propre ne publie pas juste après un autre tableau.
  const entries = [{ id: 'pinterest:b', platform: 'pinterest', enabled: true, plan: { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '22:00', perDay: 3 } }];
  const r = planTick(entries, history, at(12, 5), { 'pinterest:b': at(12, 4) }, { minGapMinutes: 15, jitterPct: 0 }, { minGap: gap }, () => 0.5);
  assert.equal(r.due, null);
  assert.ok(r.planNext['pinterest:b'] >= at(12, 5) + gap, 'replanifié après l’écart');
});

test('total par jour : même calcul que le site (cibles × par cible, plage et écart)', () => {
  const boards = Array.from({ length: 15 }, (_, i) => ({ id: `pinterest:${i}`, platform: 'pinterest', enabled: true }));
  const sc = { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '22:00', minGapMinutes: 15, networks: { pinterest: { perDay: 60, perTarget: 3 } } };
  assert.equal(plannedPerDay(boards, sc), 45, '15 tableaux × 3');
  assert.equal(plannedPerDay(boards, { ...sc, minGapMinutes: 60 }), 13, 'limité par la plage : 13 h / 60 min');
  assert.equal(plannedPerDay([...boards, { id: 'x:me', platform: 'x', enabled: true }], sc), 48);
});

// ---------- Cache des images générées ----------
import { evictions } from '../src/lib/image-cache.js';

test('cache des images : trop anciennes, puis les moins récemment utilisées', () => {
  const now = 1e12;
  const day = 86400000;
  const e = [
    { key: 'vieille', createdAt: now - 40 * day, usedAt: now },
    { key: 'a', createdAt: now - day, usedAt: now - 3 },
    { key: 'b', createdAt: now - day, usedAt: now - 1 },
    { key: 'c', createdAt: now - day, usedAt: now - 2 },
  ];
  assert.deepEqual(evictions(e, now, { max: 2 }), ['vieille', 'a']);
  assert.deepEqual(evictions(e.slice(1), now), []);
});

test('chaque police est acceptée partout : lien, rendu de la carte et réglages', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (p) => readFile(new URL('../src/' + p, import.meta.url), 'utf8');
  const [render, options] = await Promise.all([read('content/card-render.js'), read('ui/options.html')]);
  for (const font of STYLE_FONTS) {
    assert.equal(styleQuery({ font }), font === 'amiri' ? '' : `?font=${font}`);
    if (font !== 'amiri') assert.ok(render.includes(`'${font}'`), `card-render.js : ${font}`);
    assert.ok(options.includes(`<option value="${font}"`), `options.html : ${font}`);
  }
});
