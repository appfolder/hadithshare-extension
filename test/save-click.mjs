// « Enregistrer » : rien n'est gardé avant le clic, et un changement venu du site pendant ce temps n'est pas perdu.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ctx = await chromium.launchPersistentContext('', {
  headless: true, channel: process.env.CHROME_PATH ? undefined : 'chromium', executablePath: process.env.CHROME_PATH || undefined,
  offline: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch'],
});
try {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const pin = (id) => ({ platform: 'pinterest', id: `u/${id}`, key: `pinterest:u/${id}`, name: id, enabled: true });
  await sw.evaluate((s) => chrome.storage.local.set({ settings: s }), {
    enabled: false, groups: ['100001', '100002'].map((id) => ({ id, name: id, enabled: true })), targets: [pin('a')],
  });
  const url = `chrome-extension://${sw.url().split('/')[2]}/src/ui/options.html`;
  await page.goto(url).catch(() => page.waitForURL(url));
  const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  await page.waitForFunction(() => document.querySelectorAll('.g-del').length === 2);
  assert.equal(await page.isVisible('#saveBar'), false);
  await page.click('.g-del');
  await page.fill('#hashtags', '#attente');
  assert.equal(await page.isVisible('#saveBar'), true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.click('.g-test'); // un essai lit les réglages enregistrés : refusé en attendant
  assert.notEqual(await page.textContent('#groupMsg'), '');
  await page.waitForTimeout(800);
  let s = await stored();
  assert.equal(s.groups.length, 2);
  assert.notEqual(s.hashtags, '#attente');
  // Le site ajoute un tableau Pinterest pendant ce temps.
  await sw.evaluate(async (x) => { const { settings } = await chrome.storage.local.get('settings'); settings.targets.push(x); await chrome.storage.local.set({ settings }); }, pin('b'));
  await page.waitForFunction(() => document.querySelectorAll('.t-del').length === 2);
  assert.equal(await page.isVisible('#saveBar'), true);
  assert.equal(await page.inputValue('#hashtags'), '#attente');
  await page.click('#saveSettings');
  await page.waitForFunction(() => document.querySelector('#saveBar').hidden);
  s = await stored();
  assert.deepEqual([s.groups.map((g) => g.id), s.targets.map((x) => x.name), s.hashtags], [['100002'], ['a', 'b'], '#attente']);
  await page.click('.t-del');
  await page.click('#cancelSettings');
  await page.waitForFunction(() => document.querySelectorAll('.t-del').length === 2 && document.querySelector('#saveBar').hidden);
  assert.deepEqual(errors, []);
  console.log('✓ Enregistrer en un clic');
} finally { await ctx.close(); }
