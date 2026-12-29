// Test de bout en bout des autres réseaux : charge l'extension dans Chromium, remplace chaque
// réseau (et hadithshare.com) par un faux serveur HTTPS local (test/fake-platforms/) et passe
// par le vrai service d'arrière-plan : choix de la carte, texte raccourci, image, onglet,
// historique, pause d'un seul réseau. Ne touche jamais aux vrais sites.
// Les permissions d'hôte facultatives ne peuvent pas être accordées sans clic dans un navigateur
// de test : une copie de l'extension les déclare donc en permissions obligatoires.
// Usage : npm run e2e:platforms
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fakeDir = path.join(root, 'test/fake-platforms');
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));

// Copie de l'extension, permissions facultatives rendues obligatoires.
const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-ext-'));
for (const f of ['_locales', 'icons', 'src', 'LICENSE']) fs.cpSync(path.join(root, f), path.join(ext, f), { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
manifest.host_permissions = [...manifest.host_permissions, ...manifest.optional_host_permissions];
delete manifest.optional_host_permissions;
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest));

const HOSTS = {
  'x.com': 'x', 'bsky.app': 'bluesky', 'www.threads.com': 'threads', 'www.linkedin.com': 'linkedin', 'www.instagram.com': 'instagram',
  'www.pinterest.com': 'pinterest', 'web.whatsapp.com': 'whatsapp', 'web.telegram.org': 'telegram', 'business.facebook.com': 'fbpage',
};
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cert-'));
let tabRenders = 0; // rendus dans un onglet (dernier recours)
let frameRenders = 0; // rendus dans le cadre invisible de l'extension
let apiImages = 0;
const san = ['hadithshare.com', 'www.facebook.com', ...Object.keys(HOSTS)].map((h) => `DNS:${h}`).join(',');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=hadithshare.com', '-addext', `subjectAltName=${san}`,
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });

// Cartes : texte long (pour vérifier le raccourcissement sur X et Bluesky).
const longText = 'إنما الأعمال بالنيات، وإنما لكل امرئ ما نوى، فمن كانت هجرته إلى الله ورسوله فهجرته إلى الله ورسوله، ومن كانت هجرته لدنيا يصيبها أو امرأة ينكحها فهجرته إلى ما هاجر إليه. '.repeat(2);
const cards = [1, 2, 3].map((i) => ({
  id: i, slug: `carte-${i}`, intro: 'Le Prophète ﷺ a dit :', text: longText, translation: 'Les actes ne valent que par les intentions.',
  attribution: 'Bukhari 1', grade: 'Sahih', local: { intro: 'Le Prophète ﷺ a dit :', attribution: 'Bukhari 1', grade: 'Sahih' }, url: `https://hadithshare.com/fr/card/carte-${i}`, image_url: 'https://hadithshare.com/card.png', category_ids: [1],
}));
const posted = [];
const state = { loggedOut: new Set(), xAccount: '111' };
const server = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const url = new URL(req.url, `https://${host}`);
  if (url.pathname === '/__test/posted') {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => { posted.push({ host, ...JSON.parse(body) }); res.end('{}'); });
    return;
  }
  if (url.pathname === '/__fake/fake-lib.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(fakeDir, 'fake-lib.js'))); }
  if (host === 'hadithshare.com') {
    if (url.pathname.startsWith('/api/extension/cards')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ categories: [{ id: 1, title: 'Foi', count: 3 }, { id: 2, title: 'Prière', count: 0 }], cards })); }
    if (url.pathname === '/api/v1/hadiths/carte-serveur/image') { apiImages++; res.setHeader('Content-Type', 'image/png'); return res.end(png); }
    if (url.pathname.startsWith('/render/card/')) {
      const inFrame = req.headers['sec-fetch-dest'] === 'iframe';
      // L’aperçu de la page des options affiche aussi cette page dans un cadre : seules les cartes de ce test comptent.
      if (!inFrame) tabRenders++; else if (/carte-(cache|serveur|onglet|lot)/.test(url.pathname)) frameRenders++;
      if (inFrame && /carte-(serveur|onglet)/.test(url.pathname)) { res.statusCode = 500; return res.end('Erreur'); } // le rendu du navigateur échoue
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><meta charset="utf-8"><body style="margin:0"><div data-card-face class="hp-card" style="width:540px;height:540px;background:#f8f5f0">Hadith</div></body>');
    }
    if (url.pathname === '/card.png') { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
    if (url.pathname === '/fr/account/extension/settings') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end('<!doctype html><meta charset="utf-8"><body>Réglages</body>'); }
    res.statusCode = 404; return res.end();
  }
  // Réponses des réseaux à la création du post (lues par post-id-hook.js pour le lien direct).
  if (req.method === 'POST') {
    const api = {
      'bsky.app /xrpc/com.atproto.repo.createRecord': { uri: 'at://did:plc:abc123xyz/app.bsky.feed.post/3kabcdefg12', cid: 'x' },
      'www.instagram.com /api/v1/media/configure/': { media: { code: 'CabcDEF123' }, status: 'ok' },
      'business.facebook.com /api/graphql/': { data: { publish: { post_id: '998877665544' } } },
    }[`${host} ${url.pathname}`];
    if (api) { req.resume(); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(api)); }
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (host === 'www.facebook.com' && url.pathname === '/pages/') {
    // « Vos Pages » : deux Pages gérées, plus son propre profil et des liens de menu à ignorer.
    return res.end(`<!doctype html><meta charset="utf-8"><body><div role="main">
      <a href="https://www.facebook.com/profile.php?id=100012345">Moi</a>
      <a href="https://www.facebook.com/HadithShareFr">HadithShare FR</a>
      <a href="https://www.facebook.com/profile.php?id=61550001111">Hadith du jour</a>
      <a href="https://www.facebook.com/pages/creation/">Créer une Page</a>
      <a href="https://www.facebook.com/groups/feed/">Groupes</a></div></body>`);
  }
  if (host === 'www.facebook.com') return res.end(fs.readFileSync(path.join(root, 'test/fake-facebook.html')));
  // Pinterest : accueil (lien du profil) et tableaux du profil, pour l'import.
  if (host === 'www.pinterest.com' && url.pathname === '/') return res.end('<!doctype html><meta charset="utf-8"><header><div data-test-id="header-profile"><a href="/hadithshare/">Profil</a></div></header>');
  if (host === 'www.pinterest.com' && url.pathname === '/hadithshare/_saved/') {
    return res.end(`<!doctype html><meta charset="utf-8"><body><a href="/hadithshare/_created/">Créées</a>
      <div data-test-id="board-card"><a href="/hadithshare/hadiths-du-jour/"><h2>Hadiths du jour</h2></a></div>
      <div data-test-id="board-card"><a href="/hadithshare/sunna/"><h2>Sunna</h2></a></div>
      <a href="/autre/tableau/">Autre</a></body>`);
  }
  // X : compte connecté (cookie « twid » + lien « Profil » du menu), changeable par le test.
  if (host === 'x.com' && state.xAccount) {
    res.setHeader('Set-Cookie', `twid=u%3D${state.xAccount}; Secure; Path=/`);
    const handle = state.xAccount === '111' ? 'hadith_fr' : 'autre_compte';
    return res.end(fs.readFileSync(path.join(fakeDir, 'x.html'), 'utf8').replace('<div id="app"></div>', `<a data-testid="AppTabBar_Profile_Link" href="/${handle}">Profil</a><div id="app"></div>`));
  }
  const name = HOSTS[host];
  if (state.truncate && name === 'pinterest') {
    return res.end(fs.readFileSync(path.join(fakeDir, 'pinterest.html'), 'utf8')
      .replace('const { q } = fake;', 'const { q } = fake; q.set("remount", "1"); q.set("truncate", "1");'));
  }
  if (state.loggedOut.has(host)) {
    // Même page, en mode « déconnecté » (le script de la fausse page lit ?loggedout).
    return res.end(fs.readFileSync(path.join(fakeDir, `${name}.html`), 'utf8').replace('const { q } = fake;', 'const { q } = fake; q.set("loggedout", "1");'));
  }
  return res.end(fs.readFileSync(path.join(fakeDir, `${name}.html`)));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const rules = ['hadithshare.com', 'www.facebook.com', ...Object.keys(HOSTS)].map((h) => `MAP ${h}:443 127.0.0.1:${server.address().port}`).join(', ');
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-prof-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chromium',
  executablePath: process.env.CHROME_PATH || undefined,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--lang=fr', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
    `--host-resolver-rules=${rules}`, '--ignore-certificate-errors'],
});
await ctx.addCookies([{ name: 'c_user', value: '100012345', domain: '.facebook.com', path: '/', secure: true }]);
let [sw] = ctx.serviceWorkers();
sw ??= await ctx.waitForEvent('serviceworker');
// Pas de notifications sur le bureau pendant les tests.
await sw.evaluate(() => { chrome.notifications.create = () => {}; });
const extId = sw.url().split('/')[2];
const page = await ctx.newPage();
const optionsUrl = `chrome-extension://${extId}/src/ui/options.html`;
try {
  await page.goto(optionsUrl);
} catch (error) {
  // Au premier démarrage, onInstalled ouvre aussi la page des options.
  if (!error.message.includes('interrupted by another navigation')) throw error;
  await page.waitForURL(optionsUrl, { waitUntil: 'load' });
}
// Compte HadithShare lié (obligatoire pour publier), sans synchronisation des réglages pendant le test.
await page.evaluate(() => chrome.storage.local.set({ account: { token: 'T'.repeat(48), name: 'Test', linkedAt: Date.now(), syncedTs: Date.now() + 864e5 }, remote: { rev: 1, checkedAt: 9e15, deviceAt: 9e15 } }));
const send = (type, extra = {}) => page.evaluate(([t, e]) => chrome.runtime.sendMessage({ type: t, ...e }), [type, extra]);
const setSettings = (patch) => page.evaluate(async (p) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...p } });
}, patch);

let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${cond ? '' : info}`); if (!cond) failures++; };
const graphemes = (s) => [...new Intl.Segmenter().segment(s)].length;

const targets = [
  { platform: 'x', id: 'me', name: 'Mon compte', enabled: true },
  { platform: 'bluesky', id: 'me', name: 'Mon compte', enabled: true },
  { platform: 'whatsapp', id: 'Famille Hadith', name: 'Famille Hadith', enabled: true },
  { platform: 'telegram', id: '@hadith_fr', name: '@hadith_fr', enabled: true },
  { platform: 'pinterest', id: 'Hadiths du jour', name: 'Hadiths du jour', enabled: true },
  { platform: 'fbpage', id: 'HadithShareFr', pageId: '1122334455', name: 'HadithShare FR', enabled: true },
  { platform: 'fbprofile', id: 'me', name: 'Mon compte', enabled: true },
];
await setSettings({
  siteUrl: 'https://hadithshare.com', locale: 'fr', mode: 'image', groups: [], targets,
  template: '{intro}\n\n{texte}\n\n{traduction}\n\n📚 {source}\n{degre}\n{lien}', hashtags: '#hadith',
  safety: { dryRun: false, foreground: false, ownWindow: false, maxConsecutiveErrors: 3 },
});
const stored = (await send('status')).data.settings;
check('cibles enregistrées et nettoyées', stored.targets.length === 7 && stored.targets.every((t) => t.key), JSON.stringify(stored.targets));

async function post(key) {
  const n = posted.length;
  const r = await send('postNow', { groupId: key });
  return { r: r.data || r, p: posted.length > n ? posted[posted.length - 1] : null };
}

let { r, p } = await post('x:me');
check('X : publié avec image', r.ok && p?.host === 'x.com' && p.file?.type === 'image/png', JSON.stringify({ r, p }));
check('X : texte raccourci ≤ 280 (lien = 23), lien et hashtag gardés', p && graphemes(p.text.replace(/https?:\/\/\S+/g, '')) + 23 <= 280 && p.text.includes('https://hadithshare.com/fr/card/') && p.text.includes('#hadith') && p.text.includes('Sahih'), p?.text);
check('X : historique (réseau, nom, lien du post)', r.platform === 'x' && r.groupName === 'X · Mon compte' && r.postUrl === 'https://x.com/hadith/status/1234567890', JSON.stringify(r));

({ r, p } = await post('bluesky:me'));
check('Bluesky : lien direct du post', r.postUrl === 'https://bsky.app/profile/did:plc:abc123xyz/post/3kabcdefg12', String(r.postUrl));
check('Bluesky : publié, ≤ 300 graphèmes', r.ok && p?.host === 'bsky.app' && graphemes(p.text) <= 300 && !!p.file, JSON.stringify({ r, len: p && graphemes(p.text) }));

({ r, p } = await post('whatsapp:Famille Hadith'));
check('WhatsApp : image + légende dans « Famille Hadith »', r.ok && p?.chat === 'Famille Hadith' && !!p.file && p.text.includes('Bukhari 1'), JSON.stringify({ r, p }));

({ r, p } = await post('telegram:@hadith_fr'));
check('Telegram : lien t.me du message', r.postUrl === 'https://t.me/hadith_fr/4567', String(r.postUrl));
check('Telegram : photo + légende dans @hadith_fr', r.ok && p?.chat === '#@hadith_fr' && !!p.file, JSON.stringify({ r, p }));

({ r, p } = await post('pinterest:Hadiths du jour'));
check('Pinterest : épingle (tableau, titre, lien de la carte, texte sans lien)', r.ok && p?.board === 'Hadiths du jour' && /^https:\/\/hadithshare\.com\/fr\/card\/carte-\d$/.test(p.link) && p.title === 'Les actes ne valent que par les intentions.' && !p.text.includes('https://') && !!p.file, JSON.stringify({ r, p }));

({ r, p } = await post('fbpage:HadithShareFr'));
check('Page Facebook : lien direct du post', r.postUrl === 'https://www.facebook.com/1122334455/posts/998877665544/', String(r.postUrl));
check('Page Facebook : publiée via Business Suite pour la bonne Page', r.ok && p?.host === 'business.facebook.com' && p.asset === '1122334455' && !!p.file, JSON.stringify({ r, p }));

({ r, p } = await post('fbprofile:me'));
check('Profil Facebook : publié avec le compte attendu', r.ok && p?.host === 'www.facebook.com' && !!p.image, JSON.stringify({ r, p }));

const tabs = () => ctx.pages().filter((pg) => /x\.com|bsky|whatsapp|telegram|pinterest|business\.facebook/.test(pg.url()));
check('onglets fermés après publication', tabs().length === 0, tabs().map((t) => t.url()).join(' '));

// Après les succès : en cas d'échec, l'onglet reste volontairement ouvert une minute.
state.truncate = true;
for (let i = 1; i <= 3; i++) {
  ({ r, p } = await post('pinterest:Hadiths du jour'));
  const stats = (await send('status')).data.state;
  check('Pinterest : échec de saisie ' + i, !p && r.step === 'text' && !stats.pausedReason &&
    Boolean(stats.pausedPlatforms?.pinterest) === (i === 3), JSON.stringify({ r, errors: stats.platformErrors }));
}

// Bouton « Tester » : grisé et « en cours » tant que la publication dure, même quand la liste est
// redessinée entre-temps, puis de nouveau normal, que l'essai réussisse ou échoue.
async function clickTest(key) {
  await page.reload();
  await page.waitForFunction((k) => document.querySelector(`#targets .t-enable[data-k="${k}"]`), key);
  return page.evaluate((k) => new Promise((resolve) => {
    const btn = () => document.querySelector(`#targets .t-enable[data-k="${k}"]`)?.closest('tr').querySelector('.t-test');
    const label = btn().textContent;
    const seen = { label, redraws: 0, lost: 0, busyLabel: '' };
    const first = btn();
    let last = first;
    first.click();
    seen.busyLabel = first.textContent;
    seen.busyAtOnce = first.disabled && first.classList.contains('busy');
    const started = Date.now();
    const done = () => document.querySelector('#tMsg').textContent;
    const working = done();
    const timer = setInterval(() => {
      const b = btn();
      const over = done() !== working;
      if (b && b !== last) { last = b; if (!over) seen.redraws++; }
      if (b && !over && !b.disabled) seen.lost++;
      if ((over && b && !b.disabled) || Date.now() - started > 60000) {
        clearInterval(timer);
        resolve({ ...seen, message: done(), after: b?.textContent, enabled: b && !b.disabled && !b.classList.contains('busy') });
      }
    }, 20);
  }), key);
}
const testExpected = await page.evaluate(() => ({ busy: chrome.i18n.getMessage('runningNow'), normal: chrome.i18n.getMessage('testGroup') }));
const testOk = (b) => b.busyAtOnce && b.busyLabel === testExpected.busy && b.lost === 0 && b.enabled && b.after === testExpected.normal;
let b = await clickTest('pinterest:Hadiths du jour');
check('« Tester » raté : « en cours » puis bouton normal', testOk(b), JSON.stringify(b));
state.truncate = false;
await send('resumePlatform', { platform: 'pinterest' });
b = await clickTest('x:me');
check('« Tester » réussi : « en cours » malgré la liste redessinée, puis bouton normal', testOk(b) && b.redraws > 0, JSON.stringify(b));
const resumed = (await send('status')).data.state;
check('Pinterest : reprise sans erreurs précédentes', !resumed.pausedPlatforms?.pinterest && !resumed.platformErrors?.pinterest);

// Mode essai : rempli, rien envoyé, onglet laissé à l'utilisateur.
await setSettings({ safety: { dryRun: true, foreground: false, ownWindow: false, maxConsecutiveErrors: 3 } });
({ r, p } = await post('whatsapp:Famille Hadith'));
check('mode essai : rien envoyé sur WhatsApp', r.ok && r.dryRun && !p, JSON.stringify(r));
await setSettings({ safety: { dryRun: false, foreground: false, ownWindow: false, maxConsecutiveErrors: 3 } });

// WhatsApp déconnecté : seul WhatsApp est mis en pause, les autres réseaux continuent.
state.loggedOut.add('web.whatsapp.com');
await send('start');
({ r } = await post('whatsapp:Famille Hadith'));
let st = (await send('status')).data.state;
check('WhatsApp déconnecté → session', !r.ok && r.step === 'session', JSON.stringify(r));
check('seul WhatsApp en pause, pas de pause générale', !!st.pausedPlatforms?.whatsapp && !st.pausedReason, JSON.stringify(st.pausedPlatforms));
await setSettings({ targets: targets.filter((t) => ['whatsapp', 'telegram'].includes(t.platform)), schedule: { ...stored.schedule, perGroupPerDay: 3 } });
({ r, p } = await post(undefined));
check('planning : WhatsApp sauté, Telegram choisi', r.ok && r.platform === 'telegram', JSON.stringify(r));
await send('resumePlatform', { platform: 'whatsapp' });
st = (await send('status')).data.state;
check('« Reprendre » relance WhatsApp', !st.pausedPlatforms?.whatsapp, JSON.stringify(st.pausedPlatforms));

// Plafond par jour : Telegram (10) n'est pas atteint, X (3) oui après 3 publications.
await setSettings({ targets: targets.filter((t) => t.platform === 'x') });
await page.evaluate(async () => {
  const { state } = await chrome.storage.local.get('state');
  const now = Date.now();
  for (let i = 0; i < 3; i++) state.history.push({ ts: now - (i + 1) * 60000, groupId: `x:old${i}`, platform: 'x', ok: true });
  await chrome.storage.local.set({ state });
});
({ r } = await post(undefined));
check('plafond X atteint : rien choisi', !r.ok && /groupe|group/i.test(r.error || ''), JSON.stringify(r));

// Compte de chaque réseau : celui de la première publication est retenu, puis vérifié.
let accts = await send('platformAccounts');
check('X : compte retenu à la première publication', accts.data?.x?.id === '111' && accts.data.x.name === '@hadith_fr', JSON.stringify(accts));
check('Facebook : compte affiché pour le profil et les Pages', accts.data?.facebook?.id === '100012345', JSON.stringify(accts.data?.facebook));
let det = await send('detectPlatformAccount', { platform: 'x' });
check('détection du compte X (onglet en arrière-plan)', det.data?.account?.id === '111' && det.data.expected?.id === '111' && !det.data.changed, JSON.stringify(det));
state.xAccount = '222';
({ r, p } = await post('x:me'));
st = (await send('status')).data.state;
check('autre compte connecté sur X → rien publié', !r.ok && r.step === 'account' && !p && /autre_compte/.test(r.error) && /hadith_fr/.test(r.error), JSON.stringify(r));
check('autre compte : seul X en pause', !!st.pausedPlatforms?.x && !st.pausedReason, JSON.stringify(st.pausedPlatforms));
det = await send('detectPlatformAccount', { platform: 'x' });
check('détection sans « changer » : l\'ancien compte reste la référence', det.data?.expected?.id === '111' && det.data.account?.id === '222', JSON.stringify(det));
det = await send('detectPlatformAccount', { platform: 'x', replace: true });
st = (await send('status')).data.state;
check('« Changer de compte » : nouveau compte retenu, pause levée', det.data?.expected?.id === '222' && !st.pausedPlatforms?.x, JSON.stringify({ det, p: st.pausedPlatforms }));
({ r, p } = await post('x:me'));
check('X : publié avec le nouveau compte', r.ok && !!p, JSON.stringify(r));

// Pages Facebook : import de toutes les Pages gérées.
const imp = await send('importFbPages');
const ids = (imp.data?.pages || []).map((x) => x.id).sort();
check('import des Pages : les 2 Pages gérées, sans son profil ni les menus', JSON.stringify(ids) === JSON.stringify(['61550001111', 'HadithShareFr']), JSON.stringify(imp));

// Import des listes : tableaux Pinterest, groupes WhatsApp, groupes et chaînes Telegram.
const names = (r) => (r.data?.items || []).map((x) => x.name).sort().join(' | ');
let li = await send('importList', { platform: 'pinterest' });
check('import Pinterest : les tableaux du profil', names(li) === 'Hadiths du jour | Sunna' && li.data.enabled, JSON.stringify(li));
state.loggedOut.delete('web.whatsapp.com');
li = await send('importList', { platform: 'whatsapp' });
check('import WhatsApp : groupes seulement (filtre « Groupes »), cochés', !names(li).includes('Amis') && names(li).includes('Famille Hadith') && li.data.enabled, JSON.stringify(li));
li = await send('importList', { platform: 'telegram' });
check('import Telegram : groupes et chaînes, sans les discussions privées', JSON.stringify((li.data?.items || []).map((x) => x.id).sort()) === JSON.stringify(['-1001234567', '-4455667']), JSON.stringify(li));

// Texte personnalisé pour une cible : utilisé pour elle seule, le reste suit le modèle par défaut.
await setSettings({ targets: [
  { platform: 'x', id: 'me', name: 'Mon compte', enabled: true, custom: { text: { mode: 'text', template: 'PERSO {source}', hashtags: '#perso' } } },
  { platform: 'telegram', id: '@hadith_fr', name: '@hadith_fr', enabled: true },
] });
({ r, p } = await post('x:me'));
check('X personnalisé : texte propre à la cible, sans image', r.ok && p?.text.startsWith('PERSO Bukhari 1') && p.text.includes('#perso') && !p.file && r.mode === 'text', JSON.stringify({ r, p }));
({ r, p } = await post('telegram:@hadith_fr'));
check('Telegram non personnalisé : modèle et image par défaut', r.ok && !p?.text.startsWith('PERSO') && p.text.includes('#hadith') && !!p.file, JSON.stringify({ r, p }));

// Envoi au compte : la plateforme accompagne chaque publication.
const pending = await page.evaluate(async () => (await chrome.storage.local.get('state')).state.history.filter((h) => h.platform).length);
check('historique : réseau noté pour chaque publication', pending >= 9, String(pending));

// Onglet « Logs » : publications réussies et en échec, avec les étapes du script.
const logs = await page.evaluate(async () => (await chrome.storage.local.get('logs')).logs || []);
const okLog = logs.find((e) => e.cat === 'post' && e.platform === 'whatsapp' && e.level === 'info' && e.details?.includes('image'));
const koLog = logs.find((e) => e.level === 'error' && e.platform === 'whatsapp');
check('logs : publication réussie avec ses étapes', !!okLog, JSON.stringify(logs.slice(-5)));
check('logs : échec avec réseau, étape et erreur', !!koLog && /session/.test(koLog.msg), JSON.stringify(koLog));
check('logs : pause d\'un réseau notée', logs.some((e) => e.level === 'warn' && e.cat === 'schedule' && e.platform === 'whatsapp'));
await page.goto(`chrome-extension://${extId}/src/ui/options.html#logs`);
await page.waitForSelector('#logs tr td');
const shown = await page.evaluate(() => ({
  tab: document.body.dataset.tab, rows: document.querySelectorAll('#logs tr').length,
  settingsHidden: getComputedStyle(document.getElementById('targetsCard')).display === 'none',
}));
check('onglet Logs : affiché, réglages masqués', shown.tab === 'logs' && shown.rows > 5 && shown.settingsHidden, JSON.stringify(shown));
await page.selectOption('#logsFilter', 'errors');
await page.waitForTimeout(300);
const onlyErrors = await page.$$eval('#logs .pill', (els) => els.every((e) => e.classList.contains('err') || e.classList.contains('warn')));
check('onglet Logs : filtre « erreurs »', onlyErrors);
await page.click('#tabSettings');
check('retour aux réglages', await page.evaluate(() => getComputedStyle(document.getElementById('targetsCard')).display !== 'none'));
await page.reload(); // la page d'options a été ouverte avant que le test n'écrive les cibles
await page.waitForFunction(() => document.querySelector('#targets .t-acct'));
const acctCell = await page.evaluate(() => document.querySelector('#targets .t-acct').parentElement.innerText);
check('options : colonne « Compte » avec le nom du compte X', /autre_compte \(222\)/.test(acctCell), acctCell);
const ro = await page.evaluate(() => ({
  linked: document.body.dataset.remote, customBtn: getComputedStyle(document.querySelector('#targets .t-custom')).display,
  box: document.querySelector('#targets .t-enable').disabled, local: getComputedStyle(document.querySelector('section.local')).display,
}));
check('options : compte lié, réglages toujours modifiables ici', ro.linked === '1' && ro.customBtn !== 'none' && !ro.box && ro.local !== 'none', JSON.stringify(ro));

// Sans compte : réglages locaux, modifiables ici.
await page.evaluate(() => chrome.storage.local.remove(['account', 'remote']));
await page.reload();
await page.waitForFunction(() => !document.body.dataset.remote && document.querySelector('#targets .t-custom.on'));
// Planning par réseau : une ligne par réseau utilisé (sans planning propre), réglage enregistré.
const netsBefore = await page.evaluate(() => [...document.querySelectorAll('#nets tr')].map((tr) => tr.cells[0].textContent));
const tgIn = await page.$('#nets input[data-p="telegram"][data-k="perDay"]');
if (tgIn) { await tgIn.fill('7'); await tgIn.dispatchEvent('change'); await page.click('#saveSettings'); await page.waitForTimeout(400); }
const netSaved = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.schedule.networks);
const total = await page.evaluate(() => document.getElementById('netTotal').textContent);
check('options : planning par réseau (une ligne par réseau, réglage enregistré)', netsBefore.length >= 2 && netSaved?.telegram?.perDay === 7 && /\d/.test(total), JSON.stringify({ netsBefore, netSaved, total }));
await page.click('#targets .t-custom.on');
const sc = await page.evaluate(() => ({ scope: document.getElementById('scope').value, bodyScope: document.body.dataset.scope,
  custom: document.getElementById('customText').checked, tpl: document.getElementById('template').value, styleLocked: document.getElementById('styleFields').disabled,
  planLocked: document.getElementById('planFields').disabled, generalHidden: getComputedStyle(document.getElementById('nets').closest('.field')).display === 'none',
  summary: document.getElementById('scopeSummary').textContent }));
check('options : « Personnaliser » ouvre les réglages de la cible', sc.scope === 'x:me' && sc.bodyScope === 'x:me' && sc.custom && sc.tpl === 'PERSO {source}' && sc.styleLocked && sc.planLocked && sc.generalHidden && /Contenu/.test(sc.summary), JSON.stringify(sc));
await page.selectOption('#scope', 'telegram:@hadith_fr');
await page.check('#customStyle');
await page.selectOption('#st-bg', 'night');
await page.selectOption('#locale', 'de');
await page.click('#saveSettings');
await page.waitForTimeout(800);
const tg = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.targets.find((x) => x.key === 'telegram:@hadith_fr'));
const def = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.cardStyle);
check('options : carte personnalisée enregistrée pour la cible seule', tg?.custom?.style?.bg === 'night' && def.bg !== 'night' && !tg.custom.text, JSON.stringify({ tg, def }));
const defLocale = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.locale);
check('options : langue des cartes propre à la cible', tg?.custom?.locale === 'de' && defLocale !== 'de', JSON.stringify({ loc: tg?.custom?.locale, defLocale }));
// Catégories et planning propres à la même cible.
await page.check('#customCats');
await page.waitForFunction(() => !document.querySelector('#cats input')?.disabled);
await page.evaluate(() => { const boxes = [...document.querySelectorAll('#cats input')]; boxes.forEach((b, i) => { b.checked = i === 0; }); document.getElementById('cats').dispatchEvent(new Event('change', { bubbles: true })); });
await page.check('#customPlan');
await page.fill('#planPerDay', '3');
await page.dispatchEvent('#planPerDay', 'change');
await page.fill('#start', '06:00');
await page.dispatchEvent('#start', 'change');
await page.click('#saveSettings');
await page.waitForTimeout(800);
const own = await page.evaluate(async () => {
  const s = (await chrome.storage.local.get('settings')).settings;
  return { tg: s.targets.find((x) => x.key === 'telegram:@hadith_fr'), cats: s.categories, start: s.schedule.start,
    row: [...document.querySelectorAll('#targets tr')].map((r) => r.innerText).find((x) => x.includes('hadith_fr')) || '' };
});
check('options : catégories et planning propres à la cible', own.tg?.custom?.categories?.length === 1 && own.cats.length === 0
  && own.tg?.plan?.perDay === 3 && own.tg.plan.start === '06:00' && own.start !== '06:00' && /Carte · Catégories · Planning/.test(own.row), JSON.stringify(own));
await page.selectOption('#scope', '');
check('options : retour aux réglages par défaut', await page.evaluate(() => !document.getElementById('textFields').disabled && document.getElementById('template').value.includes('{texte}')));
await page.selectOption('#tPlatform', 'fbpage');
check('options : bouton « Importer mes Pages » pour les Pages', await page.isVisible('#tImportPages'));
await page.selectOption('#tPlatform', 'telegram');
check('options : bouton « Importer » pour Telegram', await page.isVisible('#tImportList') && /Telegram/.test(await page.textContent('#tImportList')));
await page.waitForTimeout(300);
const shownNets = () => page.evaluate(() => [...document.querySelectorAll('#groups tr, #targets tr')].filter((r) => !r.hidden && r.cells.length > 2).map((r) => r.cells[1].textContent));
const onlyTg = await shownNets();
await page.selectOption('#tPlatform', 'all');
await page.waitForTimeout(300);
const allNets = await shownNets();
check('options : filtre par réseau (Telegram seul, puis tous)', onlyTg.length > 0 && onlyTg.every((n) => n === 'Telegram') && allNets.length > onlyTg.length, JSON.stringify({ onlyTg, allNets }));

// « Réessayer » sur un échec de l'historique : même cible, même carte, tout de suite.
// Extension arrêtée et aucune publication en cours : seul le clic publie.
await send('pause');
await page.waitForFunction(async () => !(await chrome.storage.local.get('state')).state.running, null, { timeout: 90000 });
const failed = { ts: Date.now(), groupId: 'telegram:@hadith_fr', groupName: 'Telegram · @hadith_fr', platform: 'telegram',
  cardId: 2, cardSlug: 'carte-2', ok: false, step: 'publish', error: 'échec simulé' };
await page.evaluate(async (f) => {
  const { state } = await chrome.storage.local.get('state');
  await chrome.storage.local.set({ state: { ...state, history: [...state.history, f] } });
}, failed);
await page.waitForSelector('#history tr:first-child .retry');
const nBefore = await page.evaluate(async () => (await chrome.storage.local.get('state')).state.history.length);
const buttonsBefore = await page.evaluate(() => document.querySelectorAll('#history .retry').length);
await page.evaluate(() => document.querySelector('#history tr:first-child .retry').click());
await page.waitForTimeout(1000);
const during = await page.evaluate(() => document.querySelector('#history tr:first-child .retrying')?.textContent || '');
check('« Réessayer » devient « Publication en cours… »', /Publication en cours/.test(during), during);
// Sondage espacé : waitForFunction (à chaque image) ralentit trop l'extension dans ce banc.
const newEntry = () => page.evaluate(async (f) => (await chrome.storage.local.get('state')).state.history.find((h) => h.groupId === f.groupId && h.ts > f.ts) || null, failed);
for (let i = 0; i < 60 && !(await newEntry()) ; i++) await page.waitForTimeout(2000);
await page.waitForTimeout(1500); // remplacement de l'échec, juste après l'enregistrement du nouvel essai
await page.waitForTimeout(500);
const retried = (await newEntry()) || {};
const nAfter = await page.evaluate(async () => (await chrome.storage.local.get('state')).state.history.length);
const histMsg = await page.textContent('#histMsg');
const retryGone = await page.evaluate(async (ts) => ({
  marked: !(await chrome.storage.local.get('state')).state.history.some((h) => h.ts === ts),
  buttons: document.querySelectorAll('#history .retry').length,
}), failed.ts);
check('« Réessayer » : l\'échec est remplacé par le nouvel essai, bouton retiré', retryGone.marked && nAfter === nBefore && retryGone.buttons === buttonsBefore - 1, JSON.stringify({ ...retryGone, buttonsBefore, nBefore, nAfter }));
check('« Réessayer » : même cible et même carte, publiée', retried.ok && retried.groupId === failed.groupId && retried.cardId === failed.cardId && retried.manual && !!histMsg, JSON.stringify({ histMsg, retried }));

// Image de carte générée (sans arabe) : fabriquée une fois, puis reprise du cache.
await page.evaluate(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, locale: 'en', cardStyle: { ...(settings.cardStyle || {}), hide: ['arabic'] } } });
});
const isPng = (r) => r?.ok && r.data.startsWith('data:image/png;base64,');
const counts = () => ({ cadre: frameRenders, serveur: apiImages, onglet: tabRenders });
const spent = (c) => { const n = counts(); return Object.fromEntries(Object.keys(n).map((k) => [k, n[k] - c[k]])); };
let c0 = counts();
const r1 = await send('renderTest', { slug: 'carte-cache' });
const r2 = await send('renderTest', { slug: 'carte-cache' });
let c = spent(c0);
check('image fabriquée par le navigateur sans onglet ni serveur, une seule fois', isPng(r1) && r1.data === r2.data && c.cadre === 1 && !c.serveur && !c.onglet, JSON.stringify({ ...c, err: r1?.error }));

// Le navigateur échoue : l'image vient du serveur, sans ouvrir d'onglet.
c0 = counts();
const r3 = await send('renderTest', { slug: 'carte-serveur' });
c = spent(c0);
check('rendu du navigateur en échec : image du serveur', isPng(r3) && r3.data === `data:image/png;base64,${png.toString('base64')}` && c.serveur === 1 && !c.onglet, JSON.stringify({ ...c, err: r3?.error }));

// Le serveur ne répond pas non plus : dernier recours, un onglet.
c0 = counts();
const r4 = await send('renderTest', { slug: 'carte-onglet' });
c = spent(c0);
check('navigateur et serveur en échec : rendu dans un onglet', isPng(r4) && c.onglet === 1, JSON.stringify({ ...c, err: r4?.error }));

// Plusieurs cartes en même temps, puis plus rien en mémoire.
const many = await Promise.all([1, 2, 3, 4].map((i) => send('renderTest', { slug: `carte-lot-${i}` })));
const open = await sw.evaluate(() => chrome.offscreen.hasDocument());
check('plusieurs rendus à la fois, document hors écran refermé', many.every(isPng) && !open, JSON.stringify({ ok: many.map((m) => m?.ok), open }));

// Extension rechargée (mise à jour) pendant qu'une page hadithshare.com est ouverte : pas
// d'« Extension context invalidated » ; le site reçoit une réponse claire. À la fin : l'extension n'est plus utilisable.
{
  const site = await ctx.newPage();
  const errors = [];
  site.on('pageerror', (e) => errors.push(e.message));
  site.on('console', (m) => { if (/context invalidated/i.test(m.text())) errors.push(m.text()); });
  await site.goto('https://hadithshare.com/fr/account/extension/settings');
  await site.waitForFunction(() => document.documentElement.hasAttribute('data-hadithshare-ext-gen'));
  const ask = () => site.evaluate(() => new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const answers = [];
    window.addEventListener('message', (e) => { if (e.data?.source === 'hadithshare-ext' && e.data.id === id) answers.push(e.data); });
    window.postMessage({ source: 'hadithshare-site', type: 'control', action: 'status', id }, location.origin);
    setTimeout(() => resolve(answers), 3000);
  }));
  const before = await ask();
  const gen0 = await site.evaluate(() => document.documentElement.getAttribute('data-hadithshare-ext-gen'));
  const swUrl = sw.url();
  await sw.evaluate(() => chrome.runtime.reload()).catch(() => {});
  for (let i = 0; i < 30; i++) {
    const w = ctx.serviceWorkers().find((x) => x.url() === swUrl && x !== sw);
    if (w) break;
    await site.waitForTimeout(500);
  }
  await site.waitForFunction((g) => document.documentElement.getAttribute('data-hadithshare-ext-gen') !== g, gen0, { timeout: 15000 }).catch(() => {});
  const after = await ask();
  check('site : réponse du pont avant mise à jour', before.length === 1 && before[0].ok, JSON.stringify(before));
  // Le banc (Playwright) ne relance pas une extension après chrome.runtime.reload() : on vérifie
  // ici l'ancien pont (pas d'erreur, réponse claire) ; dans Chrome, onInstalled en remet un neuf.
  check('site : extension rechargée → une réponse claire, sans « context invalidated »', after.length === 1 && (after[0].ok || (after[0].reload && /recharg/i.test(after[0].error))) && !errors.length, JSON.stringify({ after, errors }));
  await site.close();
}

await ctx.close();
server.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
