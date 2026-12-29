import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePending } from '../src/lib/pending.js';

const pin = (id, x = {}) => ({ key: `pinterest:${id}`, id, ...x });
const base = { locale: 'fr', hashtags: '#a', enabled: false, groups: [{ id: '1' }, { id: '2' }], targets: [pin('a'), pin('b')] };
const edit = (f) => { const m = structuredClone(base); f(m); return m; };

test('sans changement ailleurs : la page telle quelle', () => {
  const mine = edit((m) => { m.groups.shift(); m.hashtags = '#b'; m.targets.push(pin('c')); });
  assert.deepEqual(mergePending(base, mine, base), mine);
});
test('changement ailleurs : gardé, avec les modifications en attente', () => {
  const mine = edit((m) => { m.groups.shift(); m.targets[0].custom = { categories: [1] }; });
  const stored = edit((m) => { m.locale = 'ar'; m.enabled = true; m.targets.push(pin('z')); });
  assert.deepEqual(mergePending(base, mine, stored), { ...stored, groups: [{ id: '2' }], targets: [pin('a', { custom: { categories: [1] } }), pin('b'), pin('z')] });
});
test('ligne retirée ailleurs : ne revient pas', () => {
  const stored = edit((m) => { m.targets = []; });
  assert.deepEqual(mergePending(base, edit((m) => { m.hashtags = '#x'; }), stored).targets, []);
});
