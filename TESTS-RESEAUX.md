# Tester les autres réseaux avant la mise en production

Les tests automatiques (`npm run test:platforms`) vérifient la logique de chaque script sur de
fausses pages. Ils ne prouvent pas que les sélecteurs collent aux vrais sites, qui changent
souvent. Avant d'envoyer la 1.3.0 aux stores, chaque réseau se vérifie donc à la main, sur de
vrais comptes, **d'abord en mode essai** (l'extension remplit tout mais ne clique pas sur le
dernier bouton), puis par une vraie publication.

## Préparation

1. Chrome → `chrome://extensions` → Mode développeur → **Charger l'extension non empaquetée** →
   dossier du dépôt (branche `feat/multi-platform`).
2. Se connecter, dans ce même Chrome, aux réseaux à tester.
3. Réglages de l'extension → **Sécurité** → cocher **Mode essai**.
4. Section **Autres réseaux** : choisir le réseau, saisir la cible si demandé, **Ajouter**, puis
   accepter la demande d'accès au site.

## Pour chaque réseau

Cliquer **Tester** sur la ligne de la cible. En mode essai, l'onglet reste ouvert : vérifier
à l'écran, puis fermer l'onglet soi-même.

| Réseau | Cible à saisir | À vérifier en mode essai | Vraie publication |
|---|---|---|---|
| Profil Facebook | (aucune) | fenêtre « Quoi de neuf ? » remplie, image jointe | post visible sur le profil, audience voulue |
| Page Facebook | adresse de la Page | Business Suite ouvert sur la bonne Page, texte + image | post sur la Page, au nom de la Page |
| Pinterest | nom exact d'un tableau | image, titre, description, lien, bon tableau | épingle sur le tableau, lien vers la carte |
| WhatsApp | nom exact d'un groupe de test | bonne discussion ouverte, aperçu image + légende | message reçu dans le groupe de test |
| Instagram | (aucune) | Créer → image → Suivant ×2 → légende remplie | publication sur le compte |
| X | (aucune) | texte ≤ 280 (source, degré, lien gardés), image | post sur le compte |
| Threads | (aucune) | texte, image | post sur le compte |
| Bluesky | (aucune) | texte ≤ 300, image | post sur le compte |
| LinkedIn | (aucune) | fenêtre du post, image (Suivant), texte | post sur le profil |
| Telegram | @nom ou lien t.me (groupe ou chaîne de test, en être admin) | fenêtre « Envoyer une photo » avec légende | message reçu |

Puis décocher le mode essai et refaire **Tester** une fois par réseau, de préférence vers un
groupe, un tableau ou un compte de test. L'historique doit indiquer « Publié » et, quand le
réseau le permet, un lien vers la publication.

## Compte utilisé sur chaque réseau

À l'ajout d'un réseau, l'extension lit le compte connecté et l'affiche dans la colonne
**Compte**. Elle ne publie ensuite qu'avec ce compte. Pour le profil et les Pages Facebook,
c'est le compte Facebook des groupes.

1. Vérifier que la colonne **Compte** affiche le bon nom pour chaque réseau. Si elle affiche
   « non détecté », se connecter au réseau puis cliquer **Changer de compte**.
2. Se connecter à un autre compte sur un réseau, puis cliquer **Tester** : rien ne doit être
   publié, et seul ce réseau passe en pause, avec le nom des deux comptes.
3. Revenir au bon compte, puis cliquer **Reprendre**. Pour garder le nouveau compte à la
   place, cliquer **Changer de compte**.

Pour les Pages Facebook, **Importer mes Pages** ajoute toutes les Pages gérées, désactivées :
cocher celles à utiliser. On peut aussi saisir plusieurs adresses séparées par des virgules.

## Si un réseau échoue

L'historique donne l'étape (`composer`, `image`, `publish`, `confirm`, `session`…). En échec,
l'onglet reste ouvert une minute. Le script à adapter est `src/content/platforms/<réseau>.js`
(profil Facebook : `src/content/fb-poster.js`) : en général, un libellé de bouton manquant dans
une langue, ou un attribut renommé par le site. Noter l'étape et la langue de l'interface du réseau.

Un réseau dont la session est fermée, l'accès retiré ou qui limite les publications est mis en
pause seul (bandeau dans la section « Autres réseaux », bouton **Reprendre**) ; les groupes et les
autres réseaux continuent.

## Texte et carte par cible

Sur une ligne (groupe, Page, réseau), cliquer **Personnaliser** : les sections « Contenu de la
publication » et « Personnalisation des cartes » passent sur cette cible. Cocher **Texte
personnalisé** et/ou **Carte personnalisée**, modifier, puis **Tester** cette cible en mode essai :
le texte ou la carte doivent être ceux de la cible, et les autres cibles gardent les réglages
par défaut. Choisir « Par défaut (toutes les cibles) » pour revenir aux réglages communs.
