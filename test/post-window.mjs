// Fenêtre de publication unique (Chrome) : vérifie, dans un vrai bureau X11, qu'une publication ne
// prend jamais le focus et ne change pas de bureau. Extension chargée dans Chromium, faux réseaux
// en HTTPS local (test/fake-platforms/) ; ne touche jamais aux vrais sites.
// Chromium est piloté directement en CDP, sans Playwright : Playwright simule le focus et la
// visibilité de chaque page, ce qui fausserait la mesure.
// Usage : CHROME_PATH=... xvfb-run dbus-run-session sh -c 'openbox & sleep 2; node test/post-window.mjs'
// (remplacer openbox par « muffin --x11 » pour le gestionnaire de Cinnamon). Outils : xdotool, wmctrl, xprop, xterm.
// SCENARIO=reseaux (tous les réseaux, fenêtre sur un autre bureau) ou fenetre (cycle de vie) ; par défaut les deux.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { execFileSync, spawn } from 'node:child_process';

const root = path.resolve(process.env.EXT_ROOT || path.join(path.dirname(new URL(import.meta.url).pathname), '..'));
const here = path.dirname(new URL(import.meta.url).pathname);
const scenario = process.env.SCENARIO || 'tous';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, ...args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));

// ---------- Extension (permissions facultatives rendues obligatoires) et faux réseaux ----------
const ext = tmp('hs-ext-');
for (const f of ['_locales', 'icons', 'src', 'vendor']) fs.cpSync(path.join(root, f), path.join(ext, f), { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
manifest.host_permissions.push(...manifest.optional_host_permissions);
delete manifest.optional_host_permissions;
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest));

const HOSTS = {
  'x.com': 'x', 'bsky.app': 'bluesky', 'www.threads.com': 'threads', 'www.linkedin.com': 'linkedin', 'www.instagram.com': 'instagram',
  'www.pinterest.com': 'pinterest', 'web.whatsapp.com': 'whatsapp', 'web.telegram.org': 'telegram', 'business.facebook.com': 'fbpage',
};
const API = {
  'bsky.app /xrpc/com.atproto.repo.createRecord': { uri: 'at://did:plc:abc123xyz/app.bsky.feed.post/3kabcdefg12' },
  'www.instagram.com /api/v1/media/configure/': { media: { code: 'CabcDEF123' } },
  'business.facebook.com /api/graphql/': { data: { publish: { post_id: '998877665544' } } },
};
const allHosts = ['hadithshare.com', 'www.facebook.com', ...Object.keys(HOSTS)];
const cert = tmp('hs-cert-');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=hadithshare.com', '-addext',
  `subjectAltName=${allHosts.map((h) => `DNS:${h}`).join(',')}`, '-keyout', `${cert}/key.pem`, '-out', `${cert}/cert.pem`], { stdio: 'ignore' });
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));
const cards = [1, 2, 3].map((i) => ({ id: i, slug: `carte-${i}`, intro: 'Le Prophète ﷺ a dit :', text: 'إنما الأعمال بالنيات', translation: 'Les actes ne valent que par les intentions.',
  attribution: 'Bukhari 1', grade: 'Sahih', local: { intro: 'Le Prophète ﷺ a dit :', attribution: 'Bukhari 1', grade: 'Sahih' }, url: `https://hadithshare.com/fr/card/carte-${i}`, image_url: 'https://hadithshare.com/card.png', category_ids: [1] }));
// Chaque fausse page signale, à la publication, si Chrome la considère visible.
const REPORT = "<script>{const f=window.fetch;window.fetch=(u,o)=>{if(u==='/__test/posted'&&o?.body)o={...o,body:JSON.stringify({...JSON.parse(o.body),vis:document.visibilityState})};return f(u,o)}}</script>";
const posted = [];
const server = https.createServer({ key: fs.readFileSync(`${cert}/key.pem`), cert: fs.readFileSync(`${cert}/cert.pem`) }, (req, res) => {
  const host = req.headers.host.split(':')[0];
  const { pathname } = new URL(req.url, `https://${host}`);
  const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
  if (pathname === '/__test/posted') {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => { posted.push({ host, ...JSON.parse(body) }); res.end('{}'); });
    return;
  }
  if (pathname === '/__fake/fake-lib.js') return send('text/javascript', fs.readFileSync(path.join(here, 'fake-platforms/fake-lib.js')));
  if (API[`${host} ${pathname}`]) { req.resume(); return send('application/json', JSON.stringify(API[`${host} ${pathname}`])); }
  if (pathname.startsWith('/api/extension/cards')) return send('application/json', JSON.stringify({ categories: [{ id: 1, title: 'Foi', count: 3 }], cards }));
  if (pathname === '/card.png' || /^\/api\/v1\/hadiths\/.*\/image$/.test(pathname)) return send('image/png', png);
  if (host === 'hadithshare.com') { res.statusCode = 404; return res.end(); }
  const file = host === 'www.facebook.com' ? 'fake-facebook.html' : `fake-platforms/${HOSTS[host]}.html`;
  return send('text/html; charset=utf-8', fs.readFileSync(path.join(here, file), 'utf8').replace(/<head>|<meta[^>]*>/, (m) => m + REPORT));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// ---------- Chromium en CDP ----------
const profile = tmp('hs-prof-');
const chrome = spawn(process.env.CHROME_PATH || 'chromium', [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=fr',
  ...(process.getuid() === 0 ? ['--no-sandbox'] : []), `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-features=DisableLoadExtensionCommandLineSwitch',
  `--host-resolver-rules=${allHosts.map((h) => `MAP ${h}:443 127.0.0.1:${server.address().port}`).join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, '--no-proxy-server', '--ignore-certificate-errors', 'about:blank'],
  { stdio: 'ignore', env: { ...process.env, LANGUAGE: 'fr' } });
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await fn(); if (v) return v; } return null; };
const portFile = path.join(profile, 'DevToolsActivePort');
const [port, wsPath] = (await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('/') && fs.readFileSync(portFile, 'utf8'))).trim().split('\n');
const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const waiting = new Map();
ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const targets = async () => (await cdp('Target.getTargets')).targetInfos;
const worker = await until(async () => (await targets()).find((x) => x.type === 'service_worker' && x.url.endsWith('/src/background.js')));
const extId = worker.url.split('/')[2];
const { targetId } = await cdp('Target.createTarget', { url: `chrome-extension://${extId}/src/ui/options.html` });
const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
await sleep(1500);
async function evaluate(fn, arg = null) {
  const r = await cdp('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

// ---------- Bureau ----------
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` ${info}`}`); if (!ok) failures++; };
const editor = spawn('xterm', ['-e', 'sh', '-c', 'printf "\\033]0;EDITEUR\\007"; cat >/dev/null'], { stdio: 'ignore' });
const editorId = await until(() => sh('xdotool', 'search', '--name', '^EDITEUR$').split('\n')[0]);
const focusEditor = async () => { sh('xdotool', 'windowactivate', editorId); await sleep(1000); };
const activeName = () => sh('xdotool', 'getwindowname', sh('xdotool', 'getactivewindow'));
// Tout changement de fenêtre active ou de bureau, même bref, est noté par xprop -spy.
const changes = [];
const spy = spawn('xprop', ['-root', '-spy', '_NET_ACTIVE_WINDOW', '_NET_CURRENT_DESKTOP'], { stdio: ['ignore', 'pipe', 'ignore'] });
spy.stdout.on('data', (d) => changes.push(...String(d).trim().split('\n')));
async function quietly(fn) {
  await focusEditor();
  changes.length = 0;
  const value = await fn();
  await sleep(700);
  return { value, stolen: changes.length > 0 || activeName() !== 'EDITEUR', trace: `${changes.join(' ; ')} → ${activeName()}` };
}

const names = ['fbprofile', 'fbpage', 'pinterest', 'instagram', 'x', 'threads', 'bluesky', 'linkedin', 'whatsapp', 'telegram'];
const ids = { fbpage: 'HadithShareFr', pinterest: 'Hadiths du jour', whatsapp: 'Famille Hadith', telegram: '@hadith_fr' };
const list = names.map((platform) => ({ platform, id: ids[platform] || 'me', name: ids[platform] || 'Mon compte', enabled: true, ...(platform === 'fbpage' ? { pageId: '1122334455' } : {}) }));
await evaluate(async (settings) => {
  await chrome.storage.local.set({ settings,
    account: { token: 'T'.repeat(48), name: 'Test', linkedAt: Date.now(), syncedTs: Date.now() + 864e5 }, remote: { rev: 1, checkedAt: 9e15, deviceAt: 9e15 } });
}, { siteUrl: 'https://hadithshare.com', locale: 'fr', mode: 'image', targets: list, template: '{intro}\n\n{texte}\n\n📚 {source}',
  groups: [{ id: '123456', name: 'Groupe', url: 'https://www.facebook.com/groups/123456', enabled: true }],
  safety: { dryRun: false, foreground: false, ownWindow: true, maxConsecutiveErrors: 3 } });
await cdp('Storage.setCookies', { cookies: [{ name: 'c_user', value: '100012345', domain: '.facebook.com', path: '/', secure: true }] });

const post = async (groupId) => {
  const n = posted.length;
  const { value, stolen, trace } = await quietly(() => evaluate((id) => chrome.runtime.sendMessage({ type: 'postNow', groupId: id }), groupId));
  return { r: value.data || value, p: posted[n] || null, stolen, trace };
};
const windows = () => evaluate(async () => (await chrome.windows.getAll({ populate: true })).map((w) => ({ id: w.id, state: w.state, urls: w.tabs.map((x) => x.url) })));
const postWindows = async () => (await windows()).filter((w) => w.urls.some((u) => u.endsWith('/src/ui/publish.html')));
const report = (label, o) => {
  check(`${label} : publié`, o.r.ok && !!o.p, JSON.stringify(o.r));
  check(`${label} : focus et bureau inchangés`, !o.stolen, o.trace);
};

sh('wmctrl', '-n', '2');
let first = await post('123456');
report('première publication (ouvre la fenêtre)', first);
let [win, ...others] = await postWindows();
check('une seule fenêtre de publication, gardée avec sa page d\'attente', win && !others.length && win.urls.length === 1, JSON.stringify(await windows()));

if (scenario !== 'fenetre') {
  const wid = sh('wmctrl', '-l').split('\n').find((l) => /HadithShare · /.test(l))?.split(' ')[0];
  sh('wmctrl', '-i', '-r', wid, '-t', '1');
  await sleep(1000);
  const desktop = () => sh('wmctrl', '-l').split('\n').find((l) => l.startsWith(wid))?.split(/\s+/)[1];
  check('fenêtre placée sur le bureau 2', desktop() === '1', sh('wmctrl', '-l'));
  for (const target of list) {
    const o = await post(`${target.platform}:${target.id}`);
    report(`${target.platform}, fenêtre sur un autre bureau (${o.p?.vis})`, o);
  }
  check('la fenêtre est restée sur le bureau 2', desktop() === '1', sh('wmctrl', '-l'));
  check('toujours la même fenêtre', (await postWindows()).map((w) => w.id).join() === String(win?.id));
}

if (scenario !== 'reseaux' && win) {
  await evaluate((id) => chrome.windows.update(id, { state: 'minimized' }), win.id);
  await sleep(800);
  let o = await post('x:me');
  report('fenêtre réduite', o);
  let now = await postWindows();
  check('fenêtre réduite : remplacée par une seule autre', now.length === 1 && now[0].id !== win.id && now[0].state === 'normal', JSON.stringify(now));

  await evaluate((id) => chrome.windows.remove(id), now[0].id);
  o = await post('threads:me');
  report('fenêtre fermée par l\'utilisateur', o);
  now = await postWindows();
  check('fenêtre fermée : une nouvelle', now.length === 1, JSON.stringify(now));

  await evaluate((id) => chrome.tabs.create({ windowId: id, url: 'https://hadithshare.com/perso' }), now[0].id);
  o = await post('bluesky:me');
  report('onglet personnel dans la fenêtre', o);
  const all = await windows();
  check('onglet personnel laissé en place, publication ailleurs', all.some((w) => w.id === now[0].id && w.urls.length === 1 && w.urls[0].endsWith('/perso')) && (await postWindows())[0]?.id !== now[0].id, JSON.stringify(all));
}

spy.kill(); editor.kill(); ws.close(); chrome.kill(); server.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
