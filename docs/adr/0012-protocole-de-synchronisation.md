# ADR 0012 — Protocole de synchronisation mobile ↔ serveur

- **Statut :** Proposé — ouverture de la Phase 5 (2026-12-19). Mis en œuvre par P5-02 à P5-05.
- **Date :** 2026-12-19.

## Contexte

Exigences du prompt maître (section 6) :

- UUID générés hors ligne ; identifiant d'appareil et curseur.
- L'heure du serveur fait foi.
- Événements idempotents.
- File d'attente locale chiffrée.
- Pièces jointes différées, avec empreinte et reprise.
- Statuts visibles par l'utilisateur.
- Droits revérifiés à la réception.
- Journal consultable par les administrateurs.
- Pas de simple cache de pages.

D-07 reste ouverte. Son hypothèse provisoire (option A : un serveur central, cloud ou privé, et le mobile hors ligne) suffit à cette phase. Aucune synchronisation serveur de site ↔ cloud n'est concernée ici.

Les fondations existent depuis la Phase 1 (ADR 0004) :

- `id` fourni par le client à la création ;
- en-tête `Idempotency-Key` conservé 30 jours ;
- `version` exigée à chaque modification ;
- heures écrites par le serveur.

## Décision

### 1. Envoi : les routes métier existantes, jamais un canal parallèle

- Un événement de la file locale est **une requête vers une route REST existante** (création d'un incident, transition, réponse d'inspection, contrôle d'équipement…). Il n'existe ni route « appliquer un lot d'opérations » ni format d'événement générique interprété par le serveur.
  - Raison : chaque règle métier, permission, condition de workflow et écriture d'audit ne vit qu'à un seul endroit.
  - Conséquence : un droit retiré pendant que l'appareil était hors ligne est refusé par la route elle-même, comme pour le web.
- Chaque requête porte :

  | En-tête                | Valeur                                                        |
  | ---------------------- | ------------------------------------------------------------- |
  | `Idempotency-Key`      | L'identifiant de l'événement, tiré à sa création.             |
  | `X-Device-Id`          | L'appareil enregistré (ADR 0011).                             |
  | `X-Client-Recorded-At` | L'heure locale de la saisie, conservée à titre d'information. |

  Une création porte en plus l'`id` client de l'enregistrement.

- **Ordre.** La file envoie un seul événement à la fois, dans l'ordre de saisie. Un événement qui dépend d'un autre (photo d'un incident, transition après création) attend que son prédécesseur soit accepté. Si le prédécesseur est rejeté, les dépendants passent « à reprendre » sans être envoyés.
- **Rejeu sans doublon.** Si une réponse se perd, l'événement est renvoyé tel quel :
  - même clé, même requête : le serveur renvoie la première réponse, avec `Idempotent-Replayed: true` ;
  - au-delà de la conservation de la clé, une création reste protégée par son `id` client (`id_taken` seulement si le contenu diffère), et une modification par sa `version`.
- **Conservation des clés.** `IDEMPOTENCY_KEY_TTL_DAYS` passe à **45 jours**, la durée maximale d'une session d'appareil. Au-delà, l'appareil ne peut plus rien envoyer sans reconnexion : sa session a expiré. Il réinterroge alors l'état de chaque enregistrement concerné avant tout renvoi.

### 2. Journal de synchronisation

- Une requête authentifiée qui porte `X-Device-Id` laisse **une ligne de reçu** côté serveur (`sync_receipts`, ajout seul). La ligne contient :
  - le tenant, l'utilisateur et l'appareil ;
  - la clé de l'événement, la méthode et le gabarit de la route (jamais le corps) ;
  - l'heure locale déclarée et l'heure de réception ;
  - le résultat : accepté, rejoué, refusé, conflit ;
  - le code d'erreur stable, le cas échéant.
- **Acceptation.** Le reçu est écrit dans la même unité de travail que l'écriture.
- **Refus.** La transaction est annulée ; le reçu est écrit ensuite dans une unité de travail séparée. Un refus reste donc tracé.
- **Appareil.** L'appareil doit être un appareil actif de l'utilisateur de la session. Sinon la réponse est `401` (`device_revoked`) et rien n'est écrit.
- Le journal se consulte avec une permission dédiée, `sync-log:read`, sur tout le tenant. Les filtres disponibles sont l'appareil, l'utilisateur, le résultat et la période. Il ne contient aucune donnée métier, seulement des références.

### 3. Réception : paquets hors ligne par site

- L'appareil télécharge un **paquet par site** : les données de référence et les enregistrements nécessaires au travail hors ligne sur ce site. Exemples :
  - fuseau du site ;
  - classification résolue ;
  - équipements, étiquettes et plans de contrôle ;
  - versions de checklists des inspections confiées ;
  - permis en cours, en lecture seule.

  Le contenu exact suit le périmètre hors ligne (ADR 0013, D-21).

- **Construction côté serveur.** Le paquet est assemblé par les **méthodes publiques des services de chaque domaine**, filtrées par les périmètres de l'appelant (`actor.scopeOf(…)`), jamais en lisant leurs tables.
- **Instantané plutôt que delta.** Le paquet est un instantané complet, accompagné d'une empreinte (`ETag`). L'appareil renvoie l'empreinte (`If-None-Match`) ; sans changement, la réponse est un `304` de quelques octets.
  - Un delta par curseur exigerait des pierres tombales pour chaque perte de visibilité (changement de périmètre, archivage), et chaque perte manquée serait une fuite. L'instantané règle ce cas.
  - Le « curseur de synchronisation » exigé est donc l'empreinte du dernier paquet reçu, par site.
  - Un delta ne sera étudié que sur mesure de taille réelle.
- **Taille bornée.** Chaque liste du paquet a un plafond serveur. Un paquet qui dépasserait ses plafonds répond `413` avec un code stable : aucune troncature silencieuse.

### 4. Pièces jointes

- **Envoi différé.** Une photo est réduite sur l'appareil, comme sur le web : 1 920 px, JPEG. Son empreinte SHA-256 est calculée à la saisie. Elle est envoyée après l'acceptation de l'enregistrement qui la porte, par la route de pièces jointes du module, avec son `id` client.
- **Contrôle de l'empreinte.** Le serveur vérifie l'empreinte annoncée (en-tête `X-Content-SHA256`) avant de stocker. Une différence répond `422` (`content_hash_mismatch`) et rien n'est stocké.
- **Reprise.** Une coupure pendant l'envoi est reprise par un renvoi complet avec le même `id` et la même clé : sans doublon. Avec des photos réduites à quelques centaines de Kio, l'envoi par morceaux n'est pas retenu. Il le sera si les mesures sur le terrain montrent des fichiers que le réseau ne laisse jamais passer d'un trait ; il fera alors l'objet d'un complément à cet ADR.

### 5. Statuts visibles par l'utilisateur

| Statut      | Sens                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| Local       | Saisi, pas encore prêt à partir (brouillon).                                                               |
| En attente  | Prêt, dans la file.                                                                                        |
| Synchronisé | Accepté par le serveur ; le numéro officiel remplace la référence locale.                                  |
| Conflit     | Le serveur a changé entre-temps (`409` de version) ; décision humaine requise (ADR 0013).                  |
| Rejeté      | Refus définitif : droit retiré, hors périmètre, règle métier. Le motif est traduit depuis son code stable. |
| À reprendre | Dépend d'un événement rejeté ou en conflit, ou demande une correction de la saisie.                        |

Une erreur réseau ou serveur (`5xx`, coupure, délai) ne change pas le statut : l'événement reste en attente et la file réessaie avec un délai croissant plafonné.

### 6. Où vit le moteur

- Le moteur de file (ordre, dépendances, statuts, rejeu, délais) est écrit en TypeScript **sans dépendance à React Native**. Il sert derrière deux interfaces, le stockage et le transport.
- **Tests.**
  - Sous Node, contre une implémentation de stockage en mémoire.
  - Dans les tests d'intégration de l'API, contre le vrai serveur, avec un transport qui coupe la connexion avant ou après le traitement serveur. C'est le critère de sortie de la phase.
- **Emplacement.** Le paquet est créé au lot qui le livre (P5-04), pas avant.

## Résultats du lot P5-02

- **Écritures seulement.** Un reçu n'est écrit que pour une écriture (`POST`, `PUT`, `PATCH`, `DELETE`) qui porte `X-Device-Id`. Une lecture n'en laisse aucun, même refusée : le journal reste celui des saisies à synchroniser (écart assumé avec le § 2, qui parlait de toute requête).
- **Contrôle de l'appareil.** Le garde global le fait pour **toute** requête qui porte `X-Device-Id`, lecture comprise. L'en-tête doit désigner l'appareil de la session ; une session web ou la session d'un autre appareil répond `401` `device_revoked`, sans reçu. Un appareil révoqué n'a plus de session (P5-01).
- **Clé obligatoire.** Une écriture d'appareil sans `Idempotency-Key` est refusée (`400` `idempotency_key_required`), avec un reçu dont la clé est vide.
- **Où le reçu est écrit.**
  - Accepté ou rejoué : dans la transaction de l'intercepteur d'idempotence, avec l'écriture.
  - Refusé ou en conflit : après l'annulation, dans une unité de travail séparée, par un intercepteur placé avant celui de l'idempotence.
  - Permission refusée par le garde (`403`) : par le garde, avant de répondre. Un droit retiré pendant la période hors ligne laisse donc un reçu, et aucune écriture métier.
  - Route sans idempotence (`@SkipIdempotency`) : reçu « accepté » écrit seul après la réponse.
  - L'écriture d'un reçu de refus ne fait jamais échouer la réponse : une erreur est journalisée.
- **Table `sync_receipts`.** En ajout seul : privilèges `UPDATE`, `DELETE` et `TRUNCATE` retirés, déclencheur `sync_receipts_guard`. La base vérifie la cohérence du résultat, du statut HTTP et du code (accepté ou rejoué = 2xx sans code ; conflit = `409` avec code ; refusé = autre statut d'erreur avec code) et que l'appareil appartient à l'utilisateur.
- **Contenu.** Gabarit de la route (`/api/v1/incidents/:id/transitions`), jamais le chemin réel ni le corps. L'heure déclarée (`X-Client-Recorded-At`) n'est gardée que si elle est lisible et porte un décalage.
- **Consultation.** `GET /sync-receipts` (`sync-log:read`) et `GET /sync-receipts/export` (`sync-log:export`, audit `sync_log.exported`), sur tout le tenant seulement. La période se compte en jours UTC.
- **Durée des clés.** `IDEMPOTENCY_KEY_TTL_DAYS` vaut 45 jours par défaut, la plus longue session d'appareil.
- **Non vérifié dans ce lot.** Aucun client mobile n'existe encore (P5-06) ; le journal est prouvé par les tests e2e et les tests de l'écran web.

## Résultats du lot P5-03

- **Une route de session.** `GET /offline/sites/:siteId/pack` est `@AuthenticatedOnly()` : chaque section est filtrée par le service de son domaine selon la permission détenue **sur ce site** (`actor.scopeOf(…).coversSite(…)`), sinon `null`. Aucune section détenue, site inconnu, archivé ou d'un autre tenant : la même réponse `404`.
- **Sections (format 1).**

  | Section          | Permission sur le site                 | Contenu                                                                                                                          |
  | ---------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
  | `site`           | toujours                               | nom, entreprise, fuseau, jour du site à l'horloge du serveur                                                                     |
  | `classification` | `incident:report`                      | classification résolue du site (la valeur du site l'emporte)                                                                     |
  | `equipment`      | `equipment:read` ou `equipment:manage` | équipements non réformés, étiquette, disponibilité au jour du site, plans en vigueur ; `canRecordChecks` selon `equipment:check` |
  | `inspections`    | `inspection:perform`                   | inspections planifiées ou en cours confiées à l'appelant, avec leur checklist figée ou applicable et leurs réponses              |
  | `permits`        | `permit:read`                          | permis approuvés, actifs ou suspendus à l'horloge du serveur, consignation comprise, sans actions (lecture seule)                |

- **Lecture par les domaines.** Chaque section vient d'une méthode publique (`IncidentClassificationService.forOfflineReport`, `EquipmentChecksService.forOffline`, `InspectionsService.assignedForOffline`, `PermitsService.inProgressForOffline`), appelée dans une seule unité de travail. Le module `offline` ne lit que `tx.site` (`FOREIGN_TABLES` de `architecture.spec.ts`).
- **Empreinte.** `ETag` fort : SHA-256 du corps JSON, en base64url. `If-None-Match` (liste, `W/` ignoré, `*`) → `304` sans corps ; `Cache-Control: private, no-cache`. L'empreinte dépend aussi des droits de l'appelant : deux comptes n'ont pas le même paquet.
- **Plafonds.** Équipements 500, inspections 50, permis 100 (`OFFLINE_PACK_LIMITS`). Chaque liste est lue avec une ligne de plus ; au-delà, `413` (code `BAD_REQUEST`, comme `file_too_large`) avec `details.reason = offline_pack_too_large`, la liste et son plafond. Jamais de troncature.
- **Aucune écriture, aucun audit** : c'est une lecture. Une lecture d'appareil ne laisse pas de reçu (P5-02).
- **Non vérifié dans ce lot.** Aucun client mobile ne lit encore le paquet (P5-06) ; sa taille réelle sur un site chargé n'est pas mesurée.

## Résultats du lot P5-04

- **Paquet `packages/sync` (`@qhse/sync`).** TypeScript sans dépendance à React Native, au DOM, ni même à `@qhse/shared` ; construit en CJS + ESM comme `shared`. Deux ports : `SyncStore` (charger, enregistrer un événement) et `SyncTransport` (envoyer une requête, rendre une réponse ou « injoignable »). Fournis : `MemorySyncStore` (tests, comportement de référence) et `fetchTransport` (en-têtes `Idempotency-Key`, `X-Device-Id`, `X-Client-Recorded-At`, jeton d'accès, lecture de `Idempotent-Replayed` et `Retry-After`).
- **Événement.** Identifiant tiré à la saisie et envoyé comme `Idempotency-Key` ; rang de saisie ; dépendances ; requête vers une route existante ; heure locale de saisie ; statut ; tentatives ; prochaine tentative ; dernier résultat (statut HTTP, code et motif stables, rejeu, corps d'une réponse acceptée) ; abandon (heure, motif, remplaçant).
- **Envoi.** Un événement à la fois, par rang de saisie, quand chacune de ses dépendances est synchronisée. Une tentative est comptée **avant** l'envoi : une application tuée pendant l'envoi renvoie le même événement, avec la même clé.
- **Classement des réponses** (`classifyResponse`).

  | Réponse                                      | Effet                                                                                                                     |
  | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
  | 2xx                                          | Synchronisé.                                                                                                              |
  | `409`                                        | Conflit ; jamais renvoyé par le moteur.                                                                                   |
  | `409` `id_taken` ou `idempotency_key_reused` | Rejeté : réappliquer la même saisie ne le réglera pas (ADR 0013, § 2).                                                    |
  | `401`                                        | Pause, aucun statut ne change : session à rouvrir, ou appareil révoqué (`device_revoked`).                                |
  | `408`, `425`, `429`, 5xx, aucune réponse     | Reste en attente ; la tournée s'arrête (rien ne double) ; délai doublé de 2 s à 5 min au plus, allongé par `Retry-After`. |
  | Autre 4xx                                    | Rejeté, avec son code.                                                                                                    |

- **Dépendants.** Un événement rejeté, en conflit, abandonné ou « à reprendre » fait passer ses dépendants « à reprendre », de proche en proche, sans les envoyer.
- **Gestes.** `release` (un brouillon part), `edit` (un brouillon jamais parti change, sa clé reste), `discard` (abandon explicite et motivé, compté à part par `summary`), `supersede` (une personne saisit de nouveau : nouvel événement, nouvelle clé ; les dépendants « à reprendre » le suivent et repartent).
- **Tests.** Unitaires sous Node (vitest, stockage en mémoire, transport scripté) ; intégration dans les e2e de l'API (`sync-engine.e2e-spec.ts`) : vrai serveur à l'écoute, session d'appareil, transport `fetch` et une doublure qui coupe avant ou après le traitement serveur.
- **Non vérifié dans ce lot.** Le stockage chiffré de l'appareil (SQLCipher) et la planification des tournées (réseau retrouvé, application en arrière-plan) viennent avec l'application (P5-06). Un `401` n'est pas renvoyé par le moteur : rouvrir la session appartient à l'application.

## Alternatives envisagées

| Option                                                               | Raison du rejet                                                                                                  |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Route unique « pousser des opérations » interprétée par le serveur   | Duplique les règles métier, les permissions et l'audit hors des modules.                                         |
| Réplication de base (CouchDB/PouchDB, moteurs de réplication SQLite) | Contourne les workflows et les machines à états serveur ; exclu par le prompt maître pour les données sensibles. |
| Delta par curseur `updated_at` dès le départ                         | Les pertes de visibilité exigent des pierres tombales par périmètre ; risque de fuite. Reporté sur mesure.       |
| Envoi des fichiers par morceaux (tus ou multipart S3)                | Complexité non justifiée par des photos réduites ; reporté sur mesure.                                           |

## Conséquences

- Toute route rendue utilisable hors ligne doit accepter un rejeu à l'identique. C'est déjà vrai pour les créations et les transitions (ADR 0004). Chaque lot de terrain le prouve par un test.
- Le journal de synchronisation ajoute une écriture par requête d'appareil. Le volume reste faible (saisies humaines).

## Résultats du lot P5-05

- **Routes concernées.** Les trois routes d'ajout de photo d'un enregistrement : pièces jointes d'incident, photos de déversement, photos d'inspection. Les autres dépôts (preuves CAPA, documents, contrôles d'équipement…) ne lisent pas l'en-tête : aucun n'est saisi hors ligne en Phase 5.
- **En-tête obligatoire pour un appareil.** Une écriture d'appareil sans `X-Content-SHA256` répond `400` `content_hash_required`, comme une valeur qui n'a pas 64 caractères hexadécimaux. Le web peut l'omettre ; une valeur présente est toujours contrôlée, jamais ignorée.
- **Ordre des contrôles.** L'empreinte est comparée juste après la taille, avant la détection du type : une photo abîmée est signalée comme abîmée, pas comme un type inconnu. Comme la taille et le type, ce contrôle porte sur le contenu seul et précède la recherche de l'enregistrement : il ne renseigne pas sur l'existence d'un enregistrement.
- **Rejeu visible.** Ces routes sautent l'intercepteur d'idempotence (l'`id` client suffit à éviter le doublon). Elles disent maintenant elles-mêmes qu'elles rendent une pièce déjà écrite : en-tête `Idempotent-Replayed: true`, reçu `REPLAYED`. Le moteur voit donc un rejeu de photo comme un rejeu d'enregistrement.
- **Moteur.** Une requête porte un JSON ou un fichier, jamais les deux. La file ne garde que la référence du fichier sur l'appareil ; le contenu est lu par un troisième port, `SyncFileSource`, au moment de l'envoi. Le transport encode le `multipart/form-data` lui-même, sans `FormData`, `Blob` ni `TextEncoder`, que les plateformes n'offrent pas toutes de la même façon. Un fichier disparu de l'appareil rend l'événement « rejeté » (`local_file_missing`) sans rien envoyer ; un stockage momentanément illisible le laisse en attente.
- **Non vérifié.** L'envoi d'un corps binaire par le `fetch` de React Native sera vérifié en P5-06, sur l'appareil.
