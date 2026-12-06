# Rapport de fin de Phase 2 — MVP QHSE

Date : 2026-12-06. Branche : `claude/amazing-franklin-l9ls6i`. Statut : **livrée, en attente
de validation humaine**. Aucun lot de la Phase 3 n'est ouvert.

## 1. Objectif de la phase

Livrer le cœur QHSE sur le socle de la Phase 1 :

- incidents et enquêtes ;
- risques et matrices ;
- inspections et checklists ;
- actions correctives et préventives (CAPA) ;
- tableau de bord alimenté par des données réelles et par le dictionnaire de KPI ;
- exports PDF, CSV et XLSX.

Critère de sortie du prompt maître : _test E2E de la chaîne incident → enquête → CAPA →
vérification → clôture, avec permissions et journal d'audit._

## 2. Critères de sortie

| Critère (backlog P2-18)                                                          | Statut         | Preuve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test E2E automatisé de la chaîne complète                                        | **Atteint**    | `apps/api/test/phase2-exit.e2e-spec.ts`, premier test : déclaration et soumission d'un incident → prise en charge et qualification → enquête ouverte, rédigée par l'équipe, soumise par son responsable, approuvée → action **critique** créée depuis l'incident → démarrage → achèvement refusé sans preuve → preuve déposée → achèvement → vérification d'efficacité par une **autre** personne → clôture de l'action → proposition de clôture et clôture de l'incident. Tout passe par la vraie connexion et les vraies routes HTTP.                                          |
| À chaque étape, un rôle insuffisant est refusé et l'audit contient la transition | **Atteint**    | Même test : avant chaque étape, une personne dont le rôle ne le permet pas est refusée, avec le code attendu (`403` et `transition_forbidden`, `owner_only`, `lead_only`, `verifier_is_owner` ; `409` `evidence_required` et `verification_required` ; `404` pour le brouillon d'un autre). Après chaque étape, le dernier événement d'audit de l'enregistrement est relu en base : action, **acteur**, statut avant et après, **motif**, heure fixée par le serveur pendant l'étape. Les historiques affichés aux utilisateurs sont relus et contiennent les mêmes transitions. |
| La chaîne rejouée par un autre tenant et par un autre site n'atteint rien        | **Atteint**    | Deux tests : un administrateur du tenant B, puis un utilisateur du site S2 du même tenant détenant **toutes** les permissions de la chaîne, appellent 13 routes sur l'incident, l'enquête et l'action (lecture, historique, PDF, qualification, transitions, preuves, création d'une action depuis l'incident) : toutes répondent `404` `NOT_FOUND`, et aucune liste ne les mentionne. Un dernier test vérifie que les refus et les rejeux n'ont rien changé.                                                                                                                    |
| Revue d'isolation et de permission à jour pour tous les endpoints de la phase    | **Atteint**    | `docs/REVUE-ISOLATION.md` (générée et vérifiée par un test) : 165 routes, toutes avec un test de permission, 162 avec un test d'isolation, 3 exemptées avec leur motif. Le scénario de sortie y est cité sur les 16 routes qu'il exerce. Constats au § 4.                                                                                                                                                                                                                                                                                                                        |
| Relecture des workflows par un praticien QHSE                                    | **Non faite**  | Aucun praticien n'a relu les workflows. Écrit comme risque au § 6 ; relecture demandée au § 7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Rapport de phase, arrêt et attente de validation                                 | **Ce rapport** | Aucun lot de la Phase 3 n'est commencé.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## 3. Lots

| Lot   | Objet                                                           | Statut                                          |
| ----- | --------------------------------------------------------------- | ----------------------------------------------- |
| P2-01 | Référentiel de classification des incidents                     | Livré (contenu D-10 provisoire)                 |
| P2-02 | Déclaration d'incident et moteur de machine à états             | Livré                                           |
| P2-03 | Incidents : qualification, traitement et clôture                | Livré                                           |
| P2-04 | Incidents : pièces jointes et photos                            | Livré                                           |
| P2-05 | Enquêtes                                                        | Livré                                           |
| P2-06 | CAPA : création, affectation, suivi                             | Livré                                           |
| P2-07 | CAPA : workflow, preuve, vérification d'efficacité, réouverture | Livré                                           |
| P2-08 | Matrices de risques configurables et versionnées                | Livré (contenu D-10 provisoire)                 |
| P2-09 | Registre des risques : évaluations initiale et résiduelle       | Livré                                           |
| P2-10 | Modèles de checklists versionnés                                | Livré                                           |
| P2-11 | Inspections : planification, exécution, constats                | Livré                                           |
| P2-12 | Heures travaillées                                              | Livré                                           |
| P2-13 | Moteur de KPI et dictionnaire en configuration                  | Livré                                           |
| P2-14 | Tableau de bord par rôle et périmètre                           | Livré                                           |
| P2-15 | Exports CSV et XLSX                                             | Livré                                           |
| P2-16 | Exports PDF                                                     | Livré                                           |
| P2-17 | Notifications d'affectation et d'échéance                       | **Reporté en Phase 3** (décision du 2026-12-06) |
| P2-18 | Clôture (ce rapport)                                            | Livré, sauf relecture d'un praticien            |

Ce qui fonctionne, en bref (le détail de chaque lot est dans `docs/PROGRESS.md`, les
règles d'accès dans `docs/ROLES-PERMISSIONS.md`) :

- **Workflows côté serveur** : incidents, enquêtes, CAPA, matrices, checklists, évaluations de risque et inspections sont des machines à états déclarées en tables de transitions (`StateMachine`). Chaque transition est autorisée par le serveur, écrite avec son événement d'audit dans la même transaction, et refaite par des déclencheurs en base pour les règles qui en dépendent (preuve, vérification, enquête approuvée, manques d'une inspection…).
- **Séparation des tâches** par défaut, réglable par site quand le métier le demande : le déclarant ne clôt pas son incident, l'équipe d'une enquête ne l'approuve pas, le responsable d'une action ne vérifie pas son efficacité.
- **Données de configuration, pas de code** : classifications, matrices de risques, checklists et définitions de KPI sont des données du tenant, versionnées et immuables une fois publiées. Les contenus de démonstration portent « DÉMO … (à valider) ».
- **Indicateurs** : rien n'est calculé à partir d'une valeur inventée. Des heures manquantes ou un dénominateur nul donnent « non calculable » avec sa raison, jamais 0.
- **Tableau de bord** : chaque bloc n'est calculé que si sa permission est détenue, sur le périmètre de l'utilisateur ; chaque indicateur mène à ses enregistrements.
- **Exports** : CSV et XLSX exactement égaux à la liste filtrée (5 000 lignes au plus, jamais tronqués) ; fiches PDF des incidents, enquêtes et actions. Chaque export et chaque PDF est tracé.
- **Web** : un écran FR/EN par domaine, utilisable sur téléphone (vérifié sur un écran de 390 px pour la plupart des lots), avec avertissement de perte de saisie, conflits de version et reprise des envois de fichiers.

### Livré par P2-18

- **Scénario de sortie de phase** (`phase2-exit.e2e-spec.ts`, 4 tests), sur des comptes dédiés à chaque rôle de la chaîne, tous limités au site S1 : déclarant, responsable QHSE du site, responsable d'enquête (sans aucun rôle), approbateur, responsable de l'action (qui peut vérifier les actions, sauf les siennes), vérificateur, personne qui clôt, simple lecteur.
- **Revue d'isolation mise à jour** pour la Phase 2 (§ 4).
- **Décision consignée** : P2-17 reporté en Phase 3 (`docs/DECISIONS-OUVERTES.md`, `docs/BACKLOG.md`).

## 4. Revue d'isolation : constats de la Phase 2

- **165 routes** : 9 publiques, 10 de session, 22 exigeant une permission sur tout le tenant, 124 limitées au périmètre. La Phase 1 en comptait 58.
- Les routes de session de la Phase 2 (enquêtes, tableau de bord) ne reposent pas sur une permission : le service filtre (équipe ou périmètre pour les enquêtes, permissions détenues pour les blocs du tableau de bord). La table les décrivait comme « son propre compte » : libellé corrigé en « filtré par le service ».
- Un appel d'un autre tenant avec un corps invalide reçoit `400` avant toute lecture. La réponse est la même que l'enregistrement existe ou non : elle ne révèle rien. Le scénario de sortie envoie donc des corps valides, pour que le `404` prouve bien l'isolation.
- Les enregistrements comptés par un indicateur ne sont listés que sur les sites où l'on lit aussi leur domaine ; ailleurs ils sont comptés sans être montrés.
- Les fichiers portés par un enregistrement (pièces jointes, preuves, photos) ne passent jamais par `/files`, seulement par la route de leur enregistrement.

## 5. Commandes exécutées le 2026-12-06

| Commande                                                         | Résultat                                                                                                                |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                      |
| `pnpm test`                                                      | OK : shared 227, API 465, web 405                                                                                       |
| `pnpm test:e2e` (PostgreSQL 16, MinIO)                           | OK : 600 tests, 34 suites (dont sortie de Phase 2 : 4)                                                                  |
| `pnpm --filter @qhse/api docs:generate`                          | OK : revue d'isolation régénérée ; OpenAPI et schéma de base inchangés (aucune route ni migration nouvelle dans ce lot) |

Tests non exécutés : aucun test du dépôt n'est ignoré. La CI GitHub Actions n'a toujours
pas tourné sur GitHub (§ 6) ; le rejeu local reste la preuve acceptée le 2026-12-04.

## 6. Écarts, risques et dette assumée

- **Aucune relecture des workflows par un praticien QHSE.** Les machines à états suivent le prompt maître et la matrice de `docs/ROLES-PERMISSIONS.md`, mais leurs étapes, leurs motifs obligatoires et leurs règles de séparation des tâches n'ont été confrontés à aucune pratique de terrain. **Risque** : un enchaînement juste techniquement peut être inadapté sur site (ex. : qui peut rejeter un incident, si une enquête est exigée pour une gravité donnée, délais de vérification d'efficacité). À faire avant tout pilote.
- **Contenus de démonstration provisoires (D-10 sans réponse)** : classification des incidents, matrice de risques, checklists et définitions de KPI sont des propositions « DÉMO … (à valider) ». Elles illustrent les moteurs ; ce ne sont pas des références métier.
- **D-04 sans réponse** : aucun client pilote ni module prioritaire n'a orienté la Phase 2 ; l'ordre de la Phase 3 reste celui du prompt maître.
- **P2-17 reporté** : aucune notification d'affectation ni de rappel d'échéance. Les retards se voient dans les listes et sur le tableau de bord. Dépend de D-03 en Phase 3.
- **Toujours ouverts depuis la Phase 1** :
  - P1-09 (MFA) non livré, en attente de D-09 : à trancher avant tout pilote réel ;
  - CI jamais exécutée sur GitHub (pas de `main`, aucune pull request) ;
  - aucun antivirus sur les fichiers déposés (ADR 0008) ;
  - D-01 (hébergement, lois sur les données), D-06 (durées de conservation, aucune purge), D-13 (provisionnement des tenants) ;
  - aucune image Docker de production de l'API (elle devra copier `apps/api/assets/` pour les PDF).
- **Écarts connus de l'interface** : le champ « mois » est le contrôle natif du navigateur, dont le libellé suit la langue du navigateur et non celle du profil ; les sites des heures travaillées sont triés selon la collation de la base (« DÉMO Énergie » après « DÉMO Services »).
- **Pas de taux de gravité ni de jours perdus** : la classification de démonstration n'a pas ces attributs (`docs/KPI.md`).
- **Pas de mobile ni de hors ligne** : prévus en Phase 5. Le web est utilisable sur téléphone, mais il exige le réseau.

## 7. Validation demandée

1. **Valider la Phase 2** et autoriser l'ouverture de la Phase 3 (opérations industrielles : permis de travail, JSA, consignations, audits, formations, EPI, sous-traitants, gestion documentaire avancée).
2. **Relecture des workflows par un praticien QHSE** — options :
   - (a) relecture avant d'ouvrir la Phase 3, à partir de la matrice `docs/ROLES-PERMISSIONS.md` et d'une démonstration sur `pnpm demo:seed`. **Recommandé** : les workflows de la Phase 3 (permis, consignations) reposeront sur les mêmes principes ;
   - (b) ouvrir la Phase 3 et faire la relecture avant le premier pilote, en acceptant de reprendre des workflows ensuite.
3. **D-04** (client pilote et modules prioritaires) : sa réponse fixerait l'ordre des lots de la Phase 3.
4. **D-10** : valider ou remplacer les contenus « DÉMO » (classification, matrice, checklists, KPI).
5. **Rappels** avant tout pilote réel : D-09 (MFA), D-01 (hébergement), D-06 (conservation), D-03 (canaux de notification, P2-17).

## 8. Réponses reçues (2026-12-06)

- **Phase 2 validée**, ouverture de la Phase 3 autorisée.
- **Relecture des workflows par un praticien QHSE : option (b)**. La Phase 3 s'ouvre ; la relecture aura lieu avant le premier pilote, en acceptant de reprendre des workflows ensuite.
- **D-04 et D-10 : sans réponse.** La Phase 3 suit l'ordre du prompt maître ; les contenus de démonstration restent « DÉMO … (à valider) ».
- La Phase 3 est découpée en lots dans `docs/BACKLOG.md` ; quatre décisions nouvelles sont ouvertes (D-14 à D-17), chacune avec une hypothèse provisoire sûre.
