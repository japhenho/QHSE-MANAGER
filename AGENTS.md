# AGENTS.md — QHSE MANAGER

Fichier mémoire lu au début de chaque session. Court par nature : le détail est dans les documents cités.

## Le projet

Plateforme QHSE intégrée (qualité, santé, sécurité, environnement) pour entreprises industrielles onshore/offshore d'Afrique centrale. Une seule base de code pour le SaaS multi-tenant et l'installation privée. Web + mobile, FR/EN, utilisable avec une connectivité faible.

## Sources de vérité

| Document                                     | Rôle                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------- |
| `docs/prompts/PROMPT_MAITRE_QHSE_MANAGER.md` | Spécification maîtresse : règles, boucle de travail, phases.          |
| `docs/PROGRESS.md`                           | État courant, lot en cours, prochain lot, points bloquants.           |
| `docs/BACKLOG.md`                            | Lots priorisés, dépendances, critères d'acceptation, parallélisation. |
| `docs/DECISIONS-OUVERTES.md`                 | Questions en attente d'une réponse humaine (D-01…).                   |
| `docs/adr/`                                  | Décisions techniques.                                                 |

Début de session : lire `docs/PROGRESS.md`, vérifier `git status`, reprendre le lot indiqué. Ne pas refaire l'audit.

## Ordre de priorité

Sécurité et isolation des données > exactitude métier et traçabilité > non-régression > maintenabilité > périmètre > vitesse.

## Règles non négociables (résumé)

- Toute donnée métier porte un `tenant_id` ; le tenant vient de la session authentifiée, jamais du client. Accès inter-tenant = 404.
- Chaque endpoint livré a un test d'isolation tenant et un test de permission. Refus par défaut.
- Workflows = machines à états côté serveur ; chaque transition est tracée (acteur, date serveur, avant, après, motif) dans un journal d'audit en ajout seul.
- Clés primaires UUID ; numéros métier attribués par le serveur ; archivage logique.
- Aucun texte d'interface en dur : fichiers i18n FR et EN. Code et commits en anglais, documentation en français.
- Aucun secret ni donnée réelle dans le code, les logs, les fixtures. Pas de faux chiffres en production.
- Pas de `any`. Validation serveur de toutes les entrées (schémas zod, partagés dans `packages/shared` quand le web en a besoin).
- Erreurs : enveloppe unique `ApiError` (`packages/shared/src/errors.ts`).
- Ne jamais affaiblir ou ignorer un test pour obtenir du vert. Ne jamais déclarer réussi un test non exécuté.
- Ne développer un module que lorsque sa phase est ouverte. Pas de tables ni d'écrans « pour plus tard ».
- Git : commits atomiques (Conventional Commits) sur la branche de développement ; pas de PR sans demande.

## Dépôt

```
apps/api        NestJS 12 (ESM natif) + Prisma 7 + PostgreSQL — routes sous /api/v1
apps/web        React 19 + Vite 8 + Tailwind 4 + TanStack Query + i18next
packages/shared Types, schémas zod et constantes partagés (construit en CJS + ESM)
docs/           Documentation projet, ADR, prompt maître
```

`apps/mobile` n'existe pas avant la Phase 5.

## Pièges connus

- **TypeScript est figé en 6.x.** TS 7 n'expose pas l'API de compilation dont dépendent typescript-eslint, ts-jest et tsup. Ne pas mettre à jour.
- **L'API est en ESM natif** : imports relatifs avec extension `.js`, `import.meta.dirname` au lieu de `__dirname`, Jest lancé avec `--experimental-vm-modules`, `jest` importé depuis `@jest/globals`.
- **Prisma 7** : configuration dans `apps/api/prisma.config.ts`, client généré dans `apps/api/src/generated/prisma` (ignoré par Git), adaptateur `@prisma/adapter-pg`. Le `.env` n'est pas chargé automatiquement par Prisma.
- **Deux rôles PostgreSQL** : l'API se connecte avec le rôle d'exécution (`DATABASE_URL`, sans DDL, soumis à la RLS) ; les migrations avec le rôle propriétaire (`MIGRATION_DATABASE_URL`). Dans les tests : `test/support/db.ts` (`createAppClient`, `createOwnerClient`, `resetDatabase`).
- **Accès aux données tenant** : uniquement `TenantDatabase.run(fn)` (module `src/tenancy`), appelé dans un contexte établi par `runInTenantContext({ tenantId, userId })`. Ne jamais injecter `PrismaService` ni importer le client généré ou `pg` dans un module métier : `src/architecture.spec.ts` échoue. Tout nouveau modèle Prisma doit être déclaré dans `TENANT_SCOPE` (`tenant-scope.ts`) et toute table avec `tenant_id` doit recevoir, dans sa migration, `ENABLE` + `FORCE ROW LEVEL SECURITY` et la politique `tenant_isolation` (le test de catalogue échoue sinon). Regrouper les requêtes d'un traitement dans une seule unité de travail (≈ 1,5 ms fixes chacune).
- **Authentification** : toute route exige un jeton d'accès ; une route publique se déclare avec `@Public()` **et** s'ajoute à la liste exacte du test `CC-2` de `test/auth.e2e-spec.ts`. Dans un contrôleur, l'identité vient de `request.auth` et le contexte tenant est déjà établi : ne jamais lire un tenant dans le corps, la requête ou un en-tête. Tests : `test/support/auth.ts` (`seedAccount`, `openSession`, `FakeClock`). Côté web : `lib/auth` (`useAuth`, `signIn`, `signOut`) ; le jeton d'accès reste en mémoire, jamais dans le stockage du navigateur.
- **Permissions** : catalogue dans `packages/shared/src/permissions.ts` ; chaque route déclare `@RequirePermission(PERMISSIONS.X)` (sinon `403` pour tous) ; l'appelant s'obtient par `@CurrentActor()`. Les gestes pour ajouter un endpoint, une permission, une table ou un écran, et le harnais de tests CC-1/CC-2, sont dans `docs/CONTRIBUTING.md`. Matrice à jour : `docs/ROLES-PERMISSIONS.md`.
- **Périmètres** (ADR 0007) : un rôle s'attribue sur tout le tenant, une entreprise, un site ou un département. `@RequirePermission(P)` exige P sur tout le tenant ; une route d'une ressource située dans l'organisation déclare `{ scoped: true }` et **doit** filtrer avec `actor.scopeOf(P)` (`src/rbac/access-scope.ts`). Hors périmètre = `404`, comme hors tenant. `actor.permissions` ne contient que les permissions détenues sur tout le tenant.
- **Organisation** : `companies` → `sites` → `departments` (module `src/organization`). Un site porte `countryCode`, `timeZone` (IANA) et `currencyCode`, validés par `packages/shared/src/reference-data.ts`. Jamais de suppression physique : `POST …/archive` et `…/restore`. Côté web, un formulaire protège la saisie avec `useUnsavedChangesWarning`.
- **Langues et formats** : texte d'erreur affiché = traduction du **code** stable (`describeError`), jamais `apiError.message`. Dates avec `formatDateTime` (`packages/shared/src/format.ts`) dans le fuseau du site, décalage toujours affiché ; montants avec `formatAmount`. La langue choisie est enregistrée sur le profil (`PATCH /auth/me`, `chooseLocale` côté web). Détails : `docs/CONTRIBUTING.md`.
- **Écritures sûres** (ADR 0004) : en-tête `Idempotency-Key` traité par un intercepteur global ; toute la requête est alors une seule transaction (un `TenantDatabase.run` imbriqué **rejoint** la transaction en cours : rien n'y est validé séparément). Une création accepte un `id` client ; une modification exige la `version`. Le web envoie toujours la clé (`IdempotencyKeys`) et un `id` client (`newClientId`).
- **Audit** : toute transition d'état ou action sensible appelle `AuditService.record(tx, { action, resource, transition, metadata })` **dans la même unité de travail** que la modification. `audit_events` est en ajout seul : jamais d'`update`/`delete`. Clés d'action en `domaine.evenement` ; jamais de secret ni de donnée médicale dans `metadata`.
- **Comptes et e-mails** (module `src/users`, P1-08) : envoi par le port `MAIL_TRANSPORT` (`none` par défaut, `smtp` en option) ; en test, `createTestApp({ mail: new CaptureMailTransport() })`. Une route qui renvoie un lien à usage unique déclare `@SkipIdempotency()` pour qu'il ne soit jamais stocké. Les liens sont des jetons hachés dans `account_tokens` ; un lien inutilisable répond toujours `invalid_link`.
- **Fichiers** (module `src/files`, ADR 0008) : contenu dans le stockage S3 via le port `OBJECT_STORAGE`, jamais servi par le stockage ; téléchargement par `POST /files/:id/download-link` puis lien signé public. Le type vient du contenu (`detectMediaType`), jamais du nom. Les tests d'intégration exigent MinIO (`TEST_STORAGE_S3_*`, voir README) ; échantillons de fichiers dans `test/support/sample-files.ts`. Un chemin portant un secret se masque dans les journaux avec `loggableUrl`.
- **Numéros métier et documents** (module `src/numbering`, `src/documents`, P1-14) : numéro tiré par `NumberingService.next` dans la transaction de création, jamais calculé ailleurs. Un fichier porté par un enregistrement passe par la route de son module et les briques de `FilesService` (`inspect`, `putContent`, `recordStored`, `signLink`) ; il n'est jamais accessible par `/files`. Une version de document est immuable (déclencheur) ; une seule est courante (index unique partiel).
- **Classification des incidents** (module `src/incident-classification`, P2-01) : types et gravités sont des données du tenant, jamais des constantes du code. Pour proposer les valeurs d'un site, lire `GET /incident-classification/resolved?siteId=…` (ou la fonction partagée `resolveClassification`) : la valeur du site l'emporte sur celle du tenant, état compris. Une valeur ne se supprime jamais ; son type, son code et son niveau sont immuables (déclencheur).
- **Workflows** (module `src/workflow`, P2-02) : un workflow se déclare comme une table de transitions `StateMachine` (état de départ, action, état d'arrivée, permission, condition, motif obligatoire) ; le service appelle `authorize`, puis écrit le changement et `AuditService.record(tx, machine.auditEntry(...))` dans la même unité de travail. Le statut ne change que par `POST /<ressource>/:id/transitions` ; jamais par un `PATCH`. Exemple : `src/incidents/incident.workflow.ts`. Un brouillon d'incident n'est visible que de son déclarant ; pour déclarer, le web lit `GET /incidents/reporting-sites` et `…/:siteId/classification`. Une date d'événement se saisit en heure locale du site (`zonedLocalToUtc`, `utcToZonedLocal` dans `packages/shared`). Une condition métier refusée porte son propre code (`refusal` de la règle, ex. `separation_of_duties`) ; la liste partagée des actions à motif (`INCIDENT_ACTIONS_REQUIRING_REASON`) est comparée à la table par un test. Un historique se lit dans le journal d'audit, jamais dans un champ (P2-03). Une pièce jointe d'enregistrement (P2-04) suit le modèle `src/incidents/incident-attachments.service.ts` : `files.inspect`, contrôles, `putContent` hors transaction, puis `recordStored` + ligne + audit dans une unité de travail, reprise par `id` client ; exclue de `/files` (`STANDALONE` de `files.service.ts`). Côté web : `FileChooser`, `ProgressBar`, `lib/images/prepare-image.ts`, doublure `test/fake-xhr.ts`. Une règle de transition peut n'avoir aucune permission si une condition la réserve (ex. `submit` d'une enquête : le responsable seul).
- **Enquêtes** (module `src/investigations`, P2-05) : l'équipe (responsable, membres) voit l'enquête hors de son périmètre jusqu'à l'approbation ; les routes concernées sont donc `@AuthenticatedOnly()` et filtrent dans le service (`investigationsVisibleTo`). Une telle route s'ajoute à la liste `AUTHENTICATED_ONLY` de `test/rbac.e2e-spec.ts` et s'inscrit en accès `SESSION` dans `endpoint-review.ts`. La clôture d'un incident en enquête exige une enquête approuvée (service et déclencheur).
- **CAPA** (module `src/capa`, P2-06) : une source est un couple (type, identifiant) sans clé étrangère, validé par le service public du module source (`IncidentsService.actionSource`) ; le module `capa` ne lit jamais les tables d'un autre domaine (`architecture.spec.ts`). Une échéance est une date du calendrier du site (colonne `date`, minuit UTC) ; le retard se calcule avec `todayIn` / `isOverdue` (`packages/shared`), jamais avec la date du serveur. Le motif d'une réaffectation est porté par une transition au même statut (`from = to`) ; le web masque ces flèches. React Router n'admet qu'un bloqueur par page : une page à plusieurs formulaires remonte l'avertissement de perte de saisie au niveau de la page.
- **Préconditions métier** (P2-07) : une condition de la machine à états qui échoue répond `403` avec son `refusal` ; une exigence qui dépend des données (preuve, vérification d'une action critique, réglable par site) se contrôle dans le service (`409`, ex. `evidence_required`), est refaite par le déclencheur, et retire l'action de `availableActions`. Hors `OPEN`/`IN_PROGRESS` une CAPA est en lecture seule (`not_editable`). Les fichiers d'un enregistrement s'affichent côté web avec `components/RecordAttachments.tsx` (pièces jointes d'incident, preuves CAPA) ; après une transition, recharger aussi les listes dont les droits suivent le statut.
- **Matrices de risques** (module `src/risks`, P2-08) : le contenu d'une version est un JSON validé par `riskMatrixDefinitionSchema` (`packages/shared/src/risk-matrix.ts`) ; ses manques se calculent avec `riskMatrixGaps`, le niveau d'une case avec `riskLevelOf`, la version applicable à un site avec `resolveRiskMatrix` (site, sinon tenant). Une version publiée ou retirée est immuable et rien ne se supprime (déclencheurs) : une évaluation (P2-09) référence l'identifiant de version qu'elle a utilisé. Couleurs de niveau : jetons `--color-risk-*` (`index.css`), jamais seules — le libellé est toujours affiché.
- **Registre des risques** (module `src/risks`, P2-09) : le client n'envoie que des rangs (probabilité, gravité) ; le niveau se calcule côté serveur avec `assessRisk` et les manques avec `riskAssessmentBlockers` (`packages/shared/src/risk.ts`), refaits par le déclencheur. Un brouillon d'évaluation suit la matrice en vigueur ; la validation fige `matrix_version_id`. Les mesures de maîtrise sont un JSON de l'évaluation, jamais une table. Une source CAPA d'un autre domaine passe par le service public de ce domaine (`actionSource`) et le composant web `features/capa/SourceActions.tsx`.
- **Modèles de checklists** (module `src/checklists`, P2-10) : le contenu d'une version est un JSON validé par `checklistDefinitionSchema` (sections et points ordonnés, réordonner = renvoyer le contenu) ; ses manques avec `checklistGaps`. Un point garde son `id` d'une version à l'autre : une inspection (P2-11) référence la version et l'`id` du point, jamais un libellé. Publié ou retiré = immuable, rien ne se supprime, modèle archivé figé (déclencheurs). Plusieurs modèles par périmètre ; un modèle du tenant ne se gère qu'avec le droit sur tout le tenant. Côté web, `Card` n'affiche `aside` qu'avec un `title`.
- **Prisma refuse `migrate reset` lancé par un agent** : pour repartir de zéro en local, supprimer et recréer la base de développement avec `pnpm db:init`, puis `pnpm db:migrate`.
- **Schéma Prisma réparti** : un fichier par domaine dans `apps/api/prisma/schema/`. Les migrations restent une séquence unique : jamais deux lots parallèles qui en créent sans intégration une par une.
- `packages/shared` doit être construit avant lint/typecheck/tests des applications (les scripts racine le font).
- **Revue d'isolation et documentation générée** (P1-15) : toute nouvelle route s'inscrit dans `apps/api/test/support/endpoint-review.ts` (règle d'accès, titres exacts de ses tests CC-1/CC-2), sinon `endpoint-review.e2e-spec.ts` échoue. `docs/REVUE-ISOLATION.md`, `docs/api/openapi.json` et `docs/SCHEMA-BDD.md` sont générés : après une route ou une migration, `pnpm --filter @qhse/api docs:generate` (base et stockage de test requis). Une variable d'environnement nouvelle va dans `env.schema.ts`, `.env.example` **et** `docs/VARIABLES-ENVIRONNEMENT.md` (`env-docs.spec.ts`).
- **Données de démonstration** : `pnpm demo:seed` (mot de passe sur l'entrée standard), refusé si `NODE_ENV=production`. Tout nom commence par « DÉMO » ; jamais de donnée réelle.
- **Composants web communs** (`apps/web/src/components/ui`, P1-11) : champs, `DataTable`, `SearchBar`, `DataStates`, `Notice`, `ConfirmDialog` ; catalogue sur `/design-system` (développement seulement). Ne pas recopier de classes d'un écran à l'autre.
- **Ne pas remettre `NODE_ENV` dans le `.env` racine** : Vite le lit aussi et produirait un bundle de développement ; le build de production échoue dans ce cas (`vite.config.ts`). Pour du code réservé au développement, tester `import.meta.env.MODE`, pas `DEV`.
- Tailwind 4 se configure en CSS (`apps/web/src/styles/index.css`), pas dans un `tailwind.config.js`.
- Versions de bibliothèques très récentes : vérifier la documentation actuelle avant d'utiliser une API de mémoire.

## Commandes (racine)

| Commande                                                                        | Effet                                                                                                                                  |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                  | Installe les dépendances.                                                                                                              |
| `pnpm build`                                                                    | Construit shared, API et web.                                                                                                          |
| `pnpm lint` / `pnpm typecheck` / `pnpm test`                                    | Contrôles sur tout le dépôt (tests unitaires, sans base de données).                                                                   |
| `pnpm test:e2e`                                                                 | Tests d'intégration de l'API ; nécessite `TEST_DATABASE_URL` et `TEST_MIGRATION_DATABASE_URL` (base `*_test`).                         |
| `pnpm db:init`                                                                  | Crée les rôles propriétaire/exécution et les bases (variables PG* d'un superutilisateur).                                              |
| `pnpm tenant:create --slug <code> --name <nom>`                                 | Crée un tenant (rôle propriétaire ; après `pnpm build`). Aucun endpoint HTTP ne le permet.                                             |
| `printf '%s' "$MDP" \| pnpm user:create --organization <code> --email <e-mail>` | Crée un compte pouvant se connecter (mot de passe lu sur l'entrée standard). Ajouter `--administrator` pour le premier administrateur. |
| `printf '%s' "$MDP" \| pnpm demo:seed`                                          | Crée le tenant de démonstration « DÉMO » (`--slug`, défaut `demo`) ; refusé en production.                                             |
| `pnpm --filter @qhse/api docs:generate`                                         | Régénère la revue d'isolation, l'OpenAPI et le schéma de base (base et stockage de test requis).                                       |
| `pnpm db:migrate`                                                               | Applique les migrations avec le rôle propriétaire (`MIGRATION_DATABASE_URL`).                                                          |
| `pnpm format` / `pnpm format:check`                                             | Prettier.                                                                                                                              |
| `pnpm db:up` / `pnpm db:down`                                                   | PostgreSQL de développement (Docker Compose).                                                                                          |
| `pnpm dev:api` / `pnpm dev:web`                                                 | Serveurs de développement (API : 3000, web : 5173).                                                                                    |
| `pnpm --filter @qhse/api prisma:migrate`                                        | Crée/applique les migrations en développement.                                                                                         |
| `pnpm --filter @qhse/api prisma:deploy`                                         | Applique les migrations (CI, production).                                                                                              |
