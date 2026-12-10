import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  ALLOWED_SITE_HOSTS,
  MAX_IMAGE_DATA_URL_BYTES,
  groupIdFromUrl,
  isAllowedSiteOrigin,
  isTrustedSiteSender,
  isValidImageDataUrl,
  safeHttpsUrl,
  sanitizeImageName,
  sanitizeSiteUrl,
} from '../src/lib/security.js';
import { clampSettings, DEFAULT_SETTINGS, DEFAULT_TEMPLATE } from '../src/lib/settings.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('fromSite (isTrustedSiteSender) exige https, hôte exact et frameId === 0', () => {
  const extId = 'ext-id-123';
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'https://hadithshare.com/fr/account' }, extId), true);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'https://www.hadithshare.com/en/card/x' }, extId), true);

  // Refus : HTTP, sous-domaines arbitraires, iframe, mauvais ID, port, domaine sosie
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'http://hadithshare.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'https://evil.hadithshare.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'https://hadithshare.com.evil.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 1, url: 'https://hadithshare.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, url: 'https://hadithshare.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: 'other-ext', frameId: 0, url: 'https://hadithshare.com/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, url: 'https://hadithshare.com:8443/fr/account' }, extId), false);
  assert.equal(isTrustedSiteSender({ id: extId, frameId: 0, tab: { url: 'https://hadithshare.com/' } }, extId), false);
});

test('siteUrl est strictement restreint à https://hadithshare.com et https://www.hadithshare.com', () => {
  assert.equal(sanitizeSiteUrl('https://hadithshare.com/'), 'https://hadithshare.com');
  assert.equal(sanitizeSiteUrl('https://www.hadithshare.com/fr/card'), 'https://www.hadithshare.com');
  assert.equal(isAllowedSiteOrigin('https://hadithshare.com'), true);
  assert.equal(isAllowedSiteOrigin('https://www.hadithshare.com'), true);

  for (const bad of [
    'http://hadithshare.com',
    'https://evil.com',
    'https://evil.hadithshare.com',
    'https://hadithshare.com.evil.com',
    'http://hadithpost.local',
    'http://127.0.0.1:8765',
    'https://user:pass@hadithshare.com',
    'https://hadithshare.com:8443',
    'javascript:alert(1)',
  ]) {
    assert.equal(sanitizeSiteUrl(bad), 'https://hadithshare.com', `aurait dû rejeter ${bad}`);
    assert.equal(isAllowedSiteOrigin(bad), false, `isAllowedSiteOrigin aurait dû rejeter ${bad}`);
  }

  const s = structuredClone(DEFAULT_SETTINGS);
  s.siteUrl = 'https://attacker.example/steal';
  clampSettings(s);
  assert.equal(s.siteUrl, 'https://hadithshare.com');
});

test('modèle par défaut inclut {degre} et migre l’ancien modèle par défaut', () => {
  assert.ok(DEFAULT_TEMPLATE.fr.includes('{degre}'));
  assert.ok(DEFAULT_TEMPLATE.ar.includes('{degre}'));

  const s = structuredClone(DEFAULT_SETTINGS);
  s.template = '{intro}\n\n{texte}\n\n{explication}\n\n📚 {source}';
  clampSettings(s);
  assert.ok(s.template.includes('{degre}'));

  // Un modèle personnalisé par l'utilisateur est conservé tel quel.
  const custom = structuredClone(DEFAULT_SETTINGS);
  custom.template = '{texte} — mon modèle';
  clampSettings(custom);
  assert.equal(custom.template, '{texte} — mon modèle');
});

test('safeHttpsUrl rejette javascript:, http:, et domaines hors liste blanche', () => {
  assert.equal(safeHttpsUrl('https://hadithshare.com/fr/account', ALLOWED_SITE_HOSTS), 'https://hadithshare.com/fr/account');
  assert.equal(safeHttpsUrl('http://hadithshare.com/fr/account', ALLOWED_SITE_HOSTS), null);
  assert.equal(safeHttpsUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpsUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeHttpsUrl('https://evil.com/phish', ALLOWED_SITE_HOSTS), null);
  assert.equal(safeHttpsUrl('https://user:pass@hadithshare.com/account', ALLOWED_SITE_HOSTS), null);
});

test('groupIdFromUrl valide strictement l’hôte facebook.com et les caractères de l’ID', () => {
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/123456789/'), '123456789');
  assert.equal(groupIdFromUrl('https://web.facebook.com/groups/mon.groupe_1-test/'), 'mon.groupe_1-test');
  assert.equal(groupIdFromUrl('https://m.facebook.com/groups/987654/?ref=share'), '987654');
  assert.equal(groupIdFromUrl('https://facebook.com/groups/hadith.fr'), 'hadith.fr');

  // Rejets : hôtes usurpés, caractères dangereux, segments réservés
  assert.equal(groupIdFromUrl('https://evil.com/facebook.com/groups/12345/'), null);
  assert.equal(groupIdFromUrl('https://evilfacebook.com/groups/12345/'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com.evil.com/groups/12345/'), null);
  assert.equal(groupIdFromUrl('javascript:facebook.com/groups/12345/'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/..'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/<script>/'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/abc%20def/'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/joins/'), null);
  assert.equal(groupIdFromUrl('https://www.facebook.com/groups/feed/'), null);
});

test('isValidImageDataUrl valide le préfixe MIME et borne la taille à 5 Mo', () => {
  assert.equal(isValidImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isValidImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
  assert.equal(isValidImageDataUrl('data:image/webp;base64,UklGRg=='), true);

  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidImageDataUrl('data:text/html;base64,PGI+'), false);
  assert.equal(isValidImageDataUrl('data:image/png;base64,'), false);
  assert.equal(isValidImageDataUrl('data:image/png;base64,not valid!'), false);
  assert.equal(isValidImageDataUrl('javascript:alert(1)'), false);

  const tooBig = 'data:image/png;base64,' + 'A'.repeat(MAX_IMAGE_DATA_URL_BYTES);
  assert.equal(isValidImageDataUrl(tooBig), false);

  assert.equal(sanitizeImageName('hadith-1.png'), 'hadith-1.png');
  assert.equal(sanitizeImageName('photo.webp'), 'photo.webp');
  assert.equal(sanitizeImageName('../evil.png'), 'hadithshare.png');
  assert.equal(sanitizeImageName('card.svg'), 'hadithshare.png');
});

test('manifest.json, options.html et src/ respectent les durcissements sécurité', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.host_permissions, [
    'https://www.facebook.com/*',
    'https://web.facebook.com/*',
    'https://hadithshare.com/*',
    'https://www.hadithshare.com/*',
  ]);
  assert.deepEqual(manifest.content_scripts[0].matches, [
    'https://hadithshare.com/*',
    'https://www.hadithshare.com/*',
  ]);

  const optionsHtml = fs.readFileSync(path.join(root, 'src/ui/options.html'), 'utf8');
  assert.match(optionsHtml, /<iframe[^>]*id="st-preview"[^>]*sandbox="[^"]+"/);

  // Aucun innerHTML dans src/
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
  for (const file of walk(path.join(root, 'src')).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(file, 'utf8');
    assert.equal(/\binnerHTML\b/.test(code), false, `innerHTML trouvé dans ${file}`);
  }
});

test('fb-poster.js couvre POST_LABELS, COMPOSER_LABELS et RATE_LIMIT_TEXTS pour les 14 langues', () => {
  const code = fs.readFileSync(path.join(root, 'src/content/fb-poster.js'), 'utf8');
  const sandbox = { window: {}, globalThis: null, document: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);

  const { POST_LABELS, COMPOSER_LABELS, RATE_LIMIT_TEXTS } = sandbox.__hadithpostLabels;

  // Vérifie chaque langue (6 d'origine + 8 ajoutées + it)
  for (const label of [
    'publier', 'post', 'نشر', 'publicar', 'posten', 'pubblica',
    'paylaş', 'gönder', 'posting', 'kirim', 'опубликовать',
    'ارسال', 'انتشار', 'پوسٹ کریں', 'পোস্ট করুন', 'पोस्ट करें', '发布', '發佈',
  ]) {
    assert.ok(POST_LABELS.includes(label), `POST_LABELS manque « ${label} »`);
  }

  for (const composer of [
    'écrivez quelque chose', 'write something', 'اكتب شيئا', 'escribe algo', 'escreva algo',
    'schreib etwas', 'bir şeyler yaz', 'tulis sesuatu', 'напишите что-нибудь',
    'چیزی بنویسید', 'کچھ لکھیں', 'কিছু লিখুন', 'कुछ लिखें', '写点什么', '寫點什麼',
  ]) {
    assert.ok(COMPOSER_LABELS.includes(composer), `COMPOSER_LABELS manque « ${composer} »`);
  }

  // Vérifie les 6 langues ajoutées dans RATE_LIMIT_TEXTS (fa, ur, bn, hi, zh, it)
  for (const rl of [
    'bloccato temporaneamente',
    'موقتا مسدود',
    'عارضی طور پر بلاک',
    'সাময়িকভাবে ব্লক',
    'अस्थायी रूप से ब्लॉक',
    '我们限制了你',
    '我們限制了你',
  ]) {
    assert.ok(RATE_LIMIT_TEXTS.includes(rl), `RATE_LIMIT_TEXTS manque « ${rl} »`);
  }
});

test('_locales couvre les 14 langues (dont ourdou ur) avec des clés et placeholders identiques', () => {
  const localesDir = path.join(root, '_locales');
  const dirs = fs.readdirSync(localesDir).sort();
  assert.ok(dirs.includes('ur'), '_locales/ur manquant');

  const fr = JSON.parse(fs.readFileSync(path.join(localesDir, 'fr/messages.json'), 'utf8'));
  const frKeys = Object.keys(fr).sort();
  assert.ok(frKeys.length >= 204);

  for (const dir of dirs) {
    const data = JSON.parse(fs.readFileSync(path.join(localesDir, dir, 'messages.json'), 'utf8'));
    assert.deepEqual(Object.keys(data).sort(), frKeys, `Clés divergentes dans _locales/${dir}`);
    assert.ok(data.extDescription.message.length <= 132, `extDescription > 132 car. dans ${dir}`);
    const expectedDir = ['ar', 'fa', 'ur'].includes(dir) ? 'rtl' : 'ltr';
    assert.equal(data.uiDir.message, expectedDir, `uiDir incorrect pour ${dir}`);
    for (const k of frKeys) {
      assert.ok(typeof data[k].message === 'string' && data[k].message.length > 0, `${dir}.${k} vide`);
      assert.deepEqual(
        Object.keys(data[k].placeholders || {}).sort(),
        Object.keys(fr[k].placeholders || {}).sort(),
        `Placeholders divergents dans ${dir}.${k}`,
      );
    }
  }
});
