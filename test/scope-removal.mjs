// Régression du sélecteur « Réglages pour ». Profil éphémère, sans réseau ni compte.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ctx = await chromium.launchPersistentContext('', {
  headless: true, channel: process.env.CHROME_PATH ? undefined : 'chromium', executablePath: process.env.CHROME_PATH || undefined, offline: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch'],
});
try {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const url = new URL('ui/options.html', sw.url()).href;
  const keys = () => page.locator('#scope option').evaluateAll(opts => opts.map(o => o.value));
  const seed = async (groups, targets) => {
    await sw.evaluate(settings => chrome.storage.local.set({ settings }), {
      enabled: false, template: 'DEFAULT {texte}', groups, targets,
    });
    await page.goto(url).catch(error => {
      if (!error.message.includes('interrupted by another navigation')) throw error;
      return page.waitForURL(url);
    });
    await page.waitForFunction(n => document.querySelector('#scope')?.options.length === n, groups.length + targets.length + 1);
  };
  const bulk = async () => {
    await page.check('#allGroups');
    await page.click('#removeAllGroups');
    await page.click('#removeAllGroups');
    await page.waitForFunction(() => document.querySelector('#removeAllGroups').disabled && !!document.querySelector('#groupMsg').textContent);
  };
  const group = { id: '123456', name: 'Groupe', enabled: true };
  const x = { platform: 'x', id: 'me', name: 'Compte', enabled: true, custom: { text: { mode: 'text', template: 'PERSO' } } };
  const groups = Array.from({ length: 98 }, (_, i) => ({ ...group, id: String(100000 + i), name: 'Groupe ' + i }));
  await seed(groups, [x]);
  await bulk();
  assert.deepEqual(await keys(), ['']);
  await seed([group], [x]);
  await page.selectOption('#scope', 'x:me');
  assert.equal(await page.inputValue('#template'), 'PERSO');
  await page.click('.g-del');
  await page.waitForSelector('.g-del', { state: 'detached' });
  assert.deepEqual(await keys(), ['', 'x:me']);
  assert.equal(await page.inputValue('#scope'), 'x:me');
  await page.click('.t-del');
  await page.waitForSelector('.t-del', { state: 'detached' });
  assert.deepEqual(await keys(), ['']);
  assert.equal(await page.inputValue('#template'), 'DEFAULT {texte}');
  assert.equal(await page.getAttribute('body', 'data-scope'), null);
  await seed([group], []);
  await page.selectOption('#scope', 'g:123456');
  await bulk();
  assert.deepEqual(await keys(), ['']);
  assert.equal(await page.getAttribute('body', 'data-scope'), null);
  assert.equal(await page.isEnabled('#template'), true);
  // Rien n'est enregistré avant le clic ; « Annuler » remet les lignes.
  const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.groups.length);
  assert.equal(await stored(), 1);
  await page.click('#cancelSettings');
  await page.waitForFunction(() => document.querySelectorAll('.g-del').length === 1 && document.querySelector('#saveBar').hidden);
  await bulk();
  await page.click('#saveSettings');
  await page.waitForFunction(() => document.querySelector('#saveBar').hidden);
  assert.equal(await stored(), 0);
  await page.reload();
  await page.waitForSelector('#scope option', { state: 'attached' });
  assert.deepEqual(await keys(), ['']);
  console.log('OK : suppression en lot, cible active, dernière cible, dernier groupe et rechargement.');
} finally {
  await ctx.close();
}
