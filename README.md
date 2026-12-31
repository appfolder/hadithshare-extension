# Extension Chrome HadithShare

Publie les cartes du site [HadithShare](https://hadithshare.com) dans les groupes Facebook choisis par l'utilisateur, et depuis la 1.3.0 sur son profil et ses Pages Facebook, Pinterest, Instagram, X, Threads, Bluesky, LinkedIn, WhatsApp Web et Telegram Web, depuis ses propres comptes, selon un planning.

Éditeur : Potiza LLC · [Politique de confidentialité](https://hadithshare.com/fr/privacy)

## Installation (développement)

1. Chrome → `chrome://extensions` → activer **Mode développeur**.
2. **Charger l'extension non empaquetée** → choisir le dossier du dépôt.
3. La page de réglages s'ouvre. Être connecté à Facebook dans ce même Chrome.

Pour la boutique Chrome : `npm run zip` produit `hadithpost-extension.zip`.

## Utilisation

1. **Site et langue** : `hadithshare.com` ; langue ar / fr / en.
2. **Groupes** : « Importer mes groupes Facebook » (lit facebook.com/groups/joins) ou coller l'adresse d'un groupe. Cocher ceux où publier.
3. **Catégories** : toutes, ou une sélection (grandes catégories et sous-catégories).
4. **Planning** : jours, plage horaire, publications par jour (20 max), par groupe et par jour, écart minimum (10 min minimum), variation aléatoire.
5. **Contenu** : image de la carte + texte, texte + lien (aperçu Facebook) ou texte seul ; modèle de texte avec `{intro} {texte} {traduction} {source} {degre} {lien}` ; hashtags.
6. **Personnalisation des cartes** : police, taille (75–130 %), couleur (#A34728 par défaut), fond, éléments affichés ; mêmes paramètres GET que le site (`font`, `size`, `color`, `bg`, `hide`). Les réglages se font directement dans l’extension. Aperçu en direct et bouton « Tester le rendu de l'image ».
7. **Réglages par cible** : le sélecteur « Réglages pour » (en haut des réglages) choisit « Par défaut » ou une cible (groupe, profil, Page…). Chaque cible peut remplacer, section par section, la carte (`custom.style`), les catégories (`custom.categories`, `[]` = toutes), le planning (`plan` : jours, plage, publications par jour, hors total du planning par défaut) et le contenu (`custom.text`). Ce qui n'est pas personnalisé suit les réglages par défaut.
7. **Sécurité** : mode essai (remplit sans publier), fenêtre séparée (Chrome : une seule fenêtre de publication, réutilisée, qui ne prend jamais le focus ; à placer sur un autre bureau ou écran, sans la réduire), onglet au premier plan, pause automatique après N erreurs.
8. Icône de l'extension → **Démarrer**. Le badge indique le nombre de publications du jour ; « ! » = mis en pause.

## Fonctionnement

- `src/background.js` : une alarme chaque minute ; quand le créneau est atteint et qu'on est dans la plage horaire, choisit le groupe le moins récemment servi (sous son quota), une carte des catégories choisies pas encore postée dans ce groupe depuis N jours, ouvre le groupe dans un onglet et injecte `src/content/fb-poster.js`.
- `src/content/fb-poster.js` : ouvre « Écrivez quelque chose… », tape le texte, joint l'image (PNG du site), clique « Publier », attend la fermeture de la fenêtre. Les éléments sont trouvés par rôle ARIA et libellé (fr, en, ar, es, de, it), pas par classe CSS. Si Facebook change son interface, c'est ce fichier à adapter (`COMPOSER_LABELS`, `POST_LABELS`).
- `src/lib/scheduler.js` : logique pure (créneaux, quotas, choix du groupe et de la carte, modèle de texte), testée par `npm test`.
- Le prochain créneau répartit les publications restantes sur la fin de la plage, jamais sous l'écart minimum, avec ± X % d'aléatoire.
- Groupe qui refuse la publication (zone de publication absente, bouton désactivé, publication non confirmée, onglet qui ne charge pas) : le groupe est mis de côté 24 h et l'extension essaie le groupe suivant 3 à 6 minutes plus tard. Ces refus ne comptent pas pour la pause automatique.
- Pause automatique : après N erreurs générales de suite (site injoignable, rendu de l'image…), ou tout de suite si Facebook demande une connexion / vérification (`/login`, `/checkpoint`). Notification Chrome.

## Autres réseaux (1.3.0)

Dans **Réseaux sociaux**, choisissez les accès un par un ou utilisez **Autoriser tous les réseaux** pour les demander en une fois dans ce profil. Le navigateur demande votre accord. Pour retirer plusieurs destinations, cochez les lignes, cliquez sur **Retirer**, puis confirmez. Changer de filtre annule la sélection.

- Tout part du navigateur de l'utilisateur, avec ses sessions ouvertes. Aucun serveur ne publie, aucun cookie ne sort du navigateur.
- `src/lib/platforms.js` : registre des réseaux (adresse ouverte, script, limites de texte, plafond par jour), lecture des cibles, raccourcissement du texte (X 280, Bluesky 300, Threads 500 ; source, degré et lien gardés).
- `src/content/poster-kit.js` : outils communs (attente, collage du texte et de l'image, Firefox). `src/content/platforms/<réseau>.js` : un script par réseau. Le profil Facebook réutilise `fb-poster.js` ; les Pages passent par l'éditeur de Meta Business Suite pour publier au nom de la Page.
- X, Threads et Bluesky s'ouvrent sur leur page « intent » officielle, texte déjà rempli ; LinkedIn sur `?shareActive=true` ; Pinterest sur l'outil de création d'épingle.
- WhatsApp : la discussion est cherchée par son nom ; si le nom ne correspond pas exactement à une seule discussion, rien n'est envoyé. Telegram : `web.telegram.org/k/#@nom`.
- Plafonds durs par jour et par réseau (toutes cibles) : profil Facebook, Instagram, X, Threads, Bluesky 3 ; LinkedIn 2 ; WhatsApp 5 ; Pages, Pinterest, Telegram 10. Ils s'ajoutent au total par jour et à l'écart minimum du planning.
- Session fermée, accès retiré ou limite d'un réseau : seul ce réseau est mis en pause (24 h pour une limite ; sinon jusqu'à **Reprendre** ou **Démarrer**), avec une notification. Les erreurs Facebook gardent le comportement des groupes.
- `npm run test:platforms` : chaque script sur une fausse page du réseau (`test/fake-platforms/`). La vérification sur les vrais sites se fait à la main, voir [TESTS-RESEAUX.md](TESTS-RESEAUX.md).

## Partage depuis le site (ordinateur)

Sur hadithshare.com, `src/content/site-bridge.js` (script de contenu, seulement sur ce domaine) pose l'attribut `data-hadithshare-ext` sur `<html>`. Le bouton Facebook de la page d'une carte envoie alors l'image rendue et l'explication par `window.postMessage` ; l'extension ouvre Facebook au premier plan et remplit la fenêtre de publication (texte + image) sans cliquer sur « Publier » : l'utilisateur vérifie et publie. Le site ne peut demander que cette action (le service worker refuse tout autre message venant d'un onglet). Sans l'extension, le site partage le lien de la page.

## Côté site

L'extension lit `GET {site}/api/extension/cards?locale=fr` (Laravel : `routes/api.php`, `App\Http\Controllers\Api\ExtensionFeedController`) : catégories sur 2 niveaux avec nombre de cartes, et cartes publiées (texte arabe, traduction, source, degré, lien, `image_url`).

Image publiée : l'extension la fabrique elle-même. `src/lib/frame-render.js` charge `{site}/render/card/{slug}?font=…&size=…&color=…&bg=…&hide=…` dans un cadre invisible (document hors écran dans Chrome, page d'arrière-plan dans Firefox) ; `src/content/card-render.js` y redessine la carte avec sa feuille de style et ses polices, et renvoie le PNG 1080 × 1080. Aucun onglet ne s'ouvre, et le dessin suit toujours celui du site. Si ce rendu échoue (page d'erreur, police illisible, 20 s dépassées), l'image vient du serveur (`/api/v1/hadiths/{slug}/image`), puis en dernier recours d'un onglet. Chaque image est gardée 30 jours (`src/lib/image-cache.js`).

## Réglages gérés depuis le compte

Sans compte, l'extension garde ses réglages locaux (page d'options complète). Une fois liée à un compte, c'est le site qui décide : la page d'options ne sert plus qu'à la liaison, aux imports de groupes et de Pages, à la détection des comptes et aux autorisations. À la première liaison, les réglages locaux sont envoyés au compte s'il n'en a pas encore. Les réglages se modifient sur le site (Mon compte → « Réglages de l'extension », `/account/extension/settings`). `src/lib/remote.js` et `background.js` :

- toutes les 5 minutes (et à la liaison, à « Synchroniser »), `GET {site}/api/extension/config` ; si la version (`revision`) dépasse celle déjà appliquée, les réglages locaux sont remplacés (l'adresse du site reste locale) et Démarrer / Pause suit le site ;
- compte sans réglages : premier envoi des réglages actuels de l'extension (`PUT`, refusé en 409 si le compte en a déjà) ;
- `POST {site}/api/extension/config/report` : groupes et Pages importés (ajoutés décochés), identifiant numérique d'une Page, Démarrer / Pause cliqué dans l'extension, et état de l'appareil (comptes détectés par réseau, réseaux autorisés, version, pauses), envoyé s'il a changé ou au moins une fois par heure ;
- page d'options en lecture seule (lien « Modifier sur hadithshare.com »), avec les boutons d'import et « Autoriser X » pour les réseaux cochés sur le site : une permission ne peut être demandée que d'un clic dans une page de l'extension.

Chaque lien peut avoir son planning propre (`plan: { days, start, end, perDay }` sur un groupe ou une cible) : il a son propre créneau (`state.planNext`, `planTick` dans `scheduler.js`) et ne compte pas dans le total par jour du planning général. L'écart minimum et la variation aléatoire restent communs.

### Profils du navigateur (1.3.8)

Utilisez un profil du navigateur par compte social. Liez chacun au même compte HadithShare. Une mise à jour conserve son identifiant local. Lors de la liaison après réinstallation, le site peut retrouver cet identifiant grâce à un cookie chiffré propre au profil et au compte. Si ce cookie a disparu, le navigateur crée un nouveau profil de publication. Les autres profils restent connectés.

Le tableau du site permet de combiner les filtres réseau et profil. Une même destination peut être configurée dans plusieurs profils. Chaque profil garde ses comptes connectés et ses autorisations.

**Charger la config depuis le site** propose le profil courant et les autres profils du compte. Choisir un autre profil copie ses destinations et ses réglages ici. Les destinations en commun reprennent les réglages de la source. Les autres destinations restent disponibles. La copie est mise en pause jusqu’au démarrage explicite. Le profil source continue de fonctionner comme avant.

Déployer d’abord la migration des jetons par profil et le site associé. La copie utilise `POST /api/extension/config/copy` avec une révision de départ pour éviter les conflits.

Déconnectée, l'extension garde les derniers réglages reçus et redevient modifiable ici. Les publications partent toujours du navigateur.

## Safari (Mac)

`npm run build:safari` écrit `dist/safari/` et `dist/hadithshare-safari-<version>.zip`, le zip à déposer dans App Store Connect (Users and Access → Xcode Cloud → Safari Web Extension Packager) : aucun Mac nécessaire. Même code que Chrome, avec ces différences :

- Safari n'accorde aucun site à l'installation : le bouton « Autoriser » des réglages demande aussi Facebook et hadithshare.com. Choisir « Always Allow ».
- Pas de notifications d'extension : la pastille de l'icône et l'onglet Logs signalent les problèmes.
- Comme dans Firefox, la publication se fait au premier plan, puis le focus est rendu.
- iPhone et iPad : pas prévu, Safari n'y laisse pas une extension ouvrir ou piloter des fenêtres.

`.github/workflows/safari.yml` compile l'app Mac et lance `test/e2e-safari.mjs` dans le vrai Safari, sur de fausses pages des réseaux. Ce test modifie `/etc/hosts`, le pare-feu et le trousseau : il refuse de tourner ailleurs que sur GitHub Actions.

## Tests

Avec Node.js 22 ou supérieur, installer les dépendances avec `npm ci`, puis Chromium avec `npx playwright install chromium`.

- `npm test` : logique de planification (Node, sans navigateur).
- `npm run test:content` : teste les scripts injectés (publication texte, image, mode essai, erreur, liste des groupes) sur `test/fake-facebook.html` avec Chrome (Playwright). Vérifié le 06/12/2026.
- `npm run e2e` : charge l'extension dans Chromium (Playwright), remplace facebook.com par `test/fake-facebook.html` et vérifie import des groupes, publication texte + lien, publication avec image, catégorie respectée, mode essai et groupe en échec sauté sans pause. Facebook est servi par un faux serveur HTTPS local (`--host-resolver-rules`), car les onglets ouverts par l'extension échappent à `ctx.route`. Le site doit répondre sur `http://hadithpost.local`. Ne touche jamais au vrai Facebook. Nécessite un Chromium qui accepte `--load-extension` (pas Google Chrome stable) : `CHROME_PATH=... npm run e2e`.

- `npm run e2e:remote` : réglages gérés depuis le compte, contre le site Laravel local (`SITE_DIR`, `SITE_URL`, `php artisan serve` lancé) : premier envoi, réglages du site appliqués, options en lecture seule, Pause renvoyée, déconnexion.

- `npm run test:site` : partage depuis le site, de bout en bout (extension chargée dans Chromium, faux site, faux Facebook en HTTPS local) : détection de l'extension, fenêtre pré-remplie, rien de publié, demande invalide refusée. `CHROME_PATH=... npm run test:site`.

- `test/post-window.mjs` : fenêtre de publication unique, dans un vrai bureau X11 (openbox ou muffin, le gestionnaire de Cinnamon) : aucun réseau ne prend le focus ni ne change de bureau ; fenêtre réduite, fermée, ou utilisée par l'utilisateur. Commande en tête du fichier.

## Risques

Facebook interdit l'automatisation des publications et l'API Groups ne permet plus de publier. Un compte qui publie beaucoup, à intervalles réguliers ou dans de nombreux groupes peut être limité ou bloqué. Les réglages par défaut sont prudents (3 par jour, 1 par groupe, 60 min d'écart, horaires aléatoires, arrêt au premier signe de vérification) ; les plafonds durs (20 par jour, 10 min d'écart) ne sont pas modifiables depuis l'interface.

## Permissions

| Permission | Pourquoi |
|---|---|
| `storage` | réglages et historique, en local |
| `alarms` | planning |
| `tabs`, `scripting` | ouvrir l'onglet du groupe et y remplir la publication |
| `notifications` | prévenir en cas de pause automatique |
| facebook.com | publier dans les groupes et sur le profil, lire la liste de vos groupes |
| autres réseaux (facultatif) | demandé réseau par réseau, à l'ajout de la première cible : publier sur ce réseau |
| hadithshare.com | lire les cartes ; signaler l'extension au site et recevoir ses demandes de partage |

## Licence

MIT, © 2026 Potiza LLC. Voir [LICENSE](LICENSE).
