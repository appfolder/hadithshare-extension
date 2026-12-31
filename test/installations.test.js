import test from 'node:test';
import assert from 'node:assert/strict';
import { recordPlatformResult } from '../src/lib/scheduler.js';
import { getDeviceId } from '../src/lib/remote.js';

test('Les erreurs Pinterest restent isolées des autres réseaux', () => {
  const state = {};
  const failure = { platform: 'pinterest', ok: false, step: 'text' };
  assert.equal(recordPlatformResult(state, failure, 3), 0);
  assert.equal(recordPlatformResult(state, { platform: 'x', ok: true }, 3), 0);
  assert.equal(recordPlatformResult(state, failure, 3), 0);
  assert.equal(recordPlatformResult(state, failure, 3), 3);
  assert.equal(recordPlatformResult(state, { ...failure, ok: true }, 3), 0);
  assert.equal(recordPlatformResult(state, failure, 3), 0);
  assert.equal(recordPlatformResult(state, { ...failure, step: 'permission' }, 3), 1);
});

test('Pinterest se met en pause après plusieurs échecs de suite, pour ne pas remplir les brouillons', () => {
  const state = {};
  const fail = (platform, step) => recordPlatformResult(state, { platform, ok: false, step }, 3);
  assert.equal(fail('pinterest', 'publish'), 0);
  assert.equal(fail('pinterest', 'board'), 0);
  assert.equal(fail('pinterest', 'image'), 3);
  assert.equal(fail('pinterest', 'drafts'), 1);
  for (let i = 0; i < 4; i++) assert.equal(fail('whatsapp', 'chat'), 0);
});

test('Les appels simultanés et les mises à jour réutilisent le même identifiant', async (t) => {
  let store = {}, writes = 0;
  const original = globalThis.chrome;
  t.after(() => { globalThis.chrome = original; });
  globalThis.chrome = { storage: { local: {
    get: async () => ({ ...store }),
    set: async (value) => { writes++; store = value; },
  } } };
  const ids = await Promise.all([getDeviceId(), getDeviceId(), getDeviceId()]);
  assert.equal(new Set(ids).size, 1);
  assert.equal(await getDeviceId(), ids[0]);
  assert.equal(writes, 1);
});
