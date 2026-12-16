// Teste les scripts injectés (fb-poster.js, fb-groups.js) sur la fausse page de groupe,
// avec un Chrome normal (sans charger l'extension). Usage : npm run test:content
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = (() => { try { return require('playwright'); } catch { return require(path.join(process.env.PLAYWRIGHT_DIR || '/home/hemiad/.npm/_npx/9833c18b2d85bc59/node_modules', 'playwright')); } })();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fake = fs.readFileSync(path.join(root, 'test/fake-facebook.html'), 'utf8');
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));
const imageDataUrl = 'data:image/png;base64,' + png.toString('base64');
const text = 'قال رسول الله ﷺ:\nنص الحديث\n\n📚 متفق عليه\n🔗 http://hadithpost.local/fr/card/x';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext();
const posted = [];
await ctx.route('https://www.facebook.com/**', async (route) => {
  const req = route.request();
  if (req.url().endsWith('/__test/posted')) { posted.push(JSON.parse(req.postData())); return route.fulfill({ status: 200, body: '{}' }); }
  if (req.url().endsWith('/api/graphql/')) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"story_create":{"story":null,"post_id":"555666777888"}}}\n{"extensions":{"is_final":true}}' });
  if (req.url().includes('nocomposer')) return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><div role="main">Vide</div></body></html>' });
  return route.fulfill({ status: 200, contentType: 'text/html', body: fake });
});

let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`); if (!cond) failures++; };
async function open(url, file) {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.addScriptTag({ path: path.join(root, file) });
  return page;
}

// Compte Facebook « connecté » (cookie c_user, lisible par la page comme sur le vrai site).
await ctx.addCookies([{ name: 'c_user', value: '100012345', domain: '.facebook.com', path: '/', secure: true }]);
async function openWithAccount(url, file) {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.addScriptTag({ path: path.join(root, 'src/content/fb-account.js') });
  await page.addScriptTag({ path: path.join(root, file) });
  return page;
}

let page = await openWithAccount('https://www.facebook.com/groups/joins/', 'src/content/fb-groups.js');
const imported = await page.evaluate(() => globalThis.__hadithpostListGroups({ scrolls: 1 }));
const groups = imported.groups;
check('liste des groupes', groups.length === 2 && groups[1].id === 'deux.groupe', JSON.stringify(groups));
check('compte connecté lu à l\'import', imported.account?.id === '100012345', JSON.stringify(imported.account));

{
  const n = posted.length;
  page = await openWithAccount('https://www.facebook.com/groups/111/', 'src/content/fb-poster.js');
  let a = await page.evaluate((x) => globalThis.__hadithpostPost(x), { text, checkUser: true, expectedUser: '999999999' });
  check('mauvais compte : rien publié', !a.ok && a.step === 'account' && a.fbUser?.id === '100012345' && posted.length === n, JSON.stringify(a));
  page = await openWithAccount('https://www.facebook.com/groups/111/?pending', 'src/content/fb-poster.js');
  a = await page.evaluate((x) => globalThis.__hadithpostPost(x), { text, checkUser: true, expectedUser: '100012345', dryRun: true });
  check('bon compte : publication autorisée', a.ok && a.fbUser?.id === '100012345', JSON.stringify(a));
  await ctx.clearCookies({ name: 'c_user' });
  page = await openWithAccount('https://www.facebook.com/groups/111/', 'src/content/fb-poster.js');
  a = await page.evaluate((x) => globalThis.__hadithpostPost(x), { text, checkUser: true, expectedUser: '100012345' });
  check('compte introuvable : rien publié', !a.ok && a.step === 'account' && posted.length === n, JSON.stringify(a));
}

page = await open('https://www.facebook.com/groups/111/', 'src/content/fb-poster.js');
let r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('publication texte', r.ok && posted[0]?.text === text && !posted[0].image, JSON.stringify(r));
check('lien du post retrouvé', r.postUrl === 'https://www.facebook.com/groups/111/posts/987654321/', r.postUrl);
if (posted[0]) console.log('---- texte reçu ----\n' + posted[0].text + '\n----');

{
  // Post en attente d'approbation : lien direct grâce à l'identifiant lu dans la réponse de Facebook.
  const p = await ctx.newPage();
  await p.goto('https://www.facebook.com/groups/111/?pending&graphql');
  await p.addScriptTag({ path: path.join(root, 'src/content/post-id-hook.js') });
  await p.addScriptTag({ path: path.join(root, 'src/content/fb-poster.js') });
  const g = await p.evaluate((a) => globalThis.__hadithpostPost(a), { text });
  check('post en attente : lien direct par l\'identifiant', g.ok && g.postUrl === 'https://www.facebook.com/groups/111/posts/555666777888/', String(g.postUrl));
  posted.pop();
  await p.close();
}

page = await open('https://www.facebook.com/groups/111/?pending', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text, imageDataUrl, imageName: 'carte.png' });
check('post en attente : pas de lien', r.ok && r.postUrl === null, String(r.postUrl));
check('publication avec image', r.ok && posted[1]?.image?.size === png.length && posted[1].image.type === 'image/png', JSON.stringify(posted[1]?.image));

page = await open('https://www.facebook.com/groups/111/', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text, dryRun: true });
const filled = await page.evaluate(() => document.querySelector('[role=dialog] [role=textbox]')?.innerText);
check('mode essai : rempli, pas publié', r.ok && r.dryRun && posted.length === 2 && filled === text);

page = await open('https://www.facebook.com/groups/111/?lexical', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text, dryRun: true });
let box = await page.evaluate(() => document.querySelector('[role=dialog] [role=textbox]')?.innerText);
check('texte collé en entier (éditeur type Facebook)', r.ok && box === text, JSON.stringify(box));

page = await open('https://www.facebook.com/groups/111/?wipe', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text, imageDataUrl, imageName: 'carte.png', dryRun: true });
box = await page.evaluate(() => document.querySelector('[role=dialog] [role=textbox]')?.innerText);
check('texte remis après l\'ajout de l\'image', r.ok && box.includes('قال رسول الله') && box.includes('متفق عليه'), JSON.stringify({ r, box }));

const before = posted.length;
page = await open('https://www.facebook.com/groups/111/?noinput', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text, imageDataUrl, imageName: 'carte.png' });
check('texte impossible : rien publié', !r.ok && r.step === 'text' && posted.length === before, JSON.stringify(r));

page = await open('https://www.facebook.com/groups/x/?nocomposer', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('erreur sans compositeur', !r.ok && r.step === 'composer', r.error);

// Publication en interface turque et ourdou (8 langues ajoutées)
page = await open('https://www.facebook.com/groups/111/?lang=tr&pending', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('publication interface turque (Paylaş)', r.ok, JSON.stringify(r));

page = await open('https://www.facebook.com/groups/111/?lang=ur&pending', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('publication interface ourdou (پوسٹ کریں)', r.ok, JSON.stringify(r));

// Alerte/confirmation bloquante après clic sur Publier : ne doit pas renvoyer ok: true
page = await open('https://www.facebook.com/groups/111/?blocked', 'src/content/fb-poster.js');
r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('alerte bloquante refusée (pas de faux positif)', !r.ok && r.step === 'confirm', JSON.stringify(r));

// Rendu d'une carte personnalisée : 1080×1080, whitelist de hide, protection offsetWidth === 0
await ctx.route('https://hadithshare.com/render/card/**', (route) => {
  const zero = route.request().url().includes('zero-width');
  const style = zero ? 'width:0;height:0;overflow:hidden' : 'width:540px;height:540px;background:#f8f5f0;color:#212020';
  return route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0"><div data-card-face class="hp-card" style="${style}">حديث</div></body></html>`,
  });
});

page = await ctx.newPage();
await page.goto('https://hadithshare.com/render/card/test-slug?font=kufi&size=120&color=1f7a5a&bg=night&hide=title,evil_param,pattern');
await page.addScriptTag({ path: path.join(root, 'vendor/html-to-image.js') });
await page.addScriptTag({ path: path.join(root, 'src/content/card-render.js') });
r = await page.evaluate(() => globalThis.__hadithpostRenderCard());
const hpHide = await page.evaluate(() => document.documentElement.dataset.hpHide);
const buf = r.ok ? Buffer.from(r.dataUrl.split(',')[1], 'base64') : null;
const dims = buf ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null;
check('rendu de la carte personnalisée (1080×1080)', r.ok && dims[0] === 1080 && dims[1] === 1080, r.ok ? JSON.stringify(dims) : r.error);
check('card-render.js : whitelist de hide respectée', hpHide === 'title pattern', JSON.stringify(hpHide));
if (buf && process.env.RENDER_OUT) fs.writeFileSync(process.env.RENDER_OUT, buf);

// Onglet en arrière-plan : requestAnimationFrame ne se déclenche jamais, le rendu doit aboutir.
page = await ctx.newPage();
await page.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => true });
  globalThis.requestAnimationFrame = () => 0;
});
await page.goto('https://hadithshare.com/render/card/hidden-tab');
await page.addScriptTag({ path: path.join(root, 'vendor/html-to-image.js') });
await page.addScriptTag({ path: path.join(root, 'src/content/card-render.js') });
r = await Promise.race([page.evaluate(() => globalThis.__hadithpostRenderCard()), new Promise((res) => setTimeout(() => res({ ok: false, error: 'bloqué' }), 20000))]);
check('rendu dans un onglet en arrière-plan (sans requestAnimationFrame)', r.ok, r.ok ? '' : r.error);

page = await ctx.newPage();
await page.goto('https://hadithshare.com/render/card/zero-width');
await page.addScriptTag({ path: path.join(root, 'vendor/html-to-image.js') });
await page.addScriptTag({ path: path.join(root, 'src/content/card-render.js') });
r = await page.evaluate(() => globalThis.__hadithpostRenderCard());
check('card-render.js : offsetWidth === 0 géré proprement', r.ok === false, JSON.stringify(r));

await browser.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
