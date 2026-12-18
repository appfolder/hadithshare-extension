import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATFORMS, parseTarget, sanitizeTarget, targetKey, fitText, platformLength, shortTitle, isPlatformUrl,
} from '../src/lib/platforms.js';
import { pickGroup, platformAvailable, nextGroupAvailableAt, isGroupError } from '../src/lib/scheduler.js';
import { clampSettings, DEFAULT_SETTINGS } from '../src/lib/settings.js';

test('cibles : saisie de chaque réseau', () => {
  assert.deepEqual(parseTarget('fbpage', 'https://www.facebook.com/profile.php?id=1234567890'), { id: '1234567890' });
  assert.deepEqual(parseTarget('fbpage', 'https://www.facebook.com/HadithShareFr/'), { id: 'HadithShareFr', vanity: true });
  assert.deepEqual(parseTarget('fbpage', '987654321'), { id: '987654321' });
  assert.equal(parseTarget('fbpage', 'https://www.facebook.com/groups/123/'), null);
  assert.equal(parseTarget('fbpage', 'https://evil.com/HadithShare'), null);
  assert.deepEqual(parseTarget('telegram', '@hadith_fr'), { id: '@hadith_fr' });
  assert.deepEqual(parseTarget('telegram', 'https://t.me/hadith_fr'), { id: '@hadith_fr' });
  assert.deepEqual(parseTarget('telegram', 'https://web.telegram.org/k/#-1001234567890'), { id: '-1001234567890' });
  assert.equal(parseTarget('telegram', 'https://t.me/+AbCdEf'), null); // lien d'invitation privé : non
  assert.equal(parseTarget('telegram', 'javascript:alert(1)'), null);
  assert.deepEqual(parseTarget('whatsapp', '  Famille   Hadith '), { id: 'Famille Hadith' });
  assert.equal(parseTarget('whatsapp', '<img>'), null);
  assert.deepEqual(parseTarget('pinterest', 'Hadiths du jour'), { id: 'Hadiths du jour' });
  assert.deepEqual(parseTarget('x', 'n’importe quoi'), { id: 'me' });
  assert.equal(parseTarget('myspace', 'x'), null);
});

test('cibles : nettoyage des réglages enregistrés', () => {
  assert.equal(sanitizeTarget({ platform: 'nope', id: 'me' }), null);
  assert.equal(sanitizeTarget({ platform: 'telegram', id: 'pas valide !' }), null);
  assert.deepEqual(sanitizeTarget({ platform: 'x', id: 'autre', name: 'Mon X', enabled: 1 }), { platform: 'x', id: 'me', key: 'x:me', name: 'Mon X', enabled: true });
  assert.equal(sanitizeTarget({ platform: 'fbpage', id: 'MaPage', pageId: '12345678' }).pageId, '12345678');
  assert.equal(sanitizeTarget({ platform: 'fbpage', id: 'MaPage', pageId: 'x' }).pageId, undefined);
  assert.ok(targetKey('whatsapp', 'a'.repeat(100)).length <= 64);
  const s = clampSettings({ ...structuredClone(DEFAULT_SETTINGS), targets: [
    { platform: 'x', id: 'me', enabled: true }, { platform: 'x', id: 'me', enabled: false }, { platform: '__proto__', id: 'me' },
  ] });
  assert.equal(s.targets.length, 1);
});

test('adresses : uniquement les sites des réseaux, en https', () => {
  assert.ok(isPlatformUrl('https://x.com/intent/post?text=a'));
  assert.ok(isPlatformUrl('https://fr.pinterest.com/pin-creation-tool/'));
  assert.ok(!isPlatformUrl('http://x.com/'));
  assert.ok(!isPlatformUrl('https://x.com.evil.com/'));
  assert.ok(!isPlatformUrl('https://evilpinterest.com/'));
  for (const [id, P] of Object.entries(PLATFORMS)) {
    const u = P.url({ id: 'me', key: `${id}:me` }, 'texte');
    assert.ok(isPlatformUrl(u), `${id} → ${u}`);
    for (const h of P.hosts) assert.match(h, /^https:\/\/[^/]+\/\*$/);
  }
});

test('texte : limites de X, Bluesky, Threads', () => {
  const link = 'https://hadithshare.com/fr/card/un-tres-long-slug-de-carte-pour-tester-le-comptage';
  assert.equal(platformLength('x', `abc ${link}`), 4 + 23);
  const tail = `📚 Bukhari 1\nSahih\n${link}`;
  const long = `${'Les actes ne valent que par les intentions. '.repeat(20)}\n\n${tail}`;
  for (const p of ['x', 'bluesky', 'threads']) {
    const out = fitText(p, long, { keepTail: tail });
    assert.ok(platformLength(p, out) <= PLATFORMS[p].textMax, `${p} : ${platformLength(p, out)}`);
    assert.ok(out.endsWith(tail), p);
    assert.ok(out.includes('…'), p);
  }
  assert.equal(fitText('x', 'court'), 'court');
  assert.equal(fitText('fbprofile', long), long);
  const arabic = 'إنما الأعمال بالنيات '.repeat(40);
  assert.ok(platformLength('bluesky', fitText('bluesky', arabic)) <= 300);
  assert.equal(shortTitle({ intro: 'Le Prophète ﷺ a dit :\nsuite' }), 'Le Prophète ﷺ a dit :');
  assert.ok(shortTitle({ text: 'x'.repeat(300) }).length <= 100);
});

test('planning : plafond par réseau et réseau en pause', () => {
  const now = new Date(2026, 11, 15, 12).getTime();
  const targets = [
    { id: 'x:me', platform: 'x', enabled: true },
    { id: 'whatsapp:A', platform: 'whatsapp', enabled: true },
    { id: '111', enabled: true }, // groupe Facebook (pas de plateforme)
  ];
  const ok = (id, platform, h = 1) => ({ ts: now - h * 3600000, groupId: id, platform, ok: true });
  // X a déjà atteint son plafond (3) aujourd'hui : on ne le choisit plus.
  const history = [ok('x:other1', 'x', 5), ok('x:other2', 'x', 4), ok('x:other3', 'x', 3), ok('111', undefined, 2)];
  const opts = { pausedPlatforms: { whatsapp: { reason: 'session', until: null } }, platformMax: { x: 3, whatsapp: 5 } };
  assert.equal(platformAvailable('x', history, now, opts), false);
  assert.equal(platformAvailable('whatsapp', history, now, opts), false);
  assert.equal(pickGroup(targets, history, now, 2, opts).id, '111');
  // Pause limitée dans le temps : terminée, le réseau revient.
  const later = { ...opts, pausedPlatforms: { whatsapp: { until: now - 1 } } };
  assert.equal(pickGroup(targets, history, now, 2, later).id, 'whatsapp:A');
  // Rien de disponible : pas de réveil inutile.
  const none = { pausedPlatforms: { whatsapp: {} }, platformMax: { x: 3 } };
  assert.equal(nextGroupAvailableAt(targets.slice(0, 2), history, now, 1, undefined, none), null);
  assert.ok(isGroupError({ ok: false, step: 'chat' }));
  assert.ok(isGroupError({ ok: false, step: 'board' }));
  assert.ok(!isGroupError({ ok: false, step: 'session' }));
});
