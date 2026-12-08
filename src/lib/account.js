// Compte HadithShare (facultatif) : jeton de l'extension et envoi des publications.
// Le jeton est remis par le site (page « Mon compte », via site-bridge.js) ; aucun mot
// de passe ne passe par l'extension. Les publications partent avec un identifiant stable
// (horodatage + groupe) : un renvoi ne crée pas de doublon côté site.

const KEY = 'account';

/** { token, name, linkedAt, syncedTs, lastSyncAt, lastError, stats, accountUrl } ou null. */
export async function getAccount() {
  return (await chrome.storage.local.get(KEY))[KEY] || null;
}

export async function saveAccount(account) {
  if (account) await chrome.storage.local.set({ [KEY]: account });
  else await chrome.storage.local.remove(KEY);
}

/** Publications réelles (pas les essais) pas encore envoyées au compte. */
export function pendingPosts(history, syncedTs = 0) {
  return history.filter((h) => !h.dryRun && h.ts > syncedTs && h.groupId);
}

/** Entrée d'historique → publication pour l'API du site. */
export function toApiPost(h, locale) {
  return {
    ts: h.ts,
    cardSlug: h.cardSlug || null,
    groupId: String(h.groupId),
    groupName: h.groupName ? String(h.groupName).slice(0, 200) : null,
    ok: !!h.ok,
    manual: !!h.manual,
    postUrl: h.postUrl || null,
    error: h.ok ? null : (h.error ? String(h.error).slice(0, 300) : null),
    locale: locale || null,
  };
}
