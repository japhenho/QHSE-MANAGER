# Recette P5-06 sur un vrai téléphone Android

Parcours demandé à une personne pour clore le critère « parcours sur un vrai téléphone » du lot P5-06 (application Android, socle). Remplir la colonne « Constaté » et renvoyer le fichier, ou les remarques, à l'équipe.

## 1. Ce qu'il faut

- **Un téléphone Android 7.0 ou plus récent, processeur 64 bits ARM** (presque tous les téléphones depuis 2017). L'APK de démonstration ne contient que l'architecture `arm64-v8a`.
- **L'APK** `qhse-manager-p5-06.apk`, fourni avec ce document. Il est signé avec une clé de démonstration : Android affichera un avertissement « application inconnue », c'est attendu.
- **Un serveur QHSE Manager joignable en `https://` depuis le téléphone.** L'application refuse une adresse en `http://`. Pour un essai depuis un poste de développement :
  1. démarrer la base et l'API comme indiqué dans le README (`pnpm db:up`, `pnpm db:migrate`, puis `pnpm dev:api`) ;
  2. créer les données de démonstration : `printf '%s' "$MDP" | pnpm demo:seed` (mot de passe de démonstration au choix, jamais un vrai mot de passe) ;
  3. exposer le port 3000 du poste en HTTPS par un tunnel (par exemple un tunnel Cloudflare ou ngrok) et noter l'adresse `https://…` obtenue.
- **Le compte de démonstration** « chef de site » : code d'organisation `demo`, adresse `chef.s1@demo.example.test`, mot de passe choisi à l'étape 2.
- **Un navigateur sur le poste**, connecté à l'application web avec le compte `admin@demo.example.test`, pour les étapes 7 et 13.

## 2. Installation

Copier l'APK sur le téléphone (câble, messagerie, lien de téléchargement), l'ouvrir, accepter l'installation depuis cette source. L'application s'appelle « QHSE Manager ».

## 3. Parcours

| #   | Geste                                                                                                                                            | Attendu                                                                                                                                         | Constaté |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | Ouvrir l'application.                                                                                                                            | « Vérification du chiffrement… » apparaît un instant, puis l'écran « Connexion ». **Jamais** l'écran « Démarrage impossible ».                  |          |
| 2   | Dans les paramètres Android de l'application, regarder les autorisations.                                                                        | Aucune autorisation demandée (ni appareil photo, ni stockage, ni localisation, ni superposition d'écran).                                       |          |
| 3   | Saisir une adresse en `http://…` et se connecter.                                                                                                | Message « Adresse du serveur invalide… commençant par https:// ». Aucune connexion.                                                             |          |
| 4   | Saisir l'adresse `https://…`, `demo`, l'e-mail et un **mauvais** mot de passe.                                                                   | Message « Code d'organisation, adresse e-mail ou mot de passe incorrect. »                                                                      |          |
| 5   | Recommencer avec le bon mot de passe.                                                                                                            | L'accueil s'affiche : « File d'envoi » (aucune saisie) et « Sites disponibles hors ligne » avec au moins un site « DÉMO ».                      |          |
| 6   | Toucher « Télécharger » sur un site, puis « Mettre à jour ».                                                                                     | Le site affiche « Données du … » avec la date, l'heure et le décalage horaire. La mise à jour ne change rien si rien n'a changé sur le serveur. |          |
| 7   | Changer la langue (« Langue » → « English »).                                                                                                    | Tous les textes passent en anglais. Sur le web, le profil du compte `chef.s1` est maintenant en anglais.                                        |          |
| 8   | Fermer complètement l'application, passer le téléphone en mode avion, la rouvrir.                                                                | L'accueil s'ouvre sans demander de mot de passe, avec le bandeau « Hors ligne… » et le site téléchargé à l'étape 6.                             |          |
| 9   | Quitter le mode avion, toucher « Actualiser ».                                                                                                   | Le bandeau disparaît ; la liste des sites revient du serveur.                                                                                   |          |
| 10  | Ouvrir « Voir la file ».                                                                                                                         | « Aucune saisie en attente sur cet appareil. » et « Tout ce qui pouvait partir est parti. » « Retour » ramène à l'accueil.                      |          |
| 11  | Toucher « Se déconnecter ».                                                                                                                      | La file étant vide, la déconnexion se fait sans confirmation et ramène à l'écran « Connexion ».                                                 |          |
| 12  | Se reconnecter avec le même compte.                                                                                                              | Le site téléchargé est toujours là avec sa date (la base de l'appareil est gardée).                                                             |          |
| 13  | Sur le web, compte `admin` : « Appareils de terrain », révoquer l'appareil (motif au choix). Sur le téléphone : fermer et rouvrir l'application. | L'écran « Connexion » s'affiche. Une nouvelle connexion de cet appareil est refusée : « Cet appareil a été révoqué… ».                          |          |

## 4. Ce que ce parcours ne couvre pas encore

- **L'avertissement de déconnexion avec un nombre de saisies** : aucune saisie n'est possible sur l'appareil avant P5-07. Il est couvert par les tests de composants et sera rejoué sur téléphone avec P5-07.
- **Le refus de démarrer sans SQLCipher** : il ne se provoque pas avec cet APK, qui contient SQLCipher (vérifié dans le binaire). Il est couvert par les tests de composants.
- **L'envoi de photos** : P5-07.

## 5. Informations à renvoyer

- Marque, modèle et version d'Android du téléphone.
- La colonne « Constaté » (OK, ou ce qui s'est passé) et, en cas d'écart, une capture d'écran.
- Toute lenteur notable (connexion, téléchargement d'un site), avec le type de réseau (Wi-Fi, 4G, 3G).
