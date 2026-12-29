// Réglages gérés depuis le compte, contre le site Laravel local (cartes-islamic) :
// premier envoi des réglages de l'extension, réglages modifiés sur le site puis appliqués,
// fenêtre des réglages en lecture seule, Pause renvoyée au compte, état de l'appareil.
// Usage : SITE_DIR=../cartes-islamic SITE_URL=http://127.0.0.1:8791 node test/remote-e2e.mjs
// (php artisan serve doit tourner ; un compte de test local est créé ou réinitialisé.)
import { chromium } from 'playwright';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE_DIR = path.resolve(process.env.SITE_DIR || path.join(root, '../cartes-islamic'));
const SITE = new URL(process.env.SITE_URL || 'http://127.0.0.1:8791');
const EMAIL = 'ext-remote@example.test';

const tinker = (php) => execFileSync('php', ['artisan', 'tinker', '--execute', php], { cwd: SITE_DIR, env: { ...process.env, INERTIA_DEVTOOLS_ENABLED: 'false' } }).toString().trim().split('\n').pop();
const token = tinker(`$u = App\\Models\\User::firstOrCreate(['email' => '${EMAIL}'], ['name' => 'Test Remote', 'password' => bcrypt(Str::random(20))]);
$u->forceFill(['extension_config' => null, 'extension_config_rev' => 0, 'extension_device' => null])->save(); echo $u->issueExtensionToken();`);
const server = () => JSON.parse(tinker(`$u = App\\Models\\User::where('email', '${EMAIL}')->first(); echo json_encode(['rev' => $u->extension_config_rev, 'config' => $u->extension_config, 'device' => $u->extension_device]);`));

// hadithshare.com → faux HTTPS local qui relaie vers le site Laravel.
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=hadithshare.com',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });
const proxy = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, (req, res) => {
  const up = http.request({ host: SITE.hostname, port: SITE.port, path: req.url, method: req.method, headers: { ...req.headers, host: SITE.host, 'accept-encoding': 'identity' } }, (r) => {
    // Pages HTML : adresses du site local remplacées par https://hadithshare.com (scripts chargés en HTTPS).
    const local = [SITE.origin, SITE.origin.replace('127.0.0.1', 'localhost')];
    const rewrite = (str) => local.reduce((x, o) => x.replaceAll(o, 'https://hadithshare.com').replaceAll(o.replaceAll('/', '\\/'), 'https:\\/\\/hadithshare.com'), str);
    if (r.headers.location) r.headers.location = rewrite(r.headers.location);
    if (!/text\/html|application\/json/.test(r.headers['content-type'] || '')) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => {
      const body = rewrite(Buffer.concat(chunks).toString());
      const headers = { ...r.headers };
      delete headers['content-length'];
      res.writeHead(r.statusCode, headers);
      res.end(body);
    });
  });
  up.on('error', () => { res.statusCode = 502; res.end(); });
  req.pipe(up);
});
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-remote-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true, channel: 'chromium', ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--lang=fr', `--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
    `--host-resolver-rules=MAP hadithshare.com:443 127.0.0.1:${proxy.address().port}`, '--ignore-certificate-errors'],
});
let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`); if (!cond) failures++; };
try {
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent('serviceworker');
  // Pas de notifications sur le bureau pendant les tests.
  await sw.evaluate(() => { chrome.notifications.create = () => {}; });
  const extId = sw.url().split('/')[2];
  const page = await ctx.newPage();
  const optionsUrl = `chrome-extension://${extId}/src/ui/options.html`;
  await page.goto(optionsUrl).catch(async (e) => {
    if (!e.message.includes('interrupted by another navigation')) throw e;
    await page.waitForURL(optionsUrl);
  });
  const send = (type, extra = {}) => page.evaluate(([t, e]) => chrome.runtime.sendMessage({ type: t, ...e }), [type, extra]);

  // Réglages locaux, puis liaison au compte.
  await page.evaluate(async (tok) => {
    await chrome.storage.local.set({
      settings: { siteUrl: 'https://hadithshare.com', locale: 'fr', groups: [{ id: '111222', name: 'Groupe local', url: 'https://www.facebook.com/groups/111222/', enabled: true }], hashtags: '#local' },
      account: { token: tok, name: 'Test Remote', linkedAt: Date.now(), syncedTs: Date.now() },
    });
  }, token);
  let r = await send('accountSync');
  check('synchronisation', r.ok, JSON.stringify(r));
  // Une synchro lancée par la liaison elle-même peut être en cours : on attend que le compte ait reçu l'envoi.
  const waitServer = async (ok) => { let v; for (let i = 0; i < 20; i++) { v = server(); if (ok(v)) break; await new Promise((res) => setTimeout(res, 500)); } return v; };
  let s = await waitServer((v) => v.rev >= 1 && v.device);
  if (process.env.DEBUG_REMOTE && s.rev < 1) console.log(JSON.stringify(await page.evaluate(async () => chrome.storage.local.get(null)), null, 1).slice(0, 4000));
  check('premier envoi : réglages de l\'extension dans le compte', s.rev === 1 && s.config?.groups?.[0]?.id === '111222' && s.config.hashtags === '#local', JSON.stringify({ rev: s.rev, groups: s.config?.groups }));
  check('état de l\'appareil reçu', Object.values(s.device || {})[0]?.browser === 'chrome' && /^\d+\.\d+/.test(Object.values(s.device || {})[0]?.version || ''), JSON.stringify(s.device));

  // Modification « sur le site » : X ajouté, 7 publications par jour, démarré.
  tinker(`$u = App\\Models\\User::where('email', '${EMAIL}')->first(); $c = $u->extension_config;
$c['enabled'] = true; $c['schedule']['postsPerDay'] = 7; $c['hashtags'] = '#site';
$c['targets'] = [['platform' => 'x', 'id' => 'me', 'key' => 'x:me', 'name' => 'Mon X', 'enabled' => true, 'plan' => ['days' => [1, 3], 'start' => '06:00', 'end' => '07:30', 'perDay' => 2]]];
$u->forceFill(['extension_config' => App\\Support\\ExtensionConfig::sanitize($c), 'extension_config_rev' => 2])->save(); echo 'ok';`);
  r = await send('accountSync');
  const local = await page.evaluate(async () => (await chrome.storage.local.get(['settings', 'remote'])));
  check('réglages du site appliqués', local.settings.schedule.postsPerDay === 7 && local.settings.hashtags === '#site' && local.settings.targets[0]?.key === 'x:me' && local.remote.rev === 2,
    JSON.stringify({ ppd: local.settings.schedule.postsPerDay, rev: local.remote.rev }));
  check('démarrée depuis le site', local.settings.enabled === true);
  check('planning propre du lien reçu', (({ days, start, end, perDay } = {}) => JSON.stringify([days, start, end, perDay]))(local.settings.targets[0]?.plan) === JSON.stringify([[1, 3], '06:00', '07:30', 2]), JSON.stringify(local.settings.targets[0]?.plan));
  check('adresse du site et url des groupes gardées', local.settings.siteUrl === 'https://hadithshare.com' && local.settings.groups[0].url === 'https://www.facebook.com/groups/111222/');

  // Fenêtre des réglages : lecture seule, lien vers le site, X à autoriser.
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.remote === '1' && document.querySelector('#optPerms button'), null, { timeout: 10000 }).catch(() => {});
  const ui = await page.evaluate(() => ({
    remote: document.body.dataset.remote,
    info: document.getElementById('remoteInfo').textContent,
    href: document.getElementById('remoteEdit').href,
    perms: [...document.querySelectorAll('#optPerms button')].map((b) => b.textContent),
    styleHidden: getComputedStyle(document.querySelector('section.local')).display === 'none',
    boxDisabled: document.querySelector('#groups .g-enable')?.disabled,
  }));
  check('options : réglages gérés par le compte', ui.remote === '1' && /2/.test(ui.info), JSON.stringify(ui));
  check('options : lien « Modifier sur hadithshare.com »', /\/account\/extension\/settings$/.test(ui.href), ui.href);
  check('options : bouton « Autoriser X »', ui.perms.length === 1 && /X/.test(ui.perms[0]), JSON.stringify(ui.perms));
  check('options : sections visibles et modifiables (synchro dans les deux sens)', !ui.styleHidden && ui.boxDisabled === false, JSON.stringify(ui));
  await page.screenshot({ path: path.join(process.env.SHOTS_DIR || os.tmpdir(), 'remote-options.png'), fullPage: false });

  // Deuxième appareil : un autre profil est le principal ; ce profil-ci ne garde que les liens qui lui sont attribués.
  const myId = await page.evaluate(async () => (await chrome.storage.local.get('deviceId')).deviceId);
  check('appareil identifié auprès du compte', !!myId && Object.keys(server().device || {}).includes(myId), JSON.stringify(Object.keys(server().device || {})));
  tinker(`$u = App\\Models\\User::where('email', '${EMAIL}')->first(); $c = $u->extension_config; $c['targets'][0]['device'] = '${myId}';
$u->forceFill(['extension_device' => ['aaaaaaaa-main' => ['name' => 'Bureau', 'accounts' => ['facebook' => ['name' => 'Compte test', 'id' => '12345']]]] + $u->extension_device, 'extension_config' => App\\Support\\ExtensionConfig::sanitize($c), 'extension_config_rev' => 3])->save(); echo 'ok';`);
  r = await send('accountSync');
  const dev = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  check('deuxième appareil : seulement ses liens', dev.groups.length === 0 && dev.targets.map((x) => x.key).join() === 'x:me', JSON.stringify({ g: dev.groups.map((g) => g.id), t: dev.targets.map((x) => x.key) }));

  // Pause dans la fenêtre de l'extension : le compte suit.
  r = await send('pause');
  await new Promise((ok) => setTimeout(ok, 1500));
  s = server();
  const rem = await page.evaluate(async () => (await chrome.storage.local.get('remote')).remote);
  check('pause renvoyée au compte', s.config.enabled === true && s.config.profiles[myId].enabled === false && s.rev === 4 && rem.rev === 4, JSON.stringify({ enabled: s.config.enabled, rev: s.rev, local: rem.rev }));

  // Modification dans l'extension : envoyée au compte, les liens des autres appareils restent.
  await page.fill('#hashtags', '#ext');
  await page.click('#saveSettings');
  s = await waitServer((v) => v.config?.profiles?.[myId]?.hashtags === '#ext');
  const remExt = await page.evaluate(async () => (await chrome.storage.local.get('remote')).remote);
  check('modification dans l\'extension envoyée au compte', s.config.profiles?.[myId]?.hashtags === '#ext' && s.rev === remExt.rev && s.config.targets.some((x) => x.key === 'x:me'), JSON.stringify({ h: s.config.hashtags, rev: s.rev, local: remExt.rev }));

  // Après une connexion avec des réglages des deux côtés : rien n'est appliqué avant le choix.
  tinker(`$u = App\\Models\\User::where('email', '${EMAIL}')->first(); $c = $u->extension_config; $c['profiles']['${myId}']['hashtags'] = '#serveur';
$u->forceFill(['extension_config' => App\\Support\\ExtensionConfig::sanitize($c), 'extension_config_rev' => $u->extension_config_rev + 1])->save(); echo 'ok';`);
  await page.evaluate(async () => {
    const { remote, settings } = await chrome.storage.local.get(['remote', 'settings']);
    const groups = Array.from({ length: 99 }, (_, i) => ({ id: String(1000 + i), name: 'Groupe ' + i, enabled: true }));
    await chrome.storage.local.set({ remote: { ...remote, pendingChoice: true }, settings: { ...settings, groups } });
  });
  await send('setDeviceName', { name: 'Test' });
  check('rapport appareil : 99 groupes conservés avant le choix', await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.groups.length === 99));
  await send('accountSync');
  let h = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.hashtags);
  await page.waitForFunction(() => !document.getElementById('linkChoice').hidden, null, { timeout: 5000 }).catch(() => {});
  const choiceShown = await page.isVisible('#linkChoice');
  check('choix après connexion : proposé, rien appliqué avant', h === '#ext' && choiceShown, JSON.stringify({ h, choiceShown }));
  await page.click('#linkChoiceServer');
  await page.waitForTimeout(1500);
  h = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings.hashtags);
  check('« Charger les réglages du compte » : ceux du site appliqués', h === '#serveur' && !(await page.isVisible('#linkChoice')), h);

  // Déconnexion : l'extension garde les derniers réglages et redevient modifiable ici.
  await send('accountLogout');
  await page.waitForFunction(() => !document.body.dataset.remote, null, { timeout: 5000 }).catch(() => {});
  const after = await page.evaluate(async () => ({ remote: document.body.dataset.remote || '', local: getComputedStyle(document.querySelector('section.local')).display,
    targets: (await chrome.storage.local.get('settings')).settings.targets.map((x) => x.key).join() }));
  check('déconnexion : réglages gardés, page modifiable', after.remote === '' && after.local !== 'none' && after.targets === 'x:me', JSON.stringify(after));

  // « Sauvegarder ma config dans le cloud » : à la liaison, les réglages locaux remplacent ceux du compte.
  await page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, hashtags: '#cloud' } });
  });
  check('bouton « Sauvegarder ma config dans le cloud »', await page.isVisible('#accountSaveCloud'));
  tinker(`Illuminate\\Support\\Facades\\Cache::flush(); echo 'ok';`); // limite de requêtes du serveur de test (60 par minute)
  const token2 = tinker(`echo App\\Models\\User::where('email', '${EMAIL}')->first()->issueExtensionToken();`);
  await page.evaluate(async (tok) => chrome.storage.local.set({ uploadOnLink: true, account: { token: tok, name: 'Test Remote', linkedAt: Date.now(), syncedTs: Date.now() } }), token2);
  await send('accountSync');
  s = await waitServer((v) => v.config?.profiles?.[myId]?.hashtags === '#cloud');
  const flag = await page.evaluate(async () => (await chrome.storage.local.get('uploadOnLink')).uploadOnLink);
  check('config de l\'extension sauvegardée dans le compte', s.config.profiles?.[myId]?.hashtags === '#cloud' && !flag, JSON.stringify({ h: s.config.hashtags, rev: s.rev, flag }));

  // « Réglages de l'extension » du site : extension détectée, import lancé depuis la page (relais site-bridge).
  tinker(`Illuminate\\Support\\Facades\\Cache::flush(); App\\Models\\User::where('email', '${EMAIL}')->first()->forceFill(['password' => bcrypt('motdepasse-e2e-123'), 'email_verified_at' => now()])->save(); echo 'ok';`);
  const site = await ctx.newPage();
  await site.goto('https://hadithshare.com/fr/login');
  site.on('console', (m) => process.env.DEBUG_REMOTE && console.log('CONSOLE', m.text().slice(0, 200)));
  site.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await site.waitForTimeout(1500);
  if (process.env.DEBUG_REMOTE) console.log(site.url(), (await site.content()).match(/<script[^>]*src="[^"]*"/g), (await site.content()).length);
  await site.fill('input[type=email]', EMAIL);
  await site.fill('input[type=password]', 'motdepasse-e2e-123');
  await Promise.all([site.waitForNavigation().catch(() => {}), site.click('form button[type=submit], form button')]);
  await site.goto('https://hadithshare.com/fr/account/extension/settings');
  await site.waitForTimeout(2000);
  const feat = await site.evaluate(() => document.documentElement.getAttribute('data-hadithshare-ext-features'));
  const banner = await site.getByText("n'est pas détectée").count();
  check('site : extension détectée (import possible)', /\bimport\b/.test(feat || '') && banner === 0, JSON.stringify({ feat, banner }));
  await site.locator('select').filter({ has: site.locator('option[value=telegram]') }).selectOption('telegram');
  await site.getByRole('button', { name: "Importer avec l'extension" }).click();
  const msg = await site.getByText(/Telegram/).filter({ hasText: /autoris|accès|permission/i }).first().textContent({ timeout: 15000 }).catch(() => '');
  check('site : import Telegram relayé à l\'extension (accès à autoriser)', !!msg, msg);

  // Bouton Démarrer / Mettre en pause : suit l'extension de ce navigateur et la pilote.
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'pause' }));
  await site.reload();
  const line = await site.getByText(/Extension de ce navigateur/).first().textContent({ timeout: 15000 }).catch(() => '');
  check('site : état de l\'extension affiché', /arrêtée|en pause/.test(line), line);
  await site.getByRole('button', { name: 'Démarrer', exact: true }).click();
  await site.getByRole('button', { name: 'Mettre en pause', exact: true }).waitFor({ timeout: 15000 }).catch(() => {});
  const on = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings?.enabled);
  check('site : « Démarrer » démarre l\'extension', on === true, String(on));

  const filters = site.getByRole('combobox', { name: 'Tous les profils', exact: true });
  const networks = site.locator('select').filter({ has: site.locator('option[value=telegram]') });
  await networks.selectOption('x');
  await filters.selectOption('aaaaaaaa-main');
  check('profil principal sans X', await site.getByText('Aucun résultat.', { exact: true }).count() > 0);
  check('statut du profil principal uniquement', await site.locator('p').filter({ hasText: 'Compte test' }).count() > 0 && await site.getByText(/Extension de ce navigateur/).count() === 0);
  await filters.selectOption(myId);
  check('statut du profil courant uniquement', await site.locator('p').filter({ hasText: 'Compte test' }).count() === 0 && await site.getByText(/Extension de ce navigateur/).count() > 0);
  check('profil courant avec X sans sélecteur par ligne', await site.locator('tbody td').filter({ hasText: /^Mon X/ }).count() > 0 && await site.locator('tbody td select[aria-label="Appareil"]').count() === 0);
  await networks.selectOption('all');
  await filters.selectOption('all');
  await filters.scrollIntoViewIfNeeded();
  await site.screenshot({ path: path.join(process.env.SHOTS_DIR || os.tmpdir(), 'profiles-site.png') });
  await page.click('#accountSync');
  await page.waitForSelector('#profilePicker[open]', { timeout: 12000 });
  check('profil courant présélectionné', await page.locator('#profileList :checked').inputValue() === myId);
  await page.locator('#profileList input[value="aaaaaaaa-main"]').check();
  await page.screenshot({ path: path.join(process.env.SHOTS_DIR || os.tmpdir(), 'profiles-copy.png') });
  await page.click('#profileLoad');
  await page.waitForSelector('#profilePicker', { state: 'hidden', timeout: 10000 });
  const copied = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  check('profil copié en pause avec groupe et X conservé', !copied.enabled && copied.groups.length === 1 && copied.targets.length === 1 && server().config.enabled === true);
  const permissions = await page.evaluate(async () => {
    const calls = [];
    chrome.permissions.request = async ({ origins }) => { calls.push(origins); return false; };
    document.getElementById('allowNetworks').click();
    return { calls, expected: chrome.runtime.getManifest().optional_host_permissions };
  });
  check('profil : une seule demande pour tous les domaines facultatifs', permissions.calls.length === 1 && JSON.stringify(permissions.calls[0].sort()) === JSON.stringify(permissions.expected.sort()));

  // Le profil de test est éphémère. Seul le stockage de l’extension est réinitialisé.
  await site.goto('https://hadithshare.com/fr/account?connect=extension');
  await site.waitForFunction(() => !location.search);
  await site.waitForFunction(() => document.body.innerText.includes("C'est fait") || document.body.innerText.includes('C’est fait'), null, { timeout: 10000 });
  const cookie = (await ctx.cookies()).find((c) => c.name.startsWith('hs_profile_'));
  check('profil reconnu et cookie de reprise HTTP-only', cookie?.httpOnly);
  await page.evaluate(() => chrome.storage.local.clear());
  await site.goto('https://hadithshare.com/fr/account?connect=extension');
  await site.waitForFunction(() => document.body.innerText.includes("C'est fait") || document.body.innerText.includes('C’est fait'), null, { timeout: 15000 });
  await page.waitForFunction(async (id) => {
    const data = await chrome.storage.local.get(['deviceId', 'account', 'remote', 'settings']);
    return data.deviceId === id && data.account?.token && data.remote?.rev && data.settings?.groups?.length === 1;
  }, myId, { timeout: 15000 });
  const restored = await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  check('profil récupéré après réinstallation, toujours en pause', restored.groups.length === 1 && !restored.enabled && Object.keys(server().device).length === 2);

  // Sélection filtrée dans l'extension. Le premier clic ne supprime rien.
  await page.reload();
  await page.waitForSelector('#targets .t-enable');
  await page.selectOption('#tPlatform', 'x');
  const remove = page.locator('#removeAllGroups');
  check('Retirer visible et désactivé sans sélection', await remove.isVisible() && await remove.isDisabled());
  await page.check('#allGroups');
  await remove.click();
  check('Retirer demande confirmation', /1/.test(await remove.innerText()) && await page.locator('#targets .t-enable').count() === 1);
  await page.selectOption('#tPlatform', 'fbgroup');
  check('changement de réseau annule la sélection', await remove.isDisabled() && !await page.isChecked('#allGroups'));
  await page.check('#allGroups');
  await remove.click();
  await remove.click();
  await page.selectOption('#tPlatform', 'all');
  await page.click('#saveSettings');
  check('Retirer conserve le réseau masqué', await page.locator('#groups .g-enable').count() === 0 && await page.locator('#targets .t-enable').count() === 1);
  s = await waitServer((v) => v.config.groups.length === 1);
  check('le groupe du profil source reste intact', s.config.groups.length === 1 && !s.config.groups[0].device);
  await site.goto('https://hadithshare.com/fr/account/extension/settings');
  await filters.selectOption(myId);
  await networks.selectOption('x');
  const bulk = site.locator('button[title="Retirer la sélection"]');
  const selectAll = site.locator('input[title="Sélectionner les lignes affichées"]');
  check('site : Retirer grisé par défaut', await bulk.isDisabled());
  await selectAll.check();
  await bulk.click();
  await filters.selectOption('aaaaaaaa-main');
  check('site : changer de profil annule la sélection', await bulk.isDisabled());
  await filters.selectOption(myId);
  await selectAll.check();
  await bulk.click();
  await site.screenshot({ path: path.join(process.env.SHOTS_DIR || os.tmpdir(), 'profiles-remove.png') });
  await bulk.click();
  s = await waitServer((v) => v.config.targets.length === 0);
  check('site : seule la ligne cochée a été retirée', s.config.targets.length === 0 && s.config.groups.length === 1);

  await filters.selectOption('aaaaaaaa-main');
  const removeProfile = site.getByRole('button', { name: 'Supprimer le profil', exact: true });
  let prompt = '';
  site.once('dialog', async (d) => { prompt = d.message(); await d.dismiss(); });
  await removeProfile.click();
  check('suppression annulée, profil et cible conservés', prompt.includes('Bureau') && prompt.includes('(1)') && server().config.groups.length === 1);
  site.once('dialog', (d) => d.accept());
  await removeProfile.click();
  s = await waitServer((v) => !v.device['aaaaaaaa-main']);
  check('profil supprimé, autre profil conservé', !s.device['aaaaaaaa-main'] && !!s.device[myId] && s.config.groups.length === 0);
} finally {
  await ctx.close();
  proxy.close();
}
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon');
process.exit(failures ? 1 : 0);
