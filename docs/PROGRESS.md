# État d'avancement — QHSE MANAGER

Mis à jour à chaque itération. Dernière mise à jour : 2026-12-20.

## Phase en cours

**Phase 5 — Mobile et hors ligne**, ouverte le 2026-12-19. La Phase 4 a été validée par la réponse « La suite » à la demande de validation (`docs/rapports/RAPPORT-PHASE-4.md`, § 8).

- **Lots :** P5-01 à P5-12 dans `docs/BACKLOG.md`.
- **ADR proposés :** 0011 (application mobile, stockage chiffré, jetons sur l'appareil), 0012 (protocole de synchronisation), 0013 (périmètre hors ligne, conflits par type de donnée).
- **Décision nouvelle :** D-21 (périmètre hors ligne, appareils partagés, distribution), dont l'hypothèse provisoire s'applique.
- **Hypothèse provisoire de D-07 :** option A, serveur central et mobile.
- **Relecture QHSE :** toujours reportée avant le premier pilote.
- **Restent ouvertes :** D-03 (P3-14 bloqué), D-04, D-09 (P1-09), D-10, D-14 à D-21.

**Environnement de construction Android :** environnement personnel `qhse-manager` (hôte `dl.google.com` autorisé). Le SDK Android, le JDK 17 et le miroir Maven Central de Google (script d'initialisation Gradle) sont installés dans le conteneur, hors dépôt : à refaire dans un nouveau conteneur (README, ADR 0011).

## Lot en cours

Aucun. P5-06 est livré ; prochain lot ci-dessous.

## Livré et vérifié

- Dépôt initialement vide → monorepo pnpm (`apps/api`, `apps/web`, `packages/shared`), TypeScript strict, ESLint, Prettier, CI GitHub Actions, Docker Compose (PostgreSQL), `.env.example`.
- `packages/shared` : enveloppe d'erreur et codes stables, schéma de pagination avec limite serveur, locales.
- `apps/api` : préfixe `/api/v1`, configuration validée au démarrage, helmet, CORS par liste blanche, logs JSON avec identifiant de requête et masquage des en-têtes sensibles, filtre d'erreurs global, pipe de validation zod, Prisma (aucun modèle), `health/live` et `health/ready`, OpenAPI sur `/api/docs`.
- `apps/web` : shell responsive (barre latérale, tiroir mobile), navigation pilotée par une configuration typée, jetons de design, primitives UI, i18n FR/EN, couche d'appel API typée, page « État du système ».
- Direction visuelle « Salle de contrôle » (modèle A) appliquée au socle web : jetons sombres, polices embarquées, test de contraste (ADR 0006).
- **P1-01** : deux rôles PostgreSQL (propriétaire pour les migrations, exécution pour l'API, sans DDL ni contournement de la RLS), script d'initialisation rejouable `infra/postgres/db-init.sh`, harnais de tests d'intégration (base `*_test`, migrations appliquées, échec franc si la base est injoignable), schéma Prisma réparti par domaine.
- **P1-02** : tables `tenants` et `users` (minimale), RLS activée et forcée, contexte tenant (`runInTenantContext`), point d'accès unique aux données `TenantDatabase.run`, UUID v7, commande `tenant:create`, test de catalogue et test d'architecture. D-02 tranchée (base partagée), ADR 0002 accepté.
- **P1-03** : journal d'audit `audit_events` en ajout seul (privilèges + déclencheurs), heure fixée par la base, écriture dans la transaction métier via `AuditService.record`, isolation par tenant. ADR 0005 accepté ; partitionnement vérifié faisable et reporté.
- **P1-04** : authentification (code d'organisation + e-mail + mot de passe Argon2id), jeton d'accès court, jeton de rafraîchissement rotatif en cookie `HttpOnly` avec détection de réutilisation, verrouillage progressif, limitation de débit, garde global (refus par défaut) qui établit le contexte tenant depuis la session, commande `user:create`, écran de connexion web FR/EN. D-12 tranchée, ADR 0003 accepté.
- **P1-05** : contrôle d'accès par rôles (catalogue de permissions dans le code, rôles composés par chaque entreprise, refus par défaut, évaluation à chaque requête, règles contre l'élévation de privilèges, dernier administrateur protégé), consultation du journal d'audit, écrans web Rôles / Utilisateurs / Journal d'audit, harnais de tests CC-1/CC-2. D-05 tranchée.
- **P1-06** : entreprises, sites (pays, fuseau horaire IANA, devise, validés contre des listes de référence) et départements ; archivage logique sans suppression physique ; écrans web liste + formulaire avec recherche, tri, filtres et avertissement avant perte de saisie.
- **P1-07** : périmètres d'accès — un rôle s'attribue sur toute l'organisation, une entreprise, un site ou un département ; filtrage centralisé (`AccessScope`), hors périmètre = introuvable ; attribution limitée au périmètre de celui qui attribue ; choix du périmètre dans l'écran Utilisateurs (ADR 0007).
- **P1-10** : langue enregistrée sur le profil et appliquée dès la connexion sur tout appareil ; messages d'erreur traduits à partir du code stable ; dates affichées dans le fuseau du site avec le décalage ; montants selon la devise (XAF sans décimales) ; un seul registre des langues, test de complétude FR/EN et ajout d'une langue prouvé avec une langue factice.
- **P1-12** : écritures sûres — clé d'idempotence (une seule exécution même rejouée ou simultanée), identifiant fourni par le client à la création (sans doublon, collision entre tenants indiscernable), conflit de version avec rechargement proposé à l'écran.
- **P1-08** : gestion des comptes — invitation par lien à usage unique (remis à l'administrateur tant qu'aucun e-mail n'est configuré, envoyé en FR/EN par SMTP sinon), activation, désactivation et réactivation avec fermeture des sessions, mot de passe oublié à réponse identique, réinitialisation par un administrateur, changement de son propre mot de passe, politique de mot de passe côté serveur, limitation de débit des routes publiques ; écrans Activation, Réinitialisation, Mot de passe oublié et Mon compte.
- **P1-13** : stockage de fichiers compatible S3 (MinIO), bucket privé ; type reconnu sur le contenu (un exécutable renommé en `.pdf` est refusé), taille maximale et liste de types configurables, nom assaini simple métadonnée, clé générée par le serveur et préfixée par le tenant, empreinte SHA-256 vérifiée avant chaque téléchargement, lien de téléchargement signé par l'API valable 5 minutes et absent des journaux, fichiers immuables, reprise d'un envoi sans doublon ; écran « Fichiers » avec dépôt (progression, annulation, reprise) et téléchargement. **Aucun antivirus** : point d'extension seulement (ADR 0008).
- **P1-14** : documents rattachés à une entreprise ou à un site, numéro lisible attribué par le serveur (`PRO-0001`, séquence par tenant et par type, sans doublon sous 50 créations simultanées, rendu si la création est annulée, jamais réattribué) ; versions successives publiées avec contrôle de version, immuables en base, une seule courante (index unique partiel), anciennes versions téléchargeables avec traçage ; fichiers d'un document accessibles seulement par le document ; écrans Documents (liste, création, fiche avec dépôt de version et historique) en FR/EN. Choix de conception : ADR 0004 « Résultats du lot P1-14 », complément de l'ADR 0008, `docs/ROLES-PERMISSIONS.md`.
- **P1-11** : composants communs accessibles dans `apps/web/src/components/ui` — champs (texte, liste, zone de texte, case à cocher) avec aide et erreur reliées, message d'état, boîte de dialogue modale et confirmation, tableau triable, barre de recherche, états chargement / erreur / vide ; page de démonstration interne `/design-system`, absente du build de production ; écrans Documents et Organisation migrés, confirmation « modifications non enregistrées » devenue une vraie modale. Le build de production ne livre plus la version de développement de React (le `.env` racine fixait `NODE_ENV=development`).
- **P1-15** : clôture de la Phase 1 :
  - jeu de démonstration « DÉMO » (`pnpm demo:seed`), refusé en production ;
  - scénario de sortie de phase de bout en bout ;
  - revue d'isolation des 58 routes, vérifiée par un test (`docs/REVUE-ISOLATION.md`) ;
  - OpenAPI et schéma de base générés et vérifiés (`docs/api/openapi.json`, `docs/SCHEMA-BDD.md`) ;
  - variables d'environnement documentées et vérifiées ;
  - README corrigé après une installation depuis zéro.
- **P2-01** : référentiel de classification des incidents :
  - types d'événement et niveaux de gravité (une seule échelle, pour la gravité réelle et potentielle), définis pour tout le tenant ou pour un site ;
  - code, type et niveau immuables, aucune suppression (déclencheur en base) : une valeur se désactive et se réactive ;
  - libellés exigés en FR et en EN, la langue manquante signalée champ par champ ;
  - résolution sur un site : la valeur du site l'emporte sur celle du tenant, état compris (`resolveClassification`, partagé) ;
  - permissions `incident-classification:read` et `incident-classification:manage` avec périmètre ; une valeur du tenant ne se gère qu'avec le droit sur tout le tenant ;
  - 7 routes, auditées, inscrites à la revue d'isolation (65 routes) ;
  - écran « Classification des incidents » FR/EN : liste filtrable, création, modification, désactivation, valeurs applicables à un site avec leur origine ;
  - jeu « DÉMO » provisoire (5 types, 5 gravités, un type propre au site S1) écrit par le seul seed de démonstration. Règles : `docs/ROLES-PERMISSIONS.md`, § « Classification des incidents ».
- **P2-02** : déclaration d'incident et moteur de machine à états :
  - module technique `workflow` : table déclarative des transitions (état de départ, action, état d'arrivée, permission, condition, motif exigé) ; action non listée `409`, permission ou condition manquante `403`, motif absent `400` ; audit écrit dans la même transaction ; test générique sur toutes les paires d'états ;
  - table `incidents` : numéro `INC-0001` tiré par le serveur, site, date de survenue saisie en heure locale du site et stockée en UTC (date future et heure inexistante refusées), type et gravité applicables au site, titre, description, lieu précis, déclarant ; RLS ; déclencheur : aucune suppression, identité immuable, déclaration figée après soumission ;
  - états `DRAFT` → `SUBMITTED` ; statut changé uniquement par `POST /incidents/:id/transitions` ; brouillon visible de son seul déclarant ; incident soumis visible selon le périmètre ;
  - permissions `incident:read` et `incident:report` avec périmètre ; 7 routes inscrites à la revue d'isolation (72 routes) ;
  - écrans FR/EN : liste filtrable (statut, mes déclarations), déclaration utilisable à 360 px avec brouillon enregistré automatiquement (seuls les champs modifiés, avec la version et une clé d'idempotence), avertissement avant perte de saisie, fiche en lecture seule ;
  - jeu « DÉMO » : deux incidents soumis (S1, S2), droits incidents donnés au chef du site S1. Règles : `docs/ROLES-PERMISSIONS.md`, § « Incidents ».
- **P2-03** : qualification, traitement et clôture des incidents :
  - états `UNDER_REVIEW`, `INVESTIGATING`, `PENDING_CLOSURE`, `CLOSED`, `REJECTED` ; huit transitions documentées dans `src/incidents/incident.workflow.ts` et comparées case par case (état × action) à la table attendue ; rejet, renvoi et réouverture exigent un motif ;
  - qualification (type confirmé, gravité réelle, gravité potentielle, parmi les valeurs du site), auditée avant/après ; la base refuse une qualification incomplète, hors revue ou investigation, ou absente d'un incident en enquête ou clôturé ;
  - séparation des tâches : le déclarant ne clôture pas son propre incident (`separation_of_duties`), sauf sur un site qui l'autorise ; ce réglage, faux par défaut, ne se change qu'avec `organization:manage` sur tout le tenant ;
  - incident clos ou rejeté en lecture seule, réouverture seule avec `incident:reopen` ; historique lu dans le seul journal d'audit ;
  - permissions `incident:qualify`, `incident:close`, `incident:reopen` ; 3 routes nouvelles (historique, qualification, valeurs applicables), 75 routes à la revue d'isolation ; le moteur accepte un code de refus propre à une condition ;
  - écrans FR/EN : actions disponibles avec motif demandé quand il est exigé, qualification, historique, réglage dans la fiche du site. Règles : `docs/ROLES-PERMISSIONS.md`, § « Traitement des incidents ».
- **P2-04** : pièces jointes et photos des incidents :
  - table `incident_attachments` (RLS ; déclencheur : aucune suppression, pièce immuable, retrait unique, rien d'ajouté ni de retiré sur un incident clos ou rejeté, ligne de l'incident verrouillée) ; fichiers dans le stockage P1-13, exclus de `/files` ;
  - 4 routes sous l'incident (liste, ajout multipart, retrait logique, lien signé), qui suivent la visibilité de l'incident ; 79 routes à la revue d'isolation ; reprise d'un envoi sous le même `id` sans doublon ; 20 pièces actives au plus ;
  - audit `incident.attachment_added` (empreinte, type, poids reçu, poids d'origine), `incident.attachment_removed`, `incident.attachment_download_link_issued`, visibles dans l'historique de l'incident ;
  - web : panneau sur la fiche et sur le brouillon enregistré, « Prendre une photo » (appareil arrière sur mobile) ou « Joindre un fichier », photo réduite à 1 920 px et réencodée en JPEG quand cela l'allège, poids avant/après affichés, progression, annulation, reprise ; composants communs `FileChooser` et `ProgressBar` (repris par les écrans Fichiers et Documents). Règles : `docs/ROLES-PERMISSIONS.md`, § « Pièces jointes des incidents ».
- **P2-05** : enquêtes des incidents :
  - tables `investigations` (numéro `ENQ-0001` tiré par le serveur, une seule par incident, ouverte seulement sur un incident `INVESTIGATING`) et `investigation_members` (retrait logique) ; RLS ; déclencheurs : aucune suppression, contenu et équipe modifiables seulement en cours, enquête approuvée immuable, rouverte seulement par un retour motivé tant que l'incident est en enquête ;
  - états `IN_PROGRESS` → `SUBMITTED` → `APPROVED`, retour motivé vers `IN_PROGRESS` ; la soumission est réservée au responsable par une règle sans permission (le moteur l'accepte désormais) et exige un contenu complet ; table comparée case par case ;
  - séparation des tâches : l'approbateur n'a jamais été dans l'équipe, sauf sur un site qui l'autorise (second réglage du site, tenant entier seulement) ;
  - incident : `propose_closure` depuis `INVESTIGATING` exige une enquête approuvée (`409` `investigation_not_approved`, vérifié aussi en base) ;
  - accès : lecteurs des incidents du site, plus l'équipe (même hors périmètre) jusqu'à l'approbation, puis `404` ; permissions `investigation:manage` et `investigation:approve` (Responsable QHSE) ; 8 routes, 87 à la revue d'isolation ;
  - écrans FR/EN : bloc « Enquête » sur la fiche de l'incident, liste (dont « mes enquêtes »), fiche (équipe, chronologie en heure du site, causes, conclusions, actions avec motif, historique). Règles : `docs/ROLES-PERMISSIONS.md`, § « Enquêtes ».
- **P2-06** : actions correctives et préventives (CAPA), création, affectation, suivi :
  - table `capa_actions` (numéro `ACT-0001` tiré par le serveur, type, priorité jusqu'à « critique », titre, description, site, responsable, échéance en date du calendrier du site, source facultative) ; RLS ; déclencheur : aucune suppression, création à l'état `OPEN` seulement, identité, site et source immuables, seule transition `OPEN` → `IN_PROGRESS` ;
  - source = couple (type, identifiant) sans clé étrangère ; seul type : `INCIDENT`, validé par le service public des incidents (`IncidentsService.actionSource`) : incident invisible, d'un autre tenant ou brouillon `404`, clos ou rejeté `409` `source_closed` ; l'action prend le site de l'incident ; un test d'architecture interdit au module `capa` toute lecture des tables d'incidents ou d'enquêtes ;
  - responsable : compte actif qui détient `capa:read` sur le site (`400` `owner_unavailable`), candidats fournis par le serveur ; changement de responsable ou d'échéance par une route dédiée, motif obligatoire, audité avant/après (`capa.reassigned`) ; échéance passée refusée ;
  - retard calculé par le serveur dans le fuseau du site (`isOverdue`, `todayIn`, tests autour de minuit ; filtre « en retard » calculé en base fuseau par fuseau) ;
  - démarrage réservé au responsable (règle sans permission, refus `owner_only`) ; permissions `capa:read` et `capa:manage` avec périmètre (Responsable QHSE) ; 9 routes, 96 à la revue d'isolation ;
  - écrans FR/EN : entrée « Actions CAPA », liste filtrable (statut, priorité, en retard, mes actions), création autonome ou depuis la fiche d'un incident, fiche (suivi, description, affectation avec motif, historique) ; bloc « Actions correctives et préventives » sur la fiche de l'incident ; jeu « DÉMO » : une action issue de INC-0001. Règles : `docs/ROLES-PERMISSIONS.md`, § « Actions correctives et préventives ».
- **P2-07** : cycle de vie des CAPA, preuves, vérification d'efficacité, réouverture :
  - états `OPEN` → `IN_PROGRESS` → `COMPLETED` (« réalisée », en attente de vérification) → `VERIFIED` → `CLOSED`, plus `CANCELLED` ; table des transitions comparée case par case (47 tests unitaires) ; motif obligatoire pour réaliser (compte rendu), vérifier (constat), annuler et rouvrir ;
  - réalisation réservée au responsable ; vérification (`capa:verify`) **jamais** par le responsable, quel que soit le réglage du site (machine à états et contrainte en base `verified_by <> owner_id`) ; vérification « inefficace » : retour en traitement ;
  - action **critique** : preuve exigée pour la réaliser et la clôturer (`409` `evidence_required`), vérification exigée pour la clôturer (`409` `verification_required`) ; deux règles par site, strictes par défaut, assouplissables seulement avec `organization:manage` sur tout le tenant ; contrôles refaits par le déclencheur `capa_actions_guard` ; `availableActions` ne propose pas une action qu'une exigence refuserait ;
  - preuves : table `capa_evidence` (stockage P1-13, exclue de `/files`, retrait logique, 20 au plus), déposées ou retirées par le responsable ou un gestionnaire du site tant que l'action est `OPEN` ou `IN_PROGRESS` (déclencheur `capa_evidence_guard` ensuite) ; 4 routes, 100 à la revue d'isolation ;
  - action réalisée, vérifiée, clôturée ou annulée en lecture seule (`409` `not_editable`, déclencheur) ; réouverture (`capa:reopen`) qui efface vérification et clôture ;
  - permissions `capa:verify` et `capa:close` données au Responsable QHSE ; `capa:reopen` réservée à l'Administrateur, comme `incident:reopen` (écart au plan initial, qui la donnait au Responsable QHSE) ;
  - écrans FR/EN : boutons d'action avec motif ou constat dans la boîte de dialogue, carte « Avant la clôture », panneau « Preuves de réalisation » (composant commun `RecordAttachments`, partagé avec les pièces jointes d'incident), réalisation, vérification et clôture sur la fiche et dans l'historique, deux règles sur la fiche du site ;
  - non livré, consigné au backlog : « incident non clôturable tant qu'une action critique est ouverte » (à valider, D-05). Règles : `docs/ROLES-PERMISSIONS.md`, § « Cycle de vie des CAPA ».
- **P2-08** : matrices de risques configurables et versionnées :
  - une matrice pour tout le tenant ou pour un site (une au plus par périmètre, contrainte en base) ; versions numérotées par le serveur, états `DRAFT` → `PUBLISHED` → `RETIRED` dans une machine à états (`publish` ; `retire` avec motif) ;
  - contenu d'une version validé par un schéma partagé : échelles de probabilité et de gravité de 2 à 10 échelons (libellés FR et EN), niveaux ordonnés (code, libellés, couleur d'une palette fermée, mesures de maîtrise obligatoires ou non), grille probabilité × gravité ; dimensions libres, 4 × 4 et 5 × 5 testées ;
  - un brouillon peut être incomplet ; la publication exige libellés complets et grille sans case vide (`409` `matrix_incomplete`, manques détaillés) ; publier retire la version publiée précédente dans la même unité de travail ; une seule version publiée et un seul brouillon par matrice (index uniques partiels) ;
  - version publiée ou retirée immuable, aucune suppression de matrice ni de version (déclencheurs, y compris une publication avec case vide refusée par la base) ;
  - résolution sur un site : matrice du site, sinon du tenant (`resolveRiskMatrix`, partagé) ;
  - permissions `risk-matrix:read` et `risk-matrix:manage` (Responsable QHSE), limitables à un site ; la matrice du tenant ne se gère qu'avec le droit sur tout le tenant ; 10 routes, 110 à la revue d'isolation ; audit `risk_matrix.*` ;
  - écrans FR/EN « Matrices de risques » : liste, création (périmètre, dimensions), fiche (versions, historique), éditeur de brouillon (échelles, niveaux, grille à listes déroulantes, codes vérifiés à la saisie, avertissement de perte de saisie), liste des manques avant publication, retrait motivé ; couleurs de niveau en jetons de design au contraste vérifié, toujours doublées du libellé ;
  - seed « DÉMO » : matrice 5 × 5 du tenant, quatre niveaux « — à valider », publiée (D-10). Règles : `docs/ROLES-PERMISSIONS.md`, § « Matrices de risques ».
- **P2-09** : registre des risques, évaluations initiale et résiduelle :
  - risque numéroté `RSK-0001` par le serveur (site, activité, danger, conséquences), modifiable avec la `version`, archivé avec motif puis restauré ; aucune suppression, site et identité immuables, contenu figé à l'archivage (déclencheur) ;
  - évaluations versionnées par risque, `DRAFT` → `VALIDATED` → `SUPERSEDED` : au plus un brouillon et une évaluation en vigueur (index uniques partiels) ; réévaluer copie l'évaluation en vigueur ; valider remplace la précédente dans la même unité de travail ; évaluation validée ou remplacée immuable ;
  - cotations initiale et résiduelle en rangs de la matrice ; **niveaux calculés par le serveur** (un niveau envoyé est refusé par le schéma strict) sur la matrice applicable au site ; la validation fige la version de matrice utilisée (clé étrangère) ; publier une nouvelle matrice ne change aucune évaluation validée (test) ;
  - validation refusée (`409`) sans matrice, cotation incomplète ou hors échelles, ou niveau exigeant des mesures sans mesure ; raisons exposées (`blockers`) et refaites par le déclencheur ; mesures de maîtrise (en place / prévue) stockées dans l'évaluation ;
  - permissions `risk:read`, `risk:manage`, `risk:validate` (Responsable QHSE), limitées au site ; 11 routes, 121 à la revue d'isolation ; audit `risk.*` ;
  - CAPA depuis un risque : source `RISK` validée par `RisksService.actionSource`, refusée sur un risque archivé ; composant web de source partagé avec les incidents ;
  - écrans FR/EN « Registre des risques » : liste (niveaux en couleur et en texte, filtre « non évalués »), création, fiche (identification, archivage motivé, évaluations, actions CAPA, historique), évaluation (cotations sur les échelles de la matrice, niveau suivi à la saisie, mesures, raisons de blocage, validation après enregistrement, lecture seule une fois validée, grille utilisée) ;
  - seed « DÉMO » : deux risques (S1, S2) évalués et validés sur la matrice « DÉMO ». Règles : `docs/ROLES-PERMISSIONS.md`, § « Registre des risques ».
- **P2-10** : modèles de checklists versionnés :
  - modèle numéroté `CHK-0001` par le serveur, titre FR/EN, pour tout le tenant ou un site (plusieurs par périmètre), renommé avec la `version`, archivé avec motif puis restauré ; aucune suppression, identité, numéro et site immuables, titre figé à l'archivage (déclencheur) ;
  - versions `DRAFT` → `PUBLISHED` → `RETIRED` (`publish` ; `retire` avec motif) : au plus un brouillon et une version publiée (index uniques partiels) ; publier retire la précédente dans la même unité de travail ; un nouveau brouillon copie la version publiée ; version publiée ou retirée immuable, publication sans point refusée par la base ;
  - contenu d'une version = JSON validé par `checklistDefinitionSchema` : sections et points ordonnés (réordonner = renvoyer le contenu, testé), point à identifiant stable, libellés FR/EN, réponse conforme / non conforme / sans objet, numérique (unité, bornes) ou texte, « obligatoire », « photo exigée » ; publication refusée (`409` `checklist_incomplete`) tant que `checklistGaps` trouve un manque ; aucun contenu normatif livré ;
  - permissions `checklist:read` et `checklist:manage` (Responsable QHSE), limitables à un site ; un modèle du tenant ne se gère qu'avec le droit sur tout le tenant ; 11 routes, 132 à la revue d'isolation ; audit `checklist.*` ;
  - écrans FR/EN « Checklists » : liste (recherche, état), création (périmètre, titre dans chaque langue), fiche (titre, archivage motivé, restauration, versions, historique), éditeur de brouillon (sections et points : ajout, retrait, montée/descente, type de réponse, bornes vérifiées à la saisie, avertissement de perte de saisie), manques avant publication, lecture seule d'une version publiée ;
  - seed « DÉMO » : modèle du tenant « DÉMO Inspection sécurité du poste — à valider », publié (2 sections, 6 points). Règles : `docs/ROLES-PERMISSIONS.md`, § « Modèles de checklists ».
- **P2-11** : inspections :
  - inspection numérotée `INS-0001` par le serveur, sur un site, à partir d'un modèle de checklist publié qui s'y applique, pour un inspecteur (`inspection:perform` et `inspection:read` sur le site) et un jour du calendrier du site (jour passé refusé) ; inspecteur et date modifiables tant qu'elle est planifiée ;
  - états `PLANNED` → `IN_PROGRESS` → `COMPLETED` → `CLOSED`, `CANCELLED` (motif) dans une machine à états ; démarrer et terminer réservés à l'inspecteur (`not_inspector`) ; aucune suppression, transitions et immutabilité refaites par déclencheurs ;
  - le démarrage **fige la version publiée** (clé étrangère) : publier une version ensuite ne change rien (test) ;
  - réponses enregistrées **une à une** (`PUT …/answers/:pointId`, `version` de la réponse) : conforme / non conforme / sans objet, nombre (hors bornes signalé), texte, commentaire ; photos par point sur le modèle des pièces jointes ;
  - terminer exige réponses obligatoires et photos demandées (`409` `inspection_incomplete` avec la liste, refait par le déclencheur) ; chaque « non conforme » devient un constat `INS-0001-1` ; terminée = lecture seule ;
  - retard calculé dans le fuseau du site ; permissions `inspection:read`, `inspection:manage`, `inspection:perform` (Responsable QHSE), limitables au site ; 13 routes ; audit `inspection.*` ;
  - CAPA depuis un constat : source `INSPECTION_FINDING` validée par `InspectionsService.actionSource`, refusée une fois l'inspection clôturée ;
  - écrans FR/EN « Inspections » : liste (état, en retard, mes inspections), planification, fiche (résumé, planification, suivi, checklist, constats et leurs actions, historique), **exécution conçue pour le téléphone** (grandes cibles, enregistrement à chaque réponse, photo à l'appareil, manques recalculés à la saisie) ;
  - seed « DÉMO » : une inspection planifiée (S2) et une en cours (S1) avec un point « non conforme ». Règles : `docs/ROLES-PERMISSIONS.md`, § « Inspections ».
- **P2-15** : exports CSV et XLSX (ADR 0009) :
  - une route par liste (`GET /incidents|capa|risks|inspections/export?format=csv|xlsx&locale=fr|en&…filtres`) : la clause et le tri de la liste sont partagés avec l'export (`listWhere`), restreints aux sites où l'on détient la permission d'export ; un test compare les numéros exportés à toutes les pages de la liste, avec et sans filtre ;
  - permissions `incident:export`, `capa:export`, `risk:export`, `inspection:export` (Responsable QHSE), limitables au site ; lire ne suffit pas pour exporter ; 4 routes, 149 à la revue d'isolation ;
  - au-delà de 5 000 lignes, `422` `export_too_large` avec le nombre et le maximum, jamais de troncature ; chaque export tracé (`<domaine>.exported` : format, langue, filtres, nombre de lignes) ;
  - en-têtes et valeurs dans la langue demandée, heures dans le fuseau du site avec le décalage, cellules `=`, `+`, `-`, `@` neutralisées ; CSV UTF-8 avec BOM et point-virgule ; XLSX écrit par le serveur, texte en ligne (jamais de formule), compressé par `fflate` (MIT, sans dépendance) ;
  - boutons « Exporter la liste : CSV / Excel (XLSX) » sur les quatre listes web, avec les filtres en cours et la langue de l'interface ; fichier demandé avec le jeton en mémoire, refus au-delà du maximum expliqué. Règles : `docs/ROLES-PERMISSIONS.md`, § « Exports ».
- **P2-16** : fiches PDF (ADR 0010) :
  - trois routes (`GET /incidents/:id/pdf`, `/investigations/:id/pdf`, `/capa/:id/pdf`, `locale=fr|en`) lues comme la fiche (permission de lecture sur le site, ou équipe d'enquête), sans permission nouvelle ; hors périmètre ou autre tenant = `404` ; 3 routes, 152 à la revue d'isolation ;
  - PDF écrit par le serveur avec PDFKit (MIT) et la police Barlow embarquée (OFL) : titre, numéro, statut « au » moment de la génération, date dans le fuseau du site avec le décalage, auteur ; numéro, génération et page en pied de chaque page ; « DÉMO » en tête et sur chaque page pour un tenant de démonstration ; aucune mention de certification ni de garantie ;
  - contenu : déclaration, qualification et enquête de l'incident ; équipe, chronologie, causes, conclusions et approbation de l'enquête ; action et suivi de la CAPA ; historique lu dans le journal d'audit ;
  - génération tracée (`<domaine>.pdf_generated`, avec la langue), visible ensuite dans l'historique web et dans le PDF suivant ;
  - bouton « PDF » dans l'en-tête des trois fiches web (pas sur un brouillon), dans la langue de l'interface. Règles : `docs/ROLES-PERMISSIONS.md`, § « Fiches PDF ».
- **P2-12** : heures travaillées (décision D-11) :
  - une case par site × mois (`AAAA-MM`) × population (personnel propre, sous-traitants en agrégat) ; l'entreprise vient du site ; heures entières de 0 à 5 000 000 ; une seconde saisie corrige la première avec la `version` lue ; **« non saisi » distinct de zéro** (une saisie ne s'efface pas, aucune ligne ne se supprime) ;
  - mois futur refusé selon le fuseau du site (service et déclencheur) ; validation d'un mois (les deux populations saisies, zéro compris), jamais annulée ; un mois validé se corrige avec `worked-hours:validate` et un motif, tracé ;
  - import CSV tout ou rien (en-têtes FR ou EN, `;` ou `,`, milliers espacés), lignes en erreur listées avec leur raison, rejeu sans effet (`changed: 0`) ;
  - permissions `worked-hours:read`, `worked-hours:manage`, `worked-hours:validate` (Responsable QHSE), limitables au site ; 4 routes, 156 à la revue d'isolation ; audit `worked_hours.*` ;
  - écran FR/EN « Heures travaillées » : année, site, douze mois (état, deux champs, enregistrer, valider), dialogue de motif pour un mois validé, import avec la liste des lignes refusées ; lecture seule pour qui ne peut pas saisir ;
  - seed « DÉMO » : trois mois fictifs sur S3 (le plus ancien validé, un mois à zéro sous-traitant), le mois dernier de S1 incomplet. Règles : `docs/ROLES-PERMISSIONS.md`, § « Heures travaillées ».
- **P2-13** : moteur de KPI et dictionnaire en configuration (décision D-11, `docs/KPI.md`) :
  - définitions du tenant (code unique, immuable) et versions immuables, chacune en vigueur à partir de son mois (jamais avant la précédente) ; une période prend la version en vigueur à son dernier mois ; archivage et restauration, rien ne se supprime (déclencheurs) ;
  - contenu en configuration : nom et unité FR/EN, nature (avancé / résultat), formule `COUNT` / `RATE` / `PERCENTAGE`, numérateur et dénominateur choisis parmi les mesures (incidents filtrés par codes de classification, actions échues, inspections planifiées, heures par population), **facteur sans valeur par défaut**, décimales ; définition incohérente ou code de classification inconnu refusés ;
  - chaque mesure est prise par le service de son domaine, dans le calendrier du site ; le module `kpi` ne lit aucune table d'un autre domaine (test d'architecture) ;
  - résultat : version utilisée, période, sites, numérateur, dénominateur ; heures manquantes (avec la liste des cases), dénominateur nul, période non terminée, aucune version ou aucun site = **« non calculable » avec sa raison, jamais 0** ;
  - permissions `kpi:read` (limitable au site : résultats mesurés sur le périmètre) et `kpi:manage` (tout le tenant), au Responsable QHSE ; 7 routes, 163 à la revue d'isolation ; audit `kpi.*` ;
  - écrans FR/EN « Indicateurs » (période, site, cartes de résultat), « Définitions des indicateurs » (liste, fiche avec versions, nouvelle version, archivage) et création ;
  - seed « DÉMO » : cinq définitions « (à valider) », dont le taux de fréquence par 1 000 000 et par 200 000 heures. Règles : `docs/ROLES-PERMISSIONS.md`, § « Indicateurs ».
- **P5-06** : application Android, socle (ADR 0011) :
  - `apps/mobile` : Expo SDK 58, React Native 0.88, TypeScript 6 ; projet natif généré par `expo prebuild`, non versionné ; pnpm sans `nodeLinker: hoisted` ;
  - base locale SQLCipher (`expo-sqlite`, `useSQLCipher`) : `PRAGMA cipher_version` lu au démarrage et à chaque ouverture ; sans SQLCipher, écran « Démarrage impossible » et rien n'est écrit ; clé brute de 256 bits dans le stockage sécurisé Android, une par compte et par tenant ; une base par compte et par tenant ; une clé qui n'ouvre plus la base arrête l'ouverture, jamais de base recréée par-dessus ;
  - la file `@qhse/sync` et les paquets de site (avec leur `ETag`, `304` respecté) vivent dans cette base ; un site qui n'est plus proposé voit son paquet retiré de l'appareil ;
  - connexion d'appareil (adresse `https://` du serveur, code d'organisation, e-mail, mot de passe) : jeton d'accès en mémoire, jeton de renouvellement dans le stockage sécurisé ; sans réseau, la session gardée ouvre le compte sur ses données locales ; renouvellement refusé (appareil révoqué compris) : session effacée, base gardée ;
  - écrans FR/EN : connexion, accueil (compteurs de la file, sites hors ligne, téléchargement et mise à jour des paquets), file d'envoi (statut et motif traduit de chaque saisie, « Réessayer maintenant », raison de l'arrêt), avertissement de déconnexion avec le nombre de saisies non envoyées ; la langue choisie part au profil (`PATCH /auth/me`) ;
  - API : `GET /offline/sites` (route de session, sites actifs où au moins une section du paquet est détenue) ; textes FR/EN des codes d'erreur et des motifs de file dans `@qhse/shared`, repris par le web ;
  - APK de démonstration construit (arm64-v8a, 28 Mo, clé de débogage du modèle) ; SQLCipher 4.17.0 présent dans le binaire.
- **P5-05** : pièces jointes différées (ADR 0012, § 4) :
  - en-tête `X-Content-SHA256` (`CONTENT_SHA256_HEADER`, `packages/shared/src/files.ts`) lu par le décorateur `@ContentSha256()` sur les trois routes d'ajout de photo d'un enregistrement : pièces jointes d'incident, photos de déversement, photos d'inspection ; facultatif pour le web, **obligatoire pour une écriture d'appareil** (`400` `content_hash_required`, comme une valeur illisible) ;
  - `FilesService.inspect` compare l'empreinte annoncée au contenu reçu **avant** la détection du type, le stockage et l'audit : une différence répond `422` `content_hash_mismatch` et ne laisse ni fichier, ni ligne, ni audit ; le reçu de l'appareil dit « refusé » ;
  - un renvoi sous le même `id` client répond désormais avec `Idempotent-Replayed: true` (`answerUpload`, `src/files/upload-outcome.ts`) et laisse un reçu `REPLAYED` : ces routes sautent l'intercepteur d'idempotence et le disent elles-mêmes ;
  - moteur `@qhse/sync` : une requête porte un JSON **ou** un fichier (`upload` : référence sur l'appareil, nom, type, empreinte calculée à la saisie, champs du formulaire) ; troisième port `SyncFileSource` lu au moment de l'envoi, jamais de contenu dans la file ; le transport `fetch` encode lui-même le `multipart/form-data` (sans `FormData`, `Blob` ni `TextEncoder`) et ajoute l'en-tête ; un fichier disparu de l'appareil rend l'événement « rejeté » (`local_file_missing`, `httpStatus: 0`) sans envoi ; un stockage qui ne répond pas laisse l'événement en attente ;
  - droits et périmètres des routes inchangés ; aucune migration, aucune route nouvelle, aucun écran (le message d'erreur web existe en FR/EN : « fichier abîmé en chemin »).
- **P5-04** : moteur de file d'attente et de synchronisation (ADR 0012, § 1, 5 et 6 ; ADR 0013, § 2) :
  - paquet `packages/sync` (`@qhse/sync`), TypeScript sans React Native, DOM ni `@qhse/shared`, derrière deux ports (`SyncStore`, `SyncTransport`) ; fournis : stockage en mémoire et transport `fetch` (clé d'idempotence = identifiant de l'événement, appareil, heure locale de saisie, jeton) ;
  - six statuts (`LOCAL`, `PENDING`, `SYNCED`, `CONFLICT`, `REJECTED`, `NEEDS_ATTENTION`) ; envoi un à un par rang de saisie, après les dépendances ; tentative comptée avant l'envoi ;
  - `409` → conflit jamais renvoyé (sauf `id_taken` et `idempotency_key_reused` → rejeté) ; `401` → pause sans changement ; 408, 425, 429, 5xx et absence de réponse → en attente, délai doublé et plafonné, tournée arrêtée ; autre 4xx → rejeté ; dépendants d'un rejet, d'un conflit ou d'un abandon → « à reprendre », sans envoi ;
  - abandon explicite et motivé, compté à part ; nouvelle saisie par une personne (`supersede`) avec une nouvelle clé, suivie par les dépendants ;
  - aucune route, aucune migration, aucun écran (application en P5-06).
- **P5-03** : paquets hors ligne par site (ADR 0012, § 3 ; périmètre provisoire de D-21) :
  - `GET /offline/sites/:siteId/pack` (route de session, module `src/offline`, sans table) : site (nom, entreprise, fuseau, jour), classification résolue (`incident:report`), équipements non réformés avec étiquette, disponibilité et plans (`equipment:read` ou `equipment:manage`, contrôle selon `equipment:check`), inspections planifiées ou en cours confiées à l'appelant (`inspection:perform`), permis approuvés, actifs ou suspendus à l'horloge du serveur, sans actions (`permit:read`) ; chaque permission comptée **sur ce site** ;
  - aucune section détenue, site inconnu, archivé ou d'un autre tenant : même `404` ;
  - sections lues par les méthodes publiques des domaines, dans une seule unité de travail ; le module ne lit que `tx.site` (test d'architecture) ;
  - `ETag` fort (SHA-256), `304` sur `If-None-Match`, `Cache-Control: private, no-cache` ;
  - plafonds 500 équipements, 50 inspections, 100 permis : au-delà `413` (`offline_pack_too_large`, liste, plafond), jamais tronqué ;
  - aucune écriture ni audit ; 1 route nouvelle à la revue d'isolation. Règles : `docs/ROLES-PERMISSIONS.md`, § « Paquets hors ligne ».
- **P5-02** : journal de synchronisation (ADR 0012, § 2) :
  - table `sync_receipts` en ajout seul (privilèges retirés, déclencheur `sync_receipts_guard`), avec RLS ; la base vérifie la cohérence résultat, statut HTTP et code, et que l'appareil appartient à l'utilisateur ;
  - toute requête qui porte `X-Device-Id` doit venir de la session de cet appareil (`401` `device_revoked` sinon, sans reçu) ; chaque **écriture** d'appareil laisse exactement un reçu : accepté ou rejoué dans la transaction de l'idempotence, refusé ou en conflit après l'annulation, refus de permission écrit par le garde ; une écriture sans `Idempotency-Key` est refusée (`400` `idempotency_key_required`) avec un reçu ; une lecture n'en laisse aucun ;
  - reçu : utilisateur, appareil, clé de l'événement, méthode, gabarit de la route (jamais le corps), heure déclarée et heure de réception, statut, code et motif stables ;
  - `GET /sync-receipts` (`sync-log:read`) et `GET /sync-receipts/export` (`sync-log:export`, audit `sync_log.exported`), sur tout le tenant seulement ; 2 routes nouvelles à la revue d'isolation ;
  - `IDEMPOTENCY_KEY_TTL_DAYS` passe à 45 jours (plus longue session d'appareil) ;
  - écran FR/EN « Journal de synchronisation » dans l'administration (résultat, période, appareil depuis la liste des appareils, export CSV/XLSX). Règles : `docs/ROLES-PERMISSIONS.md`, § « Journal de synchronisation ».
- **P5-01** : appareils de terrain et sessions d'appareil (ADR 0011, § 3) :
  - table `devices` (identifiant UUID fourni par l'appareil, titulaire, libellé, plateforme `ANDROID`, version de l'application, dernière activité, révocation motivée, `version`) avec RLS ; déclencheurs : aucune suppression, titulaire et plateforme immuables, appareil révoqué figé ; `auth_sessions.device_id`, une session d'appareil n'appartenant qu'au titulaire et jamais à un appareil révoqué ;
  - `POST /auth/device/login`, `…/refresh`, `…/logout` (publiques, limitées en débit, liste `CC-2` mise à jour) : jeton de renouvellement dans le corps, jamais en cookie ; sessions de 45 jours au plus, 35 jours sans activité (`AUTH_DEVICE_*`) ; jetons web et d'appareil non interchangeables ; réutilisation détectée et auditée comme sur le web ; réponses de connexion indiscernables ; même `409` `device_conflict` pour un identifiant pris par un autre compte ou un autre tenant ; appareil révoqué refusé (`device_revoked`) ;
  - `GET /devices/mine`, `POST /devices/mine/:id/revoke` (routes de session) ; `GET /devices`, `GET /devices/:id`, `POST /devices/:id/revoke` (`device:manage` sur tout le tenant, Administrateur seulement) ; révocation motivée qui ferme les sessions de l'appareil dans la même unité de travail ; audit `device.registered`, `device.revoked` ; 8 routes nouvelles à la revue d'isolation ;
  - écrans FR/EN : « Mes appareils » sur la page du compte, « Appareils » dans l'administration (recherche, filtre d'état, révocation motivée). Règles : `docs/ROLES-PERMISSIONS.md`, § « Appareils de terrain ».
- **P4-11** : clôture de la Phase 4 :
  - scénario de sortie de bout en bout (`phase4-exit.e2e-spec.ts`, 8 tests, horloge de serveur factice) : pompe critique indisponible quand son contrôle obligatoire est échu puis non conforme, sans que rien soit écrit, disponible après un contrôle conforme ; instrument indisponible jusqu'à un étalonnage dans la tolérance ; étiquette QR résolue pour le site, réponse d'une étiquette inconnue ailleurs ; bordereau enlevé seulement par un collecteur qualifié, clôturé seulement reçu avec son justificatif ; relevé en dépassement de la limite du jour, source d'une action ; rejeu de 18 routes par le tenant B et par le site S2 avec toutes les permissions : `404` partout, rien dans les listes, rien de changé en base ;
  - correction trouvée par le scénario : la date de création d'un relevé d'émission vient désormais de l'horloge du serveur, comme celle des lots de déchets et des déversements (le déclencheur refait le contrôle « pas dans le futur » sur cette date) ;
  - revue d'isolation : constats de la Phase 4, scénario cité sur 23 routes ; rapport de phase.
- **P4-10** : indicateurs environnementaux (moteur KPI de P2-13), sous l'hypothèse provisoire de D-18 (option A : aucune conversion d'unité ni aucun facteur d'émission) ; aucune migration ni route nouvelle :
  - cinq mesures nouvelles pour les définitions : `WASTE_PRODUCED` (quantité des lots non annulés d'un type), `SPILLS` (nombre, milieux facultatifs), `SPILLED_QUANTITY` (quantité estimée dans une seule unité, jamais convertie), `EMISSION_READINGS` (relevés en vigueur, dépassements seulement en option), `CONSUMPTION` (cases d'un poste) ;
  - chaque mesure prise par une méthode publique de son domaine (`…ForIndicator`), jamais par ses tables ; mois lus dans le calendrier du site ; codes inconnus refusés (`unknown_reference`) ;
  - **critère** : une consommation non saisie donne « non calculable » (`consumption_missing`) avec la liste des cases manquantes, jamais 0, au numérateur comme au dénominateur (e2e) ;
  - enregistrements listés pour les lots, déversements et relevés, seulement sur les sites où l'on lit aussi leur domaine ; les cases de consommation ne sont pas des enregistrements ; CC-1, CC-2 et périmètre (e2e `environmental-kpi`, 8 tests) ;
  - écrans FR/EN : formulaire de définition (nouvelles mesures et leurs options), cases de consommation manquantes sur la carte de résultat, liens vers les lots, déversements et relevés ;
  - seed « DÉMO » : quatre définitions « (à valider) » (huiles usagées produites, déversements, part des relevés en dépassement, eau consommée). Règles : `docs/KPI.md`.
- **P4-09** : consommations (nouveau module `consumptions`), sous l'hypothèse provisoire de D-18 (option A : aucune nomenclature ni aucun facteur de conversion ou d'émission) :
  - tables `consumption_items`, `consumptions` (une ligne par case site × mois × poste, jamais supprimée) et `consumption_periods` (ajout seul) avec RLS et déclencheurs ; quantités décimales exactes (trois décimales, zéro admis) ;
  - **critères** : une saisie ne s'efface pas (« non saisi » n'est jamais zéro) ; un mois validé ne change qu'avec `consumption:validate` et un motif (e2e) ; mois futur refusé au fuseau du site (service et base) ; validation refusée tant qu'un poste actif manque (service et base) ;
  - import CSV tout ou rien (en-têtes FR ou EN, virgule décimale), lignes fautives nommées, n'écrit que les valeurs changées, rejouable ; un poste archivé ne reçoit plus de case nouvelle ;
  - permissions `consumption:read`, `consumption:manage`, `consumption:validate` (périmètre du site) et `consumption-item:manage` (tout le tenant) au Responsable QHSE ; 9 routes, 397 à la revue d'isolation ;
  - écrans FR/EN : « Postes de consommation » et « Consommations » (année, site, un mois par ligne avec un champ par poste, validation, correction motivée, import) ;
  - seed « DÉMO » : trois postes « (exemple) » et deux mois de S1, le plus ancien validé. Règles : `docs/ROLES-PERMISSIONS.md`, § « Consommations ».
- **P4-08** : émissions et rejets (nouveau module `emissions`), sous l'hypothèse provisoire de D-18 (option A : aucune valeur limite légale, nomenclature ni facteur d'émission) :
  - tables `emission_parameters`, `emission_points`, `emission_limits` (ajout seul) et `emission_readings` (ajout seul, numéro `MES-0001`) avec RLS et déclencheurs ; valeurs décimales exactes ; date de prélèvement jamais future au fuseau du site ;
  - **critères** : la base choisit la limite en vigueur le jour du prélèvement, recopie ses bornes et calcule le résultat, figés : une nouvelle limite ne change pas les dépassements passés (e2e) ; aucune valeur limite légale dans le code ni le seed ;
  - instrument facultatif (instrument de mesure du site) : état d'étalonnage du jour figé par `EquipmentCalibrationsService.stateOn`, signalé s'il n'est pas étalonné ; correction = nouveau relevé motivé ; rapport en fichier exclu de `/files` ; un dépassement est une source CAPA `EMISSION_READING` ;
  - permissions `emission:read`, `emission:record`, `emission:manage` (périmètre du site) et `emission-parameter:manage` (tout le tenant) au Responsable QHSE ; 19 routes, 388 à la revue d'isolation ;
  - écrans FR/EN : « Paramètres d'émission », « Points de mesure » (fiche avec limites datées et relevés), « Relevés » (filtres résultat, instrument signalé, corrections) et fiche du relevé (limite figée, état de l'instrument ce jour-là et aujourd'hui, rapport, correction, lien vers une action corrective) ;
  - seed « DÉMO » : deux paramètres « (exemple) », un point de rejet sur S1, une limite d'origine inventée et trois relevés dont un dépassement. Règles : `docs/ROLES-PERMISSIONS.md`, § « Émissions et rejets ».
- **P4-07** : déversements (nouveau module `spills`), sous l'hypothèse provisoire de D-18 (option A : aucun seuil réglementaire ni obligation de déclaration) :
  - tables `spills` (numéro `DEV-0001`) et `spill_photos` avec RLS et déclencheurs ; heure saisie à l'heure locale du site, jamais future ; quantités décimales exactes (estimée strictement positive, récupérée nulle admise) ; milieux sol / eau douce / mer ;
  - **critères** : la clôture exige les mesures de confinement et de dépollution et la quantité récupérée (service, `409` avec la liste des manques, et déclencheur `spills_guard`) ; clôturé, un déversement est figé, photos comprises ; jamais de suppression ;
  - déclaré → confiné → dépollué → clôturé, renvoi motivé d'une étape ; incident lié facultatif, soumis, visible et du même site (`IncidentsService.linkableOnSite`) ; photos comme les pièces jointes d'incident ; source CAPA `SPILL` ; fiche PDF FR/EN ;
  - permissions `spill:read`, `spill:report`, `spill:manage` (périmètre du site) au Responsable QHSE ; 12 routes, 369 à la revue d'isolation ;
  - écrans FR/EN : « Déversements » (liste filtrable par statut et milieu, déclaration), fiche (étapes, manques, compléments, photos, PDF, historique, lien vers une action corrective) ;
  - seed « DÉMO » : un déversement confiné sur S1, lié à l'incident du site. Règles : `docs/ROLES-PERMISSIONS.md`, § « Déversements ».
- **P4-06** : déchets — enlèvements et bordereaux de suivi (module `waste`), sous l'hypothèse provisoire de D-18 (option A : aucun modèle de bordereau réglementaire, numéro interne `ENL-0001`) :
  - tables `waste_manifests`, `waste_manifest_lots` (un lien actif par lot, index unique partiel) et `waste_manifest_files` (justificatifs en ajout seul) avec RLS et déclencheurs ; état `REMOVED` d'un lot, atteint seulement par l'enlèvement de son bordereau ;
  - **critères** : un lot ne figure que dans un seul bordereau actif ; un collecteur qui n'est pas en règle le jour de l'enlèvement est refusé (service et base, `contractor_cleared_on`) ; un bordereau ne se clôt que reçu, avec un justificatif ; un écart entre quantité enlevée et reçue exige une raison ;
  - brouillon → enlevé → reçu → clôturé, annulation motivée du brouillon (ses lots reviennent disponibles) ; quantité enlevée = somme exacte des lots, figée ; date d'enlèvement fixée par le serveur ; fiche PDF FR/EN ;
  - collecteur lu par `ContractorsService` ; aucune permission nouvelle (`waste:read`, `waste:manage`) ; 12 routes, 357 à la revue d'isolation ;
  - écrans FR/EN : « Enlèvements de déchets » (liste filtrable, préparation), fiche du bordereau (lots libres du site et du type, enlèvement, réception, justificatifs, PDF, historique), lien depuis la fiche du lot ;
  - seed « DÉMO » : un collecteur qualifié et un brouillon sur S1. Règles : `docs/ROLES-PERMISSIONS.md`, § « Bordereaux d'enlèvement de déchets ».
- **P4-05** : déchets — référentiel des types et registre de production (module `waste`), sous l'hypothèse provisoire de D-18 (option A) :
  - tables `waste_types` et `waste_lots` avec RLS et déclencheurs ; types du tenant (code, unité et « dangereux » immuables, filières admises en JSON, archivage) ;
  - **critères** : aucune nomenclature réglementaire dans le code ni le seed ; quantité décimale exacte strictement positive ; date de production jamais future au calendrier du site (service et déclencheur) ; un lot ne se supprime jamais, annulé il est figé ;
  - lot `DEC-0001` tiré par le serveur ; correction motivée avec avant / après dans l'historique ; annulation motivée ; stock exact par site et par type (lots annulés exclus) ;
  - permissions `waste:read`, `waste:manage` (périmètre du site) et `waste-type:manage` (tout le tenant) au Responsable QHSE ; 13 routes, 345 à la revue d'isolation ;
  - écrans FR/EN : « Types de déchets » (filières, archivage), « Registre des déchets » (stock, liste filtrable, enregistrement), fiche du lot (correction, annulation, historique) ;
  - seed « DÉMO » : trois types inventés et cinq lots sur S1, dont un annulé. Règles : `docs/ROLES-PERMISSIONS.md`, § « Déchets : types et registre de production ».
- **P4-04** : QR codes et traçabilité des équipements (module `equipment`), sous l’hypothèse provisoire de D-19 (option A) :
  - colonne `equipment.label` tirée au hasard par la base (16 octets, base64url), unique par tenant, format contrôlé ; aucun identifiant ni rien du tenant dans l’étiquette ;
  - **critères** : une étiquette d’un autre site ou d’un autre tenant répond comme une étiquette inconnue ; une étiquette remplacée ne mène plus à rien ; aucune lecture sans connexion (aucune route publique) ;
  - remplacement motivé (`equipment:manage`), planche PDF A4 de 2 × 8 étiquettes (QR vectoriel, numéro, désignation, site ; bibliothèque `qrcode` pour la matrice), chaque impression dans l’historique de l’équipement ; 3 routes, 332 à la revue d’isolation ;
  - écrans FR/EN : page `/e/:label` (après connexion, ouvre la fiche ou dit « étiquette inconnue »), carte « Étiquette QR » de la fiche (adresse, impression, remplacement), impression des étiquettes de la page de la liste ;
  - historique de l’équipement (états, contrôles, étalonnages, étiquettes) lu dans le journal d’audit. Règles : `docs/ROLES-PERMISSIONS.md`, § « Étiquettes QR des équipements ».
- **P4-03** : étalonnages des instruments de mesure (module `equipment`) :
  - table `equipment_calibrations` en ajout seul avec RLS ; échéance et résultat de l'étalonnage en vigueur tenus par la base sur l'équipement ;
  - **critères** : résultat calculé par le serveur et refait par le déclencheur à partir des écarts et de la tolérance (décimaux exacts, bornes comprises) ; un instrument jamais étalonné, hors tolérance ou échu est indisponible ;
  - correction motivée par un nouvel étalonnage ; relevés à revoir signalés après un étalonnage trouvé hors tolérance ; « étalonné au jour D » prêt pour P4-08 ;
  - permission `equipment:calibrate` (périmètre du site) au Responsable QHSE ; 4 routes, 329 à la revue d'isolation ;
  - écrans FR/EN : carte « Étalonnages » de la fiche d'un instrument (état du jour, résultat calculé avant l'envoi, rapport, correction) et « Étalonnages à faire » ;
  - seed « DÉMO » : deux étalonnages du détecteur de gaz de S1 (dans la tolérance, puis ajusté). Règles : `docs/ROLES-PERMISSIONS.md`, § « Étalonnages des instruments de mesure ».
- **P4-02** : contrôles périodiques et maintenance HSE des équipements (module `equipment`) :
  - tables `equipment_check_types`, `equipment_check_plans` et `equipment_checks` avec RLS ; types du tenant (code et nature immuables, périodicité d'exemple choisie par l'entreprise) ;
  - plan par équipement et par type (obligatoire ou non, première échéance) ; la base recalcule la prochaine échéance et le dernier résultat à chaque contrôle ;
  - **critères** : un contrôle est en ajout seul, une erreur se corrige par un nouveau contrôle motivé du même plan ; la disponibilité est déduite au jour du site (hors service, contrôle obligatoire échu ou dernier résultat non conforme = indisponible) ;
  - rapport en fichier, téléchargé par un lien signé de la route de l'équipement ; un contrôle non conforme ou avec réserves est une source CAPA ;
  - permissions `equipment:check` (périmètre du site) et `equipment-check-type:manage` (tout le tenant) au Responsable QHSE ; 12 routes, 325 à la revue d'isolation ;
  - écrans FR/EN « Contrôles dus » (échus ou sous 30 jours, filtres), « Types de contrôle » et carte « Contrôles périodiques » de la fiche (disponibilité, plans, contrôles, correction, rapport, lien vers une action) ;
  - seed « DÉMO » : quatre types, un plan obligatoire et un contrôle par équipement de S1 (un échu, un non conforme, un avec réserves). Règles : `docs/ROLES-PERMISSIONS.md`, § « Contrôles périodiques des équipements ».
- **P4-01** : registre des équipements critiques (nouveau module `equipment`, D-20 provisoire : la plateforme seule tient le registre) :
  - tables `equipment_categories` et `equipment` avec RLS ; numéro `EQP-0001` ; catégories du tenant (code et nature « instrument de mesure » immuables) ;
  - en service → hors service → remis en service, réforme définitive ; chaque changement motivé et audité (états avant et après, motif) ;
  - **critères** : un équipement ne se supprime jamais ; réformé, il est figé (service et déclencheur) ;
  - permissions `equipment:read`, `equipment:manage` (périmètre du site) et `equipment-category:manage` (tout le tenant) au Responsable QHSE ; 13 routes, 313 à la revue d'isolation ;
  - écrans FR/EN « Équipements » (recherche, filtres statut, criticité, catégorie ; enregistrement), fiche (modification des seuls champs changés, actions motivées, historique) et « Catégories d'équipement » ;
  - seed « DÉMO » : trois catégories et trois équipements sur S1, dont un hors service. Règles : `docs/ROLES-PERMISSIONS.md`, § « Registre des équipements ».
- **P3-15** : clôture de la Phase 3 :
  - scénario de sortie `phase3-exit.e2e-spec.ts` (4 tests) : un permis dont le type exige toutes les conditions est refusé à l'activation tant qu'il n'est pas approuvé, puis avec le code de chaque condition manquante tour à tour (habilitation et aptitude, sous-traitant, analyse de tâche, checklist, consignation, coactivité), chaque geste fait par le rôle qui en a le droit et refusé aux autres ; complet, il s'active ; échu, il expire et aucune action ne le relance (service et déclencheur) ;
  - le même permis, rejoué par un utilisateur d'un autre tenant puis d'un autre site détenant toutes les permissions : 10 routes répondent `404`, aucune liste ne le mentionne, et la base est inchangée ;
  - revue d'isolation : 300 routes, scénario cité sur les 9 routes de permis qu'il exerce, constats de la Phase 3 ;
  - rapport `docs/rapports/RAPPORT-PHASE-3.md`.
- **P3-13** : circuit de validation et diffusion des documents (module `documents` de P1-14) :
  - colonnes du circuit sur `document_versions` (statut, vérificateur, approbateur, périodicité, publication, échéance de révision ; versions antérieures = publiées), tables `document_recipients` (retrait logique) et `document_acknowledgements` (ajout seul) avec RLS ;
  - une version déposée est un brouillon ; brouillon → en vérification → en approbation → publiée, renvoi motivé en brouillon par le vérificateur ou l'approbateur, abandon motivé ; une seule version en cours par document ;
  - **critère** : seule une version approuvée devient courante (service, déclencheur, contrainte) ; chaque étape est auditée avec états avant et après, motif des renvois et abandons ;
  - séparation des tâches : vérificateur et approbateur distincts de l'auteur et entre eux, détenteurs de `document:approve` sur l'emplacement ; seule la personne désignée franchit son étape ;
  - échéance de révision au calendrier du site, filtres `review=due` et `workflow=in_progress` ; diffusion à des destinataires et accusé de lecture par version publiée ; liste « À lire » ;
  - permission `document:approve` (périmètre du document) au Responsable QHSE ; 8 routes, 300 à la revue d'isolation ; audit `document.version_*`, `document.recipient_*`, `document.acknowledged` ; aucune notification (P3-14, D-03) ;
  - écrans FR/EN : fiche du document (version en cours et ses étapes, statuts des versions, prochaine révision, diffusion et lectures, confirmation de lecture, historique), page « À lire », filtres de la liste ;
  - seed « DÉMO » : la procédure « Consignation électrique » diffusée au responsable de S1 et au Responsable QHSE (sans version : le seed n'écrit aucun fichier). Règles : `docs/ROLES-PERMISSIONS.md`, § « Circuit documentaire ».
- **P3-12** : sous-traitants (nouveau module `contractors`, hypothèses provisoires : D-17 option A, aucun compte sous-traitant ; D-11 option A, détail par sous-traitant de la population « sous-traitants ») :
  - tables `contractors`, `contractor_documents` (retrait motivé), `contractor_document_files` (ajout seul), `contractor_worked_hours`, colonne `people.contractor_id`, avec RLS ; numéro `SST-0001` ;
  - préqualification en attente → qualifié → suspendu / rejeté, réouverture ; qualifier exige chaque document exigé valide ce jour-là (service et déclencheur) ;
  - **critère de sortie** : un sous-traitant non qualifié ou dont un document exigé est échu ou manquant est signalé (filtre `standing=flagged`) ; ses intervenants ne peuvent pas être exécutants d'un permis dont le type exige `contractorsClearedRequired` (`409` `contractor_not_cleared`, refait par `permit_assert_activable`) ;
  - **critère de sortie** : dès qu'un détail existe, la population « sous-traitants » d'un site et d'un mois est la somme du détail (contrôle différé en base) et ne se saisit plus directement ; sans détail, « non saisi », jamais zéro ;
  - permissions `contractor:read`, `contractor:manage`, `contractor:qualify` (tout le tenant) au Responsable QHSE ; 14 routes, 292 à la revue d'isolation ; audit `contractor.*`, `worked_hours.contractor_*` ;
  - écrans FR/EN « Sous-traitants » (registre filtrable, création) et fiche (préqualification, documents et fichiers, intervenants, historique) ; choix du sous-traitant sur la fiche d'intervenant ; case du type de permis ; carte « Heures par sous-traitant » de l'écran des heures ;
  - seed « DÉMO » : trois sous-traitants (qualifié, en attente avec un document exigé manquant, suspendu), une intervenante de S3 rattachée, détail des heures du mois dernier de S3. Règles : `docs/ROLES-PERMISSIONS.md`, § « Sous-traitants ».
- **P3-10** : référentiels et registre de conformité (nouveau module `compliance`, hypothèse provisoire de D-16 : option A) :
  - tables `compliance_frameworks`, `compliance_framework_versions`, `compliance_site_frameworks` (retrait logique motivé), `compliance_assessments` (ajout seul) avec RLS ;
  - référentiel du tenant (code immuable, nature : norme, exigence interne, réglementaire ; titre), archivage motivé et restauration ; versions brouillon → publiée → retirée à la publication suivante, contenu = exigences ordonnées (identifiant stable, référence de clause, formulation du client) ; manques avant publication (`complianceGaps`) ;
  - **critère de sortie** : aucun contenu normatif protégé dans le code, le seed ou les tests ; seul un référentiel interne « DÉMO » inventé est écrit ;
  - registre d'un site : référentiels appliqués, exigences de la version publiée, dernière évaluation (conforme, partiel, non conforme, sans objet ; date du calendrier du site, jamais future ; justification), synthèse ; liens facultatifs vers un constat d'audit et une action CAPA du même site, vérifiés par `AuditsService.actionSource` et `CapaService.reference` ;
  - **critère de sortie** : une nouvelle version ne modifie pas les évaluations passées (version et clause figées par le déclencheur) ; l'exigence évaluée sur une version antérieure est signalée ;
  - **critère de sortie** : mention permanente « auto-évaluation interne, ni certification ni garantie » sur le registre ;
  - permissions `compliance:read`, `compliance:assess` (périmètre du site) et `compliance-framework:manage` (tout le tenant) au Responsable QHSE ; 16 routes, 278 à la revue d'isolation ; audit `compliance.*` ;
  - écrans FR/EN « Référentiels » (liste, fiche, éditeur de version) et « Registre de conformité » (site, application, retrait, évaluation, historique) ;
  - seed « DÉMO » : référentiel `DEMO-HSE` à quatre exigences inventées, appliqué à S1, trois évaluations dont une liée au constat majeur de l'audit terminé. Règles : `docs/ROLES-PERMISSIONS.md`, § « Registre de conformité ».
- **P3-09** : audits internes (nouveau module `audits`) :
  - tables `audits`, `audit_members` (retrait logique), `audit_findings` (retrait logique) avec RLS ; numéro `AUD-0001` ; programme annuel par mois (`GET /audits?year=`) ;
  - audit d'un site : titre, périmètre, jour prévu, grille issue d'un modèle de checklist publié (version figée au démarrage), responsable et membres ; planifié → en cours → terminé → clôturé, annulation motivée ;
  - **critère de sortie** : un auditeur rattaché au site audité (fiche d'intervenant active) est refusé (`auditor_not_independent`) sauf règle du site `auditOwnSiteAllowed`, réglée seulement avec `organization:manage` sur tout le tenant ; contrôle refait au démarrage et par la base ;
  - constats classés (NC majeure, NC mineure, observation, point fort), rattachés à un point de la grille ou à l'audit en général, enregistrés par l'équipe pendant l'audit ; conclusion du responsable exigée pour terminer ;
  - **critère de sortie** : un audit clôturé est immuable (déclencheurs) ; ses NC et observations restent des sources CAPA `AUDIT_FINDING` après la clôture, un point fort n'en est pas une (`source_closed`) ;
  - permissions `audit:read`, `audit:manage`, `audit:perform` (périmètre du site) au Responsable QHSE ; 13 routes, 262 à la revue d'isolation ; audit `audit.*` ; rapport PDF « Rapport d'audit » FR/EN ;
  - écrans FR/EN « Audits » (programme de l'année, filtres, planification avec équipe indépendante), fiche (grille et constats, constats généraux, conclusion, suivi, actions CAPA par constat, historique, PDF) ; case de la règle d'indépendance dans les règles du site ;
  - seed « DÉMO » : un audit planifié sur S2, un audit terminé sur S1 avec trois constats et sa conclusion. Règles : `docs/ROLES-PERMISSIONS.md`, § « Audits ».
- **P3-08** : coactivité / SIMOPS des permis (hypothèse provisoire de D-15) :
  - table `permit_zones` (RLS) : zones de travail d'un site, code immuable unique sur le site, nom modifiable, archivage et restauration, rien ne se supprime ; permission `permit-zone:manage` (périmètre du site), 6 routes et écran FR/EN « Zones de travail » ;
  - zone d'un permis choisie dans le brouillon parmi les zones actives du site ; dès qu'un site a une zone active, la soumission l'exige (manque `zone`) ; elle ne change plus après la soumission ;
  - chevauchement calculé par le serveur (`permitsOverlap`) : même zone, périodes qui se croisent, l'autre permis soumis, approuvé, actif ou suspendu et non expiré à l'horloge du serveur ;
  - **critère de sortie** : un chevauchement sans décision, ou refusé, bloque l'activation et la reprise (`simops_not_accepted`) ; l'acceptation motivée par `permit:simops` la permet et s'inscrit, avec son motif, dans l'historique des deux permis ; table `permit_simops_decisions` en ajout seul (la plus récente de la paire fait foi) ;
  - la base refait chaque règle (`permits_simops_guard`, `permit_unaccepted_overlap`, garde des décisions) ; tests SQL directs ;
  - carte FR/EN « Coactivité » de la fiche du permis (chevauchements, décision, accepter ou refuser avec motif) ; zone et section « Coactivité » de la fiche PDF ; 7 routes, 249 à la revue d'isolation ;
  - seed « DÉMO » : deux zones sur le site des permis, les deux permis de démonstration placés chacun dans une zone. Règles : `docs/ROLES-PERMISSIONS.md`, § « Coactivité / SIMOPS ».
- **P3-07** : consignation LOTO des permis (hypothèses provisoires de D-05 et D-15) :
  - table `permit_isolation_points` (RLS) : équipement, énergie (liste fermée), moyen, cadenas facultatif ; prévu → posé → vérifié → retiré, annulation motivée d'un point prévu ; 50 points au plus, rien ne se supprime ;
  - **critère de sortie** : un permis dont le type exige une consignation ne s'active pas tant qu'un point retenu n'est pas vérifié, et jamais par celui qui l'a posé (`separation_of_duties`) ; vérifié par un autre, il s'active ; il ne se clôt pas tant qu'un point reste posé ou vérifié (`isolation_not_removed`) ; un point n'est jamais retiré pendant que le permis est actif avant sa fin ;
  - la base refait chaque règle : déclencheur des points (statut du permis, heures écrites par le serveur, vérificateur différent), `permit_assert_activable` remplacée, `permits_lockout_guard` à la clôture ; tests SQL directs ;
  - un point retiré pendant une suspension est remplacé, posé et vérifié avant la reprise (`lockoutVerified` ignore les points retirés ou annulés) ;
  - permission `permit:lockout` (poser, vérifier, retirer ; périmètre du site, avec `permit:read`) au Responsable QHSE ; `permit:manage` liste, modifie et annule ; 3 routes, 242 à la revue d'isolation ; audit `permit.isolation_*` dans l'historique du permis ;
  - carte FR/EN « Consignation » de la fiche du permis (ajout, modification, poser, vérifier, retirer, annuler avec motif, refus expliqués) ; section « Consignation » de la fiche PDF ;
  - seed « DÉMO » : trois points prévus sur le permis de travail à chaud soumis. Règles : `docs/ROLES-PERMISSIONS.md`, § « Consignation ».
- **P3-06** : permis de travail (hypothèses provisoires de D-05 et D-15) :
  - tables `permits` et `permit_approvals` (ajout seul), RLS ; numéro `PTW-0001` attribué par le serveur ; le brouillon suit la version publiée du type résolu pour le site, la soumission la fige ; rien ne se supprime, un permis clôturé ou refusé est figé (déclencheurs) ;
  - machine à états : soumettre, approuver (une approbation par appel, étapes dans l'ordre, séparation des tâches ; la dernière fait passer à « approuvé »), refuser, activer, suspendre, reprendre, prolonger (bornes du type), terminer, clôturer ; motif exigé pour refuser, suspendre, prolonger et clôturer ; chaque transition auditée ;
  - **expiration déduite** de l'horloge du serveur, jamais enregistrée : un permis expiré ne se fait plus que clôturer et ne redevient jamais actif ;
  - **critère de sortie** : pour chaque condition d'activation (début atteint, exécutants habilités et aptes au jour du site, analyse validée, inspection terminée de la checklist après l'approbation), un test prouve que son absence refuse l'activation avec son code stable et que sa présence la permet ; la base refait chaque condition (`permit_assert_activable`) (la consignation exigée a été livrée par P3-07) ;
  - lectures étrangères par les services publics (`QualificationsService.eligibilityOn`, `TaskAnalysesService.forPermit`, `InspectionsService.completedForPermit`, `PeopleService`) ; fiche PDF « Permis de travail » FR/EN auditée ;
  - permissions `permit:read` et `permit:manage` (périmètre du site) ; `permit:approve` sert aux approbations et à la clôture ; 9 routes ;
  - écrans FR/EN « Permis de travail » (liste, recherche, création) et fiche (brouillon en heure locale du site, manques, exigences du type, approbations par étape, conditions d'activation, actions avec motif, nouvelle fin ou inspection, historique, PDF) ;
  - seed « DÉMO » : un brouillon et un permis de travail à chaud du lendemain en attente d'approbation. Règles : `docs/ROLES-PERMISSIONS.md`, § « Permis de travail ».
- **P3-05** : types de permis et conditions d'activation (hypothèse provisoire de D-15) :
  - tables `permit_types` (code immuable unique par portée, tenant ou site, intitulé FR/EN, archivage motivé) et `permit_type_versions` (brouillon → publiée → retirée ; publiée ou retirée immuable, rien ne se supprime, type archivé figé : déclencheurs testés en SQL) ; RLS ;
  - contenu d'une version validé par `permitTypeDefinitionSchema` : durée maximale, prolongations (nombre, durée), étapes d'approbation ordonnées (permission du catalogue, nombre d'approbateurs), séparation des tâches (stricte par défaut), habilitations exigées, analyse de tâche validée exigée, checklist avant activation, consignation exigée ;
  - configuration incohérente refusée : `permitTypeGaps` (partagée, aussi affichée à l'écran) avec les références vérifiées par les services des habilitations et des checklists ; la base refuse une publication sans durée ni étape ;
  - résolution site → tenant par code (`resolvePermitTypes`, `GET /permit-types/resolved`, `PermitTypesService.resolvedForSite` pour P3-06) : le type du site l'emporte, état compris ;
  - permissions `permit-type:read`, `permit-type:manage` (tout le tenant pour un type du tenant, site sinon) et `permit:approve` (sans route avant P3-06), au Responsable QHSE ; 13 routes, 230 à la revue d'isolation ;
  - écrans FR/EN « Types de permis » (liste, création), fiche (versions, intitulé, archivage, historique) et version (manques, éditeur des durées, étapes, conditions ; lecture seule une fois publiée) ;
  - seed « DÉMO » : quatre types du tenant « (à valider) » publiés (travail à chaud, espace confiné, hauteur, électrique). Règles : `docs/ROLES-PERMISSIONS.md`, § « Types de permis ».
- **P3-11** : EPI :
  - catalogue `ppe_items` du tenant : code immuable, libellés FR/EN, durée de vie de 1 à 120 mois ou aucune ; géré avec `ppe-item:manage` sur tout le tenant, archivé jamais supprimé (déclencheur) ; lu par tout détenteur d'un droit EPI (liste vide pour les autres) ;
  - dotations `ppe_issues` : numéro `EPI-00001` tiré par le serveur, intervenant, article, taille, date de remise jamais future au calendrier du site, échéance calculée à la remise (`ppeDueOn`) ; le site est celui de l'intervenant à la remise (vérifié par le déclencheur) et porte le périmètre ;
  - `ISSUED` → `RETURNED` (date) ou `LOST` (date et motif), une seule fois, date entre la remise et aujourd'hui sur le site ; jamais de suppression, remise immuable, dotation close figée (déclencheur et contraintes, testés en SQL) ;
  - état de renouvellement au jour du site (`ppeRenewalState` : sans renouvellement, à jour, bientôt sous 30 jours, dû) ; liste des renouvellements dus `renewal=due|soon` calculée fuseau par fuseau (testée avec deux sites à 25 heures d'écart) ;
  - intervenants lus par `PeopleService`, jamais la table `people` (`architecture.spec.ts`) ;
  - permissions `ppe:read`, `ppe:manage` (périmètre du site), `ppe-item:manage` (tout le tenant), accordées au Responsable QHSE ; 11 routes, 217 à la revue d'isolation ;
  - écrans FR/EN « Catalogue des EPI », « Dotations d'EPI » (filtres renouvellement et statut lus dans l'adresse, remise) et fiche (retour, perte motivée, historique) ;
  - seed « DÉMO » : quatre articles, quatre dotations (échéance atteinte, à jour, sans renouvellement, rendue). Règles : `docs/ROLES-PERMISSIONS.md`, § « EPI » ;
  - non livré : « ce qui manque pour un poste » (objectif du lot) suppose une dotation type par poste qu'aucun lot ne définit ; à préciser avec le client.
- **P3-04** : analyses de tâche JSA/JHA (hypothèse provisoire de D-15 : aucun contenu de référence hors du seed « DÉMO ») :
  - table `task_analyses` : numéro `JSA-0001` tiré par le serveur, site, tâche, équipe, contenu JSON (étapes ordonnées, dangers, mesures, cotations probabilité × gravité avant et après mesures, justification) validé par `taskAnalysisContentSchema` ; RLS ;
  - niveaux calculés sur la matrice du site (`taskAnalysisHazardLevels`) ; un niveau résiduel qui « exige des mesures » dans la matrice exige une justification (interprétation du « seuil du site », sans nouveau réglage) ;
  - `DRAFT` → `SUBMITTED` (fige la version de matrice) → `VALIDATED` → `RETIRED` (motif) ; renvoi en brouillon motivé ; validation par une autre personne que l'auteur et que celui qui a soumis (`separation_of_duties`) ;
  - déclencheur : manques refaits en base (`task_analysis_blocker_count`), seul un brouillon se modifie, analyse validée figée sauf retrait, validateur distinct, rien ne se supprime, numéro et site immuables (testés en SQL) ;
  - copie d'une analyse validée visible comme point de départ d'un brouillon ;
  - matrice lue par `RisksService.matrixInForce` / `matrixVersion`, jamais par les tables du module des risques (`architecture.spec.ts`) ;
  - permissions `task-analysis:read`, `task-analysis:manage`, `task-analysis:validate` (périmètre du site), accordées au Responsable QHSE ; 7 routes, 206 à la revue d'isolation ;
  - écrans FR/EN « Analyses de tâche » (liste, création vierge ou par copie) et fiche (éditeur d'étapes, dangers, mesures et cotations avec niveaux et libellés en direct, manques, soumission, renvoi, validation, retrait, matrice, historique) ;
  - seed « DÉMO » : une analyse validée sur S1, deux étapes. Règles : `docs/ROLES-PERMISSIONS.md`, § « Analyses de tâche ».
- **P3-03** : formations :
  - catalogue `training_courses` du tenant : code immuable, libellés FR/EN, type d'habilitation délivré facultatif avec sa validité (sinon celle du type) ; géré avec `training-course:manage` sur tout le tenant, archivé jamais supprimé (déclencheur) ;
  - sessions `training_sessions` : numéro `FOR-0001` tiré par le serveur, site, premier et dernier jour au calendrier du site, formateur ; `PLANNED` → `VALIDATED` (`training:validate`) ou `CANCELLED` (motif) ; figées ensuite avec leurs participants (déclencheur) ;
  - participants `training_participants` : intervenants du site de la session, présence et résultat (un absent n'a pas de résultat), retrait logique tant que la session est planifiée ;
  - validation possible à partir du dernier jour, quand tout est renseigné (`trainingSessionBlockers`, refait par le déclencheur) ; elle délivre, dans la même unité de travail, l'habilitation de chaque présent reçu, qui référence la session (`qualifications.training_session_id`) ; un absent ou un échec ne reçoit rien (testé) ;
  - attestation PDF FR/EN d'un participant reçu, tracée ; 15 routes, 199 à la revue d'isolation ;
  - écrans FR/EN « Formations » (catalogue), « Sessions de formation » (liste, planification) et fiche de session (dates, participants, présences, résultats, manques, validation, annulation, attestation) ; l'habilitation délivrée renvoie à sa session ;
  - seed « DÉMO » : deux formations, une session planifiée sur S1 avec deux intervenants. Règles : `docs/ROLES-PERMISSIONS.md`, § « Formations ».
- **P3-02** : habilitations et aptitudes (hypothèses provisoires de D-14 option A et de D-15) :
  - référentiel `qualification_types` du tenant : code immuable, libellés FR/EN, validité par défaut de 1 à 120 mois facultative ; géré avec `qualification-type:manage` sur tout le tenant, archivé jamais supprimé (déclencheur) ;
  - `qualifications` : attribution à un intervenant (obtention jamais future dans le calendrier du site, fin facultative sinon validité du type), état calculé au jour du site (valide, pas encore valide, échue, retirée), retrait motivé par machine à états, champs attribués immuables et habilitation retirée figée (déclencheur) ;
  - preuves `qualification_proofs` en ajout seul (la dernière fait foi), refusées sur une habilitation retirée, lien signé tracé, exclues de `/files` ;
  - aptitude `person_fitness` en ajout seul : statut seul (apte, apte avec restrictions, inapte), sans donnée médicale, permissions distinctes `fitness:read` / `fitness:manage` non accordées au Responsable QHSE ; un lecteur d'habilitations ne reçoit que « apte aujourd'hui » ; statut jamais écrit dans l'audit ;
  - fonction partagée `personEligibility` (« habilité et apte à la date D ») prête pour le permis ;
  - permissions `qualification:read`, `qualification:manage` (périmètre du site de l'intervenant), `qualification-type:manage` ; 12 routes, 184 à la revue d'isolation ;
  - écrans FR/EN : page « Types d'habilitation », sections « Habilitations » et « Aptitude » de la fiche intervenant ;
  - seed « DÉMO » : quatre types « (à valider) », quatre habilitations, trois aptitudes fictives. Règles : `docs/ROLES-PERMISSIONS.md`, § « Habilitations et aptitudes ».
- **P3-01** : registre des intervenants (hypothèse provisoire de D-14 : identité professionnelle seulement) :
  - table `people` : numéro `PER-0001` attribué par le serveur, nom, prénom, matricule facultatif (majuscules, unique dans le tenant), site d'affectation, employeur (entreprise du tenant), compte lié facultatif ; RLS ; jamais de suppression, numéro et auteur immuables (déclencheur) ;
  - permissions `people:read` et `people:manage`, limitées au site de l'intervenant (`404` hors périmètre, `403` `outside_scope` s'il est vu sans être géré ; un déplacement exige la gestion des deux sites) ; données au Responsable QHSE et au chef de site « DÉMO » ;
  - employeur : entreprise active propriétaire d'un site géré (toute entreprise active pour un gestionnaire de tout le tenant) ; options du formulaire par `GET /people/options` ;
  - compte lié : lier ou délier exige `user:read` sur tout le tenant ; un compte d'un seul intervenant de son tenant (`account_linked`, clé composite) ; le lien n'ouvre aucun droit (testé) ; l'adresse n'est montrée qu'aux lecteurs des utilisateurs, jamais écrite dans l'audit ;
  - archivage et restauration audités (`ACTIVE` ↔ `ARCHIVED`), lecture seule une fois archivé, pas de restauration sur un site archivé ;
  - écrans FR/EN « Intervenants » (recherche, filtre actifs / archivés / tous) et fiche (création et modification, avertissement de perte de saisie, conflit de version avec rechargement, archivage confirmé) ;
  - seed « DÉMO » : cinq intervenants fictifs sur les trois sites, dont le chef de site de S1 avec son compte lié ; 7 routes, 172 à la revue d'isolation. Règles : `docs/ROLES-PERMISSIONS.md`, § « Registre des intervenants ».
- **P2-18** : clôture de la Phase 2 (`docs/rapports/RAPPORT-PHASE-2.md`) :
  - scénario de sortie `phase2-exit.e2e-spec.ts` : incident → enquête approuvée → action critique créée depuis l'incident → preuve → vérification par une autre personne → clôture de l'action → clôture de l'incident, par la vraie connexion et les vraies routes ;
  - à chaque étape, un rôle insuffisant est refusé avec son code stable, puis l'événement d'audit est relu en base (acteur, heure serveur, statuts, motif) ; les historiques affichés contiennent les mêmes transitions ;
  - la chaîne terminée, rejouée par un administrateur d'un autre tenant puis par un utilisateur d'un autre site détenant toutes les permissions : 13 routes répondent `404`, aucune liste ne la mentionne, rien n'a changé ;
  - revue d'isolation mise à jour : 165 routes, scénario cité sur 16 routes, libellé des routes de session corrigé (« filtré par le service »), constats de la Phase 2 ;
  - relecture des workflows par un praticien QHSE : **non faite**, écrite comme risque.
- **P2-14** : tableau de bord par rôle et périmètre (décision D-11) :
  - l'accueil après connexion est le tableau de bord ; `GET /dashboard` (toute session) n'envoie que les widgets des permissions détenues, chacun calculé sur leur périmètre par la liste de son domaine — un widget sans permission n'est ni envoyé ni calculé (test avec espions) ;
  - listes d'attention : incidents soumis à traiter, actions en retard, mes actions en cours, inspections en retard, mes inspections à réaliser ; total, cinq premiers éléments et lien vers la liste du domaine filtrée de la même façon (filtres lus dans l'adresse) ;
  - indicateurs : période (1 à 24 mois) et site limités au périmètre (`404` hors périmètre) ; chaque résultat donne ses mois, chacun calculé avec la version alors en vigueur ; « non calculable » avec sa raison, jamais 0 ;
  - courbe mensuelle en SVG écrite dans le projet, chargée à la demande, sans bibliothèque de graphiques : une série, axe à partir de zéro, mois non calculable = courbe interrompue et repère creux sur l'axe, info-bulle à la souris et au clavier, tableau des mois ;
  - `GET /kpi/records` et page « Enregistrements comptés » : enregistrements d'un numérateur ou d'un dénominateur, listés seulement sur les sites où l'on lit aussi le domaine, les autres comptés sans être montrés ;
  - 2 routes, 165 à la revue d'isolation. Règles : `docs/ROLES-PERMISSIONS.md`, § « Tableau de bord » et « Enregistrements d'un indicateur ».
- Cadrage : `docs/BACKLOG.md` (Phases 1 et 2 détaillées), `docs/DECISIONS-OUVERTES.md` (D-01 à D-13), ADR 0001 à 0010, maquettes dans `docs/maquettes/`.

Preuves du 2026-12-26, lot P5-06 (commandes lancées à la racine) :

| Commande                                                                                                   | Résultat                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck`                                           | OK (`apps/mobile` compris)                                                                |
| `pnpm test`                                                                                                | OK — mobile 26 (nouveau), sync 50, shared 402 (+2), API 553, web 589                      |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                                                               | OK — 909, 61 suites (+3 : sites proposés à un appareil)                                   |
| Migrations ; revue d'isolation ; documentation générée                                                     | 48, aucune nouvelle ; 408 routes (+1) ; régénérée                                         |
| `expo prebuild` puis `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` (dans `apps/mobile`) | OK — APK de 28 Mo ; `libexpo-sqlite.so` contient SQLCipher 4.17.0 ; bundle Hermes compris |
| Lancement sur un appareil ou un émulateur                                                                  | Non fait : demandé à une personne (pas d'accélération matérielle dans le conteneur)       |
| Envoi binaire par le `fetch` de React Native                                                               | Non fait : aucune photo saisie avant P5-07                                                |

Preuves du 2026-12-26, lot P5-05 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                            |
| `pnpm test`                                                      | OK — sync 50 (+9), shared 400, API 553, web 589                                                               |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 906, 61 suites (+18 : pièces jointes d'incident 9, déversements 3, inspections 3, moteur contre l'API 3) |
| Migrations ; revue d'isolation ; documentation générée           | 48, aucune nouvelle ; 407 routes, aucune nouvelle ; inchangée                                                 |
| Envoi binaire par le `fetch` de React Native ; client Android    | Non faits (P5-06)                                                                                             |

Preuves du 2026-12-23, lot P5-04 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK (paquet `@qhse/sync` compris)                                    |
| `pnpm test`                                                      | OK — sync 41 (nouveau paquet), shared 400, API 553, web 589         |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 888, 61 suites (dont moteur de synchronisation contre l'API 5) |
| Migrations ; revue d'isolation                                   | 48, aucune nouvelle ; 407 routes, aucune nouvelle                   |
| Stockage chiffré de l'appareil ; client Android                  | Non faits (P5-06)                                                   |

Preuves du 2026-12-20, lot P5-03 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                            |
| `pnpm test`                                                      | OK — shared 400, API 553 (dont détection du module `offline` au test d'architecture), web 589 |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 883, 60 suites (dont paquets hors ligne 7)                                               |
| `pnpm --filter @qhse/api docs:generate`                          | OK — revue d'isolation et OpenAPI régénérées                                                  |
| Migrations                                                       | 48, aucune nouvelle (le paquet n'a pas de table)                                              |
| Revue d'isolation                                                | 407 routes, dont 1 nouvelle                                                                   |
| Client Android ; taille d'un paquet sur un site chargé           | Non faits (aucun client mobile avant P5-06)                                                   |

Preuves du 2026-12-20, lot P5-02 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK (un premier passage a échoué sur une règle ESLint dans `sync-receipts.e2e-spec.ts`, corrigée)                                                                                                                                                                                             |
| `pnpm test`                                                      | OK — shared 400 (3 de plus), API 552, web 589 (dont journal de synchronisation 6). Un passage intermédiaire a échoué sur `env.schema.spec` : la valeur 45 avait été posée par erreur sur `AUTH_SESSION_MAX_DAYS` au lieu de `IDEMPOTENCY_KEY_TTL_DAYS` (corrigé : 30 et 45, comme documenté) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 876, 59 suites (dont journal de synchronisation 12). Le test de rétention des clés d'idempotence supposait 30 jours : il vérifie désormais qu'une clé est encore connue à 44 jours et oubliée à 46                                                                                      |
| `pnpm --filter @qhse/api docs:generate`                          | OK — revue d'isolation, OpenAPI et schéma régénérés                                                                                                                                                                                                                                          |
| Migrations                                                       | 48, dont `20261220090000_sync_receipts` appliquée sur les bases de développement et de test                                                                                                                                                                                                  |
| Revue d'isolation                                                | 406 routes, dont 2 nouvelles                                                                                                                                                                                                                                                                 |
| Parcours réel dans un navigateur ; client Android                | Non faits (aucun client mobile avant P5-06)                                                                                                                                                                                                                                                  |

Preuves du 2026-12-19, lot P5-01 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK (un premier passage a échoué sur le format de `docs/VARIABLES-ENVIRONNEMENT.md`, corrigé)                                                                                                                                                                                            |
| `pnpm test`                                                      | OK — shared 397 (9 de plus qu’au lot P4-11), API 552, web 583 (dont appareils 6). Un passage intermédiaire a échoué sur deux tests d'architecture : `devices.service.ts` importait le client Prisma généré (retiré) et `Device` manquait à la liste attendue de `TENANT_SCOPE` (ajouté) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 864, 58 suites (dont appareils 13)                                                                                                                                                                                                                                                 |
| `pnpm --filter @qhse/api docs:generate`                          | OK — revue d'isolation, OpenAPI et schéma régénérés                                                                                                                                                                                                                                     |
| Migrations                                                       | 47, dont `20261219090000_devices` appliquée sur les bases de développement et de test                                                                                                                                                                                                   |
| Revue d'isolation                                                | 404 routes, dont 8 nouvelles                                                                                                                                                                                                                                                            |
| Parcours réel dans un navigateur ; client Android                | Non faits (aucun client mobile avant P5-06)                                                                                                                                                                                                                                             |

Preuves du 2026-12-18, lot P4-11 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK (un premier passage a échoué sur le typage de `exit4` dans `endpoint-review.ts`, puis sur le format du rapport : corrigés, repassés) |
| `pnpm test`                                                      | OK — shared 388, API 552, web 577                                                                                                       |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 851, 57 suites (dont sortie de Phase 4 : 8)                                                                                        |
| `pnpm --filter @qhse/api docs:generate`                          | OK — revue d'isolation régénérée ; OpenAPI et schéma inchangés                                                                          |
| Migrations                                                       | 46, aucune nouvelle                                                                                                                     |
| Revue d'isolation                                                | 396 lignes dans la table (les preuves de P4-09 et P4-10 écrivaient 397 : erreur de compte), aucune route nouvelle                       |
| Parcours réel dans un navigateur                                 | Non fait                                                                                                                                |

Preuves du 2026-12-18, lot P4-10 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `pnpm test`                                                      | OK — shared 388 (dont mesures environnementales 4), API 552, web 577 (dont indicateurs environnementaux 2)                                                                                                                                                                                                                                                                                                                                   |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | 842 sur 843, 56 suites (dont indicateurs environnementaux 8) : seul `generated-docs` a échoué, `docs/api/openapi.json` n'étant pas régénéré après le changement du schéma des définitions ; régénéré (`docs:generate`), `generated-docs` et `endpoint-review` repassés verts (7 tests). La liste des définitions « DÉMO » (5 → 9) et le résultat exact d'un indicateur (`missingConsumptions`) ont été mis à jour volontairement avec le lot |
| Migrations                                                       | 46, aucune nouvelle                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Revue d'isolation                                                | 397 routes, aucune nouvelle                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                                                                                                                                                                                                                                                                                                                                                         |

Preuves du 2026-12-18, lot P4-09 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                               |
| `pnpm test`                                                      | OK — shared 384 (dont consommations 7), API 552, web 575 (dont consommations 15)                                                                 |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 835, 55 suites (dont consommations 10) ; le nombre de permissions du Responsable QHSE (85 → 89) a été mis à jour volontairement avec le lot |
| Migrations                                                       | 46, dont `20261218090000_consumptions` appliquée sur les bases de développement et de test                                                       |
| Revue d'isolation                                                | 397 routes, dont 9 nouvelles ; aucune route publique ajoutée                                                                                     |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                                                             |

Preuves du 2026-12-16, lot P4-08 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                           |
| `pnpm test`                                                      | OK — shared 377 (dont émissions 6), API 551, web 560 (dont émissions 6)                                                                      |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 825, 54 suites (dont émissions 11) ; le nombre de permissions du Responsable QHSE (81 → 85) a été mis à jour volontairement avec le lot |
| Migrations                                                       | 45, dont `20261216090000_emissions` appliquée sur les bases de développement et de test                                                      |
| Revue d'isolation                                                | 388 routes, dont 19 nouvelles ; aucune route publique ajoutée                                                                                |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                                                         |

Preuves du 2026-12-15, lot P4-07 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                                                                                                                                                                |
| `pnpm test`                                                      | OK — shared 371 (dont déversements 3), API 550 (dont machine des déversements 3), web 554 (dont déversements 5)                                                                                                                                                                   |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | Premier passage : 1 échec, le nombre de permissions du rôle de référence Responsable QHSE (78 attendu, 81 reçu : les trois permissions `spill:*` ajoutées volontairement) ; valeur attendue mise à jour comme aux lots précédents, puis OK — 814, 53 suites (dont déversements 9) |
| Migrations                                                       | 44, dont `20261215090000_spills` appliquée sur les bases de développement et de test                                                                                                                                                                                              |
| Revue d'isolation                                                | 369 routes, dont 12 nouvelles ; aucune route publique ajoutée                                                                                                                                                                                                                     |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                                                                                                                                                                                              |

Preuves du 2026-12-14, lot P4-06 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                        |
| `pnpm test`                                                      | OK — shared 368 (dont bordereaux 4), API 546 (dont machine des bordereaux 3), web 549 (dont bordereaux 8) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 805, 52 suites (dont bordereaux 6)                                                                   |
| Migrations                                                       | 43, dont `20261214090000_waste_manifests` appliquée sur les bases de développement et de test             |
| Revue d'isolation                                                | 357 routes, dont 12 nouvelles ; aucune route publique ajoutée                                             |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                      |

Preuves du 2026-12-13, lot P4-05 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                            |
| `pnpm test`                                                      | OK — shared 364 (dont déchets 4), API 543 (dont machine des lots 3), web 541 (dont déchets 8) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 799, 51 suites (dont déchets 7)                                                          |
| Migrations                                                       | 42, dont `20261213090000_waste` appliquée sur les bases de développement et de test           |
| Revue d'isolation                                                | 345 routes, dont 13 nouvelles ; aucune route publique ajoutée                                 |
| Test i18n                                                        | Le format des clés admet désormais un chiffre dans un code stable de l'API (`waste.units.M3`) |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                          |

Preuves du 2026-12-12, lot P4-04 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                                                                                                                       |
| `pnpm test`                                                      | OK — shared 360 (dont étiquettes 3), API 539 (dont planche 2), web 533 (dont étiquettes 7). Un premier passage a vu échouer `organization.test.tsx` (délai dépassé sous charge) ; repassé tel quel, vert |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 792, 50 suites (dont étiquettes 6)                                                                                                                                                                  |
| Migrations                                                       | 41, dont `20261212090000_equipment_labels` appliquée sur les bases de développement et de test                                                                                                           |
| Revue d'isolation                                                | 332 routes, dont 3 nouvelles ; aucune route publique ajoutée                                                                                                                                             |
| Planche PDF                                                      | Rendue et relue en image (2 × 8 étiquettes, QR, numéro, désignation, site, mention DÉMO) ; QR non décodé par un lecteur                                                                                  |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                                                                                                                     |

Preuves du 2026-12-11, lot P4-03 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                   |
| `pnpm test`                                                      | OK — shared 357 (dont étalonnages 8), API 537, web 526 (dont étalonnages 4)                          |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 786, 49 suites (dont étalonnages 7)                                                             |
| Migrations                                                       | 40, dont `20261211100000_equipment_calibrations` appliquée sur les bases de développement et de test |
| Revue d'isolation                                                | 329 routes, dont 4 nouvelles                                                                         |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                 |

Preuves du 2026-12-10, lot P4-02 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                       |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                             |
| `pnpm test`                                                      | OK — shared 349, API 537, web 522 (dont contrôles d'équipement 6)                              |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 779, 48 suites (dont contrôles d'équipement 9)                                            |
| Migrations                                                       | 39, dont `20261210120000_equipment_checks` appliquée sur les bases de développement et de test |
| Revue d'isolation                                                | 325 routes, dont 12 nouvelles                                                                  |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                           |

Preuves du 2026-12-10, lot P4-01 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                           |
| `pnpm test`                                                      | OK — shared 345 (dont équipements 6), API 537 (dont machine des équipements 3), web 516 (dont équipements 9) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 770, 47 suites (dont équipements 6)                                                                     |
| Migrations                                                       | 38, dont `20261210100000_equipment` appliquée sur les bases de développement et de test                      |
| Revue d'isolation                                                | 313 routes, dont 13 nouvelles                                                                                |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                         |

Premier passage : 2 tests web en échec dans la suite complète (parcours de tout le menu au-delà de 5 s avec deux entrées de plus) ; délai rendu proportionnel au nombre d'entrées, aucune assertion changée, puis passage complet vert.

Preuves du 2026-12-09, lot P3-15 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                           |
| `pnpm test`                                                      | OK — shared 339, API 534, web 507                                            |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 764, 46 suites (dont sortie de Phase 3 : 4)                             |
| Migrations                                                       | 37, aucune nouvelle                                                          |
| Revue d'isolation                                                | 300 routes, aucune nouvelle ; scénario de sortie cité sur 9 routes de permis |
| Parcours réel dans un navigateur                                 | Non fait (lot sans écran)                                                    |

Preuves du 2026-12-09, lot P3-13 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                              |
| `pnpm test`                                                      | OK — shared 339 (dont circuit documentaire 7), API 534 (dont machine du circuit 3), web 507 (dont documents 20) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 760 (dont circuit documentaire 8, documents P1-14 adaptés 30)                                              |
| Migrations                                                       | 37, dont `20261209220000_document_circuit` appliquée sur les bases de développement et de test                  |
| Revue d'isolation                                                | 300 routes, dont 8 nouvelles                                                                                    |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                            |

Preuves du 2026-12-09, lot P3-12 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                             |
| `pnpm test`                                                      | OK — shared 332 (dont sous-traitants 13), API 531, web 497 (dont sous-traitants 8, heures par sous-traitant 2) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 752 (dont sous-traitants 10, permis et sous-traitants 1)                                                  |
| Migrations                                                       | 36, dont `20261209200000_contractors` appliquée sur les bases de développement et de test                      |
| Revue d'isolation                                                | 292 routes, dont 14 nouvelles                                                                                  |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                           |

Preuves du 2026-12-09, lot P3-10 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                       |
| `pnpm test`                                                      | OK — shared 319 (dont conformité 7), API 526 (dont machines de conformité), web 487 (dont conformité 10) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 741 (dont conformité 15, seed « DÉMO » 28)                                                          |
| Migrations                                                       | 35, dont `20261209180000_compliance` appliquée sur les bases de développement et de test                 |
| Revue d'isolation                                                | 278 routes, dont 16 nouvelles                                                                            |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                     |

Preuves du 2026-12-09, lot P3-09 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                         |
| `pnpm test`                                                      | OK — shared 312 (dont audits 11), API 525 (dont machine d'audit), web 477 (dont audits 11) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 725 (dont audits 18, seed « DÉMO » 27)                                                |
| Migrations                                                       | 34, dont `20261209160000_audits` appliquée sur les bases de développement et de test       |
| Revue d'isolation                                                | 262 routes, dont 13 nouvelles                                                              |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                       |

Preuves du 2026-12-09, lot P3-08 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                          |
| `pnpm test`                                                      | OK — shared 301 (dont coactivité 9), API 500, web 465 (dont coactivité et zones 5)          |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 706 (dont permis, consignation et coactivité 26, seed « DÉMO » 26)                     |
| Migrations                                                       | 33, dont `20261209140000_permit_simops` appliquée sur les bases de développement et de test |
| Revue d'isolation                                                | 249 routes, dont 7 nouvelles                                                                |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                        |

Preuves du 2026-12-09, lot P3-07 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                                        |
| `pnpm test`                                                      | OK — shared 291 (dont consignation 9), API 500 (dont machine des points 4), web 460 (dont consignation 3) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 699 (dont permis et consignation 19, seed « DÉMO » 26)                                               |
| Migrations                                                       | 32, dont `20261209120000_permit_lockout` appliquée sur les bases de développement et de test              |
| Revue d'isolation                                                | 242 routes, dont 3 nouvelles                                                                              |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                                      |

Preuves du 2026-12-08, lot P3-06 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                            |
| `pnpm test`                                                      | OK — shared 282 (dont permis 14), API 496 (dont machine du permis 4), web 457 (dont permis 7) |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 696 (dont permis 16, seed « DÉMO » 26)                                                   |
| Migrations                                                       | 31, dont `20261209100000_permits` appliquée sur les bases de développement et de test         |
| Revue d'isolation                                                | 239 routes, dont 9 nouvelles                                                                  |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                          |

Preuves du 2026-12-08, lot P3-05 (commandes lancées à la racine) :

| Commande                                                         | Résultat                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm build`, `pnpm lint`, `pnpm typecheck` | OK                                                                                         |
| `pnpm test`                                                      | OK — shared 268 (dont types de permis 8), API 492, web 450 (dont types de permis 10)       |
| `pnpm test:e2e` (PostgreSQL 16 local, MinIO)                     | OK — 679 (dont types de permis 18, seed « DÉMO » 25)                                       |
| Migrations                                                       | 30, dont `20261208180000_permit_types` appliquée sur les bases de développement et de test |
| Revue d'isolation                                                | 230 routes, dont 13 nouvelles                                                              |
| Parcours réel dans un navigateur                                 | Non fait pour ce lot                                                                       |

## Non vérifié

- **CI GitHub Actions** : le workflow n'a jamais tourné sur GitHub (il se déclenche sur `main` et sur les pull requests). Son job a été rejoué à l'identique en local le 2026-12-04, sauf les actions propres à GitHub (`actions/cache`, `setup-go`, compilation de MinIO dans le runner).
- Swagger UI n'a été vérifié que par son code HTTP 200, pas à l'écran (la description OpenAPI est vérifiée par un test).

## Écarts connus

- Le champ « mois » des filtres est le contrôle natif du navigateur : son libellé suit la langue du navigateur, pas celle du profil (« September 2026 » dans un Chromium anglais).
- Sites des heures travaillées triés par nom d'entreprise puis de site dans la collation de la base : « DÉMO Énergie » passe après « DÉMO Services ». Sans effet sur les données ; à reprendre si l'ordre gêne (tri selon la langue).
- P1-10 (i18n) et P1-11 (design system) sont partiellement couverts par le socle web ; leur reste à faire est décrit dans le backlog.

## Bloquant

- **D-09** (méthodes MFA) bloque P1-09.
- **D-13** (provisionnement des tenants) reste ouverte : P1-02 et P1-04 reposent sur son hypothèse provisoire (commande serveur, aucun compte transverse).
- **CI jamais exécutée sur GitHub** : le dépôt distant n'a pas de branche `main` (sa branche par défaut est `claude/admiring-dirac-s00prq`) et aucune pull request n'est ouverte. Le responsable accepte le rejeu local comme preuve (2026-12-04).
- Avant tout pilote réel : **D-01** (hébergement, lois sur les données) et **D-06** (durées de conservation).

## Prochain lot

P5-07 — Terrain : déclaration d'incident et de déversement hors ligne (saisie dans la file, photos différées avec empreinte, envoi par le moteur). **En attente :** le parcours de P5-06 sur un vrai téléphone Android, par une personne, selon `docs/rapports/RECETTE-P5-06-TELEPHONE.md` (APK de démonstration fourni le 2026-12-26) ; P5-07 commence après son retour. P3-14 reste bloqué par D-03.
