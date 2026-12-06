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

let page = await open('https://www.facebook.com/groups/joins/', 'src/content/fb-groups.js');
const groups = await page.evaluate(() => globalThis.__hadithpostListGroups({ scrolls: 1 }));
check('liste des groupes', groups.length === 2 && groups[1].id === 'deux.groupe', JSON.stringify(groups));

page = await open('https://www.facebook.com/groups/111/', 'src/content/fb-poster.js');
let r = await page.evaluate((a) => globalThis.__hadithpostPost(a), { text });
check('publication texte', r.ok && posted[0]?.text === text && !posted[0].image, JSON.stringify(r));
check('lien du post retrouvé', r.postUrl === 'https://www.facebook.com/groups/111/posts/987654321/', r.postUrl);
if (posted[0]) console.log('---- texte reçu ----\n' + posted[0].text + '\n----');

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

// Rendu d'une carte personnalisée sur la vraie page de rendu du site (hadithpost.local)
const slug = (await (await fetch('http://hadithpost.local/api/extension/cards?locale=fr')).json()).cards[0].slug;
page = await browser.newPage();
await page.goto(`http://hadithpost.local/render/card/${slug}?font=kufi&size=120&color=1f7a5a&bg=night&hide=title,pattern`);
await page.addScriptTag({ path: path.join(root, 'vendor/html-to-image.js') });
await page.addScriptTag({ path: path.join(root, 'src/content/card-render.js') });
r = await page.evaluate(() => globalThis.__hadithpostRenderCard());
const buf = r.ok ? Buffer.from(r.dataUrl.split(',')[1], 'base64') : null;
const dims = buf ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null;
check('rendu de la carte personnalisée', r.ok && dims[0] === 1080 && dims[1] === 1080, r.ok ? JSON.stringify(dims) : r.error);
if (buf && process.env.RENDER_OUT) fs.writeFileSync(process.env.RENDER_OUT, buf);

await browser.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
