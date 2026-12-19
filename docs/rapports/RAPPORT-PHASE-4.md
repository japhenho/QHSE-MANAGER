# Rapport de fin de Phase 4 — Environnement et équipements

Date : 2026-12-18. Branche : `claude/amazing-franklin-l9ls6i`. Statut : **livrée, en attente
de validation humaine**. Aucun lot de la Phase 5 n'est ouvert. P3-14 (notifications) reste
bloqué par D-03.

## 1. Objectif de la phase

Livrer, sur le socle des Phases 1 à 3 :

- le registre des équipements critiques, leurs contrôles périodiques et l'étalonnage des
  instruments de mesure ;
- l'identification des équipements par étiquette QR ;
- les déchets (types, registre de production, enlèvements et bordereaux) ;
- les déversements, les émissions et rejets, les consommations ;
- les indicateurs environnementaux dans le moteur de KPI.

Le prompt maître ne fixe pas de critère de sortie pour cette phase. Le critère ci-dessous a
été **proposé** à l'ouverture (`docs/BACKLOG.md`, Phase 4) : il est à confirmer.

## 2. Critères de sortie

| Critère proposé (backlog P4-11)                                                                                                                                                                                              | Statut         | Preuve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un équipement critique dont un contrôle obligatoire est échu, ou dont le dernier résultat est non conforme, est indisponible au jour de son site, sans que ce statut soit jamais écrit, jusqu'à un nouveau résultat conforme | **Atteint**    | `apps/api/test/phase4-exit.e2e-spec.ts`, premier test, sur une horloge de serveur factice. Une pompe critique a un contrôle obligatoire dû demain : disponible. Deux jours plus tard : indisponible (`check_overdue`). Un contrôle non conforme : toujours indisponible (`nonconforming`). Un contrôle conforme : disponible. Entre-temps, la ligne de l'équipement en base garde son statut `IN_SERVICE` et sa version : la disponibilité se déduit, elle n'est jamais écrite.                                                              |
| Même règle pour l'étalonnage d'un instrument de mesure                                                                                                                                                                       | **Atteint**    | Deuxième test : un manomètre jamais étalonné est indisponible (`calibration_missing`) ; étalonné hors tolérance, il l'est encore (`out_of_tolerance`) ; étalonné dans la tolérance, borne comprise, il devient disponible.                                                                                                                                                                                                                                                                                                                   |
| Le QR code mène à la fiche pour un utilisateur autorisé, et à la réponse d'un équipement inconnu pour un autre site ou un autre tenant                                                                                       | **Atteint**    | Troisième test : l'étiquette ne contient pas le numéro de l'équipement ; un technicien du site la résout ; un administrateur du tenant B et un utilisateur du site S2 détenant toutes les permissions reçoivent exactement la réponse d'une étiquette inconnue (`404`, même corps à l'identifiant de requête près).                                                                                                                                                                                                                          |
| Un bordereau de déchets ne se clôt qu'une fois la réception saisie avec son justificatif, par un collecteur qualifié                                                                                                         | **Atteint**    | Quatrième test : l'enlèvement est refusé tant que le collecteur n'est pas qualifié (`collector_not_cleared`) ; qualifié par l'administrateur, il est accepté. La réception est refusée sans saisie (`receipt_missing`), la clôture sans justificatif (`receipt_file_required`) ; avec le fichier, le bordereau est clôturé.                                                                                                                                                                                                                  |
| Un relevé au-delà de la valeur limite en vigueur ce jour-là est signalé et devient une source d'action                                                                                                                       | **Atteint**    | Cinquième test : une limite de 10 est en vigueur ; un relevé de 12 est `EXCEEDED` et `actionable`, un relevé de 5 `WITHIN`. Une limite relevée à 20 depuis un jour antérieur ne change pas le dépassement passé. Une action corrective se crée depuis le relevé en dépassement (source `EMISSION_READING`, son numéro) ; depuis le relevé conforme, `404`.                                                                                                                                                                                   |
| Le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien                                                                                                                                                | **Atteint**    | Deux tests : un utilisateur du tenant B, puis un utilisateur du site S2, chacun avec **toutes** les permissions de la phase, appellent 18 routes sur ce que le scénario a produit (équipement, historique, modification, transition, étiquette, contrôles, étalonnages, lot, bordereau, historique, PDF, transition, justificatif, point de mesure, limite, relevé, action depuis le relevé) : toutes répondent `404` `NOT_FOUND`, et aucune des 7 listes ne mentionne ces enregistrements. Un dernier test relit la base : rien n'a changé. |
| Revue d'isolation à jour                                                                                                                                                                                                     | **Atteint**    | `docs/REVUE-ISOLATION.md` (table générée et vérifiée par un test) : 396 routes, toutes avec un test de permission, toutes sauf 3 exemptées (sans donnée de tenant) avec un test d'isolation. Le scénario de sortie y est cité sur les 23 routes qu'il rejoue. Constats au § 4.                                                                                                                                                                                                                                                               |
| Relecture des workflows par un praticien QHSE                                                                                                                                                                                | **Non faite**  | Reportée avant le premier pilote (décision du 2026-12-10). Écrit comme risque au § 6.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Rapport de phase, arrêt et attente de validation                                                                                                                                                                             | **Ce rapport** | Aucun lot de la Phase 5 n'est commencé.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 3. Lots

| Lot   | Objet                                                            | Statut                     |
| ----- | ---------------------------------------------------------------- | -------------------------- |
| P4-01 | Registre des équipements critiques                               | Livré (D-20 provisoire)    |
| P4-02 | Contrôles périodiques et maintenance HSE des équipements         | Livré (D-20 provisoire)    |
| P4-03 | Étalonnages des instruments de mesure                            | Livré                      |
| P4-04 | QR codes et traçabilité des équipements                          | Livré (D-19 provisoire, A) |
| P4-05 | Déchets : référentiel des types et registre de production        | Livré (D-18 provisoire, A) |
| P4-06 | Déchets : enlèvements et bordereaux de suivi                     | Livré (D-18 provisoire, A) |
| P4-07 | Déversements                                                     | Livré                      |
| P4-08 | Émissions et rejets : points de mesure, valeurs limites, relevés | Livré (D-18 provisoire, A) |
| P4-09 | Consommations : eau, énergie, carburant                          | Livré (D-18 provisoire, A) |
| P4-10 | Indicateurs environnementaux                                     | Livré (D-18 provisoire, A) |
| P4-11 | Clôture : scénario de sortie, revue d'isolation, rapport         | Livré (ce rapport)         |

Ce que la phase apporte, en bref :

- **Équipements** : registre par site, criticité, états motivés et réforme définitive ;
  plans de contrôle et contrôles en ajout seul, échéances recalculées par la base ;
  étalonnages avec écarts décimaux exacts ; disponibilité déduite au jour du site.
- **Étiquettes QR** : jeton aléatoire sans identifiant, résolu après connexion seulement ;
  planche PDF ; régénération motivée.
- **Déchets** : types du tenant, lots `DEC-0001`, stock exact, bordereaux `ENL-0001` avec
  collecteur qualifié le jour de l'enlèvement, réception, écart motivé, justificatif.
- **Déversements** `DEV-0001` : étapes jusqu'à la clôture, photos, source d'action.
- **Émissions** : paramètres, points, limites datées en ajout seul, relevés `MES-0001`
  comparés par la base à la limite du jour, instrument et son étalonnage figés, source
  d'action en dépassement.
- **Consommations** : une case par site × mois × poste, « non saisi » jamais zéro, import
  tout ou rien, validation mensuelle.
- **Indicateurs environnementaux** : cinq mesures nouvelles ; une consommation manquante
  rend l'indicateur non calculable avec la liste des cases.

### Livré par P4-11

- **Scénario de sortie de phase** (`phase4-exit.e2e-spec.ts`, 8 tests), sur des comptes
  dédiés à chaque rôle, tous limités au site S1 (technicien, gestionnaire des déchets,
  environnement, actions correctives) ; et, pour les rejeux, un utilisateur du site S2 et
  un du tenant B détenant toutes les permissions.
- **Correction** trouvée par ce scénario : la date de création d'un relevé d'émission
  était laissée à l'horloge de la base, alors que le service juge « pas dans le futur » à
  l'horloge du serveur et que le déclencheur refait ce contrôle sur cette date. Les deux
  horloges se confondent en production, mais la règle du dépôt (une seule horloge, celle
  du serveur) n'était pas respectée ; les lots de déchets et les déversements l'étaient
  déjà. Corrigé (`fix(api)`), sans migration.
- **Revue d'isolation mise à jour** (§ 4).

## 4. Revue d'isolation : constats de la Phase 4

- **396 routes** : 9 publiques, 19 de session, 75 exigeant une permission sur tout le
  tenant, 293 limitées au périmètre ; la Phase 3 en comptait 300.
- Les référentiels du tenant (catégories d'équipement, types de contrôle, types de
  déchets, paramètres d'émission, postes de consommation) se lisent par une route de
  session : liste vide pour qui n'a aucun droit, plutôt qu'un `403`.
- Aucune route publique nouvelle : une étiquette QR se résout après connexion seulement,
  et répond hors de portée comme une étiquette inconnue.
- Ni la disponibilité d'un équipement ni l'état d'un étalonnage ne sont écrits par le
  service : la base recalcule échéances et résultats, le service déduit la disponibilité
  au jour du site.
- Les modules se lisent entre eux par leurs services publics (`FOREIGN_TABLES`) ; les
  justificatifs, rapports et photos ne passent jamais par `/files`.

## 5. Commandes exécutées le 2026-12-18

| Commande                                                         | Résultat                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                             |
| `pnpm test`                                                      | OK : shared 388, API 552, web 577                              |
| `pnpm test:e2e` (PostgreSQL 16, MinIO)                           | OK : 851 tests, 57 suites (dont sortie de Phase 4 : 8)         |
| `pnpm --filter @qhse/api docs:generate`                          | OK : revue d'isolation régénérée ; OpenAPI et schéma inchangés |
| Migrations                                                       | 46, aucune nouvelle dans ce lot                                |

Tests non exécutés : aucun test du dépôt n'est ignoré. La CI GitHub Actions n'a toujours
pas tourné sur GitHub (§ 6).

## 6. Écarts, risques et dette assumée

- **Aucune relecture des workflows par un praticien QHSE** (reportée avant le premier
  pilote). La Phase 4 ajoute des règles qui engagent la conformité : ce qui rend un
  équipement indisponible, qui peut clôturer un bordereau, la comparaison d'un relevé à
  sa limite. **Risque** : une règle juste techniquement peut être inadaptée sur site.
- **Aucun contenu réglementaire** (D-18, option A provisoire) : ni nomenclature de
  déchets, ni valeur limite légale, ni facteur d'émission ou de conversion. Le client doit
  saisir ses propres types, limites (avec leur origine) et postes. Les indicateurs
  additionnent les quantités dans l'unité du tenant, sans conversion : un ratio d'intensité
  (par heure, par tonne produite) n'existe pas encore.
- **Hypothèses provisoires sans réponse** :
  - D-19 : étiquette QR résolue après connexion seulement ; aucune page publique pour un
    sous-traitant ou un inspecteur sans compte ;
  - D-20 : aucune GMAO ; plans et contrôles saisis dans la plateforme ;
  - D-03, D-04, D-10, D-14 à D-17 : comme en Phase 3.
- **P3-14 bloqué par D-03** : aucune notification d'échéance de contrôle, d'étalonnage ou
  de dépassement ; les échéances se voient dans les listes « dues » et le tableau de bord.
- **Parcours réel dans un navigateur non fait** pour les lots de la Phase 4 : les écrans
  sont couverts par leurs tests de composants (FR/EN, droits, erreurs), pas par une
  vérification à l'écran ni sur téléphone. Le scan d'une étiquette n'a pas été essayé avec
  un vrai téléphone.
- **Toujours ouverts depuis les phases précédentes** :
  - P1-09 (MFA) non livré, en attente de D-09 : à trancher avant tout pilote réel ;
  - CI jamais exécutée sur GitHub (pas de `main`, aucune pull request) ;
  - aucun antivirus sur les fichiers déposés (ADR 0008) ;
  - D-01 (hébergement), D-06 (conservation, aucune purge), D-13 (provisionnement) ;
  - aucune image Docker de production de l'API.
- **Pas de mobile ni de hors ligne** : prévus en Phase 5. Contrôles, relevés et
  déversements se saisissent aujourd'hui en ligne seulement.

## 7. Validation demandée

1. **Confirmer le critère de sortie proposé** (§ 2) et **valider la Phase 4**, puis
   autoriser l'ouverture de la Phase 5 (mobile et hors ligne).
2. **Relecture des workflows par un praticien QHSE**, en priorité la disponibilité des
   équipements, les bordereaux de déchets et la comparaison des relevés aux limites, à
   partir de `docs/ROLES-PERMISSIONS.md` et d'une démonstration sur `pnpm demo:seed`.
3. **D-18 à D-20** : confirmer ou remplacer les hypothèses provisoires ci-dessus.
4. **D-03** (canaux de notification) : sa réponse débloque P3-14.
5. **Rappels** avant tout pilote réel : D-09 (MFA), D-01 (hébergement), D-06
   (conservation).

## 8. Réponses reçues (2026-12-19)

- **Phase 4 validée**, ouverture de la Phase 5 autorisée. La réponse reçue est « La suite », donnée à la question « Valides-tu la Phase 4 pour que j'ouvre la Phase 5 ? » ; elle est lue comme une validation. Le critère de sortie proposé (§ 2) est tenu pour confirmé.
- **Relecture des workflows par un praticien QHSE :** toujours prévue avant le premier pilote (option (b) du 2026-12-10).
- **D-03, D-18, D-19 et D-20 : sans réponse.** Leurs hypothèses provisoires restent appliquées ; P3-14 reste bloqué.
- La Phase 5 est découpée en lots dans `docs/BACKLOG.md`. Elle s'appuie sur trois ADR proposés (0011 à 0013) et sur une décision nouvelle, D-21, qui a une hypothèse provisoire.
