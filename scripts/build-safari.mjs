// Construit la version Safari (Mac) dans dist/safari, puis le zip accepté par App Store Connect
// (« Safari Web Extension Packager »). Même code que Chrome ; seul le manifeste change.
// Usage : npm run build:safari
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'dist/safari');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ['_locales', 'icons', 'src', 'LICENSE']) fs.cpSync(path.join(root, f), path.join(out, f), { recursive: true });

const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
// Page d'arrière-plan plutôt que service worker : elle peut fabriquer l'image des cartes elle-même.
m.background = { scripts: ['src/background.js'], type: 'module', persistent: false };
// Inconnues de Safari. Sans notifications, la pastille et l'onglet Logs signalent les problèmes.
m.permissions = m.permissions.filter((p) => !['offscreen', 'notifications'].includes(p));
m.default_locale = 'en';
m.options_ui = { page: m.options_page, open_in_tab: true };
delete m.options_page;
m.browser_specific_settings = { safari: { strict_min_version: '18.4' } };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');

// Limites d'Apple, dans chaque langue : nom de 40 caractères, description de 112 (Chrome : 75 et 132).
// Trop long : le nom court, et la première phrase seule de la description.
for (const l of fs.readdirSync(path.join(out, '_locales'))) {
  const f = path.join(out, '_locales', l, 'messages.json');
  const t = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (t.extName.message.length > 40) t.extName.message = t.extShortName.message;
  if (t.extDescription.message.length > 112) t.extDescription.message = t.extDescription.message.split(/(?<=[.।۔。])\s/)[0];
  if (t.extName.message.length > 40 || t.extDescription.message.length > 112) throw new Error(`${l} : nom ou description trop long pour Apple`);
  fs.writeFileSync(f, JSON.stringify(t, null, 2) + '\n');
}

const zip = path.join(root, `dist/hadithshare-safari-${m.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.', '-x', '*.DS_Store'], { cwd: out });
console.log(zip);
