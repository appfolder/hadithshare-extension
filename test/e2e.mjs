// Test de bout en bout : charge l'extension dans Chromium, remplace facebook.com par une
// fausse page de groupe (test/fake-facebook.html) et vérifie la publication.
// Usage : npm run e2e   (le site doit répondre sur http://hadithpost.local)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ext-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined, // ex. /usr/bin/google-chrome
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch'],
});
const posted = [];
await ctx.route('https://www.facebook.com/**', async (route) => {
  const req = route.request();
  if (req.url().endsWith('/__test/posted')) { posted.push(JSON.parse(req.postData())); return route.fulfill({ status: 200, body: '{}' }); }
  return route.fulfill({ status: 200, contentType: 'text/html', body: fake });
});

let [sw] = ctx.serviceWorkers();
sw ??= await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const page = await ctx.newPage();
await page.goto(`chrome-extension://${extId}/src/ui/options.html`);
await page.waitForSelector('#cats input');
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
check('import des groupes', imp.ok && imp.data.length === 2, JSON.stringify(imp.data?.map((g) => g.id)));

// 3. Publication en mode lien (vrai site, pas d'image)
await setSettings({ groups: [{ id: '111', name: 'Groupe Un', url: 'https://www.facebook.com/groups/111/', enabled: true }], mode: 'link' });
let r = await send('postNow');
check('publication texte + lien', r.ok && r.data.ok && posted.length === 1 && posted[0].text.includes('http://hadithpost.local/fr/card/') && !posted[0].image, JSON.stringify(r.data));
console.log('---- texte publié ----\n' + posted[0]?.text + '\n----');

// 4. Publication avec image (faux site)
await setSettings({ siteUrl: 'http://127.0.0.1:8765', mode: 'image', categories: [3] });
r = await send('postNow');
const p2 = posted[1];
check('publication avec image', r.ok && r.data.ok && p2?.image?.type === 'image/png' && p2.image.size === png.length, JSON.stringify(p2?.image));
check('catégorie respectée', real.cards.find((c) => c.id === r.data.cardId)?.category_ids.includes(3));

// 5. Mode essai : rien n'est publié
await setSettings({ safety: { dryRun: true, foreground: false, maxConsecutiveErrors: 2 } });
r = await send('postNow');
check('mode essai sans publication', r.data.ok && r.data.dryRun && posted.length === 2);

// 6. Erreurs → pause automatique
await setSettings({ safety: { dryRun: false, foreground: false, maxConsecutiveErrors: 2 }, groups: [{ id: 'x', name: 'Sans compositeur', url: 'https://www.facebook.com/groups/x/?nocomposer', enabled: true }] });
await ctx.unroute('https://www.facebook.com/**');
await ctx.route('https://www.facebook.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><div role="main">Vide</div></body></html>' }));
await send('start');
r = await send('postNow'); r = await send('postNow');
const st = (await send('status')).data;
check('pause après 2 erreurs', !!st.state.pausedReason && r.data.step === 'composer', st.state.pausedReason);

await ctx.close();
server.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
