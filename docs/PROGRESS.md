# État d'avancement — QHSE MANAGER

Mis à jour à chaque itération. Dernière mise à jour : 2026-12-03.

## Phase en cours

**Phase 1 — Fondations.** Lots P1-01 à P1-08 et P1-10 à P1-14 livrés. Restent P1-09 (bloqué par D-09) et la clôture P1-15.

## Lot en cours

Aucun : P1-11 est livré. Voir « Prochain lot ».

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
- Cadrage : `docs/BACKLOG.md` (Phases 1 et 2 détaillées), `docs/DECISIONS-OUVERTES.md` (D-01 à D-13), ADR 0001 à 0008, maquettes dans `docs/maquettes/`.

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

- **CI GitHub Actions** : le workflow est écrit mais n'a jamais tourné (il se déclenche sur `main` et sur les pull requests).
- **`docker compose`** : le fichier n'a pas été exécuté (pas de démon Docker dans l'environnement de travail) ; les tests ont utilisé un PostgreSQL 16 local et MinIO compilé depuis ses sources. L'image MinIO du Compose (`pgsty/minio`, fork communautaire) n'a pas été essayée.
- **Étapes MinIO de la CI** (compilation Go mise en cache, démarrage) : écrites, jamais exécutées.
- Swagger UI n'a été vérifié que par son code HTTP 200, pas à l'écran.

## Écarts connus

- `docs/KPI.md` n'est pas encore écrit : il dépend de D-11 et sera produit dans le lot P2-13.
- P1-10 (i18n) et P1-11 (design system) sont partiellement couverts par le socle web ; leur reste à faire est décrit dans le backlog.

## Bloquant

- **D-09** (méthodes MFA) bloque P1-09.
- **D-13** (provisionnement des tenants) reste ouverte : P1-02 et P1-04 reposent sur son hypothèse provisoire (commande serveur, aucun compte transverse).
- **CI jamais exécutée** : le dépôt distant n'a pas de branche `main` et aucune pull request n'est ouverte ; le critère « CI verte » de la clôture de phase (P1-15) en dépend.
- Avant tout pilote réel : **D-01** (hébergement, lois sur les données) et **D-06** (durées de conservation).

## Prochain lot

**P1-15** (clôture de la Phase 1). Elle exige une CI verte, donc une branche `main` ou une pull request sur le dépôt distant, et une installation rejouée depuis le README. P1-09 (MFA) reste bloqué par D-09 : à reporter avec mention explicite dans le rapport de phase si la décision n'est pas prise.
