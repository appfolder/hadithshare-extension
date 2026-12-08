// Usage : npm run build:firefox && npm run e2e:firefox
// Firefox : publication sur la fausse page Facebook (proxy qui détourne facebook.com).
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import http from 'node:http'; import https from 'node:https'; import net from 'node:net';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ext = path.join(root, 'dist/firefox');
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
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=www.facebook.com', '-addext', 'subjectAltName=DNS:www.facebook.com,DNS:web.facebook.com', '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const posted = [];
https.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) }, (req, res) => {
  if (req.url.endsWith('/__test/posted')) { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { posted.push(JSON.parse(b)); res.end('{}'); }); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fake);
}).listen(8443);
// Proxy : CONNECT facebook → 8443 ; le reste passe.
http.createServer((req, res) => { res.statusCode = 502; res.end(); }).on('connect', (req, sock, head) => {
  const [host, port] = req.url.split(':');
  const fb = /(^|\.)facebook\.com$/.test(host);
  const up = net.connect(fb ? 8443 : +port, fb ? '127.0.0.1' : host, () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up); });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
}).listen(8899);

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-'));
fs.writeFileSync(path.join(prof, 'user.js'), ['intl.locale.requested","fr', 'intl.accept_languages","fr'].map(p => `user_pref("${p}");`).join('\n') + `
user_pref("network.proxy.type", 1); user_pref("network.proxy.ssl", "127.0.0.1"); user_pref("network.proxy.ssl_port", 8899);
user_pref("network.proxy.http", "127.0.0.1"); user_pref("network.proxy.http_port", 8899); user_pref("network.proxy.no_proxies_on", "127.0.0.1,localhost");
`);
const ff = spawn('firefox', [...(process.env.HEADFUL ? [] : ['--headless']), '--no-remote', '--profile', prof, '--remote-debugging-port=9445', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 6000));
const ws = new WebSocket('ws://127.0.0.1:9445/session'); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = {};
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } };
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
await cmd('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
await cmd('webExtension.install', { extensionData: { type: 'path', path: ext } });
await new Promise(r => setTimeout(r, 5000));
const tree = await cmd('browsingContext.getTree', {});
const opt = tree.result.contexts.find(c => c.url.startsWith('moz-extension://')).context;
const ev = async (expr) => { const r = await cmd('script.evaluate', { target: { context: opt }, awaitPromise: true, expression: expr }); return r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails?.text || r); };
let fails = 0; const check = (n, c, i = '') => { console.log(`${c ? 'OK  ' : 'FAIL'} ${n} ${i}`); if (!c) fails++; };
const set = (p) => ev(`(async () => { const { settings = {} } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, ...${JSON.stringify(p)} } }); return 'ok'; })()`);
const post = (gid) => ev(`chrome.runtime.sendMessage({ type: 'postNow', groupId: '${gid}' }).then(r => JSON.stringify(r))`);

await set({ safety: { dryRun: false, foreground: process.env.FG === '1', maxConsecutiveErrors: 9 }, siteUrl: 'http://127.0.0.1:8765', mode: 'link', template: '{texte}\n\n{lien}', groups: [{ id: '111', name: 'Groupe Un', url: 'https://www.facebook.com/groups/111/' + (process.env.FBQ || ''), enabled: true }] });
const imp = JSON.parse(await ev("chrome.runtime.sendMessage({ type: 'importGroups' }).then(r => JSON.stringify(r))"));
check('Firefox : import des groupes', imp.ok && imp.data.length === 2, JSON.stringify(imp.data?.map(g => g.id) || imp));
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
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
ff.kill(); process.exit(fails ? 1 : 0);
