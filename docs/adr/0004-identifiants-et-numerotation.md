# ADR 0004 — Identifiants, numérotation métier, idempotence et version d'enregistrement

- **Statut :** Accepté — §§ 1, 3 et 4 mis en œuvre et vérifiés par le lot **P1-12** (voir « Résultats du lot P1-12 ») ; § 2 (numéros métier) mis en œuvre et vérifié par le lot **P1-14** (voir « Résultats du lot P1-14 »).
- **Date :** 2026-11-13.

## Contexte

Les enregistrements doivent pouvoir être créés hors ligne (mobile en Phase 5, serveur de site plus tard) puis envoyés au serveur sans doublon, même si l'envoi est rejoué après une coupure. Les utilisateurs ont par ailleurs besoin de numéros courts et lisibles (rapports, radio, téléphone). Le prompt maître exige que ces fondations existent dès la Phase 1.

## Décision

### 1. Clés primaires : UUID v7

- Toute table métier a une clé primaire `id uuid`. La version 7 (ordonnée dans le temps) est préférée pour la localité des index.
- **Génération par l'application**, pas par la base : l'image PostgreSQL 16 utilisée en développement ne fournit pas de fonction native de génération d'UUID v7. Le choix du générateur (bibliothèque ou fonction interne) est fait dans P1-12, avec la justification de dépendance habituelle.
- **Le client peut fournir l'`id` à la création.** Le serveur vérifie qu'il s'agit d'un UUID bien formé ; s'il est absent, le serveur le génère. L'acceptation d'UUID v4 venant de clients plus anciens est tranchée dans P1-12.
- Un `id` fourni par un client n'est qu'un identifiant : il ne donne aucun droit et le serveur ne lui fait pas confiance pour dater ou ordonner. **Aucun tri métier ne repose sur l'`id`** ; l'ordre chronologique fait foi sur `created_at` (heure serveur).
- Collision d'`id` : si l'`id` existe déjà dans le même tenant avec un contenu identique, c'est un rejeu (voir § 3) ; avec un contenu différent, la réponse est `CONFLICT`. Si l'`id` existe dans un autre tenant, la contrainte d'unicité échoue en base : la réponse doit être indiscernable d'un conflit ordinaire et ne rien révéler de l'autre tenant — **cas à couvrir par un test dans P1-12**.
- Limite connue : un UUID v7 révèle l'instant approximatif de sa création. Jugé acceptable ; les identifiants ne sont pas des secrets et l'accès reste soumis aux permissions.

### 2. Numéros métier lisibles

- Distincts de la clé primaire, **attribués par le serveur uniquement**, séquentiels par tenant et par type d'objet (ex. `INC-2026-000042`). Le format (préfixe, présence de l'année, remise à zéro annuelle, longueur) est une configuration du tenant.
- Mise en œuvre : une table de compteurs par `(tenant_id, clé de séquence)`, incrémentée par une mise à jour avec verrou de ligne **dans la transaction qui crée l'enregistrement**.
  - Avantage : pas de trou en cas d'annulation de la transaction.
  - Coût : les créations d'un même type dans un même tenant sont sérialisées pendant la durée de la transaction. Acceptable aux volumes attendus ; à mesurer dans P1-12.
  - Les séquences natives de PostgreSQL ne sont pas retenues : elles ne sont pas par tenant et laissent des trous.
- Contrainte `UNIQUE (tenant_id, number)` sur chaque table numérotée.
- **Hors ligne**, un enregistrement n'a pas de numéro tant qu'il n'est pas synchronisé : l'interface affiche une référence locale provisoire clairement distincte, remplacée par le numéro officiel à la synchronisation. Le numéro reflète donc l'ordre de réception par le serveur, pas l'ordre de saisie sur le terrain.
- Un numéro attribué n'est jamais réutilisé ni modifié, même si le dossier est archivé.

### 3. Idempotence des écritures

- Toute requête de création, et toute requête déclenchant une transition d'état, accepte un en-tête `Idempotency-Key` (valeur opaque générée par le client).
- Le serveur enregistre, dans la même transaction que l'écriture : tenant, utilisateur, clé, empreinte de la requête, résultat.
  - Même clé et même empreinte : le résultat initial est renvoyé, rien n'est rejoué.
  - Même clé, empreinte différente : `CONFLICT`.
- Les clés sont uniques par tenant ; elles sont conservées pendant une durée limitée. Cette durée devra couvrir la plus longue période hors ligne admise : valeur fixée en Phase 5 (lien avec D-07) ; valeur de départ prudente choisie dans P1-12.
- Caractère obligatoire ou facultatif de l'en-tête pour le client web : tranché dans P1-12 (proposition : obligatoire pour les créations).
- Limite : la clé protège contre le rejeu d'une même requête, pas contre une double saisie volontaire de deux dossiers semblables.

### 4. Colonnes techniques communes à toute table métier

| Colonne                         | Rôle                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `id`                            | UUID v7 (§ 1).                                                                                    |
| `tenant_id`                     | Isolation (ADR 0002).                                                                             |
| `created_at`, `updated_at`      | Heure **serveur**, UTC.                                                                           |
| `created_by`, `updated_by`      | Utilisateur de la session.                                                                        |
| `client_created_at` (optionnel) | Heure locale déclarée par l'appareil, conservée à titre d'information ; l'heure serveur fait foi. |
| `version`                       | Entier incrémenté à chaque modification ; contrôle de concurrence optimiste.                      |
| `archived_at`, `archived_by`    | Archivage logique ; aucune suppression physique d'un dossier auditable.                           |

- Une modification envoie la `version` lue ; si elle ne correspond plus, le serveur répond `CONFLICT` sans écraser. Pour les objets sensibles, aucune résolution automatique : arbitrage humain (prompt maître, section 6).
- Ces colonnes ne sont ajoutées qu'aux tables réellement créées par un lot ; aucune table n'est créée par anticipation.

## Résultats du lot P1-12

Vérifié par `apps/api/test/idempotency.e2e-spec.ts` et par un parcours réel dans un navigateur (réponse coupée après traitement par le serveur, puis nouvel essai).

### Points tranchés

- **Générateur d'UUID v7** : fonction interne (`apps/api/src/tenancy/uuid.ts`, 25 lignes, testée), sans dépendance.
- **UUID fournis par le client** : toute version RFC 9562 est acceptée, **v4 compris** (le web en génère, car `crypto.randomUUID` n'existe pas hors HTTPS sur un réseau de site). L'UUID nul et l'UUID maximal sont refusés.
- **En-tête `Idempotency-Key` facultatif côté serveur**, mais **toujours envoyé par le web** pour les créations, modifications, archivages et restaurations. Raison : pour une création, l'`id` fourni par le client protège déjà contre le doublon ; rendre l'en-tête obligatoire n'aurait ajouté qu'une contrainte aux intégrations. Format : 8 à 100 caractères `A-Z a-z 0-9 _ . : -`.
- **Durée de conservation de départ : 30 jours** (`IDEMPOTENCY_KEY_TTL_DAYS`), pour couvrir une rotation offshore ; à confirmer en Phase 5 (D-07). Les clés expirées d'un tenant sont supprimées à chaque nouvelle clé de ce tenant.

### Fonctionnement

- Une écriture authentifiée portant la clé s'exécute dans **une seule unité de travail** : la clé est réservée, le traitement s'exécute — ses propres unités de travail **rejoignent** cette transaction (`TenantDatabase.run` imbriqué) — puis sa réponse est enregistrée avec la clé avant la validation. En cas d'erreur, tout est annulé, clé comprise : le client peut réessayer.
- Même clé, même requête (méthode, chemin, utilisateur, corps canonique) : la première réponse est renvoyée telle quelle, avec son statut et l'en-tête `Idempotent-Replayed: true`. Rien n'est réexécuté, rien n'est tracé deux fois.
- Même clé, autre requête (autre corps, autre route, **autre utilisateur**) : `409 CONFLICT`, motif `idempotency_key_reused`.
- Requêtes simultanées avec la même clé : la seconde attend la première sur l'index unique, puis reçoit sa réponse (5 requêtes simultanées → 1 création).
- Les routes publiques (connexion, rafraîchissement, déconnexion) ignorent la clé : rejouer une réponse redonnerait des jetons.

### Identifiant fourni à la création

- Même `id`, même contenu : la fiche existante est renvoyée, sans doublon ni nouvel événement d'audit.
- Même `id`, contenu différent : `409`, motif `id_taken`.
- `id` déjà utilisé dans **un autre tenant** : la réponse est **strictement identique** à la précédente (prouvé par comparaison des corps), y compris si le contenu envoyé est exactement celui de l'autre tenant ; rien n'est révélé.

### Version

- Le contrôle de version existait depuis P1-06 ; il est maintenant prouvé sous concurrence (trois modifications simultanées depuis la même version : une réussit, deux reçoivent `409`).
- L'écran propose « Recharger la fiche » en cas de conflit et affiche alors l'état enregistré par l'autre personne.

### Limites

- La réponse stockée est rejouée telle quelle : si la fiche a changé depuis, le rejeu renvoie l'état du moment de la première exécution. C'est voulu (c'est la réponse que le client n'a pas reçue).
- Une erreur n'est pas mémorisée : rejouer une requête qui avait échoué l'exécute à nouveau.
- La clé protège contre le rejeu d'une même requête, pas contre la saisie volontaire de deux fiches semblables.
- Seuls les modules de l'organisation acceptent un `id` client à ce jour ; chaque nouveau module de création doit le faire (guide de contribution).

## Résultats du lot P1-14

Vérifié par `apps/api/test/documents.e2e-spec.ts` (bloc « numbering »).

- **Module `numbering`** (`apps/api/src/numbering`) : `NumberingService.next(tx, clé, format par défaut)`, appelé dans l'unité de travail qui crée l'enregistrement. Une seule instruction `INSERT … ON CONFLICT (tenant_id, sequence_key) DO UPDATE SET last_value = last_value + 1 RETURNING …` crée ou incrémente le compteur et garde le verrou de ligne jusqu'à la fin de la transaction.
- **Prouvé** : 50 créations simultanées du même type donnent 50 numéros distincts et contigus ; deux tenants ont chacun leur numéro 1 ; une création annulée après le tirage (identifiant déjà pris dans un autre tenant) rend son numéro ; une clé d'idempotence rejouée ne consomme pas de second numéro.
- **Jamais réattribué** : un déclencheur refuse tout retour en arrière du compteur et toute suppression de ligne, même au rôle propriétaire ; un autre refuse la modification du numéro d'un document.
- **Format** : préfixe et nombre minimal de chiffres, portés par la ligne du compteur du tenant, initialisés depuis les valeurs par défaut du code au premier tirage (documents : `POL`, `PRO`, `INS`, `FOR`, `DOC`, 4 chiffres, par exemple `PRO-0042`). Un numéro plus long que le format n'est jamais tronqué. **Pas d'écran de paramétrage** : un changement de format se fait aujourd'hui en base ; l'écran viendra avec le premier besoin exprimé.
- **Pas de remise à zéro annuelle** pour les documents : un numéro de document est une référence durable. L'option « année dans le numéro » sera ajoutée avec le premier module qui en a besoin (incidents, Phase 2), en fixant le fuseau qui détermine l'année.
- **Coût** : le verrou sérialise les créations d'un même type dans un même tenant le temps de leur transaction ; la durée n'a pas été mesurée sous charge.

## Alternatives envisagées

| Alternative                                        | Raison du rejet                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Entiers auto-incrémentés                           | Impossibles à générer hors ligne ; révèlent les volumes.                                           |
| UUID v4 partout                                    | Fonctionne, mais insertions dispersées dans les index ; reste toléré en entrée si P1-12 le décide. |
| Numéro métier utilisé comme clé primaire           | Inconnu hors ligne ; changerait à la synchronisation.                                              |
| Numéro généré par le client (préfixe par appareil) | Numéros peu lisibles et non séquentiels ; contraire au prompt maître.                              |
| Idempotence fondée uniquement sur l'`id` fourni    | Ne couvre pas les transitions d'état.                                                              |
| Séquence PostgreSQL par tenant                     | Un objet de base par tenant et par type, à créer dynamiquement ; trous en cas d'annulation.        |

## Conséquences

- **Positif :** création hors ligne sans coordination ; rejeu sans doublon ; numéros stables et lisibles ; conflits de modification détectés.
- **Coûts et limites assumés :** une table de clés d'idempotence à purger ; créations sérialisées par compteur ; écart possible entre ordre de saisie et ordre des numéros ; chaque client doit gérer la `version` et la clé d'idempotence, ce qui alourdit légèrement les formulaires du web dès la Phase 1.
