# ADR 0010 — Exports PDF : fiche écrite par le serveur avec PDFKit, police Barlow embarquée

- **Statut :** Accepté — mis en œuvre et vérifié par le lot **P2-16**.
- **Date :** 2026-12-05.
- **Références :** prompt maître (exports, honnêteté des contenus) ; ADR 0005 (journal d'audit) ; ADR 0007 (périmètres) ; ADR 0009 (exports CSV/XLSX) ; `docs/BACKLOG.md`, lot P2-16.

## Contexte

Une fiche d'incident, un rapport d'enquête ou une fiche d'action doit pouvoir sortir de l'application : transmise à un client, archivée, imprimée sur site. Le PDF doit être produit sans service externe (installation privée, connectivité faible), fonctionner dans l'image de l'API, s'écrire en français ou en anglais, rendre correctement les accents, et dire honnêtement ce qu'il est : un état du dossier à un instant, avec son auteur, et la mention « DÉMO » pour des données de démonstration. Il ne doit laisser croire à aucune certification ni garantie de conformité.

## Décision

1. **Une route par document**, lue comme la route de détail : `GET /incidents/:id/pdf` et `GET /capa/:id/pdf` exigent la permission de lecture du domaine sur le site du dossier (`{ scoped: true }`) ; `GET /investigations/:id/pdf` suit la visibilité d'une enquête (périmètre ou équipe, `@AuthenticatedOnly()`). Hors périmètre, hors tenant ou inconnu : `404`, réponse identique. Aucune permission nouvelle : qui peut lire la fiche peut l'imprimer.
2. **Paramètre** : `locale=fr|en` (français par défaut), validé par `pdfParamsSchema` (`packages/shared/src/pdf.ts`) ; une autre valeur répond `400` sans rien tracer.
3. **Lecture et audit dans une unité de travail.** Le service lit la vue de détail et l'historique, l'auteur (e-mail) et le nom du tenant, puis écrit `<domaine>.pdf_generated` (`incident`, `investigation`, `capa`) avec la langue dans `metadata`. La mise en page a lieu après la transaction. La génération apparaît ensuite dans l'historique du dossier, côté web comme dans le PDF suivant.
4. **Contenu obligatoire** sur chaque document : titre du document, numéro du dossier, statut « au » moment de la génération, date de génération dans le fuseau du site avec le décalage, auteur de la génération ; en pied de **chaque page** : numéro, génération, « Page n / N ». Un tenant de démonstration (nom commençant par « DÉMO », comme le nomme `pnpm demo:seed`) reçoit un bandeau en tête et une mention en pied de chaque page. Aucun libellé ne parle de certification, de garantie ni de conformité (test sur tous les libellés FR/EN).
5. **Libellés côté serveur** (`apps/api/src/pdf/pdf-labels.ts`), FR et EN de même forme (test), réutilisant les libellés de statuts et d'énumérations des exports (`EXPORT_LABELS`). Les valeurs multilingues du tenant (classification) sont écrites dans la langue demandée, sinon dans une autre, sinon par leur code.
6. **Mise en page séparée du métier** : chaque module construit un `RecordPdf` (sections de champs, de texte, de listes et d'entrées datées) à partir de sa vue ; `record-pdf.ts` seul le dispose sur des pages A4.
7. **Nom de fichier** : `incident-INC-0001.pdf`, `enquete-ENQ-0001.pdf`, `action-ACT-0001.pdf` (`investigation-…` en anglais), en `Content-Disposition`.
8. **Côté web**, un bouton « PDF » dans l'en-tête des trois fiches (pas sur un brouillon d'incident) demande le fichier avec le jeton en mémoire (`apiDownload`), dans la langue de l'interface, l'enregistre (`browser.save`) puis relit l'historique.

## Choix de PDFKit et de la police

| Critère       | PDFKit 0.21.0 (retenu)                                                                                                     |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Licence       | MIT                                                                                                                        |
| Maintenance   | version 0.21 publiée en 2026                                                                                               |
| Poids         | ≈ 4,8 Mo installé ; dépendances : `fontkit`, `linebreak`, `fflate` (déjà présente), `png-js`, `@noble/*`                   |
| Ce qu'il fait | texte avec coupure de lignes, polices TrueType embarquées (sous-ensembles), pages en mémoire tampon pour les pieds de page |

**Police : Barlow** (Regular et Bold, SIL Open Font License 1.1, `apps/api/assets/fonts/OFL.txt`), déjà la police de l'interface (ADR 0006). Les fichiers TTF sont versionnés dans l'API (≈ 200 Ko) et lus une fois : aucune police système n'est nécessaire.

**Limite connue** : Barlow couvre le latin et le latin étendu (français, anglais, langues d'Afrique centrale écrites en latin). Un caractère hors de cette couverture (flèches, émojis, écritures non latines) s'imprime comme un glyphe vide. C'est pourquoi les transitions de l'historique s'écrivent avec des mots (« Brouillon vers Soumis ») et un test vérifie que chaque libellé est rendu. Ajouter une écriture demandera une police de repli.

## Vérification dans un conteneur

Il n'existe pas encore d'image Docker de production de l'API (le dépôt ne contient que le Compose de PostgreSQL et MinIO). Le moteur compilé (`apps/api/dist/pdf`) a été exécuté dans un conteneur `node:22-slim` (Debian 12, **aucune police système**, `--network none`) : PDF FR et EN produits, relus par PDF.js, accents (« Égouttures », « œuvre », « Ŝ », « « … » »), statut, fuseau, auteur et mention « DÉMO » présents (`docs/PROGRESS.md`, lot P2-16). L'image de l'API, quand elle sera écrite, devra copier `apps/api/assets/`.

## Alternatives envisagées

| Option                                             | Raison du rejet                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| HTML rendu par un navigateur sans tête (Chromium)  | Un navigateur complet dans l'image de l'API (poids, bibliothèques système, surface d'attaque) pour trois fiches. |
| Bibliothèque PDF de bas niveau sans mise en page   | La coupure des lignes et des pages serait à écrire et à maintenir.                                               |
| Service de génération externe                      | Exclu par le besoin (installation privée, connectivité faible, données sensibles).                               |
| Polices standard PDF (Helvetica) sans embarquement | Encodage limité (WinAnsi) : « œ », « Ŝ » et les guillemets typographiques ne sont pas garantis.                  |

## Conséquences

- Un nouveau document PDF demande : ses libellés FR/EN dans `pdf-labels.ts` (et l'événement `pdf_generated` dans l'historique web), une fonction `…Pdf` dans son module, la méthode `pdf` du service (lecture + `pdfAuditEntry` dans la même unité de travail), la route `GET …/:id/pdf`, la revue d'isolation et les tests de `pdf.e2e-spec.ts`.
- Un PDF est produit en mémoire à chaque demande ; il n'est ni stocké ni mis en cache.
- La mention « DÉMO » dépend du nom du tenant : un tenant réel ne doit jamais être nommé « DÉMO… ».
