# Variables d'environnement

Toutes les variables lues par l'API, l'application web, les scripts et les tests. Les
valeurs d'exemple sont dans `.env.example` (**aucun secret réel**) ; le fichier `.env`
n'est jamais commité. Le test `apps/api/src/config/env-docs.spec.ts` échoue si une
variable de `env.schema.ts` ou de `.env.example` manque sur cette page.

L'API valide sa configuration au démarrage (`apps/api/src/config/env.schema.ts`) et
refuse de démarrer si une valeur est invalide ; le message nomme la variable et la règle,
jamais la valeur reçue (elle peut être un secret). Une variable vide (`FOO=`) vaut une
variable absente.

**Secret** : ne doit figurer ni dans le dépôt, ni dans les journaux, et doit être propre à
chaque environnement.

## API — exécution

| Variable                        | Défaut                              | Secret | Rôle                                                                                                                                         |
| ------------------------------- | ----------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                      | `development`                       |        | `development`, `test` ou `production`. **Ne pas le mettre dans le `.env` racine** (Vite le lit aussi) ; le définir dans le service de l'API. |
| `API_PORT`                      | `3000`                              |        | Port HTTP de l'API.                                                                                                                          |
| `API_CORS_ORIGINS`              | (vide : aucune)                     |        | Origines web autorisées, exactes, séparées par des virgules ; jamais de joker.                                                               |
| `API_DOCS_ENABLED`              | `true` sauf en production           |        | Sert l'OpenAPI sur `/api/docs` et `/api/docs-json`.                                                                                          |
| `API_TRUST_PROXY`               | `0`                                 |        | Nombre de reverse proxies devant l'API (adresse IP réelle du client : limitation de débit, audit).                                           |
| `API_PUBLIC_URL`                | `http://localhost:3000`             |        | Adresse publique de l'API ; sert à construire les liens de téléchargement.                                                                   |
| `LOG_LEVEL`                     | `info` (`silent` en test)           |        | `fatal`, `error`, `warn`, `info`, `debug`, `trace` ou `silent`.                                                                              |
| `DATABASE_URL`                  | — (obligatoire)                     | oui    | Connexion PostgreSQL du **rôle d'exécution** (soumis à la RLS, sans DDL).                                                                    |
| `DATABASE_POOL_MAX`             | `10`                                |        | Connexions maximales du pool ; chaque transaction de tenant en tient une.                                                                    |
| `AUTH_JWT_SECRET`               | — (obligatoire, ≥ 32 car.)          | oui    | Clé de signature des jetons d'accès. Générer : `openssl rand -base64 48`.                                                                    |
| `AUTH_JWT_SECRET_PREVIOUS`      | —                                   | oui    | Clé précédente, acceptée en vérification pendant une rotation.                                                                               |
| `AUTH_ACCESS_TOKEN_TTL_SECONDS` | `900`                               |        | Durée du jeton d'accès (60 à 3600 s).                                                                                                        |
| `AUTH_SESSION_MAX_DAYS`         | `30`                                |        | Durée maximale d'une session, quelle que soit l'activité.                                                                                    |
| `AUTH_REFRESH_IDLE_DAYS`        | `7`                                 |        | Fin de session après N jours sans rafraîchissement.                                                                                          |
| `AUTH_DEVICE_SESSION_MAX_DAYS`  | `45`                                |        | Durée maximale d'une session d'appareil de terrain (ADR 0011), quelle que soit l'activité.                                                   |
| `AUTH_DEVICE_REFRESH_IDLE_DAYS` | `35`                                |        | Fin d'une session d'appareil après N jours sans rafraîchissement.                                                                            |
| `AUTH_REFRESH_GRACE_SECONDS`    | `10`                                |        | Tolérance au rejeu du jeton de rafraîchissement précédent (0 : désactivée).                                                                  |
| `AUTH_COOKIE_SECURE`            | `true` en production                |        | Attribut `Secure` du cookie de rafraîchissement (exige HTTPS).                                                                               |
| `IDEMPOTENCY_KEY_TTL_DAYS`      | `45`                                |        | Conservation des clés d'idempotence ; couvre la plus longue session d'appareil, donc la plus longue période hors ligne (ADR 0012).           |
| `WEB_APP_URL`                   | `http://localhost:5173`             |        | Adresse de l'application web, pour les liens d'invitation et de réinitialisation.                                                            |
| `MAIL_TRANSPORT`                | `none`                              |        | `none` (le lien est remis à l'administrateur) ou `smtp`.                                                                                     |
| `SMTP_URL`                      | — (obligatoire si `smtp`)           | oui    | Relais SMTP, `smtp://` ou `smtps://`, identifiants compris.                                                                                  |
| `MAIL_FROM`                     | `QHSE Manager <no-reply@localhost>` |        | Expéditeur des e-mails.                                                                                                                      |
| `STORAGE_DRIVER`                | `none`                              |        | `none` (les routes de fichiers répondent 503) ou `s3` (MinIO ou compatible).                                                                 |
| `STORAGE_S3_ENDPOINT`           | — (obligatoire si `s3`)             |        | Adresse du stockage S3.                                                                                                                      |
| `STORAGE_S3_REGION`             | `us-east-1`                         |        | Région S3.                                                                                                                                   |
| `STORAGE_S3_BUCKET`             | — (obligatoire si `s3`)             |        | Bucket **privé** ; seule l'API y accède.                                                                                                     |
| `STORAGE_S3_ACCESS_KEY_ID`      | — (obligatoire si `s3`)             |        | Identifiant d'accès S3.                                                                                                                      |
| `STORAGE_S3_SECRET_ACCESS_KEY`  | — (obligatoire si `s3`)             | oui    | Clé secrète S3.                                                                                                                              |
| `FILE_MAX_BYTES`                | `26214400` (25 Mio)                 |        | Taille maximale d'un dépôt (plafond 100 Mio).                                                                                                |
| `FILE_ALLOWED_TYPES`            | tous les types reconnus             |        | Types de contenu acceptés, séparés par des virgules.                                                                                         |
| `FILE_DOWNLOAD_URL_TTL_SECONDS` | `300`                               |        | Validité d'un lien de téléchargement signé (1 à 3600 s).                                                                                     |

## Base de données — migrations, commandes d'administration, initialisation

| Variable                                                 | Utilisée par                                                   | Secret             | Rôle                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------- |
| `MIGRATION_DATABASE_URL`                                 | `pnpm db:migrate`, `tenant:create`, `user:create`, `demo:seed` | oui                | Connexion du **rôle propriétaire** (DDL, création de tenants). Jamais utilisée par l'API.            |
| `POSTGRES_USER`                                          | Docker Compose, `pnpm db:init`                                 |                    | Superutilisateur du conteneur PostgreSQL de développement.                                           |
| `POSTGRES_PASSWORD`                                      | Docker Compose                                                 | oui                | Son mot de passe.                                                                                    |
| `POSTGRES_PORT`                                          | Docker Compose                                                 |                    | Port publié du conteneur PostgreSQL.                                                                 |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | `pnpm db:init` (hors Docker, CI)                               | oui (`PGPASSWORD`) | Connexion standard PostgreSQL d'un superutilisateur.                                                 |
| `DB_OWNER_USER`                                          | `pnpm db:init`                                                 |                    | Nom du rôle propriétaire (défaut `qhse_owner`).                                                      |
| `DB_OWNER_PASSWORD`                                      | `pnpm db:init`                                                 | oui                | Mot de passe du rôle propriétaire (obligatoire).                                                     |
| `DB_APP_USER`                                            | `pnpm db:init`                                                 |                    | Nom du rôle d'exécution (défaut `qhse_app`).                                                         |
| `DB_APP_PASSWORD`                                        | `pnpm db:init`                                                 | oui                | Mot de passe du rôle d'exécution (obligatoire).                                                      |
| `DB_NAMES`                                               | `pnpm db:init`                                                 |                    | Bases à créer, séparées par des espaces (défaut `qhse_dev qhse_test`).                               |
| `DB_OWNER_CREATEDB`                                      | `pnpm db:init`                                                 |                    | `true` : le propriétaire peut créer la base temporaire de `prisma migrate dev`. Développement et CI. |

## Stockage de développement (MinIO)

| Variable              | Utilisée par   | Secret | Rôle                                                  |
| --------------------- | -------------- | ------ | ----------------------------------------------------- |
| `MINIO_ROOT_USER`     | Docker Compose |        | Identifiant administrateur du MinIO de développement. |
| `MINIO_ROOT_PASSWORD` | Docker Compose | oui    | Son mot de passe.                                     |
| `MINIO_PORT`          | Docker Compose |        | Port publié de l'API S3 (défaut `9000`).              |
| `MINIO_CONSOLE_PORT`  | Docker Compose |        | Port publié de la console MinIO (défaut `9001`).      |

## Tests d'intégration

Les tests refusent une base dont le nom ne finit pas par `_test` et un bucket dont le nom
ne finit pas par `-test` : ils les vident.

| Variable                            | Rôle                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL`                 | Base de test, rôle d'exécution.                                                                           |
| `TEST_MIGRATION_DATABASE_URL`       | Base de test, rôle propriétaire (migrations, nettoyage).                                                  |
| `TEST_STORAGE_S3_ENDPOINT`          | Stockage S3 de test.                                                                                      |
| `TEST_STORAGE_S3_ACCESS_KEY_ID`     | Identifiant d'accès du stockage de test.                                                                  |
| `TEST_STORAGE_S3_SECRET_ACCESS_KEY` | Clé secrète du stockage de test.                                                                          |
| `TEST_STORAGE_S3_BUCKET`            | Bucket de test (nom en `-test`).                                                                          |
| `UPDATE_GENERATED_DOCS`             | `1` : régénère la documentation générée au lieu de la vérifier (`pnpm --filter @qhse/api docs:generate`). |

## Application web

| Variable            | Défaut          | Rôle                                                                                                                                                                                       |
| ------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | — (obligatoire) | Adresse de l'API (ex. `http://localhost:3000/api/v1`), **intégrée au bundle au moment du build**, pas lue à l'exécution ; l'application refuse de démarrer si elle manque ou est invalide. |

Toute variable `VITE_*` est publique : elle finit dans le JavaScript servi au navigateur.
Ne jamais y mettre de secret.
