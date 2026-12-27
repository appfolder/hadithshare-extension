import test from 'node:test';
import assert from 'node:assert/strict';
import { send } from '../src/ui/common.js';

const noReceiver = 'Could not establish connection. Receiving end does not exist.';

function mock(t, sendMessage) {
  const previous = globalThis.chrome;
  t.after(() => { globalThis.chrome = previous; });
  globalThis.chrome = { runtime: { sendMessage }, i18n: { getMessage: key => key } };
}

test('Import Firefox : réessaie si le premier message ne trouve aucun destinataire', async t => {
  const calls = [];
  mock(t, async message => {
    calls.push(message);
    if (calls.length === 1) throw new Error(noReceiver);
    return { ok: true, data: { groups: [{ id: '111' }] } };
  });
  assert.deepEqual(await send('importGroups'), { groups: [{ id: '111' }] });
  assert.deepEqual(calls, [{ type: 'importGroups' }, { type: 'importGroups' }]);
});

test('Import : aucune boucle si l’extension ne répond plus', async t => {
  let count = 0;
  mock(t, async () => { count++; throw new Error(noReceiver); });
  await assert.rejects(send('importGroups'), /noResponse.*errExtReloaded/);
  assert.equal(count, 4);
});

test('Ne répète ni une publication ni un import reçu ou interrompu', async t => {
  let count = 0;
  mock(t, async ({ type }) => {
    count++;
    if (type === 'postNow') throw new Error(noReceiver);
    if (type === 'importList') throw new Error('Message port closed');
    return { ok: false, error: noReceiver };
  });
  await assert.rejects(send('postNow'), /Receiving end/);
  await assert.rejects(send('importList'), /port closed/);
  await assert.rejects(send('importGroups'), /Receiving end/);
  assert.equal(count, 3);
});
