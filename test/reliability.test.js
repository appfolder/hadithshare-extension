import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingPosts, toApiPost } from '../src/lib/account.js';
import { sanitizeTarget } from '../src/lib/platforms.js';
import { migrateTargetKeys } from '../src/lib/settings.js';
import { postsToday } from '../src/lib/scheduler.js';

// Service worker réel, API navigateur et serveur simulés.
async function setup(t, request) {
  const storage = {
    account: { token: 'test', linkedAt: 1 }, remote: { rev: 1 },
    settings: { enabled: true }, deviceId: 'test-device',
  };
  const event = { addListener() {} };
  let listener;
  const previous = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.chrome = {
    storage: { local: {
      get: async (k) => ({ [k]: structuredClone(storage[k]) }),
      set: async (row) => Object.assign(storage, structuredClone(row)),
      remove: async (k) => delete storage[k],
    } },
    permissions: { contains: async () => false },
    runtime: {
      id: 'test', getPlatformInfo: async () => ({ os: 'linux' }), getManifest: () => ({ version: '1.3.9' }),
      getURL: () => 'chrome-extension://test/', onUpdateAvailable: event, onInstalled: event,
      onStartup: event, onMessage: { addListener(fn) { listener = fn; } },
    },
    alarms: { onAlarm: event }, tabs: { onRemoved: event },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
  };
  globalThis.fetch = request;
  await import('../src/background.js?' + encodeURIComponent(t.name));
  const send = (type, args = {}, sender = {}) => new Promise((resolve) => listener({ type, ...args }, sender, resolve));
  return { storage, send };
}

test('409 : une sauvegarde ne réactive pas une pause distante', async (t) => {
  let writes = 0;
  const { storage, send } = await setup(t, async () => {
    writes++;
    return Response.json({ revision: 2, config: { enabled: false } }, { status: 409 });
  });
  const result = await send('pushConfig', { now: true });
  assert.equal(result.error, 'configConflict');
  assert.equal(writes, 1);
  assert.equal(storage.settings.enabled, false);
  assert.equal(storage.remote.rev, 2);
});

test('Les appels regroupés reçoivent tous la réponse', { timeout: 3000 }, async (t) => {
  let writes = 0;
  const { send } = await setup(t, async () => {
    writes++;
    return Response.json({ revision: 2 });
  });
  const results = await Promise.all([send('pushConfig'), send('pushConfig', { now: true })]);
  assert.deepEqual(results.map((r) => r.data), [true, true]);
  assert.equal(writes, 1);
});

test('Une déconnexion en cours de synchronisation reste effective', async (t) => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const { send, storage } = await setup(t, async (url) => {
    if (url.endsWith('/logout')) return Response.json({});
    started.resolve();
    return response.promise;
  });
  const sync = send('accountSync');
  await started.promise;
  await send('accountLogout');
  response.resolve(Response.json({ name: 'ancien' }));
  await sync;
  assert.equal(storage.account, undefined);
  assert.equal(storage.remote, undefined);
});

test('Une erreur HTTP du profil est visible', async (t) => {
  const { send, storage } = await setup(t, async () => new Response('', { status: 503 }));
  const r = await send('accountSync');
  assert.match(r.data.lastError, /503/);
  assert.equal(storage.account.lastSyncAt, undefined);
});

test('Lien X conservé, hôte trompeur rejeté', () => {
  const postUrl = 'https://x.com/example/status/12345';
  assert.equal(toApiPost({ postUrl }, 'fr').postUrl, postUrl);
  assert.equal(toApiPost({ postUrl: 'https://x.com.example.org/' }, 'fr').postUrl, null);
});

test('Un clic incertain consomme le quota sans être annoncé comme publié', () => {
  const post = { ts: Date.now(), groupId: 'x:me', ok: true, unconfirmed: true };
  assert.equal(postsToday([post], post.ts), 1);
  assert.equal(pendingPosts([post]).length, 0);
  assert.equal(toApiPost(post, 'fr').ok, false);
});

test('Clés longues distinctes, identiques au site et migration idempotente', () => {
  const target = (id) => sanitizeTarget({ platform: 'whatsapp', id });
  const a = target('É'.repeat(70));
  assert.equal(a.key, 'whatsapp:<7130ce6d8aa8b9c7>');
  assert.notEqual(a.key, target(a.id + ' Lyon').key);
  const old = ('whatsapp:' + a.id).slice(0, 64);
  const state = { history: [{ groupId: old }], planNext: { [old]: 12 }, cardRounds: { [old]: [42] } };
  assert.ok(migrateTargetKeys(state, [a]));
  assert.equal(state.history[0].groupId, a.key);
  assert.equal(state.planNext[a.key], 12);
  assert.deepEqual(state.cardRounds[a.key], [42]);
  assert.equal(migrateTargetKeys(state, [a]), false);
});

for (const failure of [false, true]) {
  test('Connexion après import de 99 groupes, première lecture ' + (failure ? 'en erreur' : 'réussie'), async (t) => {
    let reports = 0, reads = 0, writes = 0;
    const server = { revision: 85, config: { enabled: false, groups: [], targets: [] } };
    const { storage, send } = await setup(t, async (url, opts) => {
      if (url.endsWith('/me')) return Response.json({});
      if (url.endsWith('/report')) reports++;
      else if (opts.method === 'PUT') {
        assert.equal(JSON.parse(opts.body).config.groups.length, 99);
        if (++writes === 1) return Response.json(server, { status: 409 });
        return Response.json({ revision: 86 });
      } else if (++reads === 1 && failure) return new Response('', { status: 503 });
      return Response.json(server);
    });
    delete storage.account;
    delete storage.remote;
    const groups = Array.from({ length: 99 }, (_, i) => ({ id: String(1000 + i), name: 'Groupe ' + i }));
    storage.settings = { enabled: false, groups };
    const r = await send('linkAccount', { token: 'a'.repeat(60) },
      { id: 'test', frameId: 0, tab: { id: 2 }, url: 'https://hadithshare.com/fr/account' });
    assert.equal(r.ok, true);
    assert.equal(reports, 1);
    assert.equal(storage.remote.pendingChoice, true);
    assert.deepEqual(storage.settings.groups, groups);
    await send('resolveLinkChoice', { choice: 'local' });
    assert.equal(storage.remote.pendingChoice, true);
    assert.deepEqual(storage.settings.groups, groups);
    await send('resolveLinkChoice', { choice: 'local' });
    assert.equal(storage.remote.rev, 86);
    assert.equal(storage.remote.pendingChoice, false);
    assert.deepEqual(storage.settings.groups, groups);
  });
}

for (const legacy of [false, true]) {
  test('Profil supprimé en attente de choix, jeton ' + (legacy ? 'partagé' : 'révoqué'), async (t) => {
    const { storage, send } = await setup(t, async (url) => {
      if (!legacy) return new Response('', { status: 401 });
      if (url.endsWith('/me')) return Response.json({});
      return Response.json({ retired: true, config: { enabled: false, groups: [] } });
    });
    storage.settings.groups = [{ id: '123', name: 'Test' }];
    storage.remote.pendingChoice = true;
    await send('accountSync');
    assert.equal(storage.settings.enabled, false);
    assert.equal(storage.state.nextAt, null);
    assert.equal(storage.settings.groups.length, 1);
    assert.equal(storage.account, undefined);
    assert.equal(storage.remote, undefined);
  });
}
