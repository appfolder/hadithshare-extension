import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, execFileSync } from 'node:child_process';
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); fs.mkdirSync('dist/captures', { recursive: true });
const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-')); fs.cpSync('dist/safari', ext, { recursive: true });
fs.writeFileSync(path.join(ext, 'src/ui/nu.html'), '<!doctype html><meta charset="utf-8"><title>nu</title><h1>Bonjour</h1><p style="background:red;height:200px">bloc</p>');
fs.writeFileSync(path.join(ext, 'src/ui/css.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="style.css"><title>css</title><h1>Bonjour</h1><div class="card">bloc</div>');
fs.writeFileSync(path.join(ext, 'src/ui/sansjs.html'), fs.readFileSync(path.join(ext, 'src/ui/popup.html'), 'utf8').replace(/<script.*?<\/script>/gs, ''));
const d = spawn('safaridriver', ['-p', '4445'], { stdio: 'inherit' }); await wait(1500);
setTimeout(() => { console.log('délai'); fin(); }, 150000).unref();
const fin = () => { try { execFileSync('killall', ['-9', 'Safari', 'safaridriver']); } catch {} process.exit(0); };
const wd = async (m, p, b) => { const r = await fetch(`http://localhost:4445${p}`, { method: m, body: b && JSON.stringify(b), signal: AbortSignal.timeout(30000) }); const { value } = await r.json(); if (value?.error) throw new Error(`${value.error} ${value.message}`); return value; };
try {
  const s = `/session/${(await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId}`;
  await wd('POST', `${s}/webextension`, { type: 'path', path: ext }); await wait(8000);
  const shot = async (n) => { fs.writeFileSync(`dist/captures/s-${n}.png`, Buffer.from(await wd('GET', `${s}/screenshot`), 'base64')); execFileSync('screencapture', ['-x', `dist/captures/e-${n}.png`]);
    console.log(n, JSON.stringify(await wd('POST', `${s}/execute/async`, { args: [], script: `const done = arguments[0]; let n = 0; const f = () => { n++; requestAnimationFrame(f); }; f(); setTimeout(() => done({ url: location.href, vis: document.visibilityState, focus: document.hasFocus(), raf: n, h: document.body.getBoundingClientRect().height, vp: [innerWidth, innerHeight], css: getComputedStyle(document.body).font }), 700);` }))); };
  let base = '';
  for (const h of await wd('GET', `${s}/window/handles`)) { await wd('POST', `${s}/window`, { handle: h }); const u = await wd('GET', `${s}/url`); if (u.includes('options.html')) { base = u.replace('options.html', ''); break; } }
  await shot('reglages');
  await wd('POST', `${s}/window/rect`, { width: 1000, height: 640 }); await wait(1000); await shot('reglages-taille');
  for (const p of ['nu', 'css', 'sansjs', 'popup', 'options']) { await wd('POST', `${s}/url`, { url: `${base}${p}.html` }); await wait(1500); await shot(p); }
  const w = await wd('POST', `${s}/window/new`, { type: 'tab' }); await wd('POST', `${s}/window`, { handle: w.handle });
  await wd('POST', `${s}/url`, { url: 'https://github.com/appfolder/hadithshare-extension' }); await wait(1500); await shot('site');
} catch (e) { console.log(e.stack); }
fin();
