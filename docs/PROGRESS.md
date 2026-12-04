# État d'avancement — QHSE MANAGER

Mis à jour à chaque itération. Dernière mise à jour : 2026-12-04.

## Phase en cours

**Phase 2 — MVP QHSE**, ouverte le 2026-12-04 après validation de la Phase 1 par le responsable (`docs/rapports/RAPPORT-PHASE-1.md`, § 8). P1-09 (MFA) reste reporté (D-09), à livrer avant tout pilote réel. D-04 et D-10 sans réponse : les contenus de démonstration suivent l'hypothèse provisoire « DÉMO — à valider ».

## Lot en cours

**P2-03 — Incidents : qualification, traitement et clôture.** Plan :

1. États ajoutés à la machine des incidents : `UNDER_REVIEW` (pris en charge), `INVESTIGATING` (enquête décidée), `PENDING_CLOSURE` (clôture proposée), `CLOSED`, `REJECTED`. Transitions :

   | De                              | Action            | Vers              | Permission         | Motif | Condition                               |
   | ------------------------------- | ----------------- | ----------------- | ------------------ | ----- | --------------------------------------- |
   | `SUBMITTED`                     | `review`          | `UNDER_REVIEW`    | `incident:qualify` | non   | —                                       |
   | `SUBMITTED`, `UNDER_REVIEW`     | `reject`          | `REJECTED`        | `incident:qualify` | oui   | —                                       |
   | `UNDER_REVIEW`                  | `investigate`     | `INVESTIGATING`   | `incident:qualify` | non   | incident qualifié (409 `not_qualified`) |
   | `UNDER_REVIEW`, `INVESTIGATING` | `propose_closure` | `PENDING_CLOSURE` | `incident:qualify` | non   | incident qualifié                       |
   | `PENDING_CLOSURE`               | `send_back`       | `UNDER_REVIEW`    | `incident:close`   | oui   | —                                       |
   | `PENDING_CLOSURE`               | `close`           | `CLOSED`          | `incident:close`   | non   | séparation des tâches (ci-dessous)      |
   | `CLOSED`, `REJECTED`            | `reopen`          | `UNDER_REVIEW`    | `incident:reopen`  | oui   | —                                       |

   La réouverture est une transition (vers `UNDER_REVIEW`), pas un état : l'historique la montre.

2. Qualification : type d'événement confirmé, gravité réelle, gravité potentielle (valeurs applicables au site). Route `PUT /incidents/:id/qualification` avec `version`, possible seulement en `UNDER_REVIEW` et `INVESTIGATING`, auditée (`incident.qualified`, avant et après). Ce qui a été déclaré reste tel quel. La base refuse toute modification de la qualification hors de ces deux états.
3. Séparation des tâches : réglage de site « le déclarant peut clôturer son propre incident », **désactivé par défaut** (D-05, option A). Tant qu'il l'est, `close` par le déclarant répond `403` (`separation_of_duties`). Le réglage se change avec `organization:manage` sur **tout le tenant** (un chef de site ne peut pas assouplir la règle qui le contrôle) ; changement audité.
4. Incident clôturé ou rejeté : lecture seule ; seule `reopen`, avec la permission dédiée `incident:reopen` et un motif, est possible.
5. Historique : `GET /incidents/:id/history`, lu dans le journal d'audit (création, transitions avec motif, qualifications), visible de qui voit l'incident.
6. Permissions nouvelles `incident:qualify`, `incident:close`, `incident:reopen`, limitables à un site. Le Responsable QHSE reçoit `qualify` et `close` ; `reopen` reste à l'Administrateur (et aux rôles que le tenant compose).
7. Écran de la fiche : actions disponibles (motif demandé quand il est exigé), formulaire de qualification, historique ; réglage dans la fiche du site. Tests CC-1, CC-2, CC-3 et de périmètre pour chaque route ; table des transitions testée exhaustivement ; revue d'isolation et documentation générée à jour.

## Livré et vérifié

- Dépôt initialement vide → monorepo pnpm (`apps/api`, `apps/web`, `packages/shared`), TypeScript strict, ESLint, Prettier, CI GitHub Actions, Docker Compose (PostgreSQL), `.env.example`.
- `packages/shared` : enveloppe d'erreur et codes stables, schéma de pagination avec limite serveur, locales.
- `apps/api` : préfixe `/api/v1`, configuration validée au démarrage, helmet, CORS par liste blanche, logs JSON avec identifiant de requête et masquage des en-têtes sensibles, filtre d'erreurs global, pipe de validation zod, Prisma (aucun modèle), `health/live` et `health/ready`, OpenAPI sur `/api/docs`.
- `apps/web` : shell responsive (barre latérale, tiroir mobile), navigation pilotée par une configuration typée, jetons de design, primitives UI, i18n FR/EN, couche d'appel API typée, page « État du système ».
- Direction visuelle « Salle de contrôle » (modèle A) appliquée au socle web : jetons sombres, polices embarquées, test de contraste (ADR 0006).
- **P1-01** : deux rôles PostgreSQL (propriétaire pour les migrations, exécution pour l'API, sans DDL ni contournement de la RLS), script d'initialisation rejouable `infra/postgres/db-init.sh`, harnais de tests d'intégration (base `*_test`, migrations appliquées, échec franc si la base est injoignable), schéma Prisma réparti par domaine.
- **P1-02** : tables `tenants` et `users` (minimale), RLS activée et forcée, contexte tenant (`runInTenantContext`), point d'accès unique aux données `TenantDatabase.run`, UUID v7, commande `tenant:create`, test de catalogue et test d'architecture. D-02 tranchée (base partagée), ADR 0002 accepté.
- **P1-03** : journal d'audit `audit_events` en ajout seul (privilèges + déclencheurs), heure fixée par la base, écriture dans la transaction métier via `AuditService.record`, isolation par tenant. ADR 0005 accepté ; partitionnement vérifié faisable et reporté.
- **P1-04** : authentification (code d'organisation + e-mail + mot de passe Argon2id), jeton d'accès court, jeton de rafraîchissement rotatif en cookie `HttpOnly` avec détection de réutilisation, verrouillage progressif, limitation de débit, garde global (refus par défaut) qui établit le contexte tenant depuis la session, commande `user:create`, écran de connexion web FR/EN. D-12 tranchée, ADR 0003 accepté.
- **P1-05** : contrôle d'accès par rôles (catalogue de permissions dans le code, rôles composés par chaque entreprise, refus par défaut, évaluation à chaque requête, règles contre l'élévation de privilèges, dernier administrateur protégé), consultation du journal d'audit, écrans web Rôles / Utilisateurs / Journal d'audit, harnais de tests CC-1/CC-2. D-05 tranchée.
- **P1-06** : entreprises, sites (pays, fuseau horaire IANA, devise, validés contre des listes de référence) et départements ; archivage logique sans suppression physique ; écrans web liste + formulaire avec recherche, tri, filtres et avertissement avant perte de saisie.
- **P1-07** : périmètres d'accès — un rôle s'attribue sur toute l'organisation, une entreprise, un site ou un département ; filtrage centralisé (`AccessScope`), hors périmètre = introuvable ; attribution limitée au périmètre de celui qui attribue ; choix du périmètre dans l'écran Utilisateurs (ADR 0007).
- **P1-10** : langue enregistrée sur le profil et appliquée dès la connexion sur tout appareil ; messages d'erreur traduits à partir du code stable ; dates affichées dans le fuseau du site avec le décalage ; montants selon la devise (XAF sans décimales) ; un seul registre des langues, test de complétude FR/EN et ajout d'une langue prouvé avec une langue factice.
- **P1-12** : écritures sûres — clé d'idempotence (une seule exécution même rejouée ou simultanée), identifiant fourni par le client à la création (sans doublon, collision entre tenants indiscernable), conflit de version avec rechargement proposé à l'écran.
- **P1-08** : gestion des comptes — invitation par lien à usage unique (remis à l'administrateur tant qu'aucun e-mail n'est configuré, envoyé en FR/EN par SMTP sinon), activation, désactivation et réactivation avec fermeture des sessions, mot de passe oublié à réponse identique, réinitialisation par un administrateur, changement de son propre mot de passe, politique de mot de passe côté serveur, limitation de débit des routes publiques ; écrans Activation, Réinitialisation, Mot de passe oublié et Mon compte.
- **P1-13** : stockage de fichiers compatible S3 (MinIO), bucket privé ; type reconnu sur le contenu (un exécutable renommé en `.pdf` est refusé), taille maximale et liste de types configurables, nom assaini simple métadonnée, clé générée par le serveur et préfixée par le tenant, empreinte SHA-256 vérifiée avant chaque téléchargement, lien de téléchargement signé par l'API valable 5 minutes et absent des journaux, fichiers immuables, reprise d'un envoi sans doublon ; écran « Fichiers » avec dépôt (progression, annulation, reprise) et téléchargement. **Aucun antivirus** : point d'extension seulement (ADR 0008).
- **P1-14** : documents rattachés à une entreprise ou à un site, numéro lisible attribué par le serveur (`PRO-0001`, séquence par tenant et par type, sans doublon sous 50 créations simultanées, rendu si la création est annulée, jamais réattribué) ; versions successives publiées avec contrôle de version, immuables en base, une seule courante (index unique partiel), anciennes versions téléchargeables avec traçage ; fichiers d'un document accessibles seulement par le document ; écrans Documents (liste, création, fiche avec dépôt de version et historique) en FR/EN. Choix de conception : ADR 0004 « Résultats du lot P1-14 », complément de l'ADR 0008, `docs/ROLES-PERMISSIONS.md`.
- **P1-11** : composants communs accessibles dans `apps/web/src/components/ui` — champs (texte, liste, zone de texte, case à cocher) avec aide et erreur reliées, message d'état, boîte de dialogue modale et confirmation, tableau triable, barre de recherche, états chargement / erreur / vide ; page de démonstration interne `/design-system`, absente du build de production ; écrans Documents et Organisation migrés, confirmation « modifications non enregistrées » devenue une vraie modale. Le build de production ne livre plus la version de développement de React (le `.env` racine fixait `NODE_ENV=development`).
- **P1-15** : clôture de la Phase 1 :
  - jeu de démonstration « DÉMO » (`pnpm demo:seed`), refusé en production ;
  - scénario de sortie de phase de bout en bout ;
  - revue d'isolation des 58 routes, vérifiée par un test (`docs/REVUE-ISOLATION.md`) ;
  - OpenAPI et schéma de base générés et vérifiés (`docs/api/openapi.json`, `docs/SCHEMA-BDD.md`) ;
  - variables d'environnement documentées et vérifiées ;
  - README corrigé après une installation depuis zéro.
- **P2-01** : référentiel de classification des incidents :
  - types d'événement et niveaux de gravité (une seule échelle, pour la gravité réelle et potentielle), définis pour tout le tenant ou pour un site ;
  - code, type et niveau immuables, aucune suppression (déclencheur en base) : une valeur se désactive et se réactive ;
  - libellés exigés en FR et en EN, la langue manquante signalée champ par champ ;
  - résolution sur un site : la valeur du site l'emporte sur celle du tenant, état compris (`resolveClassification`, partagé) ;
  - permissions `incident-classification:read` et `incident-classification:manage` avec périmètre ; une valeur du tenant ne se gère qu'avec le droit sur tout le tenant ;
  - 7 routes, auditées, inscrites à la revue d'isolation (65 routes) ;
  - écran « Classification des incidents » FR/EN : liste filtrable, création, modification, désactivation, valeurs applicables à un site avec leur origine ;
  - jeu « DÉMO » provisoire (5 types, 5 gravités, un type propre au site S1) écrit par le seul seed de démonstration. Règles : `docs/ROLES-PERMISSIONS.md`, § « Classification des incidents ».
- **P2-02** : déclaration d'incident et moteur de machine à états :
  - module technique `workflow` : table déclarative des transitions (état de départ, action, état d'arrivée, permission, condition, motif exigé) ; action non listée `409`, permission ou condition manquante `403`, motif absent `400` ; audit écrit dans la même transaction ; test générique sur toutes les paires d'états ;
  - table `incidents` : numéro `INC-0001` tiré par le serveur, site, date de survenue saisie en heure locale du site et stockée en UTC (date future et heure inexistante refusées), type et gravité applicables au site, titre, description, lieu précis, déclarant ; RLS ; déclencheur : aucune suppression, identité immuable, déclaration figée après soumission ;
  - états `DRAFT` → `SUBMITTED` ; statut changé uniquement par `POST /incidents/:id/transitions` ; brouillon visible de son seul déclarant ; incident soumis visible selon le périmètre ;
  - permissions `incident:read` et `incident:report` avec périmètre ; 7 routes inscrites à la revue d'isolation (72 routes) ;
  - écrans FR/EN : liste filtrable (statut, mes déclarations), déclaration utilisable à 360 px avec brouillon enregistré automatiquement (seuls les champs modifiés, avec la version et une clé d'idempotence), avertissement avant perte de saisie, fiche en lecture seule ;
  - jeu « DÉMO » : deux incidents soumis (S1, S2), droits incidents donnés au chef du site S1. Règles : `docs/ROLES-PERMISSIONS.md`, § « Incidents ».
- Cadrage : `docs/BACKLOG.md` (Phases 1 et 2 détaillées), `docs/DECISIONS-OUVERTES.md` (D-01 à D-13), ADR 0001 à 0008, maquettes dans `docs/maquettes/`.

Preuves du 2026-12-04, lot P2-02 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm test`                                                      | OK — shared 90, API 265, web 267                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test:e2e`                                                  | OK — 392 (dont incidents 19, sortie de phase 17)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Tests de mutation (retirés puis restaurés)                       | condition « déclarant » de la transition, filtre de périmètre, envoi des seuls champs modifiés, garde du brouillon vide : chaque fois au moins un test échoue                                                                                                                                                                                                                                                                                                                            |
| Application lancée (`pnpm dev:api`, `pnpm dev:web`, Chromium)    | OK — tenant `demo:seed` neuf, chef du site S1 sur un écran de 360 px : liste réduite à S1, site présélectionné, brouillon numéroté à la première saisie, soumission incomplète refusée à l'écran, soumission complète puis fiche en lecture seule (date dans le fuseau du site avec décalage), avertissement de perte de saisie, aucun défilement horizontal ni cible sous 44 px. Ce contrôle a révélé qu'ouvrir le formulaire créait un brouillon vide : corrigé et couvert par un test |

Preuves du 2026-12-04, lot P2-01 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                                                                                                                 |
| `pnpm test`                                                      | OK — shared 76, API 253, web 254                                                                                                                                                                                                   |
| `pnpm test:e2e`                                                  | OK — 371 (dont classification 18, sortie de phase 15)                                                                                                                                                                              |
| Application lancée (`pnpm dev:api`, `pnpm dev:web`, Chromium)    | OK — tenant `demo:seed` neuf ; le chef du site S1 voit les 10 valeurs du tenant et celle de S1, crée une valeur pour S1, se voit refuser une valeur du tenant ; le responsable QHSE désactive une valeur sur un écran de téléphone |

Preuves du 2026-12-04, lot P1-15 (commandes lancées à la racine) :

| Commande                                                                | Résultat                                                                                                                                             |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck`        | OK                                                                                                                                                   |
| `pnpm test`                                                             | OK — shared 60, API 253, web 244                                                                                                                     |
| `pnpm test:e2e`                                                         | OK — 351 (dont sortie de phase 13, revue d'isolation 5, documentation générée 2)                                                                     |
| Installation depuis zéro (clone neuf, README seul, Docker Compose)      | OK — migrations rejouées, API et web démarrés, tenant, compte, démonstration, connexion API et navigateur, dépôt de fichier, 351 tests d'intégration |
| Job CI rejoué en local (clone neuf, sans `.env`, variables du workflow) | OK — toutes les étapes ; les actions propres à GitHub (cache, setup-go) non exécutées                                                                |

Preuves du 2026-12-03, lot P1-11 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` | OK                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test`                                                      | OK — shared 60, API 249, web 244 (dont 57 nouveaux : composants, contraste, page de démonstration)                                                                                                                                                                                                                                         |
| `pnpm test:e2e`                                                  | OK — 331                                                                                                                                                                                                                                                                                                                                   |
| Taille du bundle (`NODE_ENV=production` des deux côtés)          | avant 680,6 Kio, initial 174,3 Kio gzip ; après 686,2 Kio, initial 178,2 Kio gzip                                                                                                                                                                                                                                                          |
| Build de production avec `NODE_ENV=development` dans le `.env`   | refusé avec un message explicite                                                                                                                                                                                                                                                                                                           |
| Navigateur à 360 px (Chromium)                                   | aucun défilement horizontal ni élément interactif sous 44 × 44 px sur `/design-system`, Documents (liste, création), Organisation (entreprises, sites), Utilisateurs, Fichiers ; boîte de confirmation : focus sur « Annuler », Tab reste dans la boîte, Échap ferme et rend le focus ; avertissement de perte de saisie affiché en modale |

Preuves du 2026-12-03, lot P1-14 (commandes lancées à la racine) :

| Commande                                                                | Résultat                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                     | OK                                                                                                                                                                                                                                                                          |
| `pnpm build`                                                            | OK                                                                                                                                                                                                                                                                          |
| `pnpm lint`                                                             | OK                                                                                                                                                                                                                                                                          |
| `pnpm typecheck`                                                        | OK                                                                                                                                                                                                                                                                          |
| `pnpm test`                                                             | OK — shared 60, API 249, web 187                                                                                                                                                                                                                                            |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO compilé depuis les sources) | OK — 331 (dont documents 30)                                                                                                                                                                                                                                                |
| Migrations rejouées sur une base vide                                   | OK — 11 migrations                                                                                                                                                                                                                                                          |
| Parcours réel dans un navigateur                                        | OK — création d'un document (numéro attribué), publication de v1 puis v2, v1 téléchargée identique octet pour octet, exécutable renommé refusé avec un message traduit, dates dans le fuseau du site avec décalage, liste en anglais, pas de défilement horizontal à 390 px |

Preuves du 2026-11-23, lot P1-13 (commandes lancées à la racine) :

| Commande                                                                | Résultat                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                     | OK                                                                                                                                                                                                                                  |
| `pnpm build`                                                            | OK                                                                                                                                                                                                                                  |
| `pnpm lint`                                                             | OK                                                                                                                                                                                                                                  |
| `pnpm typecheck`                                                        | OK                                                                                                                                                                                                                                  |
| `pnpm test`                                                             | OK — shared 52, API 243, web 177                                                                                                                                                                                                    |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO compilé depuis les sources) | OK — 301 (dont fichiers 22)                                                                                                                                                                                                         |
| Migrations rejouées sur une base vide                                   | OK — 10 migrations                                                                                                                                                                                                                  |
| Parcours réel dans un navigateur                                        | OK — dépôt de 3 Mo avec progression sur réseau ralenti, ligne ajoutée à la liste, téléchargement identique octet pour octet, exécutable renommé `facture.pdf` refusé avec un message traduit, pas de défilement horizontal à 390 px |

## Non vérifié

- **CI GitHub Actions** : le workflow n'a jamais tourné sur GitHub (il se déclenche sur `main` et sur les pull requests). Son job a été rejoué à l'identique en local le 2026-12-04, sauf les actions propres à GitHub (`actions/cache`, `setup-go`, compilation de MinIO dans le runner).
- Swagger UI n'a été vérifié que par son code HTTP 200, pas à l'écran (la description OpenAPI est vérifiée par un test).

## Écarts connus

- `docs/KPI.md` n'est pas encore écrit : il dépend de D-11 et sera produit dans le lot P2-13.
- P1-10 (i18n) et P1-11 (design system) sont partiellement couverts par le socle web ; leur reste à faire est décrit dans le backlog.

## Bloquant

- **D-09** (méthodes MFA) bloque P1-09.
- **D-13** (provisionnement des tenants) reste ouverte : P1-02 et P1-04 reposent sur son hypothèse provisoire (commande serveur, aucun compte transverse).
- **CI jamais exécutée sur GitHub** : le dépôt distant n'a pas de branche `main` (sa branche par défaut est `claude/admiring-dirac-s00prq`) et aucune pull request n'est ouverte. Le responsable accepte le rejeu local comme preuve (2026-12-04).
- Avant tout pilote réel : **D-01** (hébergement, lois sur les données) et **D-06** (durées de conservation).

## Prochain lot

**P2-03** (incidents : qualification, traitement et clôture), qui ajoute ses transitions à `src/incidents/incident.workflow.ts`. Les pistes B (`capa`, P2-06), C (`risks`, P2-08) et D (`inspections`, P2-10) peuvent désormais démarrer en parallèle (`docs/BACKLOG.md`, « Parallélisation de la Phase 2 »).
