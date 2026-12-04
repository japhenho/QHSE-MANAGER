# Rôles et permissions — QHSE MANAGER

État au lot P2-01. Ce document décrit ce qui est **réellement implémenté** ; il est mis à jour par chaque lot qui ajoute une permission.

## Principes

- **Les permissions sont du code, les rôles sont des données.** Le catalogue des permissions est défini dans `packages/shared/src/permissions.ts`. Chaque entreprise compose ses rôles — un par poste — à partir de ce catalogue.
- **Refus par défaut.** Une route de l'API est soit publique (`@Public()`), soit ouverte à tout utilisateur connecté (`@AuthenticatedOnly()`), soit protégée par une permission (`@RequirePermission(...)`). Une route qui ne déclare rien répond `403` à tout le monde. Deux tests fixent la liste exacte des routes publiques et des routes ouvertes à tout utilisateur connecté.
- **Évaluation à chaque requête.** Les permissions sont relues en base à chaque requête : l'attribution ou le retrait d'un rôle prend effet immédiatement, sans reconnexion. Elles ne sont jamais inscrites dans le jeton d'accès.
- **Le serveur seul décide.** Le web masque les menus et les boutons que l'utilisateur ne peut pas utiliser ; c'est une aide, pas un contrôle.

## Catalogue des permissions

| Clé                              | Ce qu'elle autorise                                                                                                                                                                  | Routes                                                                                                                                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role:read`                      | Consulter les rôles et leurs droits                                                                                                                                                  | `GET /roles`, `GET /roles/:id`                                                                                                                                                                                                                                                                                      |
| `role:manage`                    | Créer, modifier, supprimer un rôle                                                                                                                                                   | `POST /roles`, `PATCH /roles/:id`, `DELETE /roles/:id`                                                                                                                                                                                                                                                              |
| `role:assign`                    | Attribuer ou retirer un rôle à un utilisateur                                                                                                                                        | `PUT` et `DELETE /users/:userId/roles/:roleId`                                                                                                                                                                                                                                                                      |
| `user:read`                      | Consulter les utilisateurs et leurs rôles                                                                                                                                            | `GET /users`, `GET /users/:userId`                                                                                                                                                                                                                                                                                  |
| `user:manage`                    | Inviter, désactiver, réactiver un utilisateur ; lui envoyer un lien de mot de passe                                                                                                  | `POST /users/invitations`, `POST /users/:userId/invitation`, `POST /users/:userId/password-reset`, `POST /users/:userId/disable`, `POST /users/:userId/enable`                                                                                                                                                      |
| `audit-log:read`                 | Consulter le journal d'audit                                                                                                                                                         | `GET /audit-events`                                                                                                                                                                                                                                                                                                 |
| `organization:read`              | Consulter entreprises, sites et départements                                                                                                                                         | `GET /companies`, `GET /sites`, `GET /departments` et leurs fiches                                                                                                                                                                                                                                                  |
| `organization:manage`            | Créer, modifier, archiver et restaurer entreprises, sites et départements                                                                                                            | `POST`, `PATCH` et `…/archive`, `…/restore` sur ces trois ressources                                                                                                                                                                                                                                                |
| `file:read`                      | Consulter et télécharger les fichiers                                                                                                                                                | `GET /files`, `GET /files/:id`, `POST /files/:id/download-link`                                                                                                                                                                                                                                                     |
| `file:upload`                    | Déposer un fichier                                                                                                                                                                   | `POST /files`, `GET /files/policy`                                                                                                                                                                                                                                                                                  |
| `document:read`                  | Consulter les documents, leurs versions, télécharger toute version                                                                                                                   | `GET /documents`, `GET /documents/:id`, `GET /documents/:id/versions`, `POST /documents/:id/versions/:versionId/download-link`                                                                                                                                                                                      |
| `document:manage`                | Créer un document, publier une version, archiver et restaurer                                                                                                                        | `POST /documents`, `POST /documents/:id/versions`, `POST /documents/:id/archive`, `POST /documents/:id/restore`                                                                                                                                                                                                     |
| `incident-classification:read`   | Consulter les types d'événement et niveaux de gravité, et ceux qui s'appliquent sur un site                                                                                          | `GET /incident-classification/values`, `GET /incident-classification/values/:id`, `GET /incident-classification/resolved`                                                                                                                                                                                           |
| `incident-classification:manage` | Créer une valeur, modifier ses libellés et son rang, la désactiver ou la réactiver                                                                                                   | `POST /incident-classification/values`, `PATCH /incident-classification/values/:id`, `POST …/values/:id/deactivate`, `POST …/values/:id/activate`                                                                                                                                                                   |
| `incident:read`                  | Consulter les incidents soumis, ses propres brouillons, leur historique ; demander une transition                                                                                    | `GET /incidents`, `GET /incidents/:id`, `GET /incidents/:id/history`, `GET /incidents/:id/applicable-classification`, `GET /incidents/:id/attachments`, `POST …/attachments/:attachmentId/download-link`, `POST …/attachments/:attachmentId/archive` (voir § « Pièces jointes »), `POST /incidents/:id/transitions` |
| `incident:report`                | Déclarer un incident, modifier son brouillon, le soumettre ; joindre une photo ou un document                                                                                        | `POST /incidents`, `PATCH /incidents/:id`, `GET /incidents/reporting-sites`, `GET /incidents/reporting-sites/:siteId/classification`, `POST /incidents/:id/attachments`                                                                                                                                             |
| `incident:qualify`               | Prendre en charge, qualifier, rejeter, mettre en investigation, proposer la clôture                                                                                                  | `PUT /incidents/:id/qualification` ; transitions `review`, `reject`, `investigate`, `propose_closure`                                                                                                                                                                                                               |
| `incident:close`                 | Clôturer un incident proposé à la clôture, ou le renvoyer en revue                                                                                                                   | Transitions `close`, `send_back`                                                                                                                                                                                                                                                                                    |
| `incident:reopen`                | Rouvrir un incident clos ou rejeté                                                                                                                                                   | Transition `reopen`                                                                                                                                                                                                                                                                                                 |
| `investigation:manage`           | Ouvrir l'enquête d'un incident en enquête, composer son équipe                                                                                                                       | `POST /investigations`, `PUT /investigations/:id/team`, `GET /investigations/team-candidates` (voir § « Enquêtes »)                                                                                                                                                                                                 |
| `investigation:approve`          | Approuver une enquête soumise, ou la renvoyer à son équipe (motif)                                                                                                                   | Transitions `approve`, `return` de `POST /investigations/:id/transitions`                                                                                                                                                                                                                                           |
| `capa:read`                      | Voir les actions correctives et préventives, leur historique et leurs preuves, démarrer et déclarer réalisée une action dont on est responsable, y déposer ou en retirer des preuves | `GET /capa`, `GET /capa/:id`, `GET /capa/:id/history`, routes `/capa/:id/evidence` ; transitions `start` et `complete` de `POST /capa/:id/transitions` (responsable seul)                                                                                                                                           |
| `capa:manage`                    | Créer une action (autonome ou depuis un incident), la modifier, changer son responsable ou son échéance (motif)                                                                      | `POST /capa`, `PATCH /capa/:id`, `PUT /capa/:id/assignment`, `GET /capa/creation-sites`, `GET /capa/owner-candidates`                                                                                                                                                                                               |
| `capa:verify`                    | Enregistrer la vérification d'efficacité d'une action réalisée (efficace ou inefficace, constat obligatoire), jamais sur une action dont on est responsable                          | transitions `verify_effective`, `verify_ineffective` de `POST /capa/:id/transitions`                                                                                                                                                                                                                                |
| `capa:close`                     | Clôturer une action réalisée ou vérifiée                                                                                                                                             | transition `close` de `POST /capa/:id/transitions`                                                                                                                                                                                                                                                                  |
| `capa:reopen`                    | Rouvrir une action clôturée ou annulée (motif obligatoire)                                                                                                                           | transition `reopen` de `POST /capa/:id/transitions`                                                                                                                                                                                                                                                                 |

Convention de nommage : `ressource:action`, en minuscules. Une permission n'est ajoutée au catalogue que lorsqu'une fonctionnalité livrée la vérifie.

Routes ouvertes à tout utilisateur connecté : `GET /auth/me` (sa propre identité et ses permissions), `PATCH /auth/me` (sa propre langue) et `POST /auth/password` (son propre mot de passe, en donnant l'actuel), qui ne portent que sur l'appelant ; et, depuis P2-05, `GET /investigations`, `GET /investigations/:id`, `GET /investigations/:id/history`, `PATCH /investigations/:id` et `POST /investigations/:id/transitions`, parce que l'équipe d'une enquête y travaille hors de son périmètre : le service ne montre une enquête qu'à qui la voit (périmètre ou équipe) et répond `404` sinon (voir § « Enquêtes »).

Routes publiques liées aux comptes (P1-08), limitées en débit par adresse : `POST /auth/activate` (lien d'invitation), `POST /auth/password/forgot` (réponse identique que le compte existe ou non) et `POST /auth/password/reset` (lien de réinitialisation). Route publique des fichiers (P1-13) : `GET /files/content/:token`, qui ne sert un fichier que sur présentation d'un lien signé, délivré quelques minutes plus tôt à un détenteur de `file:read`.

## Rôles installés avec chaque entreprise (décision D-05)

| Rôle             | Clé             | Permissions                                                                                                                                                                                                                                                                                                                            | Modifiable                         |
| ---------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Administrateur   | `administrator` | Toutes, y compris celles ajoutées plus tard                                                                                                                                                                                                                                                                                            | Non (ni modifiable ni supprimable) |
| Responsable QHSE | `qhse-manager`  | `role:read`, `user:read`, `audit-log:read`, `organization:read`, `document:read`, `incident-classification:read`, `incident-classification:manage`, `incident:read`, `incident:report`, `incident:qualify`, `incident:close`, `investigation:manage`, `investigation:approve`, `capa:read`, `capa:manage`, `capa:verify`, `capa:close` | Oui                                |
| Auditeur         | `auditor`       | `audit-log:read`                                                                                                                                                                                                                                                                                                                       | Oui                                |

L'administrateur crée ensuite les rôles de chaque poste (chef de quart, magasinier, superviseur…) et les attribue. Les rôles de référence des métiers QHSE recevront leurs permissions au fur et à mesure de la livraison des modules ; aucun rôle « vide pour plus tard » n'est installé.

Le premier administrateur d'une entreprise est créé par la commande serveur `pnpm user:create … --administrator`.

## Règles contre l'élévation de privilèges

Vérifiées par `apps/api/test/rbac.e2e-spec.ts`.

1. Personne ne peut s'attribuer un rôle à soi-même, pas même un administrateur.
2. On ne peut créer, modifier, supprimer, attribuer ou retirer qu'un rôle dont on détient soi-même **toutes** les permissions.
3. Le rôle Administrateur ne peut être ni modifié ni supprimé.
4. Une entreprise garde toujours au moins un administrateur **actif** : le retrait du dernier est refusé.
5. Un rôle encore attribué ne peut pas être supprimé.
6. Deux modifications simultanées d'un même rôle ne s'écrasent pas : la seconde est refusée (`CONFLICT`) et doit recharger.
7. Rôles et utilisateurs de deux entreprises différentes ne peuvent pas être combinés : la réponse est celle d'un élément inexistant (`404`).

Tout changement de droits est inscrit au journal d'audit : `role.created`, `role.updated`, `role.deleted`, `role.assigned`, `role.unassigned`. La gestion des comptes aussi : `user.invited`, `user.invitation_renewed`, `user.activated`, `user.disabled`, `user.enabled`, `user.password_reset_issued`, `auth.password_reset_requested`, `auth.password_reset`, `auth.password_changed`. Les fichiers aussi : `file.uploaded`, `file.download_link_issued`, `file.downloaded`, `file.integrity_failed`. Les documents aussi : `document.created`, `document.version_added` (transition `vN-1 → vN`), `document.download_link_issued`, `document.archived`, `document.restored`. La classification des incidents aussi : `incident_classification.value_created`, `incident_classification.value_updated` (libellés et rang avant et après), `incident_classification.value_deactivated` (transition `ACTIVE → INACTIVE`), `incident_classification.value_activated`. Les incidents aussi : `incident.created`, puis une entrée par transition de la machine à états (`incident.submitted`, `incident.review_started`, `incident.rejected`, `incident.investigation_started`, `incident.closure_proposed`, `incident.sent_back`, `incident.closed`, `incident.reopened`, chacune avec sa transition et son motif), et `incident.qualified` (qualification avant et après), puis `incident.attachment_added` (empreinte, type, poids reçu et poids d'origine), `incident.attachment_removed` (transition `ACTIVE → ARCHIVED`) et `incident.attachment_download_link_issued`. Les actions correctives et préventives aussi : `capa.created`, `capa.updated` (champs modifiés ; type et priorité avant et après), `capa.reassigned` (responsable et échéance avant et après, motif), puis une entrée par transition (`capa.started`, `capa.completed`, `capa.verified_effective`, `capa.verified_ineffective`, `capa.closed`, `capa.cancelled`, `capa.reopened`, avec transition et motif), et `capa.evidence_added`, `capa.evidence_removed`, `capa.evidence_download_link_issued`.

Règles propres aux comptes (P1-08) : un administrateur ne peut pas désactiver son propre compte ; le dernier administrateur actif ne peut pas être désactivé ; désactiver un compte ou réinitialiser son mot de passe ferme toutes ses sessions. La consultation du journal l'est aussi (`audit_log.viewed`, une fois par consultation).

## Rôles de référence et entreprises déjà créées

Les rôles de référence sont installés à la création d'une entreprise. Une permission ajoutée ensuite à un rôle de référence (ici `organization:read`, puis `document:read` au lot P1-14, puis `incident-classification:read` et `incident-classification:manage` au lot P2-01, puis `incident:read` et `incident:report` au lot P2-02, puis `incident:qualify` et `incident:close` au lot P2-03, puis `investigation:manage` et `investigation:approve` au lot P2-05, puis `capa:read` et `capa:manage` au lot P2-06, puis `capa:verify` et `capa:close` au lot P2-07, pour le Responsable QHSE) ne s'applique qu'aux entreprises créées après ; pour les autres, l'administrateur l'ajoute au rôle depuis l'écran Rôles. L'Administrateur, lui, détient toujours tout le catalogue.

## Périmètres (lot P1-07, ADR 0007)

Un rôle s'attribue sur un périmètre : **toute l'organisation, une entreprise, un site ou un département**. Plusieurs attributions se cumulent.

| Périmètre de l'attribution | Ce qu'il couvre                             |
| -------------------------- | ------------------------------------------- |
| Toute l'organisation       | Tout                                        |
| Une entreprise             | L'entreprise, ses sites, leurs départements |
| Un site                    | Le site et ses départements                 |
| Un département             | Ce département seulement                    |

Un périmètre ne donne jamais accès à ce qui le contient. Ce qui est hors périmètre est invisible : absent des listes, et `404` en accès direct.

| Permission                                                                                           | Peut être limitée à un périmètre ?                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organization:read`, `organization:manage`                                                           | Oui. Créer une entreprise demande le droit sur toute l'organisation.                                                                                                                                                                                                             |
| `document:read`, `document:manage`                                                                   | Oui. Un document est rattaché à une entreprise et, s'il y a lieu, à un de ses sites : un périmètre « entreprise » couvre ses documents d'entreprise et ceux de ses sites, un périmètre « site » les documents de ce site seulement, un périmètre « département » aucun document. |
| `incident-classification:read`, `incident-classification:manage`                                     | Oui, voir « Classification des incidents » ci-dessous. Un périmètre « département » ne couvre aucune valeur de site.                                                                                                                                                             |
| `incident:read`, `incident:report`, `incident:qualify`, `incident:close`, `incident:reopen`          | Oui, voir « Incidents » ci-dessous. Un périmètre « département » ne couvre aucun site, donc aucun incident.                                                                                                                                                                      |
| `investigation:manage`, `investigation:approve`                                                      | Oui, sur le site de l'incident enquêté. Voir « Enquêtes » : l'équipe accède à l'enquête hors de son périmètre.                                                                                                                                                                   |
| `capa:read`, `capa:manage`, `capa:verify`, `capa:close`, `capa:reopen`                               | Oui, sur le site de l'action. Voir « Actions correctives et préventives ».                                                                                                                                                                                                       |
| `role:assign`                                                                                        | Oui : on n'attribue des rôles que dans son propre périmètre.                                                                                                                                                                                                                     |
| `role:read`, `role:manage`, `user:read`, `user:manage`, `audit-log:read`, `file:read`, `file:upload` | Non : elles n'ont d'effet qu'attribuées sur toute l'organisation.                                                                                                                                                                                                                |

Routes d'attribution : `POST /users/:userId/role-assignments` (`{ roleId, scopeType, scopeId }`) et `DELETE /users/:userId/role-assignments/:assignmentId`.

Règles supplémentaires :

- on n'attribue un rôle que si l'on détient **sur ce périmètre** toutes ses permissions ;
- le rôle Administrateur attribué sur un site donne tous les droits **limitables** sur ce site, pas l'administration de l'organisation ;
- `GET /auth/me` distingue `permissions` (sur toute l'organisation) et `permissionsAnywhere` (sur au moins un périmètre).

## Séparation des tâches

Les règles de séparation des tâches sont portées par les machines à états de chaque module. En place : le déclarant ne clôture pas son incident (P2-03) ; l'équipe n'approuve pas sa propre enquête (P2-05). Chacune se relâche par site, et seulement avec `organization:manage` sur tout le tenant (décision D-05, option A). Règle non désactivable (P2-07) : la vérification d'efficacité d'une CAPA est faite par une autre personne que le responsable de l'action (`verifier_is_owner`, contrainte en base aussi).

## Ajouter une permission (pour les développeurs)

1. Ajouter la clé dans `PERMISSIONS` et dans `PERMISSION_GROUPS` (`packages/shared/src/permissions.ts`).
2. Ajouter son libellé FR et EN (`access.permissions.*`) et l'entrée de `PERMISSION_LABELS` (`apps/web/src/features/access/labels.ts`) — la compilation échoue sinon.
3. Déclarer `@RequirePermission(...)` sur les routes concernées.
4. Écrire les tests CC-1 et CC-2 avec le harnais (`docs/CONTRIBUTING.md`).
5. Mettre à jour le tableau ci-dessus et, si besoin, les rôles de référence.

## Fichiers d'un document (lot P1-14)

Le contenu d'une version de document est un fichier stocké comme les autres, mais il n'est accessible que **par son document** : il n'apparaît pas dans `GET /files`, et `GET /files/:id` comme `POST /files/:id/download-link` répondent `404` pour lui. Raison : `file:read` ne vaut que sur toute l'organisation ; sans cette exclusion, il permettrait de lire un document hors de son périmètre.

## Classification des incidents (lot P2-01)

Les types d'événement (`EVENT_TYPE`) et les niveaux de gravité (`SEVERITY`) sont des **données** du tenant, jamais du code : aucun code métier ne dépend d'une valeur particulière. Une seule échelle de gravité sert à la gravité réelle et à la gravité potentielle.

- **Niveau.** Une valeur est définie pour tout le tenant ou pour un site. Son type, son code et son niveau ne changent jamais (déclencheur en base) ; seuls ses libellés et son rang se modifient, avec la `version` lue.
- **Jamais supprimée.** Aucune route `DELETE` ; la base refuse toute suppression. Une valeur se désactive : elle n'est plus proposée, mais reste lisible sur ce qui l'utilise.
- **Libellés.** Un libellé est exigé dans chaque langue de la plateforme (FR, EN) ; la langue manquante est signalée champ par champ.
- **Résolution sur un site** (`GET /incident-classification/resolved?siteId=…`, fonction partagée `resolveClassification`) : pour un même type et un même code, la valeur du site l'emporte sur celle du tenant, **y compris son état** — un site peut ainsi retirer chez lui une valeur du tenant en créant la sienne, désactivée. Les valeurs inactives sont ensuite écartées. Sans site, seules les valeurs du tenant s'appliquent.
- **Périmètre en lecture.** Les valeurs du tenant sont lisibles par tout détenteur de `incident-classification:read`, quel que soit son périmètre ; une valeur de site suit le périmètre du site (hors périmètre : absente des listes, `404` en accès direct).
- **Périmètre en gestion.** Une valeur de site se gère avec `incident-classification:manage` sur ce site (ou son entreprise). Une valeur du tenant demande ce droit sur **tout le tenant** : la créer sans lui répond `403` (`outside_scope`), la modifier répond `404` comme une ressource hors périmètre.
- **Tenant neuf.** Un tenant créé par `tenant:create` n'a aucune valeur ; le jeu « DÉMO », provisoire (D-04, D-10), n'est écrit que par `pnpm demo:seed`.

## Incidents (lot P2-02)

Un incident naît brouillon (`DRAFT`), puis est soumis (`SUBMITTED`). Son traitement (lot P2-03) est décrit dans la section suivante.

- **Machine à états.** Le statut ne change que par `POST /incidents/:id/transitions` (`{ action, version, reason? }`) ; le schéma de `PATCH` refuse le champ `status`. Les transitions sont déclarées dans `apps/api/src/incidents/incident.workflow.ts` (moteur `src/workflow/state-machine.ts`) : action non listée depuis l'état courant → `409` (`transition_not_allowed`) ; permission ou condition manquante → `403` (`transition_forbidden`) ; motif exigé absent → `400` (`reason_required`). Chaque transition réussie est inscrite au journal d'audit dans la même transaction.
- **Soumettre** (`submit`) exige `incident:report` sur le site de l'incident et d'en être le déclarant. Un brouillon incomplet répond `409` (`incomplete`, avec la liste des champs manquants).
- **Brouillon.** Visible de son seul déclarant — pas même d'un administrateur du tenant. Modifiable par lui seul, avec la `version` lue ; ses enregistrements successifs ne sont pas inscrits au journal (seules la création et les transitions le sont). Le site peut changer tant que l'incident est brouillon : la classification est alors vérifiée sur le nouveau site.
- **Incident soumis.** Visible selon le périmètre de `incident:read` (site, ou entreprise du site). Ce qui a été déclaré ne change plus : la base le refuse (déclencheur), et l'API répond `409` (`not_editable`). Un incident n'est jamais supprimé.
- **Déclarer** exige `incident:report` sur le site (hors périmètre : `404`) ; un site archivé répond `409` (`site_archived`). Le type et la gravité doivent être actifs et proposés sur ce site (classification résolue, `400` `classification_not_applicable`).
- **Date de survenue.** Saisie en heure locale du site (`occurredAtLocal`, `AAAA-MM-JJTHH:mm`), stockée en UTC ; une date future répond `400` (`occurred_in_future`), une heure inexistante (changement d'heure) `400` (`nonexistent_local_time`).
- **Lire pour déclarer.** Un compte qui n'a que `incident:report` déclare, mais ne retrouve ni la liste ni la fiche de ses incidents : attribuer `incident:read` avec `incident:report`.

## Traitement des incidents (lot P2-03)

| Depuis                          | Action            | Vers              | Permission         | Motif | Condition                                 |
| ------------------------------- | ----------------- | ----------------- | ------------------ | ----- | ----------------------------------------- |
| `DRAFT`                         | `submit`          | `SUBMITTED`       | `incident:report`  | Non   | Être le déclarant                         |
| `SUBMITTED`                     | `review`          | `UNDER_REVIEW`    | `incident:qualify` | Non   |                                           |
| `SUBMITTED`, `UNDER_REVIEW`     | `reject`          | `REJECTED`        | `incident:qualify` | Oui   |                                           |
| `UNDER_REVIEW`                  | `investigate`     | `INVESTIGATING`   | `incident:qualify` | Non   | Incident qualifié (`409` `not_qualified`) |
| `UNDER_REVIEW`, `INVESTIGATING` | `propose_closure` | `PENDING_CLOSURE` | `incident:qualify` | Non   | Incident qualifié (`409` `not_qualified`) |
| `PENDING_CLOSURE`               | `send_back`       | `UNDER_REVIEW`    | `incident:close`   | Oui   |                                           |
| `PENDING_CLOSURE`               | `close`           | `CLOSED`          | `incident:close`   | Non   | Séparation des tâches (voir ci-dessous)   |
| `CLOSED`, `REJECTED`            | `reopen`          | `UNDER_REVIEW`    | `incident:reopen`  | Oui   |                                           |

La table est écrite dans `apps/api/src/incidents/incident.workflow.ts` ; un test unitaire la compare case par case (état × action) à la table attendue. Les permissions s'évaluent sur le site de l'incident (périmètre).

- **Qualification** (`PUT /incidents/:id/qualification`, `{ version, eventTypeId, actualSeverityId, potentialSeverityId }`) : type d'événement retenu, gravité réelle et gravité potentielle, choisis parmi les valeurs actives proposées sur le site (`GET /incidents/:id/applicable-classification`). Possible seulement en revue ou en investigation (`409` `not_editable` sinon) ; la base refuse toute modification hors de ces états (déclencheur) et toute qualification incomplète (contrainte). La déclaration d'origine n'est jamais modifiée.
- **Séparation des tâches.** Le déclarant d'un incident ne le clôture pas (`403` `separation_of_duties`), sauf sur un site qui l'autorise (`incidentSelfClosureAllowed`, faux par défaut). Ce réglage du site ne se change qu'avec `organization:manage` sur **tout le tenant** (`403` `outside_scope` sinon) : un responsable de site ne relâche pas la règle qui le contrôle.
- **Clos ou rejeté** : lecture seule ; seule la réouverture, motivée, est possible. Elle ramène l'incident en revue.
- **Historique** (`GET /incidents/:id/history`) : lu exclusivement dans le journal d'audit (acteur, date serveur, transition, motif).

## Pièces jointes des incidents (lot P2-04)

Photos et documents d'un incident, dans le stockage de fichiers (P1-13) mais jamais accessibles par `/files` : on les atteint par l'incident, selon ses règles.

- **Lire** (`GET /incidents/:id/attachments`, lien de téléchargement signé de 5 minutes) : qui voit l'incident — un brouillon, son déclarant seul ; un incident soumis, `incident:read` sur son site. Les pièces retirées restent listées et téléchargeables.
- **Ajouter** (`POST /incidents/:id/attachments`, multipart) : `incident:report` sur le site, et voir l'incident. Le type est reconnu sur le contenu. 20 pièces actives au plus (`409` `too_many_attachments`). Un envoi repris sous le même `id` client rend la pièce déjà ajoutée (même contenu) ou répond `409` `id_taken` (autre contenu) : jamais de doublon.
- **Retirer** (`POST …/attachments/:attachmentId/archive`) : l'auteur de la pièce (avec `incident:report` sur le site), ou un détenteur de `incident:qualify` sur le site ; sinon `403`. Retrait logique, une seule fois (`409` `already_removed`).
- **Incident clos ou rejeté** : aucun ajout ni retrait (`409` `not_editable`) ; la base le refuse aussi (déclencheur, qui verrouille la ligne de l'incident). Aucune pièce n'est jamais supprimée.
- **Poids.** Le client réduit une photo JPEG, PNG ou WebP (1 920 px au plus, JPEG) avant l'envoi quand cela l'allège, et envoie le poids d'origine ; la pièce conserve les deux poids, le journal d'audit aussi.

## Enquêtes (lot P2-05)

Une enquête (`ENQ-0001`) s'ouvre sur un incident à l'état `INVESTIGATING` (`409` `incident_not_investigating` sinon), une seule par incident (`409` `investigation_exists` ; reprise sous le même `id` client : l'enquête existante est rendue). Elle porte un responsable, des membres, une chronologie des faits (heure locale du site), des causes immédiates, des causes profondes et des conclusions ; aucune méthode d'analyse n'est imposée.

| Depuis        | Action    | Vers          | Permission              | Motif | Condition                                                                     |
| ------------- | --------- | ------------- | ----------------------- | ----- | ----------------------------------------------------------------------------- |
| `IN_PROGRESS` | `submit`  | `SUBMITTED`   | — (aucune)              | Non   | Être le responsable (`lead_only`) ; contenu complet (`409` `incomplete`)      |
| `SUBMITTED`   | `approve` | `APPROVED`    | `investigation:approve` | Non   | Ne pas être ni avoir été dans l'équipe (`separation_of_duties`), sauf réglage |
| `SUBMITTED`   | `return`  | `IN_PROGRESS` | `investigation:approve` | Oui   |                                                                               |
| `APPROVED`    | `return`  | `IN_PROGRESS` | `investigation:approve` | Oui   | L'incident est encore en enquête (`incident_moved_on`)                        |

La table est écrite dans `apps/api/src/investigations/investigation.workflow.ts` et comparée case par case à la table attendue par un test. Une règle sans permission est réservée par sa condition (moteur P2-02 étendu).

- **Qui voit une enquête** : qui détient `incident:read`, `investigation:manage` ou `investigation:approve` sur le site de l'incident ; et son équipe (responsable, membres actifs), même hors de son périmètre, **tant qu'elle n'est pas approuvée**. Un membre retiré perd l'accès aussitôt. Ailleurs : `404`. L'équipe ne voit pas l'incident lui-même, seulement son résumé dans l'enquête.
- **Équipe** (`PUT /investigations/:id/team`) : `investigation:manage` sur le site, enquête en cours. Les candidats (`GET /investigations/team-candidates?incidentId=`) sont les comptes actifs du tenant, quel que soit leur périmètre (`400` `user_unavailable` pour un compte inconnu ou inactif). Un membre retiré reste enregistré (retrait logique).
- **Contenu** (`PATCH /investigations/:id`, avec la `version`) : l'équipe seule (`403` sinon), enquête en cours (`409` `not_editable` sinon).
- **Séparation des tâches** : l'approbateur n'est ni le responsable ni un membre, actuel ou passé, sauf sur un site qui l'autorise (`investigationSelfApprovalAllowed`, faux par défaut, modifiable seulement avec `organization:manage` sur tout le tenant).
- **Immuabilité** : une enquête approuvée ne change plus ; la base refuse toute modification de contenu ou d'équipe hors de l'état en cours (déclencheurs). Seul un renvoi motivé la rouvre, tant que l'incident est en enquête.
- **Incident** : depuis `INVESTIGATING`, `propose_closure` exige une enquête approuvée (`409` `investigation_not_approved`), contrôlé aussi par la base (déclencheur qui verrouille l'enquête). La fiche de l'incident indique son enquête (`investigation`) et si l'appelant peut l'ouvrir (`canOpenInvestigation`).
- **Journal d'audit** : `investigation.opened`, `investigation.team_changed` (avant, après), `investigation.updated` (champs modifiés, pas leur texte), `investigation.submitted`, `investigation.approved`, `investigation.returned` (motif). L'historique (`GET /investigations/:id/history`) est lu dans ce journal.

## Actions correctives et préventives (lot P2-06)

Une action (`ACT-0001`, numéro tiré par le serveur) porte un type (corrective, préventive), une priorité (basse, moyenne, haute, critique), un titre, une description facultative, un site, un responsable et une échéance, date du calendrier du site.

- **Source** : facultative, un couple (type, identifiant) sans clé étrangère. Seul type livré : `INCIDENT`. Le module `capa` demande l'incident au service public des incidents : invisible de l'appelant, d'un autre tenant ou brouillon `404` ; clos ou rejeté `409` `source_closed`. L'action prend le site de l'incident ; il faut `capa:manage` sur ce site (`403` sinon). Le module `capa` ne lit jamais les tables des incidents (test d'architecture).
- **Qui voit une action** : qui détient `capa:read` ou `capa:manage` sur son site ; ailleurs `404`. Une action vue sans `capa:manage` répond `403` aux routes de gestion. La fiche d'un incident liste ses actions par `GET /capa?sourceType=INCIDENT&sourceId=…`, filtrées par le même périmètre.
- **Responsable** : un compte actif qui détient `capa:read` sur le site de l'action (`400` `owner_unavailable` sinon) ; les candidats viennent de `GET /capa/owner-candidates?siteId=…`.
- **Échéance et retard** : une échéance passée dans le fuseau du site est refusée (`400` `due_date_past`). Une action non terminée est en retard quand la date du jour **dans le fuseau de son site** dépasse l'échéance ; le serveur le calcule (`isOverdue`, partagé) et filtre la liste en conséquence.
- **Modification** (`PATCH /capa/:id`, avec la `version`) : titre, description, type, priorité. **Réaffectation** (`PUT /capa/:id/assignment`, avec la `version`) : responsable et échéance, **motif obligatoire**, tracée avant/après.

| État de départ | Action  | État d'arrivée | Permission | Motif | Condition                                      |
| -------------- | ------- | -------------- | ---------- | ----- | ---------------------------------------------- |
| `OPEN`         | `start` | `IN_PROGRESS`  | aucune     | Non   | Être le responsable de l'action (`owner_only`) |

La table est écrite dans `apps/api/src/capa/capa.workflow.ts` et comparée case par case à la table attendue. La base refuse la suppression, une création hors `OPEN`, tout changement d'identité, de site ou de source, et toute autre transition. La suite du cycle est décrite au lot P2-07 ci-dessous.

- **Journal d'audit** : `capa.created`, `capa.updated`, `capa.reassigned`, `capa.started`. L'historique (`GET /capa/:id/history`) est lu dans ce journal.

## Cycle de vie des CAPA, preuves et vérification (lot P2-07)

| État de départ                     | Action               | État d'arrivée | Permission    | Motif | Condition                                             |
| ---------------------------------- | -------------------- | -------------- | ------------- | ----- | ----------------------------------------------------- |
| `OPEN`                             | `start`              | `IN_PROGRESS`  | aucune        | Non   | Être le responsable (`owner_only`)                    |
| `IN_PROGRESS`                      | `complete`           | `COMPLETED`    | aucune        | Oui   | Être le responsable (`owner_only`) ; preuve si exigée |
| `COMPLETED`                        | `verify_effective`   | `VERIFIED`     | `capa:verify` | Oui   | **Ne pas** être le responsable (`verifier_is_owner`)  |
| `COMPLETED`                        | `verify_ineffective` | `IN_PROGRESS`  | `capa:verify` | Oui   | **Ne pas** être le responsable (`verifier_is_owner`)  |
| `COMPLETED`, `VERIFIED`            | `close`              | `CLOSED`       | `capa:close`  | Non   | Preuve et vérification si exigées                     |
| `OPEN`, `IN_PROGRESS`, `COMPLETED` | `cancel`             | `CANCELLED`    | `capa:manage` | Oui   | —                                                     |
| `CLOSED`                           | `reopen`             | `IN_PROGRESS`  | `capa:reopen` | Oui   | — (vérification et clôture effacées)                  |
| `CANCELLED`                        | `reopen`             | `OPEN`         | `capa:reopen` | Oui   | — (démarrage, réalisation et vérification effacés)    |

- **« Réalisée » vaut « en attente de vérification »** : pas d'état distinct. Une vérification « inefficace » renvoie l'action en traitement ; elle devra être réalisée et vérifiée de nouveau avant d'être clôturée par la voie `VERIFIED`.
- **Exigences d'une action critique**, réglées par site, strictes par défaut, assouplissables seulement avec `organization:manage` sur tout le tenant (`capaClosureWithoutEvidenceAllowed`, `capaClosureWithoutVerificationAllowed`) :
  - preuve : réalisation et clôture refusées sans preuve active (`409` `evidence_required`) ;
  - vérification : clôture depuis `COMPLETED` refusée (`409` `verification_required`).
- **Ce que voit l'écran** : la vue d'une action donne ses exigences (`requirements`) et le nombre de preuves ; `availableActions` ne propose pas une action qu'une exigence refuserait. Le déclencheur `capa_actions_guard` refait ces contrôles en base.
- **Vérificateur** : jamais le responsable, quel que soit le réglage du site (machine à états et contrainte `verified_by <> owner_id`).
- **Lecture seule** : hors `OPEN` et `IN_PROGRESS`, une action ne se modifie plus et ne se réaffecte plus (`409` `not_editable`, déclencheur en base aussi) ; seules ces actions-là peuvent être en retard.
- **Preuves** (`/capa/:id/evidence`, toutes en `capa:read` limité au site, `404` hors périmètre) : liste, dépôt (multipart, 20 preuves actives au plus, `too_many_evidence`), retrait logique, lien signé. Déposer ou retirer : le responsable, ou un détenteur de `capa:manage` sur le site, tant que l'action est `OPEN` ou `IN_PROGRESS` ; ensuite la base refuse (déclencheur `capa_evidence_guard`). Stockage et contrôles du lot P1-13 ; exclues de `/files`.
- **Non livré, à valider (D-05)** : « un incident ne peut être clôturé tant qu'une de ses actions critiques est ouverte ».
