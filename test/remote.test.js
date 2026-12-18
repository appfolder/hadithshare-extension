import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRemoteConfig, toRemoteConfig, missingPermissions, deviceReport } from '../src/lib/remote.js';
import { clampSettings, DEFAULT_SETTINGS } from '../src/lib/settings.js';

// Réglages tels que les renvoie le site (App\Support\ExtensionConfig::sanitize).
const fromSite = {
  enabled: true, locale: 'en', categories: [3, 7],
  groups: [{ id: '123456', name: 'Groupe', enabled: true, custom: { text: { mode: 'link', template: '{texte}', hashtags: '' } } }],
  targets: [
    { platform: 'x', id: 'me', key: 'x:me', name: 'Mon X', enabled: true },
    { platform: 'fbpage', id: 'mapage', key: 'fbpage:mapage', name: 'Ma Page', enabled: true },
    { platform: 'telegram', id: '@canal_test', key: 'telegram:@canal_test', name: 'Canal', enabled: false },
  ],
  schedule: { days: [1, 2], start: '08:00', end: '20:00', postsPerDay: 5, perGroupPerDay: 2, minGapMinutes: 30, jitterPct: 10 },
  mode: 'text', translateImage: true, cardStyle: { font: 'kufi', size: 110, color: 'aa0000', bg: 'night', hide: ['frame'] },
  template: '{texte}\n{source}', hashtags: '#h', avoidRepeatDays: 10,
  safety: { maxConsecutiveErrors: 4, dryRun: true, foreground: false, ownWindow: true },
};

test('compte : les réglages du site remplacent les réglages locaux, l\'adresse du site reste', () => {
  const local = { ...structuredClone(DEFAULT_SETTINGS), siteUrl: 'https://www.hadithshare.com',
    targets: [{ platform: 'fbpage', id: 'mapage', key: 'fbpage:mapage', name: 'Ma Page', enabled: false, pageId: '1234567' }] };
  const s = clampSettings(applyRemoteConfig(local, fromSite));
  assert.equal(s.siteUrl, 'https://www.hadithshare.com');
  assert.equal(s.locale, 'en');
  assert.equal(s.enabled, true);
  assert.deepEqual(s.categories, [3, 7]);
  assert.equal(s.groups[0].url, 'https://www.facebook.com/groups/123456/');
  assert.equal(s.groups[0].custom.text.mode, 'link');
  assert.deepEqual(s.targets.map((t) => t.key), ['x:me', 'fbpage:mapage', 'telegram:@canal_test']);
  assert.equal(s.targets[1].pageId, '1234567', 'identifiant de Page trouvé par l\'extension gardé');
  assert.equal(s.schedule.postsPerDay, 5);
  assert.equal(s.cardStyle.bg, 'night');
  assert.equal(s.safety.dryRun, true);
  assert.notEqual(s.groups, fromSite.groups, 'copie, pas la même référence');
});

test('compte : premier envoi sans adresse du site ni url des groupes, puis aller-retour identique', () => {
  const local = clampSettings(applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), fromSite));
  const out = toRemoteConfig(local);
  assert.equal(out.siteUrl, undefined);
  assert.equal(out.groups[0].url, undefined);
  assert.equal(out.enabled, true);
  const again = clampSettings(applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), out));
  assert.deepEqual(again, local);
});

test('compte : réseaux cochés à autoriser', () => {
  const s = applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), fromSite);
  assert.deepEqual(missingPermissions(s, ['fbpage']), ['x']);
  assert.deepEqual(missingPermissions(s, ['x', 'fbpage']), []);
});

test('compte : état de l\'appareil', () => {
  const d = deviceReport({
    accounts: { facebook: { id: '100', name: 'Ali', since: 1 }, x: null },
    granted: new Set(['x', 'bluesky']), version: '1.3.0', browser: 'chrome', name: '  Chrome · Bureau ',
    settings: { enabled: true }, state: { pausedReason: null, pausedPlatforms: { x: { reason: 'compte' } }, nextAt: 42 },
  });
  assert.deepEqual(d, { accounts: { facebook: { id: '100', name: 'Ali' } }, granted: ['bluesky', 'x'], paused: { x: 'compte' }, version: '1.3.0', browser: 'chrome', name: 'Chrome · Bureau', nextAt: 42 });
});

test('compte : plusieurs appareils, chacun ses liens', () => {
  const cfg = { ...fromSite, groups: [{ id: '1', name: 'A', enabled: true }, { id: '2', name: 'B', enabled: true, device: 'dev-second-1' }],
    targets: [{ platform: 'x', id: 'me', key: 'x:me', name: 'X', enabled: true, device: 'dev-second-1' }] };
  const main = applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), cfg, { deviceId: 'dev-main-0001', mainDevice: 'dev-main-0001' });
  assert.deepEqual(main.groups.map((g) => g.id), ['1']);
  assert.deepEqual(main.targets, []);
  const second = applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), cfg, { deviceId: 'dev-second-1', mainDevice: 'dev-main-0001' });
  assert.deepEqual(second.groups.map((g) => g.id), ['2']);
  assert.deepEqual(second.targets.map((t) => t.key), ['x:me']);
  const first = applyRemoteConfig(structuredClone(DEFAULT_SETTINGS), cfg, { deviceId: 'dev-main-0001', mainDevice: null });
  assert.deepEqual(first.groups.map((g) => g.id), ['1'], 'aucun appareil encore connu : celui-ci est le principal');
});

test('chargement forcé : les liens d\'un autre appareil sont repris après réinstallation', async () => {
  const { applyRemoteConfig, orphanedByDevice } = await import('../src/lib/remote.js');
  const config = { groups: [{ id: '1', name: 'g' }], targets: [{ key: 'pinterest:a', platform: 'pinterest', device: 'old' }] };
  const device = { deviceId: 'new', mainDevice: 'old' };
  assert.equal(orphanedByDevice(config, device), true);
  assert.equal(applyRemoteConfig({}, config, device).groups.length, 0);
  const next = applyRemoteConfig({}, config, { ...device, claimAll: true });
  assert.equal(next.groups.length, 1);
  assert.equal(next.targets.length, 1);
});
