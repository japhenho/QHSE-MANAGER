# ADR 0008 — Stockage des fichiers : stockage objet privé, contenu vérifié, téléchargement par lien signé de l'API

- **Statut :** Accepté — mis en œuvre et vérifié par le lot **P1-13** ; complété par le lot **P1-14** (fichiers rattachés à un document, ci-dessous).
- **Date :** 2026-11-23.
- **Références :** prompt maître (sécurité des fichiers) ; ADR 0002 (isolation) ; ADR 0004 (écritures sûres) ; décision ouverte **D-01** (stockage de production).

## Contexte

Les modules QHSE joindront des preuves : photos de terrain, rapports PDF, procédures Word ou Excel. Un fichier déposé est une entrée hostile possible (exécutable déguisé, nom piégé, contenu modifié ensuite). La plateforme doit fonctionner en SaaS comme en installation privée sans service cloud propriétaire, et sur des liaisons lentes ou coupées.

## Décision

1. **Stockage objet compatible S3**, derrière un port interne `ObjectStorage` (`apps/api/src/files/object-storage.ts`). Développement et tests : MinIO. Production : à décider (D-01) ; tout stockage S3 compatible convient sans changer le code. `STORAGE_DRIVER=none` laisse l'application démarrer ; les routes de fichiers répondent alors `503`.
2. **Le bucket reste privé.** Seule l'API lit et écrit le stockage. Aucun fichier n'est servi par le stockage lui-même : il n'a pas besoin d'être exposé au réseau des utilisateurs, ce qui convient aussi aux installations privées.
3. **Le type vient du contenu.** Le serveur reconnaît le type à la signature du contenu (bibliothèque `file-type`), jamais au nom ni au type déclaré par le navigateur. Seuls des types à signature fiable sont acceptables (PDF, JPEG, PNG, WebP, HEIC, Word, Excel, PowerPoint) ; `FILE_ALLOWED_TYPES` en restreint la liste. Les documents Office à macros (`.docm`…) et les archives ZIP sont refusés. Le texte brut et le CSV, sans signature, ne sont pas acceptés.
4. **Taille maximale** (`FILE_MAX_BYTES`, 25 Mio par défaut, plafond 100 Mio) appliquée pendant la réception : un fichier trop gros est arrêté avant d'être entièrement reçu.
5. **Clé de stockage générée par le serveur** : `tenants/<tenant>/files/<fichier>/<tentative>`. Le nom d'origine, assaini (dernier segment seulement, caractères de contrôle et réservés retirés, NFC, 200 caractères au plus, extension remplacée par celle du type reconnu), n'est qu'une métadonnée. Une contrainte de base impose le préfixe du tenant propriétaire de la ligne.
6. **Empreinte SHA-256** calculée au dépôt et stockée. À chaque téléchargement, le contenu est relu en entier et comparé à son empreinte **avant** l'envoi du premier octet. Un écart donne une erreur serveur et l'événement d'audit `file.integrity_failed`.
7. **Téléchargement par lien signé de l'API**, valable `FILE_DOWNLOAD_URL_TTL_SECONDS` (300 s par défaut), délivré par `POST /files/:id/download-link` après contrôle de permission. Le lien est signé par HMAC-SHA256 avec une clé dérivée de `AUTH_JWT_SECRET` pour ce seul usage : il ne peut pas servir de jeton d'accès, ni l'inverse. Lien falsifié, expiré ou inconnu : même réponse `404`. La route publique est limitée à 60 requêtes par minute et par adresse. Le lien n'apparaît jamais dans les journaux (chemin masqué). La réponse porte `Content-Disposition: attachment`, `nosniff`, `Cache-Control: private, no-store` et une CSP `sandbox`.
8. **Fichiers immuables.** Un déclencheur refuse toute suppression et toute modification du contenu enregistré ; seul le verdict antivirus pourra passer de `NOT_SCANNED` à `CLEAN`.
9. **Reprise sûre** : le client choisit l'identifiant du fichier (ADR 0004). Le même identifiant avec le même contenu rend le fichier déjà enregistré ; avec un autre contenu, `409`. Chaque tentative écrit sous une clé distincte : deux envois simultanés ne s'écrasent jamais.
10. **Antivirus : point d'extension, désactivé.** Le port `FileScanner` existe ; **aucun antivirus n'est fourni ni activé**. Chaque fichier est marqué `NOT_SCANNED`, l'écran l'affiche et la politique publiée (`GET /files/policy`) indique `scanEnabled: false`. Il n'y a donc aucune protection contre un contenu malveillant d'un type accepté (PDF piégé, par exemple).

## Alternatives envisagées

| Option                                                          | Raison du rejet                                                                                                              |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| URL présignée du stockage (le navigateur télécharge chez MinIO) | Exige d'exposer le stockage aux utilisateurs et sa configuration CORS ; l'empreinte ne peut pas être vérifiée avant l'envoi. |
| Dépôt direct dans le stockage par URL présignée                 | Le serveur ne voit pas le contenu avant qu'il soit stocké : type et empreinte vérifiés après coup.                           |
| Fichiers en base (bytea)                                        | Base volumineuse, sauvegardes lentes ; contraire à l'usage d'un stockage objet en installation privée.                       |
| Type déduit de l'extension ou du `Content-Type` déclaré         | Contrôlé par le client : un exécutable renommé passerait.                                                                    |

## Conséquences

- Le contenu transite par l'API, en mémoire, dans la limite de `FILE_MAX_BYTES` par requête : la charge mémoire dépend des dépôts simultanés. Le passage en flux continu sera nécessaire si la taille maximale augmente.
- Reprise : un envoi interrompu repart du début (même identifiant, sans doublon). L'envoi par morceaux reprenant au dernier octet reçu n'est pas fait.
- **Dette :** purge des objets orphelins (tentative stockée dont l'écriture en base a échoué) ; contrôle d'intégrité périodique ; branchement d'un antivirus (par exemple clamd) .
- **Distribution de MinIO :** le projet ne publie plus de binaires ni d'images officiels. Les tests et la CI utilisent MinIO compilé depuis ses sources officielles, à une version figée ; le Docker Compose de développement utilise l'image d'un fork communautaire (`pgsty/minio`), non vérifiée ici faute de Docker. MinIO est sous licence AGPL v3 : à examiner pour le packaging on-premise (D-08). Le code ne dépend que du protocole S3 : un autre serveur compatible (Garage, SeaweedFS…) peut le remplacer.

## Complément du lot P1-14 : fichier rattaché à un enregistrement

- Un module dont les enregistrements portent un fichier (le premier : les documents) **ne passe pas par `POST /files`**. Il reçoit le fichier sur sa propre route, sous sa propre permission, et utilise les briques du service de fichiers : `inspect` (contrôles de présence, de taille et de type), `scan`, `putContent` (envoi au stockage **hors** de toute unité de travail), puis `recordStored` (ligne `stored_files` et événement `file.uploaded`) **dans l'unité de travail** qui crée son propre enregistrement. En cas d'échec, `discard` retire le contenu envoyé.
- Un tel fichier n'est accessible que **par son enregistrement** : il est exclu de `GET /files`, et `GET /files/:id` comme `POST /files/:id/download-link` répondent `404` pour lui. Sans cette exclusion, `file:read`, valable sur tout le tenant, contournerait le périmètre de l'enregistrement. Le lien de téléchargement est signé par `signLink` après le contrôle de permission du module, qui trace sa délivrance ; la route publique de contenu et le contrôle d'intégrité restent ceux de ce document.
