// Usage : npm run build:firefox && npm run e2e:firefox
// Firefox : publication sur la fausse page Facebook (proxy qui détourne facebook.com).
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import http from 'node:http'; import https from 'node:https'; import net from 'node:net';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// Copie de dist/firefox avec les réseaux en permissions obligatoires (le test ne peut pas cliquer « Autoriser »).
const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'ffext-'));
fs.cpSync(path.join(root, 'dist/firefox'), ext, { recursive: true });
{ const m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8')); m.host_permissions.push(...m.optional_host_permissions); delete m.optional_host_permissions; fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m)); }
const fakeX = fs.readFileSync(path.join(root, 'test/fake-platforms/x.html'), 'utf8');
const fakeLib = fs.readFileSync(path.join(root, 'test/fake-platforms/fake-lib.js'), 'utf8');
const fake = fs.readFileSync(path.join(root, 'test/fake-facebook.html'), 'utf8');
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));
const real = JSON.parse(execFileSync('curl', ['-s4', 'https://hadithshare.com/api/extension/cards?locale=fr'], { maxBuffer: 1 << 26 }).toString());
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url.startsWith('/api/extension/cards') && !req.url.includes('explanation')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ...real, cards: real.cards.map((c) => ({ ...c, image_url: 'http://127.0.0.1:8765/card.png' })) })); }
  else if (req.url === '/card.png') { res.setHeader('Content-Type', 'image/png'); res.end(png); }
  else { res.statusCode = 404; res.end(); }
}).listen(8765);
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffc-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=www.facebook.com', '-addext', 'subjectAltName=DNS:www.facebook.com,DNS:web.facebook.com,DNS:hadithshare.com,DNS:x.com', '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const posted = [];
https.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  if (req.url.endsWith('/__test/posted')) { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { posted.push({ host, ...JSON.parse(b) }); res.end('{}'); }); return; }
  // hadithshare.com (seul site autorisé) : flux réel, image locale.
  if (host === 'hadithshare.com') {
    if (req.url.startsWith('/api/extension/cards') && !req.url.includes('explanation')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ ...real, cards: real.cards.map((c) => ({ ...c, image_url: 'https://hadithshare.com/card.png' })) })); }
    if (req.url === '/card.png') { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
    res.statusCode = 404; return res.end();
  }
  if (req.url === '/__fake/fake-lib.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fakeLib); }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (host === 'x.com') return res.end(fakeX);
  // Compte Facebook « connecté » (depuis la 1.2.5, rien n'est publié sans compte identifié).
  res.setHeader('Set-Cookie', 'c_user=100012345; Secure; Path=/; Domain=.facebook.com');
  res.end(fake);
}).listen(8443);
// Proxy : CONNECT facebook → 8443 ; le reste passe.
http.createServer((req, res) => { res.statusCode = 502; res.end(); }).on('connect', (req, sock, head) => {
  const [host, port] = req.url.split(':');
  const fb = /(^|\.)facebook\.com$/.test(host) || host === 'hadithshare.com' || host === 'x.com';
  const up = net.connect(fb ? 8443 : +port, fb ? '127.0.0.1' : host, () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up); });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
}).listen(8899);

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-'));
fs.writeFileSync(path.join(prof, 'user.js'), ['intl.locale.requested","fr', 'intl.accept_languages","fr'].map(p => `user_pref("${p}");`).join('\n') + `
user_pref("network.proxy.type", 1); user_pref("network.proxy.ssl", "127.0.0.1"); user_pref("network.proxy.ssl_port", 8899);
user_pref("network.proxy.http", "127.0.0.1"); user_pref("network.proxy.http_port", 8899); user_pref("network.proxy.no_proxies_on", "127.0.0.1,localhost");
`);
const ff = spawn('firefox', [...(process.env.HEADFUL ? [] : ['--headless']), '--no-remote', '--profile', prof, '--remote-debugging-port=9445', 'about:blank'], { stdio: 'ignore' });
// Toujours fermer ce Firefox, même si le test plante (sinon il garde le port et la session suivante est refusée).
const killFf = () => { try { ff.kill(); } catch {} };
process.on('exit', killFf); process.on('uncaughtException', (e) => { console.error(e); killFf(); process.exit(1); });
await new Promise(r => setTimeout(r, 6000));
const ws = new WebSocket('ws://127.0.0.1:9445/session'); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = {};
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } };
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
{ const s = await cmd('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } }); if (s.error) console.log(JSON.stringify(s).slice(0, 300)); }
{ const r = await cmd("webExtension.install", { extensionData: { type: "path", path: ext } }); if (r.error) console.log(JSON.stringify(r).slice(0, 300)); }
await new Promise(r => setTimeout(r, 5000));
const tree = await cmd('browsingContext.getTree', {}); if (!tree.result) console.log(JSON.stringify(tree).slice(0,400));
const opt = tree.result.contexts.find(c => c.url.startsWith('moz-extension://')).context;
const ev = async (expr) => { const r = await cmd('script.evaluate', { target: { context: opt }, awaitPromise: true, expression: expr }); return r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails?.text || r); };
let fails = 0; const check = (n, c, i = '') => { console.log(`${c ? 'OK  ' : 'FAIL'} ${n} ${i}`); if (!c) fails++; };
const set = (p) => ev(`(async () => { const { settings = {} } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, ...${JSON.stringify(p)} } }); return 'ok'; })()`);
const post = (gid) => ev(`chrome.runtime.sendMessage({ type: 'postNow', groupId: '${gid}' }).then(r => JSON.stringify(r))`);

// Compte HadithShare lié (obligatoire pour publier), sans synchronisation des réglages pendant le test.
await ev(`chrome.storage.local.set({ account: { token: 'T'.repeat(48), name: 'Test', linkedAt: Date.now(), syncedTs: Date.now() + 864e5 }, remote: { rev: 1, checkedAt: 9e15, deviceAt: 9e15 } }).then(() => 'ok')`);
await set({ safety: { dryRun: false, foreground: process.env.FG === '1', maxConsecutiveErrors: 9 },  mode: 'link', template: '{texte}\n\n{lien}', groups: [{ id: '111', name: 'Groupe Un', url: 'https://www.facebook.com/groups/111/' + (process.env.FBQ || ''), enabled: true }] });
const imp = JSON.parse(await ev("chrome.runtime.sendMessage({ type: 'importGroups' }).then(r => JSON.stringify(r))"));
check('Firefox : import des groupes', imp.ok && imp.data.groups.length === 2, JSON.stringify(imp.data?.groups?.map(g => g.id) || imp));
let r = JSON.parse(await post('111'));
check('Firefox : publication texte', r.ok && r.data.ok && posted.length === 1 && posted[0].text.length > 20, JSON.stringify(r.data).slice(0, 300));
const focusBack = await ev(`(async () => { const w = await chrome.windows.getLastFocused(); const t = await chrome.tabs.getCurrent(); return String(w.id === t.windowId); })()`);
check('Firefox : le focus revient à la fenêtre de l’utilisateur', focusBack === 'true', focusBack);
if (process.env.DBG) {
const fbc = (await cmd('browsingContext.getTree', {})).result.contexts.filter(c => c.url.includes('facebook.com'));
for (const c of fbc) { const r = await cmd('script.evaluate', { target: { context: c.context }, awaitPromise: false, expression: "JSON.stringify({u: location.href, f: document.hasFocus(), v: document.visibilityState, t: (document.querySelector('[role=textbox]')||{}).innerText, d: !!document.querySelector('[role=dialog]')})" }); console.log('DBG', JSON.stringify(r.result?.result?.value)); }
}
await set({ mode: 'image' });
r = JSON.parse(await post('111'));
check('Firefox : publication avec image', r.ok && r.data.ok && posted[1]?.image?.type === 'image/png' && posted[1].image.size === png.length, JSON.stringify(posted[1]?.image || r.data).slice(0, 300));
const tabs = (await cmd('browsingContext.getTree', {})).result.contexts.filter(c => c.url.includes('facebook.com'));
check('Firefox : onglet refermé', tabs.length === 0, `(${tabs.length})`);
// Autre réseau (X) : texte raccourci, image collée sous Firefox (objets créés côté page).
await set({ targets: [{ platform: 'x', id: 'me', name: 'Mon compte', enabled: true }] });
r = JSON.parse(await post('x:me'));
const px = posted.at(-1);
check('Firefox : publication sur X avec image', r.ok && r.data.ok && px?.host === 'x.com' && px.file?.type === 'image/png', JSON.stringify(r.data).slice(0, 300));
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
ff.kill(); process.exit(fails ? 1 : 0);
