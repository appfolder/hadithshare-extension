// Page d'attente de la fenêtre de publication (voir postWindow dans background.js).
import { applyI18n, t } from '../lib/i18n.js';

applyI18n();
document.title = `HadithShare · ${t('postWindowTitle')}`;
