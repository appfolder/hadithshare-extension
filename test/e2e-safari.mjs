// Safari (Mac) : l'extension dans le vrai Safari, piloté par safaridriver, sur de fausses pages.
// Modifie /etc/hosts et le trousseau de la machine : à lancer seulement sur un Mac jetable
// (GitHub Actions, voir .github/workflows/safari.yml).
// Usage : npm run build:safari && sudo node test/e2e-safari.mjs --serveur & node test/e2e-safari.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync, spawn } from 'node:child_process';

if (!process.env.GITHUB_ACTIONS) { console.error('Réservé à une machine jetable (GitHub Actions).'); process.exit(2); }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fakeDir = path.join(root, 'test/fake-platforms');
const HOSTS = {
  'x.com': 'x', 'bsky.app': 'bluesky', 'www.threads.com': 'threads', 'www.linkedin.com': 'linkedin', 'www.instagram.com': 'instagram',
  'www.pinterest.com': 'pinterest', 'web.whatsapp.com': 'whatsapp', 'web.telegram.org': 'telegram', 'business.facebook.com': 'fbpage',
};
const NAMES = ['hadithshare.com', 'www.facebook.com', 'web.facebook.com', 'facebook.com', ...Object.keys(HOSTS)];
// Le certificat du faux serveur n'est connu que de cette machine d'essai ; seul ce script s'en passe.
const local = (q) => new Promise((resolve, reject) => https.get({ host: '127.0.0.1', servername: 'hadithshare.com', path: `/__test/state${q}`, rejectUnauthorized: false, headers: { host: 'hadithshare.com' } }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => resolve(JSON.parse(b))); }).on('error', reject));
// Réseaux de Meta : sans ce blocage, Safari atteint parfois le vrai Facebook malgré /etc/hosts.
const FB_NETS = ['31.13.24.0/21', '31.13.64.0/18', '57.141.0.0/16', '57.144.0.0/14', '66.220.144.0/20', '69.171.224.0/19', '102.132.96.0/20', '129.134.0.0/16', '157.240.0.0/16', '163.70.128.0/17', '173.252.64.0/18', '179.60.192.0/22', '185.60.216.0/22'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Faux serveur (en administrateur : port 443) ----------
if (process.argv.includes('--serveur')) {
  // Le vrai site, joint par son adresse (le nom est détourné vers cette machine).
  // Safari lit aussi les adresses publiées dans le DNS (enregistrement HTTPS), sans passer par
  // /etc/hosts : ces adresses sont donc rattachées à cette machine. La première adresse du
  // vrai site reste joignable, mais seulement pour ce serveur (administrateur), pas pour Safari.
  const siteIp = execFileSync('dig', ['+short', 'hadithshare.com', '@1.1.1.1']).toString().trim().split('\n').pop();
  execFileSync('pfctl', ['-ef', '-'], { input: `block return out quick proto { tcp udp } from any to { ${[siteIp, ...FB_NETS].join(' ')} } user != root\n`, stdio: ['pipe', 'ignore', 'ignore'] });
  for (const host of NAMES) {
    for (const [type, args] of [['A', ['255.255.255.255']], ['AAAA', ['prefixlen', '128']]]) {
      const ips = execFileSync('dig', ['+short', host, type, '@1.1.1.1']).toString().trim().split('\n').filter((x) => /^[\d.]+$|:/.test(x));
      for (const ip of ips) if (ip !== siteIp && !/^(31|57|66|69|102|129|157|163|173|179|185)\./.test(ip)) try { execFileSync('ifconfig', ['lo0', type === 'A' ? 'alias' : 'inet6', ip, ...(type === 'A' ? args : [...args, 'alias'])], { stdio: 'ignore' }); } catch { console.log('adresse non rattachée', ip); }
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cert-'));
  const [key, cert] = [path.join(dir, 'k.pem'), path.join(dir, 'c.pem')];
  execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=HadithShare essai', '-addext', `subjectAltName=${NAMES.map((h) => `DNS:${h}`).join(',')}`,
    '-addext', 'extendedKeyUsage=serverAuth', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  try {
    execFileSync('security', ['add-trusted-cert', '-d', '-r', 'trustRoot', '-k', '/Library/Keychains/System.keychain', cert], { stdio: 'inherit', timeout: 15000 });
  } catch (e) { console.log('certificat non approuvé :', e.message); }
  fs.appendFileSync('/etc/hosts', `\n${NAMES.map((h) => `127.0.0.1 ${h}`).join('\n')}\n`);
  const posted = [];
  const seen = [];
  let csp = true;
  https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    const url = new URL(req.url, `https://${host}`);
    if (host !== 'hadithshare.com') console.log(req.method, host, req.url, req.headers.cookie || '');
    if (url.pathname === '/__test/cookie') {
      if (url.searchParams.has('pose')) res.setHeader('Set-Cookie', 'essai=1; Secure; Path=/; SameSite=None; Max-Age=3600');
      res.setHeader('Content-Type', 'text/html'); return res.end(`<title>${/essai=1/.test(req.headers.cookie || '') ? 'connecté' : 'inconnu'}</title>`);
    }
    const html = (body) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(body); };
    if (url.pathname === '/__test/posted') {
      let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => { posted.push({ host, ...JSON.parse(body) }); res.end('{}'); });
      return;
    }
    if (url.pathname === '/__test/state') {
      if (url.searchParams.has('csp')) csp = url.searchParams.get('csp') === '1';
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.end(JSON.stringify({ posted: posted.map((p) => ({ ...p, image: p.image ? String(p.image).length : p.image })), seen }));
    }
    if (url.pathname === '/__fake/fake-lib.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(fakeDir, 'fake-lib.js'))); }
    if (host === 'hadithshare.com') {
      if (/^\/(render|api)\//.test(url.pathname)) seen.push(`${req.headers['sec-fetch-dest'] || '-'} ${url.pathname}`);
      const up = https.request({ host: siteIp, servername: 'hadithshare.com', path: req.url, method: req.method, headers: { ...req.headers, host: 'hadithshare.com', 'accept-encoding': 'identity' } }, (r) => {
        const headers = { ...r.headers };
        delete headers['alt-svc']; // reste sur ce serveur
        // csp=0 : comme un site qui refuserait les cadres de Safari, pour essayer le secours.
        if (!csp && headers['content-security-policy']) headers['content-security-policy'] = headers['content-security-policy'].replace(' safari-web-extension:', '');
        res.writeHead(r.statusCode, headers); r.pipe(res);
      });
      up.on('error', (e) => { res.statusCode = 502; res.end(e.message); });
      return req.pipe(up);
    }
    // Réponses des réseaux à la création du post (lues par post-id-hook.js pour le lien direct).
    const api = req.method === 'POST' && {
      'bsky.app /xrpc/com.atproto.repo.createRecord': { uri: 'at://did:plc:abc123xyz/app.bsky.feed.post/3kabcdefg12', cid: 'x' },
      'www.instagram.com /api/v1/media/configure/': { media: { code: 'CabcDEF123' }, status: 'ok' },
      'business.facebook.com /api/graphql/': { data: { publish: { post_id: '998877665544' } } },
    }[`${host} ${url.pathname}`];
    if (api) { req.resume(); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(api)); }
    // Listes à importer : Pages Facebook et tableaux Pinterest (avec des liens à ignorer).
    if (/facebook\.com$/.test(host)) res.setHeader('Set-Cookie', 'c_user=100012345; Secure; Path=/; Domain=.facebook.com');
    if (/facebook\.com$/.test(host) && url.pathname === '/pages/') return html(`<!doctype html><meta charset="utf-8"><body><div role="main">
      <a href="https://www.facebook.com/profile.php?id=100012345">Moi</a>
      <a href="https://www.facebook.com/HadithShareFr">HadithShare FR</a>
      <a href="https://www.facebook.com/profile.php?id=61550001111">Hadith du jour</a>
      <a href="https://www.facebook.com/pages/creation/">Créer une Page</a>
      <a href="https://www.facebook.com/groups/feed/">Groupes</a></div></body>`);
    if (host === 'www.pinterest.com' && url.pathname === '/') return html('<!doctype html><meta charset="utf-8"><header><div data-test-id="header-profile"><a href="/hadithshare/">Profil</a></div></header>');
    if (host === 'www.pinterest.com' && url.pathname === '/hadithshare/_saved/') return html(`<!doctype html><meta charset="utf-8"><body><a href="/hadithshare/_created/">Créées</a>
      <div data-test-id="board-card"><a href="/hadithshare/hadiths-du-jour/"><h2>Hadiths du jour</h2></a></div>
      <div data-test-id="board-card"><a href="/hadithshare/sunna/"><h2>Sunna</h2></a></div>
      <a href="/autre/tableau/">Autre</a></body>`);
    if (/^(www\.|web\.)?facebook\.com$/.test(host)) { return html(fs.readFileSync(path.join(root, 'test/fake-facebook.html'))); }
    if (host === 'x.com') {
      res.setHeader('Set-Cookie', 'twid=u%3D111; Secure; Path=/');
      return html(fs.readFileSync(path.join(fakeDir, 'x.html'), 'utf8').replace('<div id="app"></div>', '<a data-testid="AppTabBar_Profile_Link" href="/hadith_fr">Profil</a><div id="app"></div>'));
    }
    return html(fs.readFileSync(path.join(fakeDir, `${HOSTS[host]}.html`)));
  }).listen(443, () => console.log('Serveur prêt', siteIp));
} else {
  // ---------- Essai ----------
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-safari-'));
  fs.cpSync(path.join(root, 'dist/safari'), ext, { recursive: true });
  // Permissions facultatives rendues obligatoires : le test ne peut pas cliquer « Autoriser ».
  const mf = path.join(ext, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  m.host_permissions.push(...m.optional_host_permissions); delete m.optional_host_permissions;
  fs.writeFileSync(mf, JSON.stringify(m));

  const driver = spawn('safaridriver', ['-p', '4444'], { stdio: 'inherit' });
  // Une fenêtre de Safari restée ouverte bloque tout : on arrête après un délai, captures à l'appui.
  process.on('exit', () => { driver.kill('SIGKILL'); try { execFileSync('killall', ['-9', 'Safari', 'safaridriver'], { stdio: 'ignore' }); } catch { /* déjà fermés */ } });
  setTimeout(() => { console.log('FAIL délai dépassé'); sh('screencapture -x dist/captures/ecran-bloque.png'); process.exit(1); }, 8 * 60000).unref();
  await wait(2000);
  let limit = 40000; // au-delà : Safari est bloqué par une fenêtre
  const wd = async (method, p, body) => {
    const r = await fetch(`http://localhost:4444${p}`, { method, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(/execute/.test(p) ? limit : 60000) });
    const { value } = await r.json();
    if (value?.error) throw new Error(`${p} : ${value.error} ${value.message}`);
    return value;
  };
  const s = `/session/${(await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', acceptInsecureCerts: true } } })).sessionId}`;
  await wd('POST', `${s}/timeouts`, { script: 170000, pageLoad: 25000 });
  let failures = 0;
  const check = (name, ok, info = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${ok ? '' : typeof info === 'string' ? info : JSON.stringify(info)}`); if (!ok) failures++; };
  const ev = (fn, ...args) => wd('POST', `${s}/execute/async`, {
    script: `const done = arguments[arguments.length - 1]; Promise.resolve().then(() => (${fn})(...[...arguments].slice(0, -1))).then((v) => done({ v }), (e) => done({ e: String(e?.message || e) }));`, args,
  }).then((r) => { if (r?.e) throw new Error(r.e); return r?.v; });
  const shot = async (name) => { fs.mkdirSync(path.join(root, 'dist/captures'), { recursive: true }); fs.writeFileSync(path.join(root, `dist/captures/${name}.png`), Buffer.from(await wd('GET', `${s}/screenshot`), 'base64')); };
  const state = (q = '') => local(q);

  fs.mkdirSync(path.join(root, 'dist/captures'), { recursive: true });
  const sh = (c) => { try { console.log(`$ ${c}\n${execFileSync('bash', ['-c', c], { timeout: 30000 }).toString().slice(0, 6000)}`); } catch (e) { console.log(`$ ${c}\n${e.message} ${e.stdout || ''}`); } };
  try {
    const t0 = Date.now();
    const { extension } = await wd('POST', `${s}/webextension`, { type: 'path', path: ext });
    check('extension acceptée par Safari', !!extension, extension);
    // À l'installation, l'extension ouvre ses réglages.
    // Il arrive à Safari, tout juste lancé, de ne pas démarrer l'arrière-plan : on réinstalle une fois.
    let options;
    for (let i = 0; i < 80 && !options; i++) {
      if (i === 30) {
        console.log('NOTE réglages pas ouverts après 15 s : extension réinstallée');
        await wd('DELETE', `${s}/webextension/${encodeURIComponent(extension)}`).catch((e) => console.log(e.message));
        await wd('POST', `${s}/webextension`, { type: 'path', path: ext });
      }
      await wait(500);
      for (const h of await wd('GET', `${s}/window/handles`)) {
        await wd('POST', `${s}/window`, { handle: h });
        const u = await wd('GET', `${s}/url`).catch(() => '');
        if (u.includes('/src/ui/options.html')) { options = h; break; }
      }
    }
    check('réglages ouverts à l’installation (arrière-plan démarré)', !!options);
    console.log(`après ${Date.now() - t0} ms`);
    sh('screencapture -x dist/captures/ecran-depart.png');
    if (!options) throw new Error('page des réglages introuvable');
    await wait(3000);
    await shot('reglages');
    const info = await ev(() => ({
      url: location.href, version: chrome.runtime.getManifest().version, text: document.body.innerText.slice(0, 300),
      api: { alarms: !!chrome.alarms, session: !!chrome.storage.session, windows: !!chrome.windows?.create, notifications: !!chrome.notifications, scripting: !!chrome.scripting, offscreen: !!chrome.offscreen },
    }));
    console.log(JSON.stringify(info));
    check('réglages affichés', info.text.length > 100, info);
    const perms = await ev(async () => ({ all: await chrome.permissions.getAll(), fb: await chrome.permissions.contains({ origins: ['https://www.facebook.com/*'] }) }));
    console.log('permissions', JSON.stringify(perms));
    // Sonde : demande d'accès par un vrai clic, puis capture de l'écran entier.
    const btn = Object.values(await wd('POST', `${s}/element`, { using: 'css selector', value: '#allowNetworks' }))[0];
    console.log('sites à autoriser :', await ev(() => document.querySelector('#accessList').textContent));
    wd('POST', `${s}/element/${btn}/click`, {}).then(() => console.log('clic fait'), (e) => console.log('clic', e.message));
    await wait(3000);
    fs.mkdirSync(path.join(root, 'dist/captures'), { recursive: true });
    sh('screencapture -x dist/captures/ecran-permission.png');
    for (let i = 0; i < 3; i++) {
      sh(`osascript -e 'tell application "System Events" to tell process "Safari" to click (first button of window 1 whose name starts with "Always Allow")'`);
      await wait(1500);
    }
    sh('screencapture -x dist/captures/ecran-permission2.png');
    console.log('accès', JSON.stringify(await ev(() => chrome.permissions.getAll()).catch((e) => e.message)));
    check('accès aux sites accordé par le bouton « Autoriser »', await ev((o) => chrome.permissions.contains({ origins: o }), m.host_permissions));
    limit = 170000;
    const send = (type, extra = {}) => ev(async (t, e) => {
      const r = await Promise.race([chrome.runtime.sendMessage({ type: t, ...e }), new Promise((_, j) => setTimeout(() => j(new Error('sans réponse')), 160000))]);
      return r?.data?.startsWith?.('data:image') ? { ...r, data: r.data } : r;
    }, type, extra);
    const status = await send('status').catch((e) => ({ error: e.message }));
    check('l’arrière-plan répond', !!status?.ok, status);

    // Deux parties, lancées sur deux Mac en même temps (PARTIE=2 : autres réseaux et imports).
    const part2 = process.env.PARTIE === '2';
    const targets = part2 ? [
      ...['instagram', 'threads', 'linkedin'].map((platform) => ({ platform, id: 'me', name: 'Mon compte', enabled: true })),
      { platform: 'fbpage', id: 'HadithShareFr', pageId: '1122334455', name: 'HadithShare FR', enabled: true },
    ] : [['x', 'me', 'Mon compte'], ['bluesky', 'me', 'Mon compte'], ['whatsapp', 'Famille Hadith', 'Famille Hadith'], ['telegram', '@hadith_fr', '@hadith_fr'], ['pinterest', 'Hadiths du jour', 'Hadiths du jour'], ['fbprofile', 'me', 'Mon compte']]
      .map(([platform, id, name]) => ({ platform, id, name, enabled: true }));
    await ev(async (targets) => {
      await chrome.storage.local.set({ account: { token: 'T'.repeat(48), name: 'Test', linkedAt: Date.now(), syncedTs: Date.now() + 864e5 }, remote: { rev: 1, checkedAt: 9e15, deviceAt: 9e15 } });
      const { settings = {} } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, siteUrl: 'https://hadithshare.com', locale: 'fr', mode: 'image', targets,
        groups: [{ id: '111', name: 'Groupe Un', url: 'https://www.facebook.com/groups/111/', enabled: true }],
        template: '{texte}\n\n{lien}', safety: { dryRun: false, foreground: false, ownWindow: true, maxConsecutiveErrors: 30 } } });
    }, targets);

    // Image fabriquée par Safari, avec puis sans l'autorisation de cadre du site.
    if (!part2) for (const [csp, label] of [['0', 'cadre refusé, secours du serveur'], ['1', 'site actuel']]) {
      await state(`?csp=${csp}`);
      const before = (await state()).seen.length;
      const t0 = Date.now();
      const slug = csp === '1' ? 'hadith-65966' : 'hadith-65962';
      const r = await send('renderTest', { slug }).catch((e) => ({ error: e.message }));
      const calls = (await state()).seen.slice(before);
      console.log(label, Date.now() - t0, 'ms', JSON.stringify(calls), r?.ok, r?.error || '');
      if (r?.data) { fs.mkdirSync(path.join(root, 'dist/captures'), { recursive: true }); fs.writeFileSync(path.join(root, `dist/captures/carte-csp${csp}.png`), Buffer.from(r.data.split(',')[1], 'base64')); }
      check(`image de la carte (${label})`, !!r?.ok && /^data:image\/png/.test(r.data), r);
      if (csp === '1') check('image fabriquée par Safari, sans le serveur', calls.length > 0 && calls.every((c) => !c.includes('/image')), calls);
    }
    for (const id of [...(part2 ? [] : ['111']), ...targets.map((x) => `${x.platform}:${x.id}`)]) {
      const n = (await state()).posted.length;
      const t0 = Date.now();
      const r = await send('postNow', { groupId: id }).catch((e) => ({ error: e.message }));
      const p = (await state()).posted.slice(n);
      check(`publication ${id} (${Math.round((Date.now() - t0) / 1000)} s)`, !!r?.data?.ok && p.length === 1 && !!(p[0].file || p[0].image), { r, p });
    }
    if (part2) {
      // Session partagée ? Un onglet ouvert par l'extension doit retrouver la connexion d'un autre onglet.
      const tab = async () => { await wd('POST', `${s}/window`, { handle: (await wd('POST', `${s}/window/new`, { type: 'tab' })).handle }); };
      await tab(); await wd('POST', `${s}/url`, { url: 'https://www.linkedin.com/__test/cookie?pose=1' });
      await wd('POST', `${s}/url`, { url: 'https://www.linkedin.com/__test/cookie' });
      const same = await wd('GET', `${s}/title`);
      await tab(); await wd('POST', `${s}/url`, { url: 'https://www.linkedin.com/__test/cookie?autre' });
      const other = await wd('GET', `${s}/title`);
      await wd('POST', `${s}/window`, { handle: options });
      const U = 'https://www.linkedin.com/__test/cookie?';
      const probe = (name, body) => ev(`async (U) => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const look = async (id) => { await sleep(2500); const t = await chrome.tabs.get(id); const [x] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => [document.cookie, document.referrer] }).catch((e) => [{ result: e.message }]); return [t.title, x?.result, t.url]; };
        ${body}
      }`, U).then((v) => console.log('sonde', name, JSON.stringify(v)), (e) => console.log('sonde', name, e.message));
      await probe('onglet inactif puis rechargé', `const t = await chrome.tabs.create({ url: U + 'a', active: false }); const r = [await look(t.id)]; await chrome.tabs.reload(t.id); r.push(await look(t.id)); await chrome.tabs.update(t.id, { url: U + 'a2' }); r.push(await look(t.id)); await chrome.tabs.remove(t.id); return r;`);
      await probe('onglet actif', `const t = await chrome.tabs.create({ url: U + 'b', active: true }); const r = await look(t.id); await chrome.tabs.remove(t.id); return r;`);
      await probe('vide puis adresse', `const t = await chrome.tabs.create({ url: 'about:blank', active: false }); await sleep(800); await chrome.tabs.update(t.id, { url: U + 'c' }); const r = await look(t.id); await chrome.tabs.remove(t.id); return r;`);
      await probe('sans adresse puis adresse', `const t = await chrome.tabs.create({ active: false }); await sleep(800); await chrome.tabs.update(t.id, { url: U + 'c2' }); const r = await look(t.id); await chrome.tabs.remove(t.id); return r;`);
      await probe('fenêtre', `const w = await chrome.windows.create({ url: U + 'd' }); const [t] = await chrome.tabs.query({ windowId: w.id }); const r = await look(t.id); await chrome.windows.remove(w.id); return r;`);
      await probe('page de l’extension puis adresse', `const t = await chrome.tabs.create({ url: chrome.runtime.getURL('LICENSE'), active: false }); await sleep(800); await chrome.tabs.update(t.id, { url: U + 'e' }); const r = await look(t.id); await chrome.tabs.remove(t.id); return r;`);
      const fromExt = 'voir sondes';
      console.log('session :', JSON.stringify({ same, other, fromExt }));
      process.exit(0);
      check('Page Facebook : la bonne Page', (await state()).posted.some((p) => p.host === 'business.facebook.com' && p.asset === '1122334455'), (await state()).posted);
      const list = (r) => (r?.data?.items || r?.data?.groups || r?.data?.pages || []);
      for (const [label, type, extra, key, want] of [
        ['groupes Facebook', 'importGroups', {}, 'id', ['111', 'deux.groupe']],
        ['Pages Facebook', 'importFbPages', {}, 'id', ['61550001111', 'HadithShareFr']],
        ['tableaux Pinterest', 'importList', { platform: 'pinterest' }, 'name', ['Hadiths du jour', 'Sunna']],
        ['groupes WhatsApp', 'importList', { platform: 'whatsapp' }, 'name', null],
        ['groupes et chaînes Telegram', 'importList', { platform: 'telegram' }, 'id', ['-1001234567', '-4455667']],
      ]) {
        const r = await send(type, extra).catch((e) => ({ error: e.message }));
        const got = list(r).map((x) => x[key]).sort();
        check(`import : ${label}`, want ? JSON.stringify(got) === JSON.stringify(want) : got.includes('Famille Hadith') && !got.includes('Amis'), r);
      }
    }
    // Publication planifiée : sans aucun appel de la page, l'alarme doit réveiller l'arrière-plan
    // (Safari le décharge après une trentaine de secondes) et publier.
    if (!part2) {
      const n = (await state()).posted.length;
      await ev(async () => {
        const { settings, state } = await chrome.storage.local.get(['settings', 'state']);
        await chrome.storage.local.set({
          settings: { ...settings, enabled: true, targets: settings.targets.filter((x) => x.platform === 'whatsapp'), groups: [],
            schedule: { ...settings.schedule, start: '00:00', end: '23:59', days: [0, 1, 2, 3, 4, 5, 6], minGapMinutes: 10, postsPerDay: 20, networks: { whatsapp: { perDay: 20, perTarget: 20 } } } },
          state: { ...state, history: [], running: false, pausedReason: null, pausedUntil: null, pausedPlatforms: {}, consecutiveErrors: 0, nextAt: Date.now() + 45000, netNext: { whatsapp: Date.now() + 45000 } },
        });
      });
      const t0 = Date.now();
      let p = [];
      while (!p.length && Date.now() - t0 < 160000) { await wait(5000); p = (await state()).posted.slice(n); }
      check(`publication planifiée (${Math.round((Date.now() - t0) / 1000)} s)`, p.length === 1, await ev(async () => { const { settings, state } = await chrome.storage.local.get(['settings', 'state']); return { sch: settings.schedule, enabled: settings.enabled, state: { ...state, history: state.history?.slice(-2) } }; }));
      await ev(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, enabled: false } }); });
    }
    const logs = await ev(async () => Object.values(await chrome.storage.local.get(null)).filter(Array.isArray).flat().filter((x) => x?.msg).map((x) => `${x.level} ${x.msg} ${JSON.stringify(x.details || '')}`).slice(-60));
    console.log(logs.join('\n'));
    await wd('POST', `${s}/window`, { handle: options });
    await shot('reglages-fin');
    await wd('POST', `${s}/url`, { url: info.url.replace('options.html', 'popup.html') });
    await wait(1500);
    check('popup affiché', (await ev(() => document.body.innerText)).length > 30);
    await shot('popup');
    // Depuis une page de l'extension, Safari ouvre le site dans un autre onglet : on en crée un.
    await wd('POST', `${s}/window`, { handle: (await wd('POST', `${s}/window/new`, { type: 'tab' })).handle });
    await wd('POST', `${s}/url`, { url: 'https://hadithshare.com/fr' }).catch((e) => console.log('chargement du site', e.message));
    await wait(2000);
    check('le site reconnaît l’extension', await ev(() => [...document.documentElement.attributes].some((a) => a.name.startsWith('data-hadithshare-ext'))));
  } catch (e) { check('déroulement', false, e.stack); }
  await wd('DELETE', s).catch(() => {});
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
  process.exit(failures ? 1 : 0);
}
