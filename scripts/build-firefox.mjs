// Construit la version Firefox dans dist/firefox puis le zip pour addons.mozilla.org.
// Même code que Chrome ; seul le manifeste change. Usage : npm run build:firefox
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'dist/firefox');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ['_locales', 'icons', 'src', 'LICENSE']) fs.cpSync(path.join(root, f), path.join(out, f), { recursive: true });

const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
m.background = { scripts: ['src/background.js'], type: 'module' }; // page d'arrière-plan (pas de service worker dans Firefox)
m.permissions = m.permissions.filter((p) => p !== 'offscreen'); // Chrome seulement : ici, la page d'arrière-plan fait le rendu
m.default_locale = 'en'; // fiche addons.mozilla.org en anglais par défaut (demande d'Amine du 07/12)
m.options_ui = { page: m.options_page, open_in_tab: true };
delete m.options_page;
m.browser_specific_settings = {
  gecko: {
    id: 'hadithshare@hadithshare.com',
    strict_min_version: '128.0', // permissions d'hôte accordées à l'installation, storage.session, scripting
    // Rien n'est envoyé sans compte lié ; avec un compte, l'historique des publications part sur hadithshare.com.
    data_collection_permissions: { required: ['none'], optional: ['websiteActivity'] },
  },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');

const zip = path.join(root, `dist/hadithshare-firefox-${m.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.', '-x', '*.DS_Store'], { cwd: out });
console.log(zip);
