// Test de bout en bout du compte, contre le vrai site (hadithshare.com) :
// « Se connecter » dans l'extension → inscription sur le site → liaison automatique →
// envoi d'une publication → résumé dans la fenêtre → déconnexion (jeton révoqué).
// Crée un compte de test : HS_TEST_EMAIL / HS_TEST_PASSWORD. Usage : node test/account-e2e.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = (() => { try { return require('playwright'); } catch { return require(path.join(process.env.PLAYWRIGHT_DIR || '/home/hemiad/.npm/_npx/9833c18b2d85bc59/node_modules', 'playwright')); } })();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EMAIL = process.env.HS_TEST_EMAIL, PASSWORD = process.env.HS_TEST_PASSWORD;
const SHOTS = process.env.SHOTS_DIR;
if (!EMAIL || !PASSWORD) { console.error('HS_TEST_EMAIL et HS_TEST_PASSWORD requis'); process.exit(2); }

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-acc-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true, channel: 'chromium', ignoreDefaultArgs: ['--disable-extensions'], locale: 'fr-FR',
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch'],
});
let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`); if (!cond) failures++; };
let [sw] = ctx.serviceWorkers();
sw ??= await ctx.waitForEvent('serviceworker');
// Pas de notifications sur le bureau pendant les tests.
await sw.evaluate(() => { chrome.notifications.create = () => {}; });
const extId = new URL(sw.url()).host;

// Une publication réelle dans l'historique (avant la liaison : elle doit partir aussi).
await sw.evaluate(async () => {
  const ts = Date.now() - 60000;
  await chrome.storage.local.set({ state: { history: [
    { ts, groupId: '999000111', groupName: 'Groupe de test', cardSlug: null, ok: true, manual: true, postUrl: 'https://www.facebook.com/groups/999000111/posts/1' },
    { ts: ts + 1000, groupId: '999000222', groupName: 'Groupe fermé', ok: false, error: 'Publication refusée par le groupe' },
    { ts: ts + 2000, groupId: '999000111', groupName: 'Groupe de test', ok: true, dryRun: true },
  ] } });
});

// 1. Options : « Se connecter » ouvre le site, puis inscription.
const options = await ctx.newPage();
await options.goto(`chrome-extension://${extId}/src/ui/options.html`);
check('options : pas connecté', await options.locator('#accountOut').isVisible());
const sitePromise = ctx.waitForEvent('page');
await options.click('#accountConnect');
const site = await sitePromise;
await site.waitForLoadState();
await site.waitForURL(/\/login/, { timeout: 20000 });
check('site : redirigé vers la connexion', /\/fr\/login/.test(site.url()), site.url());
if (process.env.HS_EXISTING) {
  await site.fill('input[type=email]', EMAIL);
  await site.fill('input[type=password]', PASSWORD);
  await site.click('form button');
} else {
  await site.click('a[href$="/register"]');
  await site.waitForURL(/\/register/);
  await site.fill('input[autocomplete=name]', 'Test Extension');
  await site.fill('input[type=email]', EMAIL);
  await site.fill('input[autocomplete=new-password] >> nth=0', PASSWORD);
  await site.fill('input[autocomplete=new-password] >> nth=1', PASSWORD);
  await site.click('form button');
}
await site.waitForURL(/\/account/, { timeout: 30000 });
await site.locator('text=/C.est fait/').waitFor({ timeout: 20000 }).catch(() => {});
check('site : liaison automatique', await site.locator('text=/C.est fait/').isVisible(), site.url());
if (process.env.DEBUG) console.log((await site.locator('main').innerText()).slice(0, 800), await site.evaluate(() => document.documentElement.dataset.hadithshareExt));

// 2. L'extension a le compte et a envoyé la publication.
let status = null;
for (let i = 0; i < 30 && !(status?.lastSyncAt); i++) {
  status = await sw.evaluate(async () => (await chrome.storage.local.get('account')).account || null);
  if (!status?.lastSyncAt) await new Promise((r) => setTimeout(r, 500));
}
check('extension : compte enregistré', status?.name === 'Test Extension', status?.name);
check('extension : jeton présent', typeof status?.token === 'string' && status.token.length >= 40);
check('extension : publications envoyées (essai exclu)', status?.stats?.posts >= 1 && status?.stats?.failed >= 1, JSON.stringify(status?.stats));

// 3. La page du compte affiche la publication et l'échec.
await site.reload();
await site.waitForTimeout(1500);
const text = await site.locator('main').innerText();
check('site : groupe affiché', text.includes('Groupe de test'));
check('site : erreur affichée', text.includes('Publication refusée par le groupe'));

// 4. Fenêtre de l'extension : résumé connecté.
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 380, height: 520 });
await popup.goto(`chrome-extension://${extId}/src/ui/popup.html`);
await popup.waitForTimeout(1200);
const line = await popup.locator('#accountLine').innerText();
check('fenêtre : résumé', line.includes('Test Extension') && /\d/.test(line), line);
if (SHOTS) {
  await popup.screenshot({ path: path.join(SHOTS, 'extension-popup-connecte.png') });
  await options.reload(); await options.waitForTimeout(1000);
  await options.locator('#accountCard').screenshot({ path: path.join(SHOTS, 'extension-options-compte.png') });
}

// 5. Déconnexion : jeton révoqué côté site.
const token = status.token;
await options.reload();
await options.waitForTimeout(800);
await options.click('#accountLogout');
await options.waitForTimeout(1500);
check('options : déconnecté', await options.locator('#accountOut').isVisible());
const me = await fetch('https://hadithshare.com/api/extension/me', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
check('site : jeton révoqué', me.status === 401, String(me.status));

await ctx.close();
console.log(failures ? `${failures} échec(s)` : 'Tout est bon');
process.exit(failures ? 1 : 0);
