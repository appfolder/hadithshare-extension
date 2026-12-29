// Modifications de la page Réglages pas encore enregistrées : quand les réglages enregistrés
// changent entre-temps (site, autre profil), on garde les deux côtés au lieu d'en écraser un.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const LISTS = { groups: (g) => g.id, targets: (x) => x.key };

/** Listes : ce qui est enregistré, plus les ajouts, retraits et modifications en attente. */
function mergeList(base = [], mine = [], stored = [], key) {
  const was = new Map(base.map((x) => [key(x), x]));
  const now = new Map(mine.map((x) => [key(x), x]));
  const out = [];
  for (const x of stored) {
    const k = key(x);
    if (was.has(k) && !now.has(k)) continue; // retiré sur cette page
    out.push(now.has(k) && !same(now.get(k), was.get(k)) ? now.get(k) : x);
  }
  const have = new Set(stored.map(key));
  // Ajouté sur cette page. Une ligne connue et retirée ailleurs reste retirée.
  for (const x of mine) if (!have.has(key(x)) && !was.has(key(x))) out.push(x);
  return out;
}

/** base : réglages au début des modifications ; mine : la page ; stored : enregistrés maintenant. */
export function mergePending(base, mine, stored) {
  const out = { ...stored };
  for (const k of Object.keys(mine)) {
    if (LISTS[k]) out[k] = mergeList(base[k], mine[k], stored[k], LISTS[k]);
    else if (!same(mine[k], base[k])) out[k] = mine[k];
  }
  return structuredClone(out);
}
