import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingPosts, toApiPost } from '../src/lib/account.js';

const history = [
  { ts: 1000, groupId: '1', groupName: 'A', ok: true, cardSlug: 'c1', postUrl: 'https://www.facebook.com/groups/1/posts/2' },
  { ts: 2000, groupId: '2', groupName: 'B', ok: true, dryRun: true },
  { ts: 3000, groupId: '3', groupName: 'C', ok: false, error: 'Groupe fermé', manual: true },
  { ts: 4000, ok: false, error: 'Aucun groupe' }, // sans groupe : rien à envoyer
];

test('seules les vraies publications après le curseur sont en attente', () => {
  assert.deepEqual(pendingPosts(history).map((h) => h.ts), [1000, 3000]);
  assert.deepEqual(pendingPosts(history, 1000).map((h) => h.ts), [3000]);
  assert.equal(pendingPosts(history, 3000).length, 0);
});

test('format envoyé au site', () => {
  assert.deepEqual(toApiPost(history[0], 'fr'), {
    ts: 1000, cardSlug: 'c1', groupId: '1', groupName: 'A', ok: true, manual: false,
    postUrl: 'https://www.facebook.com/groups/1/posts/2', error: null, locale: 'fr',
  });
  const failed = toApiPost(history[2], 'ar');
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'Groupe fermé');
  assert.equal(failed.manual, true);
  assert.equal(failed.cardSlug, null);
});
