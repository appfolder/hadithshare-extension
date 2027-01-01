// Teste les scripts de publication des autres réseaux (src/content/platforms/*.js) sur de
// fausses pages qui imitent leur structure (test/fake-platforms/), avec Chrome (Playwright),
// sans charger l'extension et sans jamais toucher aux vrais sites. Usage : npm run test:platforms
// Ces pages vérifient la logique (texte, image, essai, erreurs) ; la conformité aux vrais sites
// se vérifie à la main en mode essai (voir TESTS-RESEAUX.md).
import { pinterestDescription } from '../src/lib/scheduler.js';
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fakeDir = path.join(root, 'test/fake-platforms');
const png = fs.readFileSync(path.join(root, 'icons/icon-128.png'));
const imageDataUrl = 'data:image/png;base64,' + png.toString('base64');
const text = 'قال رسول الله ﷺ: إنما الأعمال بالنيات\nLes actes ne valent que par les intentions.\n\n📚 Bukhari 1\nSahih\nhttps://hadithshare.com/fr/card/actes';

const HOSTS = {
  'x.com': 'x', 'bsky.app': 'bluesky', 'www.threads.com': 'threads', 'www.linkedin.com': 'linkedin', 'www.instagram.com': 'instagram',
  'www.pinterest.com': 'pinterest', 'web.whatsapp.com': 'whatsapp', 'web.telegram.org': 'telegram', 'business.facebook.com': 'fbpage', 'www.facebook.com': 'fbpage',
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext();
const posted = [];
await ctx.route(/^https:\/\/(x\.com|bsky\.app|www\.threads\.com|www\.linkedin\.com|www\.instagram\.com|www\.pinterest\.com|web\.whatsapp\.com|web\.telegram\.org|business\.facebook\.com|www\.facebook\.com)\//, async (route) => {
  const u = new URL(route.request().url());
  if (u.pathname === '/__test/posted') { posted.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, body: '{}' }); }
  if (u.pathname === '/__fake/fake-lib.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(fakeDir, 'fake-lib.js')) });
  // Réponses à la création du post (lues par post-id-hook.js pour le lien direct).
  const api = {
    'bsky.app /xrpc/com.atproto.repo.createRecord': { uri: 'at://did:plc:abc123xyz/app.bsky.feed.post/3kabcdefg12' },
    'www.instagram.com /api/v1/media/configure/': { media: { code: 'CabcDEF123' } },
    'business.facebook.com /api/graphql/': { data: { publish: { post_id: '998877665544' } } },
  }[`${u.hostname} ${u.pathname}`];
  if (api && route.request().method() === 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(api) });
  const name = HOSTS[u.hostname];
  return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(fakeDir, `${name}.html`)) });
});

let failures = 0;
const check = (name, cond, info = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${cond ? '' : info}`); if (!cond) failures++; };
async function run(url, script, arg, fn = '__hsPost') {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.addScriptTag({ path: path.join(root, 'src/content/post-id-hook.js') });
  await page.addScriptTag({ path: path.join(root, 'src/content/poster-kit.js') });
  await page.addScriptTag({ path: path.join(root, script) });
  const r = await page.evaluate(([f, a]) => globalThis[f](a), [fn, { fast: true, ...arg }]);
  return { page, r };
}
const last = () => posted[posted.length - 1];
const same = (a, b) => String(a || '').trim() === String(b || '').trim();

// ---------- X ----------
{
  const P = 'src/content/platforms/x.js';
  const n = posted.length;
  let { r } = await run(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, P, { text, dryRun: true });
  check('X : essai rempli, rien publié', r.ok && r.dryRun && posted.length === n, JSON.stringify(r));
  ({ r } = await run(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, P, { text, imageDataUrl, imageName: 'carte.png' }));
  check('X : texte + image publiés', r.ok && same(last()?.text, text) && last()?.file?.size === png.length, JSON.stringify({ r, p: last() }));
  check('X : lien du post', r.postUrl === 'https://x.com/hadith/status/1234567890', r.postUrl);
  ({ r } = await run('https://x.com/intent/post?loggedout=1', P, { text }));
  check('X : déconnecté → session', !r.ok && r.step === 'session', JSON.stringify(r));
  ({ r } = await run(`https://x.com/intent/post?limit=1&text=${encodeURIComponent(text)}`, P, { text }));
  check('X : limite → ratelimit', !r.ok && r.step === 'ratelimit', JSON.stringify(r));
}

// ---------- Bluesky ----------
{
  const P = 'src/content/platforms/bluesky.js';
  let { r } = await run(`https://bsky.app/intent/compose?text=${encodeURIComponent(text)}`, P, { text, imageDataUrl });
  check('Bluesky : texte + image collée publiés', r.ok && same(last()?.text, text) && last()?.file?.type === 'image/png', JSON.stringify({ r, p: last() }));
  ({ r } = await run('https://bsky.app/intent/compose?loggedout=1', P, { text }));
  check('Bluesky : déconnecté → session', !r.ok && r.step === 'session', JSON.stringify(r));
}

// ---------- Threads ----------
{
  const P = 'src/content/platforms/threads.js';
  let { r } = await run(`https://www.threads.com/intent/post?text=${encodeURIComponent(text)}`, P, { text, imageDataUrl });
  check('Threads : texte + image publiés', r.ok && same(last()?.text, text) && !!last()?.file, JSON.stringify({ r, p: last() }));
  check('Threads : lien du post', r.postUrl === 'https://www.threads.com/@hadith/post/ABC123', r.postUrl);
  ({ r } = await run(`https://www.threads.com/intent/post?fr=1&text=${encodeURIComponent(text)}`, P, { text }));
  check('Threads : interface française (Publier)', r.ok, JSON.stringify(r));
}

// ---------- LinkedIn ----------
{
  const P = 'src/content/platforms/linkedin.js';
  let { r } = await run('https://www.linkedin.com/feed/?shareActive=true', P, { text, imageDataUrl });
  check('LinkedIn : texte + image (Ajouter un média → Suivant) publiés', r.ok && same(last()?.text, text) && !!last()?.file, JSON.stringify({ r, p: last() }));
  check('LinkedIn : lien du post', /feed\/update/.test(r.postUrl || ''), r.postUrl);
  ({ r } = await run('https://www.linkedin.com/feed/?shareActive=true&noauto=1', P, { text, dryRun: true }));
  check('LinkedIn : fenêtre ouverte par « Start a post »', r.ok && r.dryRun, JSON.stringify(r));
}

// ---------- Instagram ----------
{
  const P = 'src/content/platforms/instagram.js';
  const n = posted.length;
  let { r } = await run('https://www.instagram.com/', P, { text, imageDataUrl, dryRun: true });
  check('Instagram : essai (Créer → Publication → Suivant ×2 → légende), rien publié', r.ok && r.dryRun && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://www.instagram.com/', P, { text, imageDataUrl }));
  check('Instagram : image + légende partagées', r.ok && same(last()?.text, text) && !!last()?.file, JSON.stringify({ r, p: last() }));
  check('Instagram : lien direct du post', r.postUrl === 'https://www.instagram.com/p/CabcDEF123/', String(r.postUrl));
  ({ r } = await run('https://www.instagram.com/', P, { text }));
  check('Instagram : sans image → refus', !r.ok && r.step === 'image', JSON.stringify(r));
  ({ r } = await run('https://www.instagram.com/?loggedout=1', P, { text, imageDataUrl }));
  check('Instagram : déconnecté → session', !r.ok && r.step === 'session', JSON.stringify(r));
}

// ---------- Pinterest ----------
{
  const P = 'src/content/platforms/pinterest.js';
  const arg = { text: 'Les actes ne valent que par les intentions.', title: 'Les intentions', link: 'https://hadithshare.com/fr/card/actes', imageDataUrl };
  let { r } = await run('https://www.pinterest.com/pin-creation-tool/', P, { ...arg, board: 'Hadiths du jour' });
  const p = last();
  check('Pinterest : épingle sur le bon tableau', r.ok && p?.board === 'Hadiths du jour' && p.title === arg.title && p.link === arg.link && same(p.text, arg.text) && !!p.file, JSON.stringify({ r, p }));
  check('Pinterest : lien de l\'épingle', r.postUrl === 'https://www.pinterest.com/pin/998877/', r.postUrl);
  const beforeRetry = posted.length;
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?remount', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : éditeur remplacé, une seule épingle complète', r.ok && posted.length === beforeRetry + 1 && same(last().text, arg.text), JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?remount&truncate', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : texte encore tronqué, aucun clic', !r.ok && r.step === 'text' && posted.length === beforeRetry + 1, JSON.stringify(r));
  const variants = pinterestDescription('{texte}\n\n{explication}\n\n📚 {source}\n{degre}', {
    translation: 'Texto de prueba', explanation: 'Explicación larga. '.repeat(18),
    local: { attribution: 'Referencia', grade: 'Grado' },
  }, { locale: 'es', original: false, includeLink: false });
  const args = { ...arg, ...variants, board: 'Hadiths du jour' };
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?limit=200', P, args));
  check('Pinterest : limite réelle plus basse, une seule épingle sans explication', r.ok && posted.length === beforeRetry + 2
    && same(last().text, variants.shortText) && last().link === arg.link, JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?limit=12', P, args));
  check('Pinterest : même le texte court est tronqué, aucun clic', !r.ok && r.step === 'text' && posted.length === beforeRetry + 2, JSON.stringify(r));
  const beforeDrafts = posted.length;
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?drafts=50', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : 50 brouillons → arrêt avant l\'envoi, message clair', !r.ok && r.step === 'drafts' && posted.length === beforeDrafts, JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?drafts=12&upload=30000', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : image envoyée en 30 s avec d\'anciens brouillons → publiée', r.ok && posted.length === beforeDrafts + 1 && last().title === arg.title && same(last().text, arg.text), JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?drafts=12&stuck', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : éditeur disparu mais épingle restée en brouillon → échec, pas une réussite', !r.ok && r.step === 'confirm', JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?drafts=12&quiet', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : brouillon retiré de la liste, sans message → publiée', r.ok && !r.postUrl, JSON.stringify(r));
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/?drafts=0&quiet', P, { ...arg, board: 'Hadiths du jour' }));
  check('Pinterest : seul brouillon retiré (liste vide), sans message → publiée', r.ok, JSON.stringify(r));
  const n = posted.length;
  ({ r } = await run('https://www.pinterest.com/pin-creation-tool/', P, { ...arg, board: 'Inexistant' }));
  check('Pinterest : tableau inconnu → rien publié', !r.ok && r.step === 'board' && posted.length === n, JSON.stringify(r));
}

// ---------- WhatsApp ----------
{
  const P = 'src/content/platforms/whatsapp.js';
  let { r } = await run('https://web.whatsapp.com/', P, { text, imageDataUrl, chat: 'Famille Hadith' });
  let p = last();
  check('WhatsApp : image + légende dans la bonne discussion (pas « … (archive) »)', r.ok && p?.chat === 'Famille Hadith' && same(p.text, text) && !!p.file, JSON.stringify({ r, p }));
  ({ r } = await run('https://web.whatsapp.com/', P, { text, chat: 'Amis' }));
  p = last();
  check('WhatsApp : texte seul', r.ok && p?.chat === 'Amis' && same(p.text, text) && !p.file, JSON.stringify({ r, p }));
  const n = posted.length;
  ({ r } = await run('https://web.whatsapp.com/', P, { text, chat: 'Famille' }));
  check('WhatsApp : nom inexact → rien envoyé', !r.ok && r.step === 'chat' && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://web.whatsapp.com/?dup=1', P, { text, chat: 'Famille Hadith' }));
  check('WhatsApp : deux discussions du même nom → rien envoyé', !r.ok && r.step === 'chat' && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://web.whatsapp.com/', P, { text, chat: 'Annonces' }));
  check('WhatsApp : chaîne en lecture seule → rien envoyé', !r.ok && r.step === 'composer' && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://web.whatsapp.com/', P, { text, imageDataUrl, chat: 'Amis', dryRun: true }));
  check('WhatsApp : essai rempli, rien envoyé', r.ok && r.dryRun && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://web.whatsapp.com/?loggedout=1', P, { text, chat: 'Amis' }));
  check('WhatsApp : non connecté (QR) → session', !r.ok && r.step === 'session', JSON.stringify(r));
}

// ---------- Telegram ----------
{
  const P = 'src/content/platforms/telegram.js';
  let { r } = await run('https://web.telegram.org/k/#@hadith_fr', P, { text, imageDataUrl });
  let p = last();
  check('Telegram : photo + légende', r.ok && p?.chat === '#@hadith_fr' && same(p.text, text) && !!p.file, JSON.stringify({ r, p }));
  ({ r } = await run('https://web.telegram.org/k/#-1001234567', P, { text }));
  p = last();
  check('Telegram : texte seul', r.ok && p?.chat === '#-1001234567' && same(p.text, text), JSON.stringify({ r, p }));
  const n = posted.length;
  ({ r } = await run('https://web.telegram.org/k/#@chaine_lecture', P, { text }));
  check('Telegram : chaîne sans droit d\'écrire → rien envoyé', !r.ok && r.step === 'composer' && posted.length === n, JSON.stringify(r));
  ({ r } = await run('https://web.telegram.org/k/?loggedout=1', P, { text }));
  check('Telegram : non connecté → session', !r.ok && r.step === 'session', JSON.stringify(r));
}

// ---------- Pages Facebook (Business Suite) ----------
{
  const P = 'src/content/platforms/fbpage.js';
  let { r } = await run('https://business.facebook.com/latest/composer/?asset_id=1122334455', P, { text, imageDataUrl });
  const p = last();
  check('Page Facebook : texte + image publiés au nom de la Page', r.ok && p?.asset === '1122334455' && same(p.text, text) && !!p.file, JSON.stringify({ r, p }));
  ({ r } = await run('https://www.facebook.com/HadithShareFr', P, {}, '__hsFbPageId'));
  check('Page Facebook : identifiant lu depuis le nom de la Page', r.ok && r.id === '1122334455' && r.name === 'HadithShare FR', JSON.stringify(r));
}

// ---------- Compte connecté (platform-account.js) ----------
{
  // Chaque cas : page minimale qui imite ce que le vrai site garde (cookie, stockage local, lien de profil).
  const cases = [
    ['x', 'https://x.com/home', `document.cookie = 'twid=u%3D12345; path=/'; document.body.innerHTML = '<a data-testid="AppTabBar_Profile_Link" href="/hadith_fr">Profil</a>';`, { id: '12345', name: '@hadith_fr' }],
    ['bluesky', 'https://bsky.app/', `localStorage.setItem('BSKY_STORAGE', JSON.stringify({ session: { currentAccount: { did: 'did:plc:abc', handle: 'hadith.bsky.social' } } }));`, { id: 'did:plc:abc', name: '@hadith.bsky.social' }],
    ['instagram', 'https://www.instagram.com/', `document.cookie = 'ds_user_id=777; path=/'; document.body.innerHTML = '<div role="navigation"><a href="/explore/"><img alt="x"></a><a href="/hadith.ig/"><img alt="Photo de profil"></a></div>';`, { id: '777', name: '@hadith.ig' }],
    ['threads', 'https://www.threads.com/', `document.cookie = 'ds_user_id=888; path=/'; document.body.innerHTML = '<nav><a href="/@hadith.th">Profil</a></nav>';`, { id: '888', name: '@hadith.th' }],
    ['linkedin', 'https://www.linkedin.com/feed/', `document.body.innerHTML = '<div class="feed-identity-module"><a href="/in/amine-h/">x</a></div><img class="global-nav__me-photo" alt="Amine H">';`, { id: 'amine-h', name: 'Amine H' }],
    ['pinterest', 'https://www.pinterest.com/', `document.body.innerHTML = '<div data-test-id="header-profile"><a href="/hadithpins/">Profil</a></div>';`, { id: 'hadithpins', name: '@hadithpins' }],
    ['whatsapp', 'https://web.whatsapp.com/', `localStorage.setItem('last-wid-md', '"33612345678:12@c.us"');`, { id: '33612345678', name: '+33612345678' }],
    ['telegram', 'https://web.telegram.org/k/', `localStorage.setItem('user_auth', JSON.stringify({ dcID: 2, id: 424242 }));`, { id: '424242', name: '' }],
  ];
  for (const [platform, url, setup, want] of cases) {
    const page = await ctx.newPage();
    await page.goto(url);
    await page.evaluate(setup);
    await page.addScriptTag({ path: path.join(root, 'src/content/platform-account.js') });
    const r = await page.evaluate((pf) => globalThis.__hsDetectAccount({ platform: pf, timeout: 2000 }), platform);
    check(`compte ${platform} : ${want.name || want.id}`, r.ok && r.account.id === want.id && r.account.name === want.name, JSON.stringify(r));
    await page.close();
  }
  // Mauvais compte : le kit refuse avant de toucher à l'éditeur.
  const page = await ctx.newPage();
  await page.goto(`https://x.com/intent/post?text=${encodeURIComponent(text)}`);
  await page.evaluate(() => { document.cookie = 'twid=u%3D999; path=/'; });
  for (const f of ['src/content/poster-kit.js', 'src/content/platform-account.js', 'src/content/platforms/x.js']) await page.addScriptTag({ path: path.join(root, f) });
  const n = posted.length;
  const r = await page.evaluate((a) => globalThis.__hsPost(a), { fast: true, text, platform: 'x', platformName: 'X', expectedAccount: { id: '12345', name: '@hadith_fr' } });
  check('X : autre compte connecté → refus, rien publié', !r.ok && r.step === 'account' && posted.length === n && r.account?.id === '999', JSON.stringify(r));
  await page.close();
}

await browser.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
