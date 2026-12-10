# Rapport de fin de Phase 3 — Opérations industrielles

Date : 2026-12-09. Branche : `claude/amazing-franklin-l9ls6i`. Statut : **livrée, en attente
de validation humaine**, sauf P3-14 (notifications), bloqué par D-03. Aucun lot de la
Phase 4 n'est ouvert.

## 1. Objectif de la phase

Livrer les opérations industrielles sur le socle des Phases 1 et 2 :

- intervenants, habilitations, aptitudes et formations ;
- analyses de tâche (JSA/JHA) ;
- permis de travail, consignation (LOTO) et coactivité (SIMOPS) ;
- audits et registre de conformité ;
- EPI et sous-traitants ;
- circuit de validation et diffusion des documents.

Critère de sortie du prompt maître : _un permis ne peut pas être activé si une condition
configurée manque, prouvé par les tests de la machine à états._

## 2. Critères de sortie

| Critère (backlog P3-15)                                                                        | Statut         | Preuve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un permis auquel il manque, tour à tour, chaque condition configurée est refusé à l'activation | **Atteint**    | `apps/api/test/phase3-exit.e2e-spec.ts`, premier test. Un type de permis exige toutes les conditions (habilitation, aptitude, sous-traitant qualifié, analyse de tâche validée, checklist terminée, consignation, coactivité) et une étape d'approbation avec séparation des tâches. Le permis est soumis dans une zone où un autre permis approuvé chevauche ses heures. Activation refusée **non approuvé** (`transition_not_allowed`), puis, une fois approuvé, la liste des conditions manquantes est relue en entier ; on complète ensuite une condition à la fois et l'activation est refusée avec le code de la suivante : `workers_not_eligible` (habilitation puis aptitude), `contractor_not_cleared`, `task_analysis_not_validated`, `checklist_not_completed`, `lockout_not_verified`, `simops_not_accepted`. Chaque geste est fait par le rôle qui en a le droit ; les personnes qui ne l'ont pas sont refusées (demandeur qui approuve, consignateur qui vérifie sa propre consignation, demandeur qui accepte la coactivité). |
| Complet, il s'active                                                                           | **Atteint**    | Même test : l'activation réussit dès que la dernière condition est remplie ; l'historique du permis contient chaque étape dans l'ordre.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Échu, il expire et ne se réactive pas                                                          | **Atteint**    | Même test : l'horloge du serveur passe la fin du permis ; il est lu `EXPIRED`, et activer, reprendre, prolonger, suspendre ou terminer répondent `409` `transition_not_allowed`. Une prolongation écrite directement en base est refusée par le déclencheur.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien                  | **Atteint**    | Deux tests : un utilisateur du tenant B, puis un utilisateur du site S2 du même tenant, chacun détenant **toutes** les permissions du permis, de la consignation, de la coactivité et des analyses, appellent 10 routes (lecture, historique, PDF, modification, transition, point d'isolement, transition d'un point, décision de coactivité, l'autre permis, l'analyse de tâche) : toutes répondent `404` `NOT_FOUND`, et aucune liste ne mentionne ces enregistrements. Un dernier test relit la base : les refus et les rejeux n'ont rien changé.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Revue d'isolation à jour                                                                       | **Atteint**    | `docs/REVUE-ISOLATION.md` (générée et vérifiée par un test) : 300 routes, toutes avec un test de permission, 297 avec un test d'isolation, 3 exemptées avec leur motif. Le scénario de sortie y est cité sur les 9 routes de permis qu'il exerce. Constats au § 4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Relecture des workflows par un praticien QHSE                                                  | **Non faite**  | Reportée avant le premier pilote (option (b) du 2026-12-06). Écrit comme risque au § 6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Rapport de phase, arrêt et attente de validation                                               | **Ce rapport** | Aucun lot de la Phase 4 n'est commencé.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 3. Lots

| Lot   | Objet                                                                 | Statut                                    |
| ----- | --------------------------------------------------------------------- | ----------------------------------------- |
| P3-01 | Registre des intervenants                                             | Livré (D-14 provisoire)                   |
| P3-02 | Habilitations et aptitudes : référentiel, attributions, échéances     | Livré (D-14, D-15 provisoires)            |
| P3-03 | Formations : sessions, présences, attestations                        | Livré                                     |
| P3-04 | Analyses de tâche JSA/JHA                                             | Livré (contenu D-15 provisoire)           |
| P3-05 | Types de permis et conditions d'activation (configuration versionnée) | Livré (contenu D-15 provisoire)           |
| P3-06 | Permis de travail : workflow, approbations, activation, expiration    | Livré (D-05, D-15 provisoires)            |
| P3-07 | Consignation LOTO liée au permis                                      | Livré                                     |
| P3-08 | Coactivité / SIMOPS : zones et chevauchements de permis               | Livré                                     |
| P3-09 | Audits : programme, réalisation, constats                             | Livré                                     |
| P3-10 | Référentiels et registre de conformité                                | Livré (D-16 provisoire, contenu « DÉMO ») |
| P3-11 | EPI : catalogue, dotations, renouvellements                           | Livré                                     |
| P3-12 | Sous-traitants : registre, préqualification, intervenants, heures     | Livré (D-11, D-17 provisoires)            |
| P3-13 | Gestion documentaire : circuit de validation et diffusion             | Livré                                     |
| P3-14 | Notifications d'affectation et d'échéance (ex-P2-17)                  | **Bloqué par D-03**                       |
| P3-15 | Clôture (ce rapport)                                                  | Livré, sauf relecture d'un praticien      |

Ce qui fonctionne, en bref (le détail de chaque lot est dans `docs/PROGRESS.md`, les
règles d'accès dans `docs/ROLES-PERMISSIONS.md`) :

- **Personnes et compétences** : registre des intervenants (identité professionnelle seulement), habilitations avec échéances et preuves, aptitude tenue à part avec ses propres permissions, formations dont la validation délivre les habilitations des présents reçus.
- **Permis de travail** : types de permis versionnés qui déclarent leurs conditions ; approbations par étapes avec séparation des tâches ; activation refusée tant qu'une condition manque, contrôlée par le service **et** par la base ; expiration déduite de l'horloge du serveur, jamais écrite, sans retour possible.
- **Consignation et coactivité** : points d'isolement posés, vérifiés par une autre personne, retirés avant la clôture ; zones par site, chevauchements détectés et décision motivée exigée avant l'activation.
- **Audits et conformité** : audits par site avec grille figée, indépendance des auditeurs, constats qui deviennent des sources d'action ; référentiels du tenant versionnés et évaluations en ajout seul, qui ne changent pas quand une nouvelle version paraît. L'écran garde la mention « auto-évaluation interne ».
- **EPI et sous-traitants** : dotations avec échéance de renouvellement au jour du site ; sous-traitants préqualifiés sur documents valides, dont les intervenants ne peuvent pas exécuter un permis qui l'exige ; heures détaillées par sous-traitant.
- **Documents** : une version déposée n'est publiée qu'après vérification et approbation par deux personnes désignées, distinctes de l'auteur ; diffusion et accusés de lecture.
- **Web** : un écran FR/EN par domaine, avec avertissement de perte de saisie et conflits de version.

### Livré par P3-15

- **Scénario de sortie de phase** (`phase3-exit.e2e-spec.ts`, 4 tests), sur des comptes dédiés à chaque rôle, tous limités au site S1 : demandeur, approbateur, consignateur, vérificateur de la consignation, décideur de la coactivité, valideur de l'analyse de tâche ; et, pour les rejeux, un utilisateur du site S2 et un du tenant B détenant toutes les permissions.
- **Revue d'isolation mise à jour** pour la Phase 3 (§ 4).

## 4. Revue d'isolation : constats de la Phase 3

- **300 routes** : 9 publiques, 14 de session, 55 exigeant une permission sur tout le tenant, 222 limitées au périmètre. La Phase 2 en comptait 165.
- Les nouvelles routes de session (types d'habilitation, formations, catalogue EPI, sous-traitants proposés) contrôlent la permission dans le service : un référentiel est lu comme une liste vide par qui n'a aucun droit, plutôt qu'un `403`.
- Un permis échu n'est jamais écrit `EXPIRED` : le scénario de sortie vérifie qu'après les refus et les rejeux la ligne en base est restée active, sans point ni décision en plus.
- Les modules de la Phase 3 se lisent entre eux par leurs services publics, jamais par leurs tables (`FOREIGN_TABLES`, `src/architecture.spec.ts`) : une lecture étrangère ne contourne pas le périmètre du module qui possède la donnée.
- L'aptitude médicale n'apparaît ni dans le journal d'audit ni pour un lecteur d'habilitations (seulement « apte ce jour ») ; les preuves d'habilitation, les fichiers des sous-traitants et les versions de documents ne passent jamais par `/files`.

## 5. Commandes exécutées le 2026-12-09

| Commande                                                         | Résultat                                                                                                    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                          |
| `pnpm test`                                                      | OK : shared 339, API 534, web 507                                                                           |
| `pnpm test:e2e` (PostgreSQL 16, MinIO)                           | OK : 764 tests, 46 suites (dont sortie de Phase 3 : 4)                                                      |
| `pnpm --filter @qhse/api docs:generate`                          | OK : revue d'isolation régénérée ; OpenAPI et schéma de base inchangés (aucune route ni migration nouvelle) |
| Migrations                                                       | 37, aucune nouvelle dans ce lot                                                                             |

Tests non exécutés : aucun test du dépôt n'est ignoré. La CI GitHub Actions n'a toujours
pas tourné sur GitHub (§ 6).

## 6. Écarts, risques et dette assumée

- **Aucune relecture des workflows par un praticien QHSE** (reportée avant le premier pilote). La Phase 3 ajoute les workflows les plus sensibles (permis, consignation, coactivité). **Risque** : un enchaînement juste techniquement peut être inadapté sur site — par exemple le nombre d'étapes d'approbation, qui vérifie une consignation, ce qu'on accepte d'un chevauchement, ou la durée maximale d'un permis.
- **Hypothèses provisoires sans réponse** :
  - D-04 : aucun client pilote ; l'ordre des lots a suivi le prompt maître ;
  - D-10 et D-15 : classifications, matrices, checklists, types de permis et analyses de démonstration restent « DÉMO … (à valider) » ;
  - D-14 : identité professionnelle seulement, aptitude réduite à un statut et une échéance ;
  - D-16 : aucun texte normatif ni légal ; seul un référentiel interne « DÉMO » inventé est écrit ;
  - D-17 et D-11 : aucun compte pour les sous-traitants ; heures détaillées par sous-traitant.
- **P3-14 bloqué par D-03** : aucune notification d'affectation, d'échéance de permis, d'habilitation, d'EPI ou de révision de document. Les échéances se voient dans les listes et leurs filtres.
- **Parcours réel dans un navigateur non fait** pour les lots P3-05 à P3-13 : les écrans sont couverts par leurs tests de composants (FR/EN, droits, erreurs), pas par une vérification à l'écran ni sur téléphone.
- **Toujours ouverts depuis les phases précédentes** :
  - P1-09 (MFA) non livré, en attente de D-09 : à trancher avant tout pilote réel ;
  - CI jamais exécutée sur GitHub (pas de `main`, aucune pull request) ;
  - aucun antivirus sur les fichiers déposés (ADR 0008) ;
  - D-01 (hébergement, lois sur les données), D-06 (durées de conservation, aucune purge), D-13 (provisionnement des tenants) ;
  - aucune image Docker de production de l'API (elle devra copier `apps/api/assets/` pour les PDF).
- **Pas de mobile ni de hors ligne** : prévus en Phase 5. Le permis et la consignation se gèrent aujourd'hui en ligne seulement.

## 7. Validation demandée

1. **Valider la Phase 3** et autoriser l'ouverture de la Phase 4.
2. **Relecture des workflows par un praticien QHSE**, en priorité les permis, la consignation et la coactivité, à partir de `docs/ROLES-PERMISSIONS.md` et d'une démonstration sur `pnpm demo:seed`. À faire avant tout pilote ; à placer avant ou pendant la Phase 4.
3. **D-03** (canaux de notification) : sa réponse débloque P3-14.
4. **D-14 à D-17, D-10, D-04** : confirmer ou remplacer les hypothèses provisoires ci-dessus.
5. **Rappels** avant tout pilote réel : D-09 (MFA), D-01 (hébergement), D-06 (conservation).

## 8. Réponses reçues (2026-12-10)

- **Phase 3 validée**, ouverture de la Phase 4 autorisée.
- **Relecture des workflows par un praticien QHSE : option (b)**, avant le premier pilote, en acceptant de reprendre des workflows ensuite.
- **D-03, D-04, D-10 et D-14 à D-17 : sans réponse.** Leurs hypothèses provisoires restent appliquées ; P3-14 reste bloqué.
- La Phase 4 est découpée en lots dans `docs/BACKLOG.md` ; trois décisions nouvelles sont ouvertes (D-18 à D-20), chacune avec une hypothèse provisoire sûre.
