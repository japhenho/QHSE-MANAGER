# QHSE MANAGER

Plateforme QHSE intégrée pour les entreprises industrielles onshore et offshore.

> **État : Phase 1 (socle multi-tenant) livrée, en attente de validation.** Authentification, rôles et périmètres, organisation, utilisateurs, fichiers et documents maîtrisés. Aucun module QHSE métier (incidents, actions…) avant la Phase 2. Ce dépôt n'est ni prêt pour la production, ni audité en sécurité. Voir `docs/PROGRESS.md`.

## Prérequis

- Node.js 22 (voir `.nvmrc`) et pnpm 10
- Docker avec Docker Compose v2, démarré — ou, sans Docker, PostgreSQL 16 et un stockage compatible S3 (MinIO) installés localement (voir plus bas)
- Ports libres : 5432 (PostgreSQL), 9000 et 9001 (MinIO), 3000 (API), 5173 (web). Pour d'autres ports de PostgreSQL ou MinIO : `POSTGRES_PORT`, `MINIO_PORT`, `MINIO_CONSOLE_PORT` dans `.env`, et adapter les adresses qui les utilisent. Sous Windows, un PostgreSQL déjà installé occupe souvent le port 5432 : `pnpm db:migrate` échoue alors avec `P1000` (authentification refusée), car il parle à ce serveur-là. Passer `POSTGRES_PORT` et les adresses `localhost:5432` de `.env` à `5433`, puis relancer `pnpm db:up`.

## Démarrage

```bash
pnpm install                # l'avertissement « Ignored build scripts: @scarf/scarf » est attendu
cp .env.example .env        # valeurs prêtes pour le développement local ; ne jamais commiter .env
pnpm db:up                  # PostgreSQL et MinIO ; crée les deux rôles et les bases qhse_dev et qhse_test
pnpm build
pnpm db:migrate             # applique les migrations avec le rôle propriétaire
pnpm dev:api                # http://localhost:3000/api/v1/health/ready — docs : /api/docs
pnpm dev:web                # http://localhost:5173
```

Un seul fichier `.env` à la racine sert à l'API et au web (variables `VITE_*`). Les valeurs de `.env.example` sont des valeurs de développement : **toutes celles marquées secret** dans `docs/VARIABLES-ENVIRONNEMENT.md` doivent être changées sur tout autre environnement.

Le script de création des rôles ne s'exécute qu'à la **création** du volume PostgreSQL. Après une modification des mots de passe dans `.env`, repartir d'un volume neuf (`docker compose down -v`, qui efface les données) ou rejouer `pnpm db:init` (voir ci-dessous).

Pour vérifier l'installation, se connecter sur http://localhost:5173 avec un compte du jeu de démonstration (voir « Données de démonstration »).

### Base de données : deux rôles

| Rôle                        | Variable                 | Usage                                                                                |
| --------------------------- | ------------------------ | ------------------------------------------------------------------------------------ |
| Propriétaire (`qhse_owner`) | `MIGRATION_DATABASE_URL` | Possède le schéma, exécute les migrations. Jamais utilisé par l'API.                 |
| Exécution (`qhse_app`)      | `DATABASE_URL`           | Utilisé par l'API. Ni superutilisateur, ni propriétaire, sans `BYPASSRLS`, sans DDL. |

Cette séparation est ce qui permet au cloisonnement par ligne (RLS) de s'appliquer réellement à l'API (ADR 0002).

Sans Docker, ou sur un serveur PostgreSQL existant, créer les rôles et les bases avec un superutilisateur :

```bash
PGHOST=localhost PGPORT=5432 PGUSER=postgres PGPASSWORD=... DB_OWNER_PASSWORD=... DB_APP_PASSWORD=... pnpm db:init
```

Le script est rejouable.

### Créer un tenant

```bash
pnpm build
pnpm tenant:create --slug acme-congo --name "ACME Congo"
```

Les commandes s'exécutent sur le serveur avec le rôle propriétaire (`MIGRATION_DATABASE_URL`). Aucun endpoint de l'API ne permet de créer ou de lister des tenants.

Créer ensuite le premier compte de ce tenant. Le mot de passe (12 caractères au minimum) est lu sur l'entrée standard, jamais en argument :

```bash
printf '%s' "$MOT_DE_PASSE" | pnpm user:create --organization acme-congo --email admin@acme.example --administrator
```

`--administrator` donne tous les droits, dont celui de créer les rôles de chaque poste et de les attribuer. Sans cette option, le compte n'a aucun rôle tant qu'un administrateur ne lui en attribue pas.

L'utilisateur se connecte sur le web avec le code d'organisation (`acme-congo`), son adresse e-mail et son mot de passe.

Les autres comptes sont créés depuis l'écran **Utilisateurs** par un détenteur de `user:manage` : il saisit l'adresse e-mail et la langue de la personne. Sans fournisseur d'e-mail configuré (`MAIL_TRANSPORT=none`, défaut), l'écran affiche un lien d'activation à usage unique, valable 72 heures, que l'administrateur transmet par un moyen sûr ; avec `MAIL_TRANSPORT=smtp`, `SMTP_URL` et `MAIL_FROM`, le lien part par e-mail. `WEB_APP_URL` doit indiquer l'adresse publique du web. Le même écran désactive, réactive un compte ou émet un lien de réinitialisation de mot de passe.

### Fichiers

Les fichiers sont conservés dans un stockage objet compatible S3 (`STORAGE_DRIVER=s3`, MinIO en développement avec `pnpm db:up`) dont le bucket reste privé : seule l'API y accède, et un fichier ne se télécharge que par un lien signé valable cinq minutes. Le serveur reconnaît le type de chaque fichier à son contenu et refuse les types non listés (`FILE_ALLOWED_TYPES`) et les fichiers trop gros (`FILE_MAX_BYTES`). Renseigner `API_PUBLIC_URL` avec l'adresse publique de l'API.

**Aucun antivirus n'analyse les fichiers déposés.** Un point d'extension existe mais aucun moteur n'est fourni : un contenu malveillant d'un type accepté (un PDF piégé, par exemple) n'est pas détecté. Détails : `docs/adr/0008-stockage-fichiers.md`.

### Authentification en production

- Définir `AUTH_JWT_SECRET` (secret d'au moins 32 caractères, propre à l'environnement).
- Servir le web et l'API sur le même site, en HTTPS, derrière le reverse proxy ; renseigner `API_CORS_ORIGINS` et `API_TRUST_PROXY`.
- Le jeton de rafraîchissement est un cookie `HttpOnly`, `SameSite=Strict`, `Secure` en production. Détails : `docs/adr/0003-authentification-et-sessions.md`.

Toutes les variables d'environnement, leur défaut et celles qui sont des secrets : `docs/VARIABLES-ENVIRONNEMENT.md`.

### Données de démonstration

Pour présenter l'application sans données réelles, créer un tenant de démonstration (après `pnpm build`). Le mot de passe commun des comptes (12 caractères au minimum) est lu sur l'entrée standard :

```bash
printf '%s' "$MOT_DE_PASSE" | pnpm demo:seed
```

La commande crée le tenant `demo` (option `--slug` pour un autre code) : deux entreprises, trois sites dans deux pays, des départements, quatre documents, une classification des incidents provisoire (types d'événement et niveaux de gravité, dont un type propre au site S1), deux incidents soumis (`INC-0001` sur S1, `INC-0002` sur S2), et quatre comptes `admin`, `chef.s1` (limité au site S1), `qhse` et `auditeur` sur le domaine `demo.example.test`. Chaque nom commence par « DÉMO ». Elle **refuse de s'exécuter si `NODE_ENV=production`**, n'écrit rien si une étape échoue, et ne recrée pas un tenant existant.

## Contrôles

```bash
pnpm lint
pnpm typecheck
pnpm test          # tests unitaires, sans base de données
pnpm format:check
```

`pnpm --filter @qhse/api prisma:migrate` crée une nouvelle migration en développement.

### Tests d'intégration

```bash
pnpm test:e2e
```

Ils lisent `TEST_DATABASE_URL` (rôle d'exécution) et `TEST_MIGRATION_DATABASE_URL` (rôle propriétaire), appliquent les migrations, puis lancent l'API réelle contre PostgreSQL et un stockage MinIO. La base visée doit avoir un nom finissant par `_test` : elle est vidée par les tests. Le stockage se décrit par `TEST_STORAGE_S3_ENDPOINT`, `TEST_STORAGE_S3_ACCESS_KEY_ID`, `TEST_STORAGE_S3_SECRET_ACCESS_KEY` et `TEST_STORAGE_S3_BUCKET` (nom finissant par `-test`, `qhse-files-test` par défaut, créé s'il manque). Si la base ou le stockage est injoignable, la commande échoue ; aucun test n'est ignoré.

MinIO ne publie plus de binaires officiels. Sans Docker, on peut le compiler depuis ses sources officielles (Go 1.24), comme la CI :

```bash
GOBIN="$HOME/minio-bin" go install github.com/minio/minio@v0.0.0-20260212201848-7aac2a2c5b7c
```

```bash
MINIO_ROOT_USER=qhse-dev-only MINIO_ROOT_PASSWORD=change-me-minio-dev-only "$HOME/minio-bin/minio" server ./minio-data --address 127.0.0.1:9000
```

## Application Android

`apps/mobile` est une application Expo (SDK 58, React Native 0.88). Le projet natif n'est pas versionné : `expo prebuild` le génère sur la machine qui construit (ADR 0011).

Prérequis de construction : JDK 21 pour Gradle, JDK 17 pour les modules React Native (toolchain), SDK Android (`ANDROID_HOME`, licences acceptées ; plateforme, build-tools, NDK et CMake sont téléchargés par Gradle).

```bash
pnpm --filter @qhse/mobile test       # tests de composants et de stockage, sous Node
pnpm --filter @qhse/mobile prebuild   # génère apps/mobile/android
```

```bash
cd apps/mobile/android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

L'APK obtenu (`app/build/outputs/apk/release/app-release.apk`) est signé avec la clé de débogage du modèle Expo : il sert aux essais, pas à la diffusion. L'application exige une adresse `https://` ; une construction de développement accepte `http://` (serveur local). Sans SQLCipher dans le binaire, elle refuse de démarrer.

## Structure

| Dossier           | Contenu                                                     |
| ----------------- | ----------------------------------------------------------- |
| `apps/api`        | API NestJS + Prisma + PostgreSQL                            |
| `apps/web`        | Application web React + Vite + Tailwind                     |
| `apps/mobile`     | Application Android Expo (terrain, hors ligne)              |
| `packages/shared` | Types, schémas et constantes partagés                       |
| `packages/sync`   | Moteur de file d'attente hors ligne (sans React Native)     |
| `docs`            | Avancement, backlog, décisions ouvertes, ADR, prompt maître |

## Documentation

- `AGENTS.md` — règles condensées et commandes
- `docs/PROGRESS.md` — état d'avancement
- `docs/BACKLOG.md` — lots et critères d'acceptation
- `docs/DECISIONS-OUVERTES.md` — décisions en attente
- `docs/ROLES-PERMISSIONS.md` — permissions, rôles de référence, règles
- `docs/CONTRIBUTING.md` — ajouter un endpoint, une table, un écran ; harnais de tests
- `docs/VARIABLES-ENVIRONNEMENT.md` — toutes les variables d'environnement
- `docs/SCHEMA-BDD.md` — schéma de la base (généré depuis les migrations)
- `docs/api/openapi.json` — description OpenAPI de l'API (générée ; servie aussi sur `/api/docs` hors production)
- `docs/REVUE-ISOLATION.md` — chaque endpoint et ses tests d'isolation et de permission
- `docs/rapports/` — rapports de fin de phase
- `docs/adr/` — décisions d'architecture
