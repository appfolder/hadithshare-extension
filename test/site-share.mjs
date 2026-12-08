// Test de bout en bout du partage depuis le site : la page d'une carte sur
// hadithshare.com voit l'extension, lui demande un partage Facebook, et l'extension
// ouvre Facebook avec l'image et le texte dans la fenêtre de publication, sans publier.
// Usage : node test/site-share.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { chromium } = (() => { try { return require('playwright'); } catch { return require(path.join(process.env.PLAYWRIGHT_DIR || '/home/hemiad/.npm/_npx/9833c18b2d85bc59/node_modules', 'playwright')); } })();

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fake = fs.readFileSync(path.join(root, 'test/fake-facebook.html'), 'utf8');
const pngB64 = fs.readFileSync(path.join(root, 'icons/icon-128.png')).toString('base64');

// Les onglets ouverts par l'extension échappent à ctx.route : Facebook est donc
// redirigé (résolution DNS du navigateur) vers un faux serveur HTTPS local.
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=www.facebook.com',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });
const posted = [];
const fbServer = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, (req, res) => {
  if (req.url.endsWith('/__test/posted')) {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => { posted.push(JSON.parse(body)); res.end('{}'); });
    return;
  }
  // Ressource qui ne répond jamais : l'onglet reste « en chargement », comme Facebook parfois.
  if (req.url.startsWith('/__hang')) return;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(fake.replace('</body>', '<img src="/__hang.png" alt=""></body>'));
}).listen(8443);

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ext-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chromium',
  executablePath: process.env.CHROME_PATH || undefined,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--host-resolver-rules=MAP www.facebook.com:443 127.0.0.1:8443, MAP web.facebook.com:443 127.0.0.1:8443', '--ignore-certificate-errors'],
});
await ctx.route('https://hadithshare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body><h1>Carte</h1></body></html>' }));
await ctx.route('https://example.org/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body>Autre site</body></html>' }));

let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`); if (!cond) failures++; };

let [sw] = ctx.serviceWorkers();
sw ??= await ctx.waitForEvent('serviceworker');
if (process.env.DEBUG) { sw.on('console', (m) => console.log('[sw]', m.text())); ctx.on('page', (p) => { p.on('console', (m) => console.log('[page]', p.url().slice(0, 40), m.text())); p.on('framenavigated', (f) => f === p.mainFrame() && console.log('[nav]', f.url().slice(0, 60))); }); }

// 1. Le site voit l'extension ; un autre site non.
const other = await ctx.newPage();
await other.goto('https://example.org/');
check('autre site : extension invisible', (await other.evaluate(() => document.documentElement.dataset.hadithshareExt)) === undefined);
const site = await ctx.newPage();
await site.goto('https://hadithshare.com/fr/card/test');
const version = await site.evaluate(() => document.documentElement.dataset.hadithshareExt);
check('site : extension détectée', !!version, version);

// 2. Demande de partage depuis la page
const fbPage = ctx.waitForEvent('page');
const result = await site.evaluate((b64) => new Promise((resolve) => {
  const id = 'abc';
  window.addEventListener('message', (e) => { if (e.data?.source === 'hadithshare-ext' && e.data.id === id) resolve(e.data); });
  window.postMessage({ source: 'hadithshare-site', type: 'share', id, net: 'facebook', text: 'Explication du hadith\nDeuxième ligne', imageDataUrl: `data:image/png;base64,${b64}`, imageName: 'hadithshare-test.png' }, location.origin);
  setTimeout(() => resolve({ ok: false, error: 'pas de réponse' }), 60000);
}), pngB64);
check('réponse de l’extension', result.ok, JSON.stringify(result));
const fb = await fbPage;
const dialog = await fb.evaluate(() => {
  const d = document.querySelector('[role=dialog]');
  return d && { text: d.querySelector('[role=textbox]')?.innerText, images: d.querySelectorAll('img').length };
});
check('Facebook ouvert avec texte et image', dialog?.text?.includes('Explication du hadith') && dialog.images > 0, JSON.stringify(dialog));
check('rien publié automatiquement', posted.length === 0);

// 3. Demande invalide refusée
const bad = await site.evaluate(() => new Promise((resolve) => {
  window.addEventListener('message', (e) => { if (e.data?.source === 'hadithshare-ext' && e.data.id === 'bad') resolve(e.data); });
  window.postMessage({ source: 'hadithshare-site', type: 'share', id: 'bad', net: 'facebook', text: 'x', imageDataUrl: 'javascript:alert(1)' }, location.origin);
  setTimeout(() => resolve({ ok: 'timeout' }), 5000);
}));
check('demande invalide refusée', bad.ok === false, JSON.stringify(bad));

await ctx.close();
fbServer.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
