import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkForUpdate, compareVersions, getUpdate } from '../src/lib/update.js';

function withMocks({ version = '1.2.3', storage = {}, requestUpdateCheck, lastError = null, fetchImpl }, fn) {
  const store = { ...storage };
  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: {
      getManifest: () => ({ version }),
      getURL: () => 'chrome-extension://test/',
      lastError,
      ...(requestUpdateCheck ? { requestUpdateCheck } : {}),
    },
    storage: {
      local: {
        get: async (k) => ({ [k]: store[k] }),
        set: async (obj) => { Object.assign(store, obj); },
      },
    },
  };
  if (fetchImpl) globalThis.fetch = fetchImpl;
  return Promise.resolve().then(() => fn(store)).finally(() => {
    globalThis.chrome = prevChrome;
    globalThis.fetch = prevFetch;
  });
}

test('compareVersions compare les versions numéro par numéro et gère les suffixes semver', () => {
  assert.equal(compareVersions('1.2.2', '1.2.1'), 1);
  assert.equal(compareVersions('1.2.10', '1.2.9'), 1);
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.1.9', '1.2.0'), -1);

  // Suffixes semver (pré-versions et métadonnées de build)
  assert.equal(compareVersions('1.2.4-beta1', '1.2.3'), 1);
  assert.equal(compareVersions('1.2.4', '1.2.4-beta1'), 1);
  assert.equal(compareVersions('1.2.4-beta1', '1.2.4'), -1);
  assert.equal(compareVersions('1.2.4-beta2', '1.2.4-beta1'), 1);
  assert.equal(compareVersions('1.2.4-beta10', '1.2.4-beta2'), 1);
  assert.equal(compareVersions('1.2.4-rc1', '1.2.4-beta9'), 1);
  assert.equal(compareVersions('1.2.4-beta1', '1.2.4-beta1'), 0);
  assert.equal(compareVersions('1.2.4+build12', '1.2.4'), 0);
});

test('checkForUpdate (Chrome) ne perd pas une mise à jour sur throttled, lastError ou absence de requestUpdateCheck', async () => {
  const existing = { update: { version: '1.2.5', ready: true, checkedTs: 0 } };

  // throttled : conserve 1.2.5 et ready: true
  await withMocks({
    storage: existing,
    requestUpdateCheck: (cb) => cb('throttled', {}),
  }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: false });
    assert.equal(u?.version, '1.2.5');
    assert.equal(u?.ready, true);
  });

  // chrome.runtime.lastError : conserve 1.2.5
  await withMocks({
    storage: existing,
    lastError: { message: 'boom' },
    requestUpdateCheck: (cb) => cb('no_update', {}),
  }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: false });
    assert.equal(u?.version, '1.2.5');
    assert.equal(u?.ready, true);
  });

  // requestUpdateCheck absent : ne plante pas et conserve l'état
  await withMocks({ storage: existing }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: false });
    assert.equal(u?.version, '1.2.5');
  });

  // update_available : enregistre la nouvelle version
  await withMocks({
    storage: {},
    requestUpdateCheck: (cb) => cb('update_available', { version: '1.3.0' }),
  }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: false });
    assert.equal(u?.version, '1.3.0');
    assert.equal((await getUpdate())?.version, '1.3.0');
  });
});

test('checkForUpdate (Firefox) ne perd pas une mise à jour sur erreur HTTP (!res.ok)', async () => {
  const existing = { update: { version: '1.2.6', ready: false, checkedTs: 0 } };

  // Erreur HTTP 503 : conserve 1.2.6
  await withMocks({
    storage: existing,
    fetchImpl: async () => ({ ok: false, status: 503 }),
  }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: true });
    assert.equal(u?.version, '1.2.6');
  });

  // Réponse 200 OK avec version plus récente : met à jour
  await withMocks({
    storage: {},
    fetchImpl: async () => ({ ok: true, json: async () => ({ current_version: { version: '1.2.7' } }) }),
  }, async () => {
    const u = await checkForUpdate({ force: true, isFirefox: true });
    assert.equal(u?.version, '1.2.7');
  });
});
