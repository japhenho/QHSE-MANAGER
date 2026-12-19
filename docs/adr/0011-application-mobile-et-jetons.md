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

- Construire l'application exige le SDK Android, dont le serveur de téléchargement n'est pas joignable depuis l'environnement de développement actuel. Il faut l'ouvrir, ou construire sur une machine qui y a accès. Les tests de logique (moteur de synchronisation, écrans) tournent sous Node sans SDK.
- Un parcours sur un vrai téléphone Android reste à faire par une personne. Il est demandé avant la clôture de la phase.

## Résultats du lot P5-01

- **Table `devices`** : l'identifiant est fourni par l'appareil (UUID) ; titulaire et plateforme immuables, appareil révoqué figé, aucune suppression (déclencheur `devices_guard`). `auth_sessions.device_id` relie une session à son appareil ; la base refuse une session d'appareil pour un autre compte que le titulaire ou pour un appareil révoqué (`auth_sessions_device_guard`).
- **Jetons** : même format que le web (`<tenantId>.<jeton>`, haché en SHA-256), rendu dans le corps et jamais en cookie, avec `Cache-Control: no-store`. Un jeton d'appareil n'est pas accepté par le rafraîchissement web, ni l'inverse (`401`). Réutilisation hors délai de grâce : la session est révoquée et auditée, comme sur le web.
- **Durées** : `AUTH_DEVICE_SESSION_MAX_DAYS` (45) et `AUTH_DEVICE_REFRESH_IDLE_DAYS` (35) ; un test vérifie qu'une session d'appareil survit à 30 jours sans activité et expire 36 jours plus tard.
- **Conflit d'identifiant** : le même identifiant sous un autre compte ou un autre tenant répond le même `409` `device_conflict`, sans révéler lequel. Un appareil révoqué refuse la connexion (`403` `device_revoked`) : l'application tire un nouvel identifiant.
- **Révocation** : par le titulaire (`/devices/mine/:id/revoke`, route de session) ou avec `device:manage` sur tout le tenant ; motif et `version` exigés ; les sessions de l'appareil sont révoquées dans la même unité de travail que l'audit `device.revoked`.
- **Non vérifié dans ce lot** : aucun client mobile n'existe encore (P5-06) ; les routes sont prouvées par les tests e2e seulement.
