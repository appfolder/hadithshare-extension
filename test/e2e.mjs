// Test de bout en bout : charge l'extension dans Chromium, remplace facebook.com par une
// fausse page de groupe (test/fake-facebook.html) et vérifie la publication.
// Usage : npm run e2e   (le site doit répondre sur http://hadithpost.local)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { execFileSync } from 'node:child_process';

// Playwright : module local, sinon celui du cache npx (PLAYWRIGHT_DIR).
const require = createRequire(import.meta.url);
const { chromium } = (() => { try { return require('playwright'); } catch { return require(path.join(process.env.PLAYWRIGHT_DIR || '/home/hemiad/.npm/_npx/9833c18b2d85bc59/node_modules', 'playwright')); } })();

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fake = fs.readFileSync(path.join(root, 'test/fake-facebook.html'), 'utf8');
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));

// Faux site : le vrai flux, avec une image sur chaque carte.
const real = await (await fetch('http://hadithpost.local/api/extension/cards?locale=fr')).json();
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url.startsWith('/api/extension/cards')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ...real, cards: real.cards.map((c) => ({ ...c, image_url: 'http://127.0.0.1:8765/card.png' })) }));
  } else if (req.url === '/card.png') {
    res.setHeader('Content-Type', 'image/png');
    res.end(png);
  } else { res.statusCode = 404; res.end(); }
}).listen(8765);

// Les onglets ouverts par l'extension échappent à ctx.route : Facebook est redirigé
// (résolution DNS du navigateur) vers un faux serveur HTTPS local.
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=www.facebook.com',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });
const posted = [];
let fbPage = fake;
let redirect = true;
const fbServer = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, (req, res) => {
  // hadithshare.com (seul site autorisé par l'extension) : le flux réel avec une image sur chaque carte.
  if ((req.headers.host || '').startsWith('hadithshare.com')) {
    if (req.url.startsWith('/api/extension/cards')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ...real, cards: real.cards.map((c) => ({ ...c, image_url: c.image_url_fake || 'https://hadithshare.com/card.png' })) }));
    }
    if (req.url === '/card.png') { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
    res.statusCode = 404; return res.end();
  }
  if (req.url.endsWith('/__test/posted')) {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => { posted.push(JSON.parse(body)); res.end('{}'); });
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Redirection www → web par script (comme pour certains comptes) : l'adresse des groupes est
  // normalisée par l'extension, le paramètre ?rd=1 ne passe donc plus : le serveur l'active.
  res.end(redirect ? fbPage.replace("location.search.includes('rd=1')", 'true') : fbPage);
}).listen(8443);

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ext-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chromium', // les extensions exigent Chromium complet
  executablePath: process.env.CHROME_PATH || undefined, // ex. /usr/bin/google-chrome
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--lang=fr', `--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--host-resolver-rules=MAP www.facebook.com:443 127.0.0.1:8443, MAP web.facebook.com:443 127.0.0.1:8443, MAP hadithshare.com:443 127.0.0.1:8443', '--ignore-certificate-errors'],
});

// Compte Facebook « connecté » (depuis la 1.2.5, rien n'est publié sans compte identifié).
await ctx.addCookies([{ name: 'c_user', value: '100012345', domain: '.facebook.com', path: '/', secure: true }]);
let [sw] = ctx.serviceWorkers();
sw ??= await ctx.waitForEvent('serviceworker');
// Pas de notifications sur le bureau pendant les tests.
await sw.evaluate(() => { chrome.notifications.create = () => {}; });
const extId = sw.url().split('/')[2];
const page = await ctx.newPage();
// Compte HadithShare lié (obligatoire pour publier), sans synchronisation des réglages pendant le test.
await page.goto(`chrome-extension://${extId}/src/ui/options.html`);
await page.evaluate(() => chrome.storage.local.set({ account: { token: 'T'.repeat(48), name: 'Test', linkedAt: Date.now(), syncedTs: Date.now() + 864e5 }, remote: { rev: 1, checkedAt: 9e15, deviceAt: 9e15 } }));
await page.reload();
await page.waitForSelector('#cats input', { state: 'attached' });
const send = (type, extra = {}) => page.evaluate(([t, e]) => chrome.runtime.sendMessage({ type: t, ...e }), [type, extra]);
const setSettings = (patch) => page.evaluate(async (p) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...p } });
}, patch);

let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`); if (!cond) failures++; };

// 1. Catégories chargées depuis le vrai site
const cats = await page.$$eval('#cats input', (els) => els.length);
check('catégories affichées', cats > 5, `(${cats})`);

// 2. Import des groupes
const imp = await send('importGroups');
check('import des groupes', imp.ok && imp.data.groups.length === 2, JSON.stringify(imp.data?.groups?.map((g) => g.id)));

// 3. Publication en mode lien (vrai site, pas d'image)
await setSettings({ groups: [{ id: '111', name: 'Groupe Un', url: 'https://www.facebook.com/groups/111/?rd=1', enabled: true }], mode: 'link', template: '{texte}\n\n{lien}', schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59', postsPerDay: 20, perGroupPerDay: 10, minGapMinutes: 10, jitterPct: 0 } });
// groupId explicite : le quota d'une publication par groupe et par jour ne bloque pas les essais suivants.
let r = await send('postNow', { groupId: '111' });
check('publication texte + lien', r.ok && r.data.ok && posted.length === 1 && /\/fr\/card\//.test(posted[0].text) && !posted[0].image, JSON.stringify(r.data));
console.log('---- texte publié ----\n' + posted[0]?.text + '\n----');

// 4. Publication avec image (faux site)
await setSettings({ mode: 'image', categories: [3] });
r = await send('postNow', { groupId: '111' });
const p2 = posted[1];
check('publication avec image', r.ok && r.data.ok && p2?.image?.type === 'image/png' && p2.image.size === png.length, JSON.stringify(p2?.image));
check('catégorie respectée', real.cards.find((c) => c.id === r.data.cardId)?.category_ids.includes(3));
const host = await page.evaluate(async () => (await chrome.storage.local.get('fbHost')).fbHost);
check('redirection www → web suivie et retenue', host === 'web.facebook.com', host);
const fbTabs = () => ctx.pages().filter((pg) => pg.url().includes('facebook.com/groups/'));
check('onglets fermés après publication', fbTabs().length === 0, `(${fbTabs().length} ouverts)`);

redirect = false;
// 5. Mode essai : rien n'est publié
await setSettings({ safety: { dryRun: true, foreground: false, maxConsecutiveErrors: 2 } });
r = await send('postNow', { groupId: '111' });
check('mode essai sans publication', r.data.ok && r.data.dryRun && posted.length === 2);

// 6. Groupe sans zone de publication : il est sauté (pas de pause pour autant)
await setSettings({ safety: { dryRun: false, foreground: false, maxConsecutiveErrors: 2 }, groups: [{ id: 'x', name: 'Sans compositeur', url: 'https://www.facebook.com/groups/x/?nocomposer', enabled: true }] });
fbPage = '<html><body><div role="main">Vide</div></body></html>';
await send('start');
r = await send('postNow'); r = await send('postNow');
const st = (await send('status')).data;
// L'onglet en échec reste 1 min puis est fermé par le balayage (même si le service worker a redémarré).
const errTabs = () => ctx.pages().filter((pg) => pg.url().includes('/groups/x/'));
check('onglet en échec gardé 1 min', errTabs().length === 1, `(${errTabs().length})`);
await page.evaluate(async () => {
  const { ownedTabs = {} } = await chrome.storage.session.get('ownedTabs');
  for (const t of Object.values(ownedTabs)) t.closeAt = 0;
  await chrome.storage.session.set({ ownedTabs });
});
await send('sweepTabs');
await new Promise((res) => setTimeout(res, 500));
check('onglet en échec fermé ensuite', errTabs().length === 0, `(${errTabs().length})`);
check('onglet du mode essai laissé ouvert', ctx.pages().some((pg) => pg.url().includes('/groups/111/')));
check('groupe en échec sauté sans pause', !st.state.pausedReason && st.state.history.at(-1)?.skipped && r.data.error?.includes('Aucun groupe'), JSON.stringify(r.data));

// 7. Limite anti-spam de Facebook : pause générale avec reprise automatique, groupe non accusé
await setSettings({ groups: [{ id: 'rl', name: 'Limité', url: 'https://www.facebook.com/groups/rl/', enabled: true }] });
fbPage = '<html><body><div role="dialog"><span>Vous ne pouvez pas utiliser cette fonctionnalité pour le moment</span><p>Nous limitons le nombre de fois que vous pouvez publier, commenter ou faire autre chose dans un laps de temps donné afin de protéger la communauté contre le spam. Vous pouvez réessayer plus tard.</p></div></body></html>';
await send('start');
r = await send('postNow');
const rl = (await send('status')).data.state;
const hoursLeft = (rl.pausedUntil - Date.now()) / 3600000;
check('limite Facebook reconnue', r.data.step === 'ratelimit' && !rl.history.at(-1).skipped, JSON.stringify(r.data));
check('pause générale ~24 h', !!rl.pausedReason && hoursLeft > 23 && hoursLeft <= 24, rl.pausedReason);
r = await send('postNow', { groupId: 'rl' });
const rl2 = (await send('status')).data.state;
check('« Tester » refusé pendant la pause, pause non allongée', r.data.ok === false && r.data.error === rl.pausedReason && rl2.pausedUntil === rl.pausedUntil && rl2.history.length === rl.history.length, JSON.stringify(r.data));
await send('start');
check('« Démarrer » lève la pause', !(await send('status')).data.state.pausedUntil);

await ctx.close();
server.close();
fbServer.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
