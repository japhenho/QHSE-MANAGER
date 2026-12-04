# Rapport de fin de Phase 1 — Fondations

Date : 2026-12-04. Branche : `claude/amazing-franklin-l9ls6i`. Statut : **livrée, en attente
de validation humaine**. Aucun lot de la Phase 2 n'est ouvert.

## 1. Objectif de la phase

Poser un socle multi-tenant sûr sur lequel construire les modules QHSE :

- isolation des données ;
- authentification ;
- rôles et périmètres ;
- organisation ;
- comptes ;
- écritures sûres ;
- fichiers ;
- documents maîtrisés ;
- langues ;
- composants web.

Critère de sortie du prompt maître : _un utilisateur se connecte, n'accède qu'aux données
de son tenant et de son périmètre ; la CI est verte ; une installation depuis zéro
fonctionne en suivant le README._

## 2. Critères de sortie

| Critère                                                                  | Statut                     | Preuve                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un utilisateur n'accède qu'aux données de son tenant et de son périmètre | **Atteint**                | `apps/api/test/phase1-exit.e2e-spec.ts` : connexion réelle d'un chef du site S1. Il ne voit ni S2 ni l'entreprise au-dessus, ni rien du tenant B : réponse `404`, listes et totaux filtrés, écritures limitées à S1. Le même scénario est rejoué dans l'autre sens. Vérifié aussi à la main sur l'API et dans le navigateur, après une installation neuve. |
| Une installation depuis zéro fonctionne en suivant le README             | **Atteint**                | Clone neuf de la branche ; uniquement les commandes du README (Docker Compose compris) ; 351 tests d'intégration verts dans ce clone. Écarts corrigés dans le README (§ 5).                                                                                                                                                                                |
| La CI est verte                                                          | **Non atteint sur GitHub** | Le workflow ne se déclenche que sur `main` ou sur une pull request. Le dépôt distant n'a pas de `main`, et aucune pull request n'a été demandée. Le job a été **rejoué à l'identique en local** : clone neuf, aucun `.env`, seulement les variables du workflow, service `postgres:16-alpine`. Toutes les étapes passent (§ 4). Décision demandée au § 7.  |

## 3. Lots

| Lot   | Objet                                     | Statut                        |
| ----- | ----------------------------------------- | ----------------------------- |
| P1-01 | Rôles PostgreSQL et harnais d'intégration | Livré                         |
| P1-02 | Tenants, isolation applicative + RLS      | Livré                         |
| P1-03 | Journal d'audit en ajout seul             | Livré                         |
| P1-04 | Authentification                          | Livré                         |
| P1-05 | Rôles, permissions, refus par défaut      | Livré                         |
| P1-06 | Entreprises, sites, départements          | Livré                         |
| P1-07 | Périmètres d'accès                        | Livré                         |
| P1-08 | Gestion des comptes                       | Livré                         |
| P1-09 | MFA des comptes privilégiés               | **Reporté** : bloqué par D-09 |
| P1-10 | Langues FR/EN, fuseaux, montants          | Livré                         |
| P1-11 | Design system                             | Livré                         |
| P1-12 | Idempotence et contrôle de version        | Livré                         |
| P1-13 | Stockage de fichiers                      | Livré (sans antivirus)        |
| P1-14 | Documents, versions, numérotation métier  | Livré                         |
| P1-15 | Clôture (ce rapport)                      | Livré, sauf CI sur GitHub     |

### Livré par P1-15

- **Jeu de démonstration** (`pnpm demo:seed`) :
  - contenu : un tenant « DÉMO », deux entreprises, trois sites dans deux pays, quatre départements, quatre documents numérotés, et quatre comptes (administrateur, chef du site S1, responsable QHSE, auditeur) ;
  - chaque nom commence par « DÉMO » ; adresses en `example.test` ;
  - **refusé si `NODE_ENV=production`**, avant toute requête (test) ;
  - une seule transaction : rien n'est écrit en cas d'échec ; un tenant existant n'est jamais recréé.
- **Scénario de sortie de phase** (`phase1-exit.e2e-spec.ts`, 13 tests), joué sur deux tenants de démonstration. Il couvre aussi quatre routes de compte avec **la même adresse e-mail dans deux tenants**, un cas que la revue a trouvé non testé : connexion, changement de son mot de passe, mot de passe oublié, réinitialisation.
- **Revue d'isolation** (`docs/REVUE-ISOLATION.md`) : les **58 routes**, chacune avec sa règle d'accès et les titres exacts de ses tests d'isolation et de permission ; aucune n'en manque.
  - Répartition des routes : 9 publiques, 3 réservées à son propre compte, 17 « tout le tenant », 29 « périmètre ».
  - Un test échoue si :
    - une route manque ;
    - la règle annoncée diffère de celle déclarée dans le code ;
    - un test cité disparaît.
- **Documentation générée et vérifiée par des tests** :
  - `docs/api/openapi.json` (OpenAPI) ;
  - `docs/SCHEMA-BDD.md` (schéma lu dans le catalogue de la base migrée, avec diagramme des relations) ;
  - `docs/VARIABLES-ENVIRONNEMENT.md` (toutes les variables : API, scripts, Compose, tests, web).
- **README corrigé** après l'installation neuve ; guide de contribution complété (revue d'isolation, variables, documentation générée).

## 4. Commandes exécutées le 2026-12-04

| Commande                                                         | Résultat                                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                         |
| `pnpm test`                                                      | OK : shared 60, API 253, web 244                                                                                           |
| `pnpm test:e2e` (PostgreSQL 16, MinIO)                           | OK : 351 tests, 17 suites                                                                                                  |
| Installation depuis le README dans un clone neuf                 | OK, toutes les étapes dans l'ordre du README (détail ci-dessous)                                                           |
| Rejeu local du job CI (clone neuf, sans `.env`)                  | OK : `install --frozen-lockfile`, `format:check`, `build`, `lint`, `typecheck`, `test`, `db:init`, MinIO, `test:e2e` (351) |

Étapes de l'installation depuis le README :

- `pnpm install`, puis copie de `.env.example` vers `.env` ;
- `pnpm db:up` : Docker Compose, image `pgsty/minio` comprise, essayée pour la première fois ;
- `pnpm build` ;
- `pnpm db:migrate`, deux fois : la seconde n'applique rien ;
- `pnpm dev:api` et `pnpm dev:web` ;
- `tenant:create`, `user:create` et `demo:seed` (dont son refus en production) ;
- connexion par l'API et par le navigateur : le chef du site S1 ne voit que S1 ;
- dépôt d'un fichier dans le MinIO de Compose ;
- contrôles du README, et `pnpm test:e2e` : 351 tests.

Tests non exécutés : aucun test du dépôt n'est ignoré. Les étapes propres à GitHub
Actions (`actions/cache`, `setup-go`, compilation de MinIO par `go install` dans le
runner) n'ont pas tourné : le binaire MinIO local a été compilé auparavant depuis la même
version figée.

## 5. Écarts trouvés par l'installation depuis zéro (corrigés dans le README)

- Docker Compose absent des prérequis, alors que la procédure en dépend.
- Aucun port nécessaire indiqué : PostgreSQL et MinIO entrent en conflit avec une installation locale, et les variables de port n'étaient pas documentées.
- `MINIO_PORT` et `MINIO_CONSOLE_PORT` étaient lues par Compose mais documentées nulle part ; un test le vérifie désormais.
- Rien n'expliquait que le script de création des rôles ne tourne qu'à la création du volume.
- Pas de moyen de vérifier l'installation : la vérification par le jeu de démonstration est maintenant indiquée.
- Bandeau d'état périmé (« Phase 0, aucune authentification »), et une ligne sur `prisma:migrate` mal placée.

## 6. Écarts, risques et dette assumée

- **P1-09 (MFA) non livré**, en attente de D-09 :
  - les comptes administrateurs n'ont qu'un mot de passe, avec verrouillage progressif et limitation de débit ;
  - **à trancher avant tout pilote réel**.
- **CI jamais exécutée sur GitHub** (§ 2 et § 7).
- **Aucun antivirus** sur les fichiers déposés : un point d'extension existe, sans moteur (ADR 0008).
- **D-13 non tranchée** : les tenants se créent par commande serveur ; il n'existe ni compte ni écran « opérateur de plateforme ».
- **Avant un pilote** :
  - D-01 : hébergement et lois sur les données ;
  - D-06 : durées de conservation ; aucune purge n'existe ;
  - D-03 : fournisseur d'e-mail en production.
- Journal d'audit : partitionnement vérifié faisable mais reporté (P1-03).
- Swagger UI vérifié par son code HTTP seulement ; la description OpenAPI elle-même est désormais vérifiée par un test.
- Le jeu de démonstration ne crée aucune version de document : il n'écrit pas dans le stockage de fichiers.
- Régénérer la documentation générée demande la base et le stockage de test (`pnpm --filter @qhse/api docs:generate`).
- `docs/KPI.md` n'existe pas : il dépend de D-11 (lot P2-13).
- Dépôt distant : sa branche par défaut est `claude/admiring-dirac-s00prq`, une branche de travail, et il n'a pas de `main`.

## 7. Validation demandée

1. **Valider la Phase 1** et autoriser l'ouverture de la Phase 2.
2. **CI sur GitHub** — options :
   - (a) ouvrir une pull request de cette branche vers une branche `main` à créer : la CI tourne sur la PR. **Recommandé** ; c'est aussi ce qui donne à la Phase 2 une base de référence ;
   - (b) ajouter `workflow_dispatch` au workflow pour le lancer à la main sur la branche ;
   - (c) accepter le rejeu local comme preuve.

   Aucune de ces actions n'est faite sans votre accord.

3. **D-09** : choisir les méthodes MFA ou confirmer le report de P1-09 après la Phase 2. Le report est acceptable tant qu'aucun pilote réel n'est ouvert.
4. **Avant la Phase 2** : D-04 (client pilote et modules prioritaires) et D-10 (classification des incidents « DÉMO ») conditionnent P2-01. Sans réponse, P2-01 démarre sur la proposition « DÉMO » du backlog, étiquetée comme telle.

## 8. Réponses reçues (2026-12-04)

- **Validation de la Phase 1 : pas encore.** La Phase 2 reste fermée ; aucun lot P2 n'est commencé.
- **CI : le rejeu local suffit** comme preuve du critère « CI verte » (option c). Le workflow GitHub reste inchangé ; il s'exécutera à la première pull request ou au premier push sur `main`.
- **D-09 : sans réponse.** P1-09 reste bloqué.
- **Validation de la Phase 1 : accordée le 2026-12-04**, ouverture de la Phase 2 par P2-01. D-09 sans réponse : P1-09 reste reporté, à livrer avant tout pilote réel.
