// « Changer de compte » pour les groupes Facebook : profil éphémère, faux facebook.com, sans réseau.
import { chromium } from 'playwright';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const OLD = '100000000000001';
const NEW = '100000000000002';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-fb-'));
const [key, cert] = [path.join(dir, 'k.pem'), path.join(dir, 'c.pem')];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=www.facebook.com'], { stdio: 'ignore' });
const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<script>/* CurrentUserInitialData {"NAME":"Nouveau","USER_ID":"${NEW}"} */</script>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ctx = await chromium.launchPersistentContext('', {
  headless: true, channel: process.env.CHROME_PATH ? undefined : 'chromium', executablePath: process.env.CHROME_PATH || undefined,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--lang=fr', '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`],
});
try {
  await ctx.addCookies([{ name: 'c_user', value: NEW, domain: '.facebook.com', path: '/', secure: true }]);
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await sw.evaluate((id) => chrome.storage.local.set({
    fbAccount: { id, name: 'Ancien' },
    settings: { enabled: false, groups: [{ id: '123456', name: 'Groupe', enabled: true }], targets: [] },
  }), OLD);
  const page = await ctx.newPage();
  const url = `chrome-extension://${sw.url().split('/')[2]}/src/ui/options.html`;
  await page.goto(url).catch(() => page.waitForURL(url));
  await page.selectOption('#tPlatform', 'fbgroup');
  await page.waitForFunction((id) => document.querySelector('#groups').textContent.includes(id), OLD);
  // Connecté à un autre compte sur Facebook : l'extension garde l'ancien tant qu'on ne le change pas.
  assert.match(await page.textContent('#fbAccount'), new RegExp(OLD));
  await page.click('#fbAccountChange');
  await page.waitForFunction((id) => ['#fbAccount', '#groups', '#groupMsg'].every((s) => document.querySelector(s).textContent.includes(id)), NEW, { timeout: 25000 });
  assert.equal(await page.locator('.g-del').count(), 1); // groupes gardés
  if (process.env.SHOT) await page.locator('#targetsCard').screenshot({ path: process.env.SHOT });
  console.log('✓ Changer de compte Facebook');
} finally { await ctx.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
