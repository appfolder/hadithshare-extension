import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasDataSharingConsent,
  mergeAccountProfile,
  pendingPosts,
  prepareLinkedAccount,
  toApiPost,
} from '../src/lib/account.js';

const history = [
  { ts: 1000, groupId: '1', groupName: 'A', ok: true, cardSlug: 'c1', postUrl: 'https://www.facebook.com/groups/1/posts/2' },
  { ts: 2000, groupId: '2', groupName: 'B', ok: true, dryRun: true },
  { ts: 3000, groupId: '3', groupName: 'C', ok: false, error: 'Groupe fermé', manual: true },
  { ts: 4000, ok: false, error: 'Aucun groupe' }, // sans groupe : rien à envoyer
];

const VALID_TOKEN_A = 'A'.repeat(48);
const VALID_TOKEN_B = 'B'.repeat(48);

test('seules les vraies publications après le curseur sont en attente', () => {
  assert.deepEqual(pendingPosts(history).map((h) => h.ts), [1000, 3000]);
  assert.deepEqual(pendingPosts(history, 1000).map((h) => h.ts), [3000]);
  assert.equal(pendingPosts(history, 3000).length, 0);
});

test('format envoyé au site (et filtrage de postUrl)', () => {
  assert.deepEqual(toApiPost(history[0], 'fr'), {
    ts: 1000, cardSlug: 'c1', groupId: '1', groupName: 'A', ok: true, manual: false,
    postUrl: 'https://www.facebook.com/groups/1/posts/2', error: null, locale: 'fr', platform: 'fbgroup',
  });
  assert.equal(toApiPost({ ...history[2], extensionVersion: '1.3.11' }, 'ar').extensionVersion, '1.3.11');
  const failed = toApiPost(history[2], 'ar');
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'Groupe fermé');
  assert.equal(failed.manual, true);
  assert.equal(failed.cardSlug, null);

  const badUrl = toApiPost({ ...history[0], postUrl: 'javascript:alert(1)' }, 'fr');
  assert.equal(badUrl.postUrl, null);
});

test('linkAccount (prepareLinkedAccount) bloque l’usurpation de compte et n’exfiltre pas l’ancien historique', () => {
  // Jeton invalide refusé
  assert.throws(() => prepareLinkedAccount({ token: 'court', name: 'Test', now: 5000 }), { code: 'INVALID_TOKEN' });

  // Nouveau compte : syncedTs initialisé à now (jamais 0) → les anciens posts ne partent pas
  const linked = prepareLinkedAccount({ token: VALID_TOKEN_A, name: 'Utilisateur', previous: null, now: 5000 });
  assert.equal(linked.token, VALID_TOKEN_A);
  assert.equal(linked.syncedTs, 5000);
  assert.equal(linked.linkedAt, 5000);
  assert.equal(pendingPosts(history, linked.syncedTs).length, 0);

  // Compte déjà lié avec un jeton différent : refus d'écrasement silencieux
  assert.throws(
    () => prepareLinkedAccount({ token: VALID_TOKEN_B, name: 'Attaquant', previous: linked, now: 6000 }),
    { code: 'ALREADY_LINKED' },
  );

  // Même jeton : conserve le curseur existant sans jamais le remettre à 0
  const relinked = prepareLinkedAccount({ token: VALID_TOKEN_A, name: 'Utilisateur 2', previous: { ...linked, syncedTs: 7000 }, now: 8000 });
  assert.equal(relinked.syncedTs, 7000);
  assert.equal(relinked.name, 'Utilisateur 2');
});

test('mergeAccountProfile applique une liste blanche et ne peut pas écraser token ni syncedTs', () => {
  const account = { token: VALID_TOKEN_A, syncedTs: 9000, linkedAt: 5000, name: 'Old' };
  mergeAccountProfile(account, {
    name: 'Utilisateur',
    email: 'user@example.com',
    accountUrl: 'https://hadithshare.com/fr/account',
    stats: { posts: 12, failed: 1, downloads: 3, shares: 4 },
    token: VALID_TOKEN_B,
    syncedTs: 0,
    linkedAt: 0,
    evilField: 'nope',
  });
  assert.equal(account.token, VALID_TOKEN_A);
  assert.equal(account.syncedTs, 9000);
  assert.equal(account.linkedAt, 5000);
  assert.equal(account.name, 'Utilisateur');
  assert.equal(account.email, 'user@example.com');
  assert.equal(account.accountUrl, 'https://hadithshare.com/fr/account');
  assert.deepEqual(account.stats, { posts: 12, failed: 1, downloads: 3, shares: 4 });
  assert.equal('evilField' in account, false);

  // accountUrl hors hadithshare.com ou non https est ignoré
  mergeAccountProfile(account, { accountUrl: 'javascript:alert(1)' });
  assert.equal(account.accountUrl, 'https://hadithshare.com/fr/account');
  mergeAccountProfile(account, { accountUrl: 'https://evil.com/phish' });
  assert.equal(account.accountUrl, 'https://hadithshare.com/fr/account');
});

test('hasDataSharingConsent vérifie le consentement Firefox data_collection', async () => {
  const origBrowser = globalThis.browser;
  try {
    globalThis.browser = { permissions: { contains: async () => false } };
    assert.equal(await hasDataSharingConsent(true), false);
    assert.equal(await hasDataSharingConsent(false), true);

    globalThis.browser = { permissions: { contains: async () => true } };
    assert.equal(await hasDataSharingConsent(true), true);

    // Ancien Firefox sans data_collection : ne bloque pas
    globalThis.browser = { permissions: { contains: async () => { throw new TypeError('unknown'); } } };
    assert.equal(await hasDataSharingConsent(true), true);
  } finally {
    globalThis.browser = origBrowser;
  }
});
