# Indicateurs (KPI) — dictionnaire en configuration

Lot P2-13, décision D-11 (tranchée le 2026-12-06). Ce document décrit **ce que le moteur sait mesurer** et **les définitions candidates** livrées dans le seul jeu de démonstration. Aucune définition n'est une norme : chaque organisation valide ou réécrit les siennes. Le code ne contient **aucune formule d'indicateur ni aucun facteur** : il ne connaît que les mesures ci-dessous et trois manières de les combiner.

## Ce qu'est une définition

Une définition appartient au tenant (`kpi_definitions`). Elle porte un **code** unique dans le tenant (lettres majuscules, chiffres, `-`, `_` ; immuable) et une suite de **versions** (`kpi_definition_versions`), immuables. Le contenu d'une version (`kpiDefinitionContentSchema`, `packages/shared/src/kpi.ts`) :

| Champ         | Sens                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Nom en français et en anglais (les deux obligatoires).                                                                           |
| `unit`        | Unité affichée, en français et en anglais (« par million d'heures », « % »…).                                                    |
| `kind`        | `LEADING` (indicateur avancé : prévention) ou `LAGGING` (indicateur de résultat : événements).                                   |
| `formula`     | `COUNT`, `RATE` ou `PERCENTAGE` (ci-dessous).                                                                                    |
| `numerator`   | Une mesure de comptage.                                                                                                          |
| `denominator` | Aucune pour `COUNT` ; les heures travaillées pour `RATE` ; une mesure de comptage pour `PERCENTAGE`.                             |
| `factor`      | Pour `RATE` seulement : nombre d'heures de référence (200 000, 1 000 000…). **Aucune valeur par défaut** : le tenant le choisit. |
| `decimals`    | Décimales affichées, de 0 à 4.                                                                                                   |

Une définition incohérente est refusée (`kpiDefinitionGaps`) : un nombre sans dénominateur ni facteur, un taux sur les heures avec un facteur, un pourcentage entre deux comptages sans facteur, jamais les heures au numérateur.

### Formules

- `COUNT` : le numérateur seul.
- `RATE` : numérateur × facteur ÷ heures travaillées.
- `PERCENTAGE` : numérateur × 100 ÷ dénominateur.

### Mesures

Chaque mesure est prise **par le service de son domaine**, sur les sites du périmètre de l'utilisateur et les mois de la période, chaque mois lu **dans le calendrier du site** (fuseau du site).

| Mesure                | Ce qui est compté                                                                                                                                                                           | Options                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `INCIDENTS`           | Incidents survenus dans la période (date de l'événement), déclarés et non rejetés (ni brouillon, ni rejeté). La qualification l'emporte sur la déclaration (type qualifié, gravité réelle). | `eventTypes`, `severities` : codes de la classification du tenant ; liste vide = tous. Un code inconnu est refusé.                              |
| `ACTIONS_DUE`         | Actions CAPA dont l'échéance tombe dans la période, non annulées.                                                                                                                           | `completedOnTime` : seulement celles réalisées (réalisée, vérifiée ou clôturée) au plus tard le jour de l'échéance, dans le calendrier du site. |
| `INSPECTIONS_PLANNED` | Inspections planifiées dans la période, non annulées.                                                                                                                                       | `completed` : seulement celles terminées ou clôturées.                                                                                          |
| `WORKED_HOURS`        | Heures travaillées (P2-12) ; dénominateur seulement.                                                                                                                                        | `population` : `ALL`, `OWN_STAFF` ou `CONTRACTORS`.                                                                                             |

## Versions et périodes

- Modifier une définition crée une **version** qui s'applique **à partir de son mois** (`effectiveFrom`, `AAAA-MM`), jamais avant celui de la version précédente.
- Une période (de 1 à 24 mois) est calculée avec **la version en vigueur à son dernier mois** : refaire le calcul d'une période passée donne le même résultat qu'à l'époque, même après une nouvelle version.
- Une définition s'**archive** (elle n'est plus calculée) et se **restaure** ; rien ne se supprime (déclencheurs).

## « Non calculable », jamais zéro

Chaque résultat renvoie la version utilisée (avec son contenu), la période, les sites mesurés, le numérateur et le dénominateur. Sans valeur, il porte sa raison :

| Raison             | Quand                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_version`       | Aucune version n'est en vigueur au dernier mois de la période.                                                                                                    |
| `no_site`          | Le périmètre de l'utilisateur ne contient aucun site.                                                                                                             |
| `future_period`    | La période se termine après le mois en cours d'au moins un site.                                                                                                  |
| `hours_missing`    | Une case d'heures (site × mois × population) n'est pas saisie ; la liste des cases manquantes accompagne le résultat (50 au plus). Une case saisie à zéro compte. |
| `denominator_zero` | Le dénominateur vaut zéro.                                                                                                                                        |

Un numérateur à zéro sur un dénominateur positif est un vrai zéro (0 %).

## Définitions candidates du jeu de démonstration

Écrites par `pnpm demo:seed` seulement (jamais dans un tenant créé autrement), nommées « DÉMO … (à valider) », version 1 en vigueur depuis janvier de l'année précédente. **À valider par l'organisation** ; elles illustrent le moteur, pas une norme.

| Code               | Nom                                             | Nature   | Calcul                                                                 |
| ------------------ | ----------------------------------------------- | -------- | ---------------------------------------------------------------------- |
| `DEMO-TF`          | Taux de fréquence des accidents                 | Résultat | Incidents de type `ACCIDENT` × 1 000 000 ÷ heures (toutes populations) |
| `DEMO-TF200K`      | Taux de fréquence des accidents, base 200 000 h | Résultat | Incidents de type `ACCIDENT` × 200 000 ÷ heures (toutes populations)   |
| `DEMO-NEARMISS`    | Presqu'accidents déclarés                       | Avancé   | Nombre d'incidents de type `NEAR_MISS`                                 |
| `DEMO-CAPA-ONTIME` | Actions réalisées dans les délais               | Avancé   | Actions échues réalisées à temps × 100 ÷ actions échues                |
| `DEMO-INSPECTIONS` | Inspections réalisées                           | Avancé   | Inspections planifiées réalisées × 100 ÷ inspections planifiées        |

Les deux taux de fréquence existent pour montrer que le facteur est une donnée du tenant : sur les mêmes données, ils donnent des valeurs dans un rapport de 5.

## Ce que le moteur ne fait pas encore

- Pas de distinction « accident avec arrêt » ni de jours perdus : la classification de démonstration (D-10) n'a pas de tels attributs. Un tenant peut filtrer par types et gravités de sa propre classification.
- Pas de taux de gravité (jours perdus) ni de mesure de formation, d'audit ou de sous-traitant détaillé (Phase 3).
- Le tableau de bord (P2-14) affiche ces résultats avec leurs **mois** : chaque mois est calculé avec la version alors en vigueur, un mois non calculable garde sa raison. Chaque mesure mène à ses enregistrements (`GET /kpi/records`), listés seulement sur les sites où l'on lit aussi le domaine.

## Accès

`kpi:read` (limitable au site) : lire les définitions (configuration du tenant entier) et les résultats, mesurés sur les seuls sites où la permission est détenue. `kpi:manage` (tout le tenant) : créer, versionner, archiver et restaurer. Détail : `docs/ROLES-PERMISSIONS.md`, § « Indicateurs ».
