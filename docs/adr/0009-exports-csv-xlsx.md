# ADR 0009 — Exports CSV et XLSX : même requête que la liste, fichiers écrits par le serveur, `fflate` pour le XLSX

- **Statut :** Accepté — mis en œuvre et vérifié par le lot **P2-15**.
- **Date :** 2026-12-05.
- **Références :** prompt maître (exports, sécurité) ; ADR 0002 (isolation) ; ADR 0005 (journal d'audit) ; ADR 0007 (périmètres) ; `docs/BACKLOG.md`, lot P2-15.

## Contexte

Les utilisateurs veulent sortir les listes (incidents, actions, risques, inspections) dans un tableur, avec les filtres en cours. Un export est une fuite de données possible : il doit contenir **exactement** ce que l'utilisateur peut lister, ni plus (périmètre, autre tenant) ni moins (troncature silencieuse). Un tableur interprète une cellule commençant par `=` comme une formule (injection de formule). Les fichiers sont ouverts en français comme en anglais, sur des postes Windows avec Excel ou LibreOffice.

## Décision

1. **Une route par liste** : `GET /incidents|capa|risks|inspections/export?format=csv|xlsx&locale=fr|en&…filtres de la liste`. Les filtres sont validés par le schéma de la liste ; les paramètres de pagination sont ignorés (un export contient toutes les pages).
2. **Même requête que la liste.** Chaque service extrait sa clause de liste (`listWhere`) et l'utilise pour la liste et pour l'export, avec le même tri. L'export ajoute l'intersection avec le périmètre de la permission d'export. Un test e2e compare, pour chaque liste, les numéros de l'export à ceux de toutes les pages de la liste, avec et sans filtre.
3. **Permission distincte**, limitable au site : `incident:export`, `capa:export`, `risk:export`, `inspection:export`. Lire ne suffit pas pour exporter. Les quatre sont données au rôle de référence « Responsable QHSE » à la création d'un tenant ; les tenants existants ne les reçoivent pas automatiquement : un administrateur les attribue.
4. **Maximum fixé par le serveur** : `EXPORT_MAX_ROWS` = 5 000 lignes (`packages/shared/src/export.ts`). Le serveur compte d'abord ; au-delà, `422` avec `details.reason = export_too_large`, le nombre et le maximum, **jamais un fichier tronqué**. 5 000 lignes tiennent en mémoire sans difficulté (quelques Mo) ; au-delà, il faut une génération en arrière-plan, hors du périmètre de la Phase 2.
5. **Audit** : chaque export écrit `<domaine>.exported` (`incident`, `capa`, `risk`, `inspection`) dans la même unité de travail que la lecture, avec le format, la langue, les filtres envoyés (valeurs simples, sans pagination) et le nombre de lignes. L'acteur vient du contexte.
6. **Contenu.** En-têtes et valeurs énumérées (statuts, types, priorités, oui/non) dans la langue demandée, par une table partagée (`EXPORT_LABELS`, test de complétude FR/EN). Un instant est écrit dans le fuseau **du site de la ligne** avec son décalage (`14/11/2026 00:30 UTC+1`) ; un jour du calendrier du site (échéance, date prévue) est écrit sans heure. Le nom du fichier est `<liste>-<AAAA-MM-JJ>.<format>` (`actions`, `risques`… en français).
7. **Neutralisation des formules** : une cellule de texte commençant par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot est précédée d'une apostrophe (`neutralizeCell`, partagée). Elle s'applique en CSV comme en XLSX.
8. **CSV écrit sans dépendance** : UTF-8 avec BOM (Excel lit alors les accents), séparateur **point-virgule** (celui qu'attend un tableur réglé en français, où la virgule est le séparateur décimal), fins de ligne CRLF, champs entre guillemets quand ils contiennent `"`, `;` ou un saut de ligne (RFC 4180).
9. **XLSX écrit à la main, compressé par `fflate`.** Le classeur minimal (types de contenu, relations, classeur, styles, une feuille) est produit par `apps/api/src/exports/spreadsheet.ts`. Le texte est en chaînes en ligne (`inlineStr`) : aucune cellule n'est une formule, et la neutralisation s'applique en plus pour un copier-coller. Les nombres restent des nombres ; la ligne d'en-tête est en gras et figée ; les caractères interdits par XML sont retirés.
10. **Côté web**, le fichier est demandé avec le jeton d'accès en mémoire (`apiDownload`), jamais par un lien portant un secret, puis enregistré sous le nom donné par le serveur. Un refus `export_too_large` est expliqué avec le nombre et le maximum.

## Choix de `fflate`

| Critère       | `fflate` 0.8.3 (retenu)                              | `exceljs` 4.4.0                                                        |
| ------------- | ---------------------------------------------------- | ---------------------------------------------------------------------- |
| Licence       | MIT                                                  | MIT                                                                    |
| Maintenance   | dernière publication en 2026 ; aucune dépendance     | dernière version publiée en décembre 2024 ; une dizaine de dépendances |
| Poids         | ≈ 800 Ko décompressé, une seule bibliothèque         | ≈ 21 Mo décompressé avec ses dépendances                               |
| Ce qu'il fait | compression ZIP (et lecture, utilisée par les tests) | lecture et écriture complètes de classeurs, styles, formules           |

Un export n'a besoin que d'écrire une feuille de texte et de nombres. Écrire les quelques parties XML est court, testé, et évite une dépendance lourde ; la compression ZIP, elle, ne s'écrit pas à la main. `fflate` est aussi utilisée par les tests pour relire les fichiers produits.

## Alternatives envisagées

| Option                                               | Raison du rejet                                                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `exceljs` ou `xlsx` (SheetJS)                        | Poids et dépendances sans usage ; SheetJS n'est plus publié sur le registre npm public.                   |
| Export généré par le navigateur à partir de la liste | Le navigateur n'a qu'une page de la liste ; l'audit et le maximum ne seraient pas imposés par le serveur. |
| Troncature au maximum avec un avertissement          | Contraire au critère « ni moins » : un fichier incomplet passe facilement pour complet une fois sorti.    |
| Séparateur virgule                                   | Excel réglé en français ouvre alors tout dans la première colonne.                                        |
| Génération asynchrone avec lien de téléchargement    | Utile au-delà de quelques milliers de lignes ; exige une file de travaux (non introduite en Phase 2).     |

## Conséquences

- Tout nouveau filtre d'une liste s'applique à son export sans autre code (même `listWhere`) ; le test « mêmes lignes que la liste » le vérifie.
- Une nouvelle liste exportable demande : une permission `…:export`, ses colonnes et libellés dans `EXPORT_COLUMNS` / `EXPORT_LABELS`, une fonction de table dans son module, la route, la revue d'isolation et les tests e2e de `exports.e2e-spec.ts`.
- Au-delà de 5 000 lignes, l'utilisateur doit affiner ses filtres ; la génération en arrière-plan reste à faire si le besoin apparaît.
