# ADR 0011 — Application mobile, stockage local chiffré et jetons sur l'appareil

- **Statut :** Proposé — ouverture de la Phase 5 (2026-12-19). Mis en œuvre par P5-01 (sessions d'appareil) et P5-06 (socle de l'application).
- **Date :** 2026-12-19.

## Contexte

La Phase 5 livre une application de terrain Android qui saisit hors ligne (prompt maître, sections 3 et 6). Contraintes :

- React Native imposé par la stack ; Android prioritaire.
- SQLite chiffré, file d'attente locale chiffrée.
- Aucune dépendance obligatoire à un service cloud propriétaire : l'application doit pouvoir être construite et distribuée pour une installation privée sans compte chez un éditeur.
- Une rotation offshore dure couramment quatre semaines ; un agent peut rester plusieurs jours sans réseau à terre.
- ADR 0003, § 3 : sur mobile, le jeton d'accès reste en mémoire et le jeton de rafraîchissement va dans le stockage sécurisé du système. Les durées adaptées au hors ligne restent à fixer.

## Décision

### 1. Cadre : Expo (SDK courant) en génération native continue

- `apps/mobile` est une application **Expo** construite **localement** (`expo prebuild` puis Gradle). Ni service de construction distant, ni mise à jour à distance, ni notification push dans cette phase.
- Modules Expo retenus, tous sous licence MIT :

  | Besoin                                    | Module                                          |
  | ----------------------------------------- | ----------------------------------------------- |
  | Base locale chiffrée                      | `expo-sqlite` avec `useSQLCipher`               |
  | Clé de la base, jeton de rafraîchissement | `expo-secure-store`, adossé au Keystore Android |
  | Photo et lecture des QR                   | `expo-camera`                                   |
  | Réduction des photos                      | `expo-image-manipulator`                        |
  | Fichiers en attente                       | `expo-file-system`                              |
  | Empreinte SHA-256                         | `expo-crypto`                                   |

- **Contrôle obligatoire au démarrage.** Sans SQLCipher dans le binaire, `PRAGMA key` est ignoré sans erreur et la base resterait en clair. L'application lit donc `PRAGMA cipher_version` et **refuse de démarrer** sans réponse : aucune donnée n'est jamais écrite dans une base non chiffrée.
- Monorepo pnpm : l'application suit la configuration recommandée par Expo pour pnpm. Si le mode isolé pose problème, `nodeLinker: hoisted` est limité à ce paquet, sans changer les autres.
- **Version de TypeScript.** Elle reste la 6.x du dépôt. Si une version d'Expo exigeait TypeScript 7, le lot s'arrête et le signale.

### 2. Clé de la base

- 256 bits aléatoires, tirés au premier lancement et rangés dans `expo-secure-store` (Keystore matériel quand il existe). Ils ne sont jamais affichés, journalisés ni envoyés au serveur.
- **Une base par compte et par tenant sur l'appareil.** Un appareil partagé par une équipe ne mélange donc pas les files d'attente.
- Si la clé est perdue (réinstallation, effacement), la base est illisible et recréée vide. Les événements non envoyés sont alors perdus. L'application montre le nombre d'éléments en attente partout où cette perte peut arriver (déconnexion, changement de compte).

### 3. Sessions d'appareil

- **Un appareil s'enregistre** auprès du serveur à la connexion. Il envoie un identifiant UUID tiré une fois, un libellé, la plateforme et la version de l'application. Le serveur le rattache à l'utilisateur et au tenant de la session, et la session est liée à l'appareil.
- **Routes de connexion dédiées**, publiques, ajoutées à la liste `CC-2` : connexion d'appareil, rafraîchissement d'appareil et déconnexion d'appareil. Le jeton de rafraîchissement transite **dans le corps** de la réponse, pas dans un cookie : une application native n'a pas d'origine de navigateur. Pour le reste, les règles de l'ADR 0003 sont inchangées :
  - jeton de 256 bits, haché en base, à usage unique ;
  - détection de réutilisation et fenêtre de grâce ;
  - mêmes réponses indiscernables à la connexion ;
  - même verrouillage progressif.
- **Durées propres aux appareils**, paramétrables par environnement :
  - `AUTH_DEVICE_SESSION_MAX_DAYS`, 45 jours par défaut ;
  - `AUTH_DEVICE_REFRESH_IDLE_DAYS`, 35 jours par défaut ;
  - elles couvrent une rotation de quatre semaines, plus une marge.

  Le réglage par tenant reste à faire (dette de l'ADR 0003).

- **Révocation.** Un administrateur ou l'utilisateur lui-même révoque un appareil : toutes ses sessions sont révoquées. Le prochain appel de l'appareil reçoit `401` et l'application demande une nouvelle connexion. Elle **garde** ses éléments en attente et les envoie après la reconnexion **du même compte** seulement. Un autre compte ouvre sa propre base.
- **Hors ligne, aucun jeton n'est nécessaire** : on saisit dans la base locale. Les droits ne sont jamais présumés par l'appareil ; le serveur les revérifie à la réception de chaque événement (ADR 0012).
- **Audit :**
  - `device.registered` ;
  - `device.revoked` ;
  - la connexion et la réutilisation détectée, comme pour le web.

### 4. Ce que l'appareil garde en clair

Rien, en dehors de la base chiffrée et du stockage sécurisé. Les fichiers en attente (photos) sont conservés dans le répertoire privé de l'application, inaccessible aux autres applications sur un appareil non rooté. Le chiffrement de chaque fichier est hors du périmètre de cette phase. C'est une **limite assumée**, inscrite au rapport de phase.

## Alternatives envisagées

| Option                                                | Raison du rejet                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| React Native sans Expo, avec `op-sqlite` et SQLCipher | Plus de code natif à maintenir pour les mêmes fonctions ; la caméra, le QR et le stockage sécurisé seraient à intégrer un par un. |
| Construction distante par le service d'Expo           | Dépendance à un service cloud et à un compte éditeur, incompatible avec l'installation privée.                                    |
| Application web installable (PWA)                     | Le stockage du navigateur n'est pas chiffré et peut être purgé par le système ; pas de vrai stockage sécurisé.                    |
| Cookie pour le jeton de rafraîchissement sur mobile   | Le CSRF ne s'applique pas à une application native ; un cookie compliquerait le client sans protection supplémentaire.            |

## Conséquences

- Construire l'application exige le SDK Android (`dl.google.com`), ouvert dans l'environnement de développement depuis P5-06. Les tests de logique (moteur de synchronisation, écrans) tournent sous Node sans SDK.
- Un parcours sur un vrai téléphone Android reste à faire par une personne. Il est demandé avant la clôture de la phase.

## Résultats du lot P5-01

- **Table `devices`** : l'identifiant est fourni par l'appareil (UUID) ; titulaire et plateforme immuables, appareil révoqué figé, aucune suppression (déclencheur `devices_guard`). `auth_sessions.device_id` relie une session à son appareil ; la base refuse une session d'appareil pour un autre compte que le titulaire ou pour un appareil révoqué (`auth_sessions_device_guard`).
- **Jetons** : même format que le web (`<tenantId>.<jeton>`, haché en SHA-256), rendu dans le corps et jamais en cookie, avec `Cache-Control: no-store`. Un jeton d'appareil n'est pas accepté par le rafraîchissement web, ni l'inverse (`401`). Réutilisation hors délai de grâce : la session est révoquée et auditée, comme sur le web.
- **Durées** : `AUTH_DEVICE_SESSION_MAX_DAYS` (45) et `AUTH_DEVICE_REFRESH_IDLE_DAYS` (35) ; un test vérifie qu'une session d'appareil survit à 30 jours sans activité et expire 36 jours plus tard.
- **Conflit d'identifiant** : le même identifiant sous un autre compte ou un autre tenant répond le même `409` `device_conflict`, sans révéler lequel. Un appareil révoqué refuse la connexion (`403` `device_revoked`) : l'application tire un nouvel identifiant.
- **Révocation** : par le titulaire (`/devices/mine/:id/revoke`, route de session) ou avec `device:manage` sur tout le tenant ; motif et `version` exigés ; les sessions de l'appareil sont révoquées dans la même unité de travail que l'audit `device.revoked`.
- **Non vérifié dans ce lot** : aucun client mobile n'existe encore (P5-06) ; les routes sont prouvées par les tests e2e seulement.

## Résultats du lot P5-06

- **Cadre** : Expo SDK 58 (React Native 0.88.2, React 19.3.0, TypeScript 6.0.3, Hermes, nouvelle architecture). pnpm garde ses dépendances isolées : aucun `nodeLinker: hoisted` n'a été nécessaire, ni pour Metro ni pour Gradle. `android/` est généré par `expo prebuild` et ignoré par Git.
- **SQLCipher** : `useSQLCipher` dans `app.json` donne `expo.sqlite.useSQLCipher=true` au projet généré ; l'APK contient SQLCipher 4.17.0 dans `libexpo-sqlite.so` (avec `libcrypto.so`), vérifié par inspection du binaire. Au démarrage, une base en mémoire lit `PRAGMA cipher_version` ; sans réponse, l'écran « Démarrage impossible » remplace tout le reste et rien n'est écrit (pas de clé tirée, pas de fichier ouvert avec une clé).
- **Clé** : 256 bits du générateur du système (`expo-crypto`), en hexadécimal dans `expo-secure-store` sous `db-key.<tenant>.<utilisateur>` (accès « appareil déverrouillé, cet appareil seulement ») ; passée comme clé brute (`PRAGMA key = "x'…'"`), sans dérivation. Une clé qui n'ouvre plus le fichier arrête l'ouverture (`DatabaseUnreadableError`) au lieu de recréer une base vide : des saisies non envoyées ne sont jamais écrasées.
- **Une base par compte et par tenant** : `qhse-<tenant>-<utilisateur>.db`, schéma versionné par `PRAGMA user_version`. Elle contient la file `@qhse/sync` (`sync_events`) et les paquets de site avec leur `ETag` (`offline_packs`). La déconnexion la ferme sans l'effacer ; un paquet d'un site qui n'est plus proposé (liste ou `404`) est retiré de l'appareil.
- **Session** : connexion `/auth/device/login` (identifiant d'appareil tiré une fois et gardé dans le stockage sécurisé), jeton d'accès en mémoire, jeton de renouvellement dans le stockage sécurisé et remplacé avant usage à chaque renouvellement. Sans réseau au démarrage, la session gardée ouvre le compte sur ses données locales ; un renouvellement refusé (`401`, appareil révoqué compris) efface la session mais garde la base. Adresse du serveur en `https://` seulement, sauf construction de développement.
- **API** : `GET /offline/sites` (route de session) donne les sites actifs où l'appelant détient au moins une permission d'une section du paquet ; testée (CC-1, CC-2, périmètre).
- **Textes** : les textes FR/EN des codes d'erreur sont passés du web à `@qhse/shared` (`ERROR_CODE_TEXTS`), avec ceux des motifs de la file (`SYNC_REASON_TEXTS`, `describeRefusal`) ; le web et le mobile lisent les mêmes.
- **Autorisations** : l'APK ne demande que l'accès à Internet. Les autorisations ajoutées par défaut par les bibliothèques (superposition d'écran, stockage, biométrie, vibration) sont retirées par `android.blockedPermissions` dans `app.json` ; une autorisation nouvelle (appareil photo en P5-07) s'ajoute là, explicitement.
- **Construction vérifiée** : `expo prebuild` puis `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` (APK de 28 Mo, signé avec la clé de débogage du modèle). Exige JDK 21 pour Gradle et JDK 17 pour la toolchain du plugin React Native. Dans ce conteneur, Maven Central répond `429` : un script d'initialisation Gradle propre au conteneur (`~/.gradle/init.d`, hors dépôt) fait passer Maven Central par le miroir officiel de Google.
- **Non vérifié dans ce lot** :
  - aucun lancement sur un appareil ni un émulateur (pas d'accélération matérielle dans le conteneur) : le parcours sur un vrai téléphone est demandé à une personne (`docs/rapports/RECETTE-P5-06-TELEPHONE.md`) ;
  - l'envoi d'un corps binaire par le `fetch` de React Native (pièces jointes) n'est pas exercé : aucune saisie de photo avant P5-07 ;
  - la signature de diffusion (clé de l'organisation) reste à définir avec la distribution (D-21).
