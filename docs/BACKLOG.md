# Backlog — QHSE MANAGER

Backlog priorisé. Les phases 1 et 2 sont découpées en lots courts ; les phases 3 à 7 restent volontairement à gros grain et seront détaillées à leur ouverture.

Dernière mise à jour : 2026-11-13 (Phase 0). Aucun lot de Phase 1 ne démarre avant la validation humaine du cadrage.

## Mode d'emploi

- **Un lot = une tranche verticale** : migration + API + règles métier + écran + tests + documentation, pour un seul objectif vérifiable. Quelques lots de fondation n'ont pas d'écran ; c'est indiqué et justifié dans le lot.
- **Statuts :** `À faire` · `En cours` · `Terminé` · `Bloqué (D-xx)` · `Partiel (D-xx)` (réalisable sur l'hypothèse provisoire de la décision, à reprendre si elle est tranchée autrement).
- **Parallélisation :** colonne « // » des tableaux de synthèse. `SEQ` = strictement après ses dépendances, seul sur ses fichiers ; une lettre (`A`, `B`, …) = piste pouvant être confiée à un agent distinct en même temps que les autres pistes de la même vague.
- Un lot ne passe à `Terminé` que si la « Définition de terminé » du prompt maître (section 7) est satisfaite, sorties de commandes à l'appui.

## Critères communs à tous les lots (CC)

Chaque lot doit satisfaire, en plus de ses critères propres :

- **CC-1 Isolation :** pour **chaque endpoint** ajouté ou modifié, un test d'intégration prouve qu'un utilisateur du tenant B ne peut ni lire, ni lister, ni modifier, ni archiver une ressource du tenant A ; la réponse est `404 NOT_FOUND`, identique à celle d'un identifiant inexistant ; les listes et compteurs ne contiennent aucune ligne de A.
- **CC-2 Permission :** pour chaque endpoint, un test prouve qu'un utilisateur authentifié sans la permission requise reçoit `403 FORBIDDEN`, et qu'un appel non authentifié reçoit `401 UNAUTHENTICATED`. (CC-1 et CC-2 s'appliquent à partir du lot où le mécanisme correspondant existe : P1-02 pour l'isolation au niveau de l'accès aux données, P1-05 pour les endpoints.)
- **CC-3 Audit :** chaque transition d'état et chaque action sensible produit un événement d'audit vérifié par un test (acteur, date serveur, statut précédent, nouveau statut, motif).
- **CC-4 i18n :** aucun texte d'interface en dur ; clés présentes en FR et en EN (un test échoue si une clé manque dans une langue).
- **CC-5 Migrations :** rejouables sur une base vierge ; toute table portant `tenant_id` a la RLS activée et forcée (test de catalogue de P1-02).
- **CC-6 Qualité :** `pnpm lint`, `pnpm typecheck`, `pnpm test` et `pnpm build` passent ; entrées validées côté serveur par des schémas placés dans `packages/shared` ; listes paginées avec limite imposée par le serveur ; erreurs au format unique.
- **CC-7 Preuve :** parcours principal vérifié dans l'application lancée ; ce qui n'a pas été exécuté est dit dans le rapport.

---

# Phase 1 — Fondations

**Sortie de phase (prompt maître) :** un utilisateur se connecte, n'accède qu'aux données de son tenant et de son périmètre ; la CI est verte ; une installation depuis zéro fonctionne en suivant le README.

## Synthèse et ordonnancement

| ID    | Titre                                                             | Dépend de        | Décisions                   | //  | Statut                       |
| ----- | ----------------------------------------------------------------- | ---------------- | --------------------------- | --- | ---------------------------- |
| P1-01 | Socle base de données : rôles PostgreSQL et harnais d'intégration | Socle Phase 0    | —                           | SEQ | Livré                        |
| P1-02 | Tenants et mécanisme d'isolation (application + RLS)              | P1-01            | D-02, D-12, D-13            | SEQ | Livré                        |
| P1-03 | Journal d'audit en ajout seul                                     | P1-02            | D-06 (purge seulement)      | SEQ | Livré                        |
| P1-04 | Authentification : connexion, rafraîchissement, déconnexion       | P1-03            | D-12                        | SEQ | Livré                        |
| P1-05 | RBAC : rôles, permissions, refus par défaut, harnais de tests     | P1-04            | D-05 (contenu des rôles)    | SEQ | Livré                        |
| P1-06 | Structure organisationnelle : entreprises, sites, départements    | P1-05            | —                           | A   | Livré                        |
| P1-07 | Périmètres d'accès (entreprise, site, département)                | P1-06            | D-05                        | A   | Livré                        |
| P1-08 | Gestion des utilisateurs : invitation, activation, mot de passe   | P1-05            | D-03 (production seulement) | B   | Livré                        |
| P1-09 | MFA pour les comptes privilégiés                                  | P1-08            | D-09                        | B   | Bloqué (D-09)                |
| P1-10 | i18n FR/EN et paramètres régionaux                                | P1-06            | —                           | A   | Livré                        |
| P1-11 | Design system de base                                             | Socle Phase 0    | —                           | W   | Livré                        |
| P1-12 | Idempotence et contrôle de version des écritures                  | P1-06            | —                           | A   | Livré                        |
| P1-13 | Stockage de fichiers et upload sécurisé                           | P1-05            | D-01 (production seulement) | C   | Livré                        |
| P1-14 | Documents, versions contrôlées et numérotation métier             | P1-13, P1-07     | D-06 (purge seulement)      | SEQ | Livré                        |
| P1-15 | Clôture de la Phase 1 : installation depuis zéro, E2E, rapport    | Tous les lots P1 | —                           | SEQ | Livré, validation en attente |

### Parallélisation de la Phase 1

- **Tronc strictement séquentiel :** P1-01 → P1-02 → P1-03 → P1-04 → P1-05. Chacun pose un mécanisme dont le suivant dépend ; ils modifient les mêmes fichiers transverses (module `tenancy`, gardes globaux, schéma Prisma). **Un seul agent à la fois sur `apps/api`.**
- **Piste W (web seul), dès maintenant et en parallèle du tronc :** P1-11 ne touche que `apps/web` et aucune table.
- **Après P1-05, trois pistes parallèles** qui touchent des modules et des tables distincts :
  - **A** — `organization` : P1-06 → P1-07 → P1-10, puis P1-12 (qui modifie les endpoints de P1-06 : jamais en même temps que P1-06/P1-07).
  - **B** — `users`/`auth` : P1-08 → P1-09.
  - **C** — `files` : P1-13.
- **Points de contact à arbitrer par le lead :** P1-07 (table des affectations de rôles) et P1-08 (table `users`) touchent tous deux le voisinage du RBAC — convenir des fichiers avant de lancer ; P1-14 attend la fin des pistes A et C.
- **Condition technique :** le schéma Prisma et le dossier des migrations sont partagés. P1-01 doit dire si le schéma peut être réparti en fichiers par domaine avec la version installée. Dans tous les cas, **les migrations de pistes parallèles sont intégrées une par une par le lead**, chacune rejouée sur base vierge après intégration.

## Lots détaillés

### P1-01 — Socle base de données : rôles PostgreSQL et harnais de tests d'intégration

- **Objectif.** Disposer d'une base où la RLS peut réellement s'appliquer et d'un harnais qui teste l'API contre un PostgreSQL réel, en local comme en CI.
- **Dépendances.** Socle de Phase 0 (monorepo, API avec endpoint de santé, CI).
- **Contenu.** Lot technique sans écran (aucun objet utilisateur).
  1. Deux rôles PostgreSQL : un rôle propriétaire pour les migrations ; un rôle d'exécution pour l'API, non superutilisateur, non propriétaire, sans `BYPASSRLS` (ADR 0002, § 4). Créés par un script d'initialisation en développement et en CI ; variables correspondantes ajoutées à `.env.example` sans secret réel.
  2. Harnais d'intégration : création d'une base de test, application des migrations, exécution des tests avec le rôle d'exécution, nettoyage entre tests.
  3. Vérifier et consigner : possibilité de répartir le schéma Prisma en plusieurs fichiers par domaine avec la version installée ; à défaut, la règle de fusion séquentielle s'applique.
  4. README : démarrage de la base, application des migrations, lancement des tests d'intégration, avec les commandes réelles.
- **Critères d'acceptation.**
  - [x] Un test d'intégration se connecte avec le rôle d'exécution et vérifie dans le catalogue qu'il n'est ni superutilisateur, ni `BYPASSRLS`, ni propriétaire des tables.
  - [x] Le rôle d'exécution ne peut pas exécuter de DDL (test : `CREATE TABLE` refusé).
  - [x] Sur une base vierge, la commande de migration documentée aboutit ; relancée, elle ne fait rien.
  - [x] La CI exécute les tests d'intégration contre son service PostgreSQL et échoue si la base est inaccessible (pas de test ignoré silencieusement).
  - [x] Le résultat du point 3 est écrit dans l'ADR 0001 (section Conséquences).
  - [x] CC-5, CC-6.
- **Livré le 2026-11-13.** Écart : la CI et Docker Compose n'ont pas pu être exécutés dans l'environnement de travail ; le script d'initialisation et les tests ont été validés contre un PostgreSQL 16 local. Aucune migration n'existe encore : « base vierge » a donc été vérifié avec un historique vide.

### P1-02 — Tenants et mécanisme d'isolation (application + RLS)

- **Objectif.** Prouver, avant toute table métier, que les données de deux tenants sont étanches par deux barrières indépendantes.
- **Dépendances.** P1-01. Décisions : D-02 (modèle d'isolation — hypothèse provisoire : base partagée + RLS), D-12 (unicité de l'e-mail — hypothèse : par tenant), D-13 (provisionnement — hypothèse : commande d'administration).
- **Contenu.** Lot technique sans écran. Commence par un **spike** qui départage les deux variantes de l'ADR 0002, § 5 ; le résultat met à jour l'ADR.
  1. Table `tenants` (non filtrée par tenant) ; table `users` minimale (`id`, `tenant_id`, `email`, `status`, colonnes techniques de l'ADR 0004). `users` est créée ici parce qu'il faut une première table à portée tenant pour prouver le mécanisme ; elle est complétée par P1-04.
  2. Contexte de requête (tenant, utilisateur) et client de données à portée tenant, seul point d'accès autorisé (ADR 0002, § 2 et 3). Générateur d'UUID v7 (ADR 0004, § 1).
  3. Politique RLS, `ENABLE` + `FORCE`, clés étrangères composites.
  4. Commande d'administration de création d'un tenant (D-13, option A).
- **Critères d'acceptation.**
  - [x] Barrière 2 seule : avec le rôle d'exécution et **sans passer par la couche applicative** (SQL direct), une session positionnée sur le tenant A ne voit, ne modifie et ne supprime aucune ligne de B ; l'insertion d'une ligne portant le `tenant_id` de B est refusée.
  - [x] Échec fermé : sans tenant positionné, une lecture renvoie zéro ligne et une écriture est refusée.
  - [x] Barrière 1 seule : le client à portée tenant écrase tout `tenant_id` fourni par l'appelant et filtre lectures, mises à jour et archivages ; un accès hors contexte lève une erreur.
  - [x] Pas de fuite par le pool : test de concurrence alternant au moins 200 requêtes de deux tenants sur un pool limité à 2 connexions, sans aucune ligne de l'autre tenant.
  - [x] Test de catalogue : échoue si une table possédant `tenant_id` n'a pas la RLS activée et forcée avec la politique attendue (réutilisé par CC-5).
  - [x] Test d'architecture ou règle de lint : l'import du client Prisma brut hors du module `tenancy` fait échouer la vérification.
  - [x] Une clé étrangère vers une ligne d'un autre tenant est refusée par la base.
  - [x] La commande de création de tenant est documentée et testée ; aucun endpoint HTTP ne permet de créer ou de lister des tenants.
  - [x] Surcoût mesuré de la variante retenue consigné dans l'ADR 0002 ; statut de l'ADR mis à jour.
  - [x] CC-5, CC-6.
- **Livré le 2026-11-13** sur la décision D-02 (base partagée) et les hypothèses provisoires D-12 et D-13. Variante retenue : une transaction par unité de travail (`TenantDatabase.run`). Le garde HTTP qui établit le contexte tenant à partir de la session relève de P1-04.

### P1-03 — Journal d'audit en ajout seul

- **Objectif.** Fournir le service d'audit que tous les lots suivants utiliseront, avec un refus de modification garanti par la base.
- **Dépendances.** P1-02. Décision : D-06 (seulement pour la purge, non développée ici).
- **Contenu.** Table `audit_events` et module `audit` (ADR 0005) ; écriture dans la transaction métier ; privilèges, politiques RLS `INSERT`/`SELECT` et déclencheur de refus. Lot sans écran ni endpoint : la consultation arrive avec P1-05, quand les permissions existent.
- **Critères d'acceptation.**
  - [x] Avec le rôle d'exécution, `UPDATE`, `DELETE` et `TRUNCATE` sur `audit_events` sont refusés (trois tests).
  - [x] Atomicité : si la transaction métier est annulée, aucun événement n'est écrit ; si l'écriture de l'événement échoue, la modification métier est annulée.
  - [x] `occurred_at` est fixé par le serveur ; une valeur fournie par l'appelant est ignorée.
  - [x] Un événement du tenant A est invisible depuis le contexte du tenant B (isolation au niveau de l'accès aux données).
  - [x] Le service refuse d'enregistrer une transition sans statut précédent, nouveau statut et acteur.
  - [x] Faisabilité du partitionnement par période vérifiée et consignée dans l'ADR 0005 (mis en place, ou reporté avec la dette écrite).
  - [x] CC-5, CC-6.
- **Livré le 2026-11-13.** Partitionnement vérifié faisable et reporté (dette dans l'ADR 0005). Écart : politique RLS unique au lieu de politiques `INSERT`/`SELECT` (justifié dans l'ADR).

### P1-04 — Authentification : connexion, rafraîchissement, déconnexion

- **Objectif.** Un utilisateur existant se connecte depuis le web, garde sa session et se déconnecte ; le tenant de chaque requête vient désormais de la session.
- **Dépendances.** P1-03. Décision : D-12 (hypothèse provisoire : option A). ADR 0003.
- **Contenu.** Complément de `users` (hachage Argon2id) ; table des jetons de rafraîchissement (familles) ; endpoints `POST /api/v1/auth/login`, `/refresh`, `/logout`, `GET /api/v1/auth/me` ; garde global d'authentification qui alimente le contexte tenant ; limitation de débit et verrouillage progressif ; écran de connexion web, garde de routes, rafraîchissement silencieux. Les comptes sont créés par la commande d'administration (un administrateur initial par tenant) jusqu'à P1-08.
- **Critères d'acceptation.**
  - [x] Connexion valide : jeton d'accès + cookie de rafraîchissement `HttpOnly` ; `GET /auth/me` renvoie l'utilisateur et son tenant.
  - [x] Les réponses pour compte inconnu, mot de passe faux et tenant inconnu sont identiques (corps et statut).
  - [x] Rotation : un jeton de rafraîchissement utilisé une fois ne fonctionne plus ; sa réutilisation hors fenêtre de grâce révoque toute la famille et crée un événement d'audit.
  - [x] Fenêtre de grâce : le rejeu immédiat du jeton précédent ne déconnecte pas l'utilisateur (test) ; la fenêtre est paramétrable.
  - [x] Après N échecs, le délai imposé augmente (test avec horloge simulée) ; la limitation de débit répond `429 RATE_LIMITED`.
  - [x] Aucun mot de passe, hachage ni jeton dans les réponses et les journaux (test sur la sortie des journaux).
  - [x] Jeton d'accès expiré, mal signé, ou portant un tenant modifié : `401`.
  - [x] **CC-1 :** un jeton du tenant B ne permet d'obtenir par `/auth/me` aucune donnée de A ; un jeton de rafraîchissement de A présenté dans le contexte de B est refusé.
  - [x] **CC-2 (partie authentification) :** toute route non marquée publique répond `401` sans jeton — test générique parcourant toutes les routes enregistrées.
  - [x] Événements d'audit : connexion réussie, échec sur compte connu, déconnexion, révocation de famille (CC-3).
  - [x] Fonctionnement du cookie vérifié en développement (origines 5173/3000) et documenté pour un déploiement derrière reverse proxy.
  - [x] Écran de connexion en FR et EN, états de chargement et d'erreur (CC-4) ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-13** sur la décision D-12 (code d'organisation). Écart : dans la fenêtre de grâce, un nouveau successeur est émis au lieu du même (ADR 0003). Reste à faire consigné dans l'ADR (purge des sessions expirées, re-hachage, mots de passe courants).

### P1-05 — RBAC : rôles, permissions, refus par défaut, harnais de tests

- **Objectif.** Aucune route n'est accessible sans permission déclarée ; un administrateur de tenant gère rôles et attributions ; les lots suivants disposent d'un harnais qui rend CC-1 et CC-2 peu coûteux.
- **Dépendances.** P1-04. Décision : D-05 (contenu des rôles de référence — le mécanisme n'est pas bloqué). `docs/ROLES-PERMISSIONS.md`.
- **Contenu.** Catalogue de permissions `resource:action` défini dans le code (`packages/shared`) ; tables des rôles, des permissions par rôle et des attributions (périmètre « tenant » uniquement à ce stade) ; garde global de permission ; endpoints de gestion des rôles et des attributions ; endpoint de consultation du journal d'audit (`audit-log:read`) ; écrans web : liste des rôles, détail d'un rôle, attribution à un utilisateur, consultation du journal d'audit ; harnais de tests paramétré (isolation + permission) ; rôles de référence installés à la création d'un tenant.
- **Critères d'acceptation.**
  - [x] Refus par défaut : un test parcourt toutes les routes enregistrées et échoue si l'une n'a ni permission déclarée ni marquage public explicite ; une route ajoutée sans déclaration répond `403`.
  - [x] Les permissions sont évaluées côté serveur à chaque requête : le retrait d'un rôle prend effet à la requête suivante, sans reconnexion (test).
  - [x] Un utilisateur ne peut pas s'attribuer un rôle ni attribuer une permission qu'il ne détient pas (test d'élévation de privilèges).
  - [x] Tout changement de droits (création ou modification de rôle, attribution, retrait) crée un événement d'audit (CC-3).
  - [x] Le dernier administrateur d'un tenant ne peut pas se retirer son rôle.
  - [x] **CC-1 et CC-2** pour chaque endpoint de rôles, d'attributions et du journal d'audit, écrits avec le harnais ; le harnais est documenté dans le guide de contribution.
  - [x] Écrans en FR/EN avec états vide, chargement et erreur ; menus masqués sans permission, le serveur restant seul juge (CC-4).
  - [x] `docs/ROLES-PERMISSIONS.md` mis à jour avec les clés réellement implémentées ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-13** sur la décision D-05. Les rôles de référence installés sont ceux qui portent des permissions existantes (Administrateur, Responsable QHSE, Auditeur) ; les autres postes sont créés par l'administrateur. La suppression d'un rôle non attribué est physique et tracée (un rôle est une configuration, pas un dossier). Harnais documenté dans `docs/CONTRIBUTING.md`.

### P1-06 — Structure organisationnelle : entreprises, sites, départements

- **Objectif.** L'administrateur d'un tenant décrit son organisation : entreprises, sites (pays, fuseau horaire, devise), départements.
- **Dépendances.** P1-05.
- **Contenu.** Tables `companies`, `sites`, `departments` ; endpoints de création, lecture, liste (pagination, filtres, tri), modification et archivage logique pour chacune ; écrans web liste + formulaire. Un site porte un pays, un fuseau horaire IANA et une devise. Aucune notion de projet ni de contrat dans ce lot (voir « Points à clarifier »).
- **Critères d'acceptation.**
  - [x] Fuseau horaire, pays et devise validés contre des listes de référence (valeur inconnue : `400 VALIDATION_FAILED`).
  - [x] Archivage logique : une entité archivée disparaît des listes par défaut, reste consultable par filtre ; aucune suppression physique n'est exposée.
  - [x] Un département ne peut être rattaché qu'à un site du même tenant (refus prouvé au niveau de l'API **et** de la base).
  - [x] Unicité du code d'entreprise et de site **par tenant** : le même code peut exister dans deux tenants.
  - [x] Listes : taille de page supérieure à la limite refusée ; tri et filtres couverts par des tests.
  - [x] Création, modification et archivage tracés (CC-3).
  - [x] **CC-1 et CC-2** pour chacun des endpoints des trois ressources.
  - [x] Écrans FR/EN, états vide/chargement/erreur, avertissement avant perte de saisie (CC-4) ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-15.** Choix faits : une entreprise porte les sites, un site porte les départements ; le rattachement est fixé à la création (un site ne change pas d'entreprise) ; un parent ne s'archive pas tant qu'il a des enfants actifs ; une fiche archivée est en lecture seule jusqu'à sa restauration. L'ordre de tri des textes dépend de la collation du serveur PostgreSQL (dette : fixer une collation insensible à la casse avant le pilote).

### P1-07 — Périmètres d'accès (entreprise, site, département)

- **Objectif.** Un rôle est attribué sur un périmètre ; un utilisateur ne voit et ne modifie que ce qui relève de ses périmètres.
- **Dépendances.** P1-06. Décision : D-05.
- **Contenu.** L'attribution de rôle porte un type de périmètre (`tenant`, `company`, `site`, `department`) et l'identifiant correspondant ; le type est extensible à `project` et `contract`, **sans** créer ces entités maintenant ; résolution centralisée des périmètres effectifs (un périmètre « entreprise » couvre ses sites, un périmètre « site » ses départements) ; filtre de périmètre appliqué de façon centralisée, comme le filtre tenant ; application aux endpoints de P1-06 ; écran d'attribution avec choix du périmètre.
- **Critères d'acceptation.**
  - [x] Un utilisateur dont le rôle porte sur le site S1 ne lit, ne liste et ne modifie aucun département de S2 du **même tenant** : `404` en accès direct, absence dans les listes.
  - [x] Héritage : un périmètre « entreprise » donne accès à tous ses sites et à leurs départements ; un périmètre « tenant » à tout.
  - [x] Cumul : deux attributions sur deux sites donnent l'union des périmètres, pas l'intersection.
  - [x] Attribuer un rôle sur un périmètre d'un autre tenant est refusé (`404`).
  - [x] Un utilisateur ne peut attribuer un rôle que dans les limites de son propre périmètre.
  - [x] Le retrait d'une attribution prend effet à la requête suivante ; tout changement est tracé (CC-3).
  - [x] Le harnais de P1-05 est étendu par un **test de périmètre** réutilisable par les lots métier ; CC-1 et CC-2 restent verts sur les endpoints de P1-05 et P1-06.
  - [x] `docs/ROLES-PERMISSIONS.md` mis à jour ; CC-4, CC-5, CC-6, CC-7.
- **Livré le 2026-11-15** (ADR 0007). Les routes d'attribution ont changé : `POST /users/:id/role-assignments` et `DELETE /users/:id/role-assignments/:assignmentId`. Limites : la liste des utilisateurs reste réservée au droit sur tout le tenant ; les listes de choix du web sont plafonnées à 100 éléments.

### P1-08 — Gestion des utilisateurs : invitation, activation, désactivation, mot de passe

- **Objectif.** Un administrateur invite, désactive et réactive les utilisateurs de son tenant ; chacun gère son mot de passe.
- **Dépendances.** P1-05. Décision : D-03 (uniquement pour le fournisseur de production ; le lot utilise un relais SMTP de test local).
- **Contenu.** Endpoints de liste, invitation, détail, modification, désactivation et réactivation des utilisateurs ; activation par lien à usage unique ; mot de passe oublié et changement de mot de passe ; port interne d'envoi d'e-mail avec transport SMTP ; gabarits d'e-mail FR/EN ; écrans web correspondants.
- **Critères d'acceptation.**
  - [x] Jetons d'invitation et de réinitialisation : à usage unique, expirants, stockés hachés (tests : second usage refusé, jeton expiré refusé).
  - [x] « Mot de passe oublié » répond de façon identique que le compte existe ou non.
  - [x] Désactiver un compte ou changer son mot de passe révoque ses sessions : le jeton de rafraîchissement est refusé juste après (test).
  - [x] Politique de mot de passe appliquée côté serveur (trop court ou trop courant : `400`).
  - [x] Même adresse e-mail acceptée dans deux tenants distincts, refusée en double dans un même tenant (hypothèse D-12 A).
  - [x] L'e-mail part dans la langue de l'utilisateur ; en test, il est capturé et son contenu vérifié ; aucun envoi réel.
  - [x] Invitation, activation, désactivation, réactivation, changement et réinitialisation de mot de passe tracés (CC-3).
  - [x] **CC-1 et CC-2** pour chaque endpoint d'utilisateurs ; les routes publiques (activation, mot de passe oublié) sont soumises à la limitation de débit (test).
  - [x] Écrans FR/EN (CC-4) ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-23.** Tant qu'aucun fournisseur d'e-mail n'est configuré (D-03), l'API renvoie le lien d'invitation ou de réinitialisation à l'administrateur, qui le transmet lui-même ; avec `MAIL_TRANSPORT=smtp`, le lien part par e-mail et n'est plus renvoyé. « Mot de passe oublié » n'envoie rien sans transport e-mail. La « modification » d'un utilisateur se limite à sa langue (`PATCH /auth/me`) et à ses rôles : il n'existe pas encore de nom ni de fiche détaillée à modifier.

### P1-09 — MFA pour les comptes privilégiés

- **Objectif.** Les comptes privilégiés ne peuvent pas utiliser la plateforme sans second facteur.
- **Dépendances.** P1-08. Décision : **D-09 (bloquant)** — hypothèse provisoire : TOTP + codes de secours.
- **Contenu.** Enrôlement TOTP, vérification à la connexion en deux étapes, codes de secours à usage unique, réinitialisation par un administrateur, écrans web.
- **Critères d'acceptation.**
  - [ ] Un compte détenant une permission privilégiée (liste de D-09) sans MFA enrôlé ne peut appeler que les endpoints d'enrôlement ; tout autre appel est refusé.
  - [ ] Aucun jeton d'accès complet n'est émis avant la validation du second facteur.
  - [ ] Code TOTP valide accepté une seule fois ; tolérance de décalage d'horloge bornée et testée ; codes erronés soumis à la limitation de débit.
  - [ ] Code de secours utilisable une seule fois ; secret TOTP chiffré au repos et jamais renvoyé après l'enrôlement.
  - [ ] Réinitialisation par un administrateur : permission dédiée, impossible sur soi-même, tracée (CC-3).
  - [ ] **CC-1 et CC-2** pour chaque endpoint MFA.
  - [ ] Écrans FR/EN (CC-4) ; CC-5, CC-6, CC-7.

### P1-10 — i18n FR/EN et paramètres régionaux

- **Objectif.** Chaque utilisateur travaille dans sa langue ; dates et nombres s'affichent selon le site et la langue.
- **Dépendances.** P1-06 (fuseau du site). Le socle web contient déjà i18next ; ce lot le complète.
- **Contenu.** Préférence de langue enregistrée sur le profil (endpoint de mise à jour du profil) ; sélecteur de langue ; utilitaires partagés de formatage (dates dans le fuseau du site, nombres, devise) ; messages d'erreur de l'API traduits côté client à partir du **code d'erreur stable** ; convention de nommage des clés ; test de complétude des traductions.
- **Critères d'acceptation.**
  - [x] Le changement de langue est immédiat et persistant d'une session à l'autre.
  - [x] Un test échoue si une clé existe en FR sans équivalent EN, ou l'inverse (support de CC-4).
  - [x] Une date stockée en UTC s'affiche dans le fuseau **du site** concerné, avec le fuseau indiqué (tests sur deux fuseaux et sur un changement de jour).
  - [x] Les montants sont formatés par devise (cas XAF, sans décimales, couvert par un test).
  - [x] Chaque code de `ERROR_CODES` a un message en FR et en EN ; un code inconnu donne un message générique, jamais un texte technique brut.
  - [x] Ajouter une langue (portugais prévu) ne demande qu'un fichier de traductions et une entrée dans la liste des langues (vérifié par un test avec une langue factice).
  - [x] **CC-1 et CC-2** pour l'endpoint de profil ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-23.** Profil : `PATCH /auth/me` (langue seulement). Les dates sans site rattaché (journal d'audit) s'affichent dans le fuseau de l'appareil, indiqué à l'écran. Le portugais n'est pas ajouté : seule la procédure est prouvée, avec une langue factice.

### P1-11 — Design system de base

- **Objectif.** Un jeu de composants accessibles commun à tous les écrans, pour éviter que chaque lot invente les siens.
- **Dépendances.** Socle web de Phase 0. Aucune table, aucun endpoint.
- **Contenu.** Jetons de design (couleurs, espacements, typographie) ; composants : bouton, champ de formulaire avec message d'erreur, sélecteur, case à cocher, boîte de dialogue, notification, tableau paginé (recherche, tri, état vide), en-tête de page, navigation principale adaptable mobile/tablette, indicateurs de chargement et d'erreur ; page de démonstration interne.
- **Critères d'acceptation.**
  - [x] Chaque composant a des tests (rendu, navigation au clavier, attributs d'accessibilité).
  - [x] Contraste WCAG AA vérifié pour chaque couple texte/fond des jetons (test automatisé sur les valeurs).
  - [x] Cibles tactiles d'au moins 44 × 44 px sur les éléments interactifs.
  - [x] Aucun texte en dur dans les composants (libellés passés par i18n) (CC-4).
  - [x] Pas de nouvelle dépendance lourde sans justification écrite ; taille du bundle avant/après consignée dans le rapport.
  - [x] Utilisable à 360 px de large sans défilement horizontal (vérifié dans l'application lancée).
  - [x] CC-6, CC-7.
- **Livré le 2026-12-03.** Aucune nouvelle dépendance. Taille du bundle, mesurée avec `NODE_ENV=production` des deux côtés : avant 680,6 Kio au total (chargement initial 570,9 Kio, 174,3 Kio gzip), après 686,2 Kio (initial 584,4 Kio, 178,2 Kio gzip). Corrigé au passage : le `.env` racine fixait `NODE_ENV=development`, que Vite suivait, si bien que `pnpm build` livrait la version de développement de React (939,6 Kio) ; le build de production refuse désormais ce cas. Corrigés aussi : lien d'évitement de 24 px de haut, bouton « retirer le rôle » réduit à 43 px. Écarts : seuls les écrans Documents (liste, création), Organisation (listes, formulaire) et les messages ont adopté les nouveaux composants ; les autres écrans (rôles, utilisateurs, journal d'audit, fichiers, connexion et comptes) gardent leur balisage, à migrer quand ils seront modifiés. Les textes de la page de démonstration restent dans les fichiers de langue livrés en production (environ 2 Kio gzip).

### P1-12 — Idempotence et contrôle de version des écritures

- **Objectif.** Rejouer une écriture ne crée aucun doublon ; deux modifications concurrentes ne s'écrasent pas en silence. Mécanisme prouvé sur les endpoints de P1-06, puis obligatoire pour tous les lots suivants.
- **Dépendances.** P1-06. ADR 0004, § 1, 3 et 4.
- **Contenu.** Traitement de l'en-tête `Idempotency-Key` (table des clés, écrite dans la transaction) ; acceptation d'un `id` fourni par le client à la création ; contrôle de la `version` à la modification ; prise en charge côté web (clé générée par soumission de formulaire, message en cas de conflit).
- **Critères d'acceptation.**
  - [x] Même clé et même contenu envoyés deux fois : une seule ligne créée, deux réponses identiques.
  - [x] Même clé, contenu différent : `409 CONFLICT`.
  - [x] Deux requêtes simultanées avec la même clé : une seule création (test de concurrence).
  - [x] Création avec un `id` fourni : accepté s'il est bien formé, `400` sinon ; même `id` rejoué avec un contenu identique : pas de doublon.
  - [x] Un `id` déjà utilisé par un **autre tenant** produit une réponse indiscernable d'un conflit ordinaire et ne révèle rien de l'autre tenant (CC-1).
  - [x] Modification avec une `version` périmée : `409`, rien n'est écrasé ; l'écran propose de recharger.
  - [x] Une clé d'idempotence du tenant A n'a aucun effet dans le tenant B.
  - [x] Points laissés ouverts par l'ADR 0004 tranchés et consignés (UUID v4 en entrée, en-tête obligatoire ou non, durée de conservation de départ).
  - [x] CC-1 et CC-2 restent verts sur les endpoints modifiés ; CC-5, CC-6, CC-7.
- **Livré le 2026-11-23** (ADR 0004, « Résultats du lot P1-12 »). Corrigé au passage : après un enregistrement réussi, les formulaires d'organisation et de rôle se reconstruisaient et le message de confirmation disparaissait.

### P1-13 — Stockage de fichiers et upload sécurisé

- **Objectif.** Déposer et récupérer un fichier de façon sûre, sur un stockage compatible S3 (MinIO en local et on-premise).
- **Dépendances.** P1-05. Décision : D-01 (uniquement pour le stockage de production).
- **Contenu.** Service MinIO ajouté au Docker Compose de développement ; module `files` ; table des métadonnées de fichier ; endpoints de dépôt, de métadonnées et d'obtention d'une URL de téléchargement signée ; composant web de dépôt avec progression et reprise après erreur.
- **Critères d'acceptation.**
  - [x] Type **réel** contrôlé sur le contenu : un exécutable renommé en `.pdf` est refusé (test).
  - [x] Taille maximale appliquée côté serveur ; liste blanche de types configurable.
  - [x] Nom d'origine assaini et conservé comme simple métadonnée ; la clé de stockage est générée par le serveur et préfixée par tenant (test avec `../` et caractères spéciaux).
  - [x] Aucun fichier servi directement : téléchargement uniquement par URL signée de courte durée, délivrée après contrôle de permission ; URL expirée refusée (test).
  - [x] Empreinte (hash) calculée et stockée ; elle est vérifiée au téléchargement de contrôle.
  - [x] Analyse antivirus : point d'extension prévu et désactivé par défaut ; l'absence d'antivirus est écrite dans la documentation (pas de fausse assurance).
  - [x] Dépôt et délivrance d'URL tracés (CC-3).
  - [x] **CC-1 et CC-2** pour chaque endpoint : un utilisateur du tenant B n'obtient ni métadonnées ni URL signée pour un fichier de A.
  - [x] Aucune dépendance à un service cloud propriétaire : tests exécutés contre MinIO.
  - [x] CC-4, CC-5, CC-6, CC-7.
- **Livré le 2026-11-23** (ADR 0008). Tests d'intégration exécutés contre MinIO compilé depuis ses sources officielles. Le téléchargement passe par un lien signé **de l'API**, pas par une URL présignée du stockage, qui reste privé. Reprise : un envoi interrompu repart du début avec le même identifiant, sans doublon ; l'envoi par morceaux n'est pas fait. Un fichier n'est rattaché à aucun périmètre : les droits `file:*` ne valent que sur tout le tenant, en attendant P1-14. **Aucun antivirus.**

### P1-14 — Documents, versions contrôlées et numérotation métier

- **Objectif.** Créer un document, en publier des versions successives sans perdre les anciennes, avec un numéro lisible attribué par le serveur.
- **Dépendances.** P1-13, P1-07 (un document est rattaché à un périmètre). Décision : D-06 (purge seulement). ADR 0004, § 2.
- **Contenu.** Service de numérotation par tenant (table de compteurs, format configurable) — créé ici avec son premier consommateur ; tables des documents et de leurs versions ; endpoints de création, liste, détail, ajout de version, archivage ; écrans liste, fiche et historique des versions. Le circuit de validation documentaire avancé relève de la Phase 3.
- **Critères d'acceptation.**
  - [x] Numéros : séquentiels par tenant et par type, sans doublon sous 50 créations concurrentes (test) ; deux tenants ont chacun leur numéro 1 ; un numéro n'est jamais réattribué.
  - [x] Une création annulée ne consomme pas de numéro (test de transaction annulée).
  - [x] Ajouter une version n'altère ni ne supprime les précédentes ; une version publiée est immuable (toute modification refusée).
  - [x] Une seule version « courante » par document, garantie par une contrainte en base.
  - [x] Le téléchargement d'une ancienne version reste possible pour qui en a la permission, et il est tracé.
  - [x] Archivage logique uniquement ; création, nouvelle version et archivage tracés (CC-3).
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint.
  - [x] Idempotence et contrôle de version de P1-12 appliqués aux créations et modifications.
  - [x] Écrans FR/EN (CC-4) ; CC-5, CC-6, CC-7.
- **Livré le 2026-12-03** (ADR 0004 § 2, complément de l'ADR 0008). Numéros `POL`, `PRO`, `INS`, `FOR`, `DOC` suivis de 4 chiffres, une séquence par type. Écarts : le format d'un tenant ne se change qu'en base (pas d'écran) ; pas de remise à zéro annuelle ; un périmètre « département » ne couvre aucun document ; le formulaire de création a besoin de `organization:read` pour proposer les emplacements ; l'écran ne vérifie pas le type ni la taille du fichier avant l'envoi (le serveur le fait) ; la purge des anciennes versions attend D-06.

### P1-15 — Clôture de la Phase 1

- **Objectif.** Démontrer les critères de sortie de la phase et obtenir la validation humaine.
- **Dépendances.** Tous les lots P1 terminés (P1-09 peut être reporté si D-09 reste ouverte, avec mention explicite dans le rapport).
- **Critères d'acceptation.**
  - [x] Installation depuis zéro rejouée sur un environnement vierge en suivant **uniquement** le README ; chaque écart corrigé dans le README.
  - [x] Test de bout en bout : connexion → un utilisateur du site S1 du tenant A ne voit ni les données de S2, ni celles du tenant B.
  - [x] Revue d'isolation : liste de tous les endpoints avec, pour chacun, la référence de ses tests d'isolation et de permission ; aucun manquant.
  - [x] Seed de démonstration étiqueté « DÉMO », refusant de s'exécuter si l'environnement est la production (test).
  - [x] CI verte sur le commit de fin de phase (lien ou sortie à l'appui). Job rejoué à l'identique en local, vert ; **preuve acceptée par le responsable le 2026-12-04** (option c du rapport). Le workflow n'a pas encore tourné sur GitHub (déclenché sur `main` ou une pull request).
  - [x] Documentation à jour : schéma de base de données, OpenAPI générée, variables d'environnement, guide de contribution.
  - [x] Rapport de phase rédigé, dette et écarts listés ; **arrêt et attente de validation** avant la Phase 2.
- **Livré le 2026-12-04.** Rapport : `docs/rapports/RAPPORT-PHASE-1.md`. Jeu de démonstration `pnpm demo:seed` ; scénario de sortie `phase1-exit.e2e-spec.ts` ; revue `docs/REVUE-ISOLATION.md` (58 routes, vérifiée par `endpoint-review.e2e-spec.ts`) ; `docs/api/openapi.json` et `docs/SCHEMA-BDD.md` générés et vérifiés par `generated-docs.e2e-spec.ts` ; `docs/VARIABLES-ENVIRONNEMENT.md` vérifié par `env-docs.spec.ts`. Écart : P1-09 reporté (D-09).

---

# Phase 2 — MVP QHSE

**Sortie de phase (prompt maître) :** test E2E de la chaîne incident → enquête → CAPA → vérification → clôture, avec permissions et journal d'audit.

Les états et transitions cités ci-dessous sont des **propositions** à valider avec un praticien QHSE (D-05, D-10) ; chaque lot commence par écrire sa table de transitions dans la documentation du module.

## Synthèse et ordonnancement

| ID    | Titre                                                           | Dépend de           | Décisions | //  | Statut                          |
| ----- | --------------------------------------------------------------- | ------------------- | --------- | --- | ------------------------------- |
| P2-01 | Référentiel de classification des incidents                     | Phase 1 validée     | D-10      | SEQ | Livré (contenu D-10 provisoire) |
| P2-02 | Déclaration d'incident et moteur de machine à états             | P2-01               | D-05      | SEQ | Livré (2026-12-04)              |
| P2-03 | Incidents : qualification, traitement et clôture                | P2-02               | D-05      | A   | Livré (2026-12-04)              |
| P2-04 | Incidents : pièces jointes et photos                            | P2-02               | —         | A   | Livré (2026-12-04)              |
| P2-05 | Enquêtes                                                        | P2-03               | D-05      | A   | Livré (2026-12-04)              |
| P2-06 | CAPA : création, affectation, suivi                             | P2-02               | —         | B   | Livré (2026-12-04)              |
| P2-07 | CAPA : workflow, preuve, vérification d'efficacité, réouverture | P2-06               | D-05      | B   | Livré (2026-12-04)              |
| P2-08 | Matrices de risques configurables et versionnées                | P2-02               | D-10      | C   | Livré (contenu D-10 provisoire) |
| P2-09 | Registre des risques : évaluations initiale et résiduelle       | P2-08               | —         | C   | Livré                           |
| P2-10 | Modèles de checklists versionnés                                | P2-02               | —         | D   | Livré                           |
| P2-11 | Inspections : planification, exécution, constats                | P2-10, P2-06        | —         | D   | Livré                           |
| P2-12 | Heures travaillées                                              | Phase 1 validée     | D-11      | E   | Livré (2026-12-06)              |
| P2-13 | Moteur de KPI et dictionnaire en configuration                  | P2-12, P2-03        | D-11      | E   | Livré (2026-12-06)              |
| P2-14 | Dashboard par rôle et périmètre                                 | P2-13, P2-07, P2-11 | D-11      | SEQ | Livré (2026-12-06)              |
| P2-15 | Exports CSV et XLSX                                             | P2-03, P2-07        | —         | F   | Livré                           |
| P2-16 | Exports PDF                                                     | P2-05, P2-07        | —         | F   | Livré (2026-12-05)              |
| P2-17 | Notifications d'affectation et d'échéance (**à confirmer**)     | P2-07               | D-03      | F   | Reporté en Phase 3              |
| P2-18 | Clôture de la Phase 2 : E2E de la chaîne complète, rapport      | Tous les lots P2    | —         | SEQ | Livré (2026-12-06)              |

### Parallélisation de la Phase 2

- **Séquentiel d'abord :** P2-01 → P2-02. P2-02 crée le moteur de machine à états que tous les autres workflows utilisent : personne ne démarre un autre workflow avant sa livraison.
- **Ensuite, cinq pistes** sur des modules et des tables distincts :
  - **A** — `incidents` : P2-03, P2-04 (l'un après l'autre : mêmes fichiers), puis P2-05 (`investigations`).
  - **B** — `capa` : P2-06 → P2-07.
  - **C** — `risks` : P2-08 → P2-09.
  - **D** — `inspections` : P2-10 → P2-11 (P2-11 attend aussi P2-06).
  - **E** — `worked-hours` / `kpi` : P2-12 peut démarrer dès l'ouverture de la phase (aucune dépendance à P2-02) ; P2-13 attend P2-03.
- **Condition du parallélisme B/A/D :** une CAPA référence sa source par un couple (type de source, identifiant), validé par le service du module source, et non par une clé étrangère vers `incidents` ou `inspections`. Ainsi la piste B ne modifie aucune table des pistes A et D. Compromis : l'intégrité référentielle de ce lien est applicative, pas garantie par la base — à couvrir par des tests.
- **Piste F**, en fin de phase : P2-15, P2-16, P2-17 touchent des modules transverses distincts (`exports`, `pdf`, `notifications`) mais lisent les modules métier : à lancer quand ces derniers sont stables.
- **Séquentiels :** P2-14 (lit tous les modules) et P2-18.
- Même règle que pour la Phase 1 : migrations intégrées une par une par le lead.

## Lots détaillés

### P2-01 — Référentiel de classification des incidents

- **Objectif.** Un administrateur QHSE configure, pour son tenant (avec surcharge possible par site), les types d'événement et les niveaux de gravité utilisés à la déclaration.
- **Dépendances.** Phase 1 validée. Décision : D-10 (contenu « DÉMO »).
- **Contenu.** Tables de référentiel (types d'événement, dont accident, presque-accident, observation ; niveaux de gravité réelle et potentielle) ; endpoints et écran d'administration ; jeu « DÉMO » dans le seed de démonstration uniquement.
- **Critères d'acceptation.**
  - [x] Une valeur déjà utilisée ne peut être que désactivée, jamais supprimée ni vidée de son sens (son code est immuable).
  - [x] Résolution site → tenant : la valeur du site l'emporte si elle existe (tests des deux cas).
  - [x] Libellés saisis en FR et en EN ; l'absence d'une langue est signalée à l'enregistrement.
  - [x] Aucun référentiel n'est codé en dur dans le code métier (les types sont des données).
  - [x] Le jeu « DÉMO » est étiqueté comme tel à l'écran et absent d'un tenant créé hors seed de démonstration.
  - [x] Modifications tracées (CC-3) ; **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Aucune table « déjà utilisée » n'existe encore : la règle vaut pour toute valeur (aucune suppression possible, code immuable par déclencheur). Une valeur de site prend aussi l'état actif ou inactif : un site retire une valeur du tenant chez lui en créant la sienne, désactivée. Le jeu « DÉMO » reste provisoire tant que D-04 et D-10 sont sans réponse. Règles : `docs/ROLES-PERMISSIONS.md`.

### P2-02 — Déclaration d'incident et moteur de machine à états

- **Objectif.** Tout utilisateur autorisé déclare un incident, un presque-accident ou une observation en quelques champs, l'enregistre en brouillon puis le soumet.
- **Dépendances.** P2-01. Décision : D-05 (rôles par transition).
- **Contenu.** Module technique `workflow` : table déclarative des transitions (état de départ, état d'arrivée, permission requise, conditions, motif obligatoire ou non), refus de toute transition non listée, écriture d'audit systématique. Table `incidents` (numéro métier, site, date et heure de l'événement, type, gravité, description, déclarant) ; endpoints de création, modification du brouillon, soumission, liste, détail ; écrans : formulaire de déclaration utilisable sur mobile (brouillon enregistré automatiquement), liste filtrable, fiche. États de ce lot : `draft` → `submitted`.
- **Critères d'acceptation.**
  - [x] Moteur : une transition absente de la table est refusée (`409 CONFLICT`) ; une transition listée sans la permission requise est refusée (`403`) ; test générique parcourant **toutes** les paires d'états.
  - [x] Chaque transition réussie écrit un événement d'audit complet dans la même transaction (CC-3).
  - [x] Le changement de statut n'est possible que par l'endpoint de transition : une modification directe du champ `status` est ignorée ou refusée (test).
  - [x] Numéro attribué par le serveur à la création ; idempotence et `id` fourni par le client acceptés (P1-12).
  - [x] La date de l'événement est saisie dans le fuseau du site, stockée en UTC ; une date future est refusée.
  - [x] Un brouillon n'est visible que de son auteur ; un incident soumis l'est selon le périmètre.
  - [x] Après soumission, les champs de déclaration ne sont plus modifiables par le déclarant.
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint.
  - [x] Formulaire : validation claire, avertissement avant perte de saisie, utilisable à 360 px ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Moteur `src/workflow/state-machine.ts`, machine des incidents `src/incidents/incident.workflow.ts`. Choix : un brouillon n'est visible ni modifiable que par son déclarant (pas même un administrateur) ; ses enregistrements successifs ne sont pas audités, la création et chaque transition le sont ; un brouillon incomplet refusé à la soumission répond `409` (`incomplete`) avec les champs manquants ; le site d'un brouillon peut changer (classification revérifiée). Le formulaire n'enregistre rien tant que seul le site est choisi. Règles : `docs/ROLES-PERMISSIONS.md`, § « Incidents ».

### P2-03 — Incidents : qualification, traitement et clôture

- **Objectif.** Le responsable QHSE qualifie l'incident soumis, décide d'une enquête, puis le clôture ou le rejette avec motif.
- **Dépendances.** P2-02. Décision : D-05.
- **Contenu.** États proposés : `submitted` → `under_review` → `investigating` → `pending_closure` → `closed` ; `rejected` (motif obligatoire) ; `reopened`. Qualification (classification confirmée, gravité réelle et potentielle) ; écran de traitement avec historique des transitions.
- **Critères d'acceptation.**
  - [x] Table des transitions documentée dans le module et testée exhaustivement.
  - [x] Rejet et réouverture exigent un motif non vide ; refusés sinon.
  - [x] Séparation des tâches : si la règle du site est active, le déclarant ne peut pas clôturer son propre incident (tests règle active et inactive).
  - [x] Un incident clôturé est en lecture seule ; seule la transition de réouverture est possible, avec permission dédiée.
  - [x] L'historique affiché provient du journal d'audit, pas d'un champ modifiable.
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** La réouverture est une transition vers `UNDER_REVIEW`, pas un état ; un incident est qualifiable en revue et en investigation seulement ; `investigate` et `propose_closure` exigent la qualification (`409` `not_qualified`). La règle de séparation des tâches est un réglage du site (`incidentSelfClosureAllowed`, faux par défaut) que seul un gestionnaire de l'organisation sur tout le tenant change. `incident:reopen` n'est pas donné au Responsable QHSE. Règles : `docs/ROLES-PERMISSIONS.md`, § « Traitement des incidents ».

### P2-04 — Incidents : pièces jointes et photos

- **Objectif.** Joindre des photos et des documents à un incident.
- **Dépendances.** P2-02 (et P1-13).
- **Critères d'acceptation.**
  - [x] Ajout et retrait (archivage logique) de pièces jointes tant que l'état l'autorise ; refus sur un incident clôturé.
  - [x] Les images sont redimensionnées ou compressées avant envoi côté client ; l'original n'est pas exigé (poids mesuré et consigné).
  - [x] L'accès à une pièce jointe suit la permission et le périmètre **de l'incident**, par URL signée.
  - [x] Un envoi interrompu peut être repris sans doublon.
  - [x] Ajout et retrait tracés (CC-3) ; **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Ajout : `incident:report` sur le site et voir l'incident (un brouillon : son déclarant). Retrait : l'auteur ou un détenteur de `incident:qualify` sur le site. Les pièces retirées restent listées et téléchargeables. Poids mesuré : JPEG 4 000 × 3 000 de 5,7 Mo envoyé en 407,5 ko (1 920 × 1 440). Une photo HEIC, que la plupart des navigateurs ne savent pas décoder, part telle quelle. Règles : `docs/ROLES-PERMISSIONS.md`, § « Pièces jointes des incidents ».

### P2-05 — Enquêtes

- **Objectif.** Mener l'enquête liée à un incident : équipe, faits, causes, conclusions, validation.
- **Dépendances.** P2-03. Décision : D-05.
- **Contenu.** Tables de l'enquête (responsable, membres, chronologie des faits, causes immédiates et profondes en texte structuré, conclusions) ; aucune méthode d'analyse imposée ni contenu de méthode protégé reproduit. États proposés : `open` → `in_progress` → `submitted` → `approved` ; `returned` (motif obligatoire). Écrans correspondants.
- **Critères d'acceptation.**
  - [x] Une enquête ne peut être ouverte que sur un incident à l'état `investigating` ; une seule enquête active par incident.
  - [x] Séparation des tâches : si la règle est active, l'approbateur n'est ni le responsable ni un membre de l'équipe.
  - [x] Une enquête approuvée est immuable ; une correction passe par un retour motivé et tracé.
  - [x] L'incident ne peut passer à `pending_closure` que si son enquête, quand elle est exigée, est approuvée (condition vérifiée par le serveur).
  - [x] Les membres de l'équipe accèdent à l'enquête même hors de leur périmètre habituel, pour la durée de l'enquête seulement (test).
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** États retenus : `IN_PROGRESS` → `SUBMITTED` → `APPROVED`, le retour motivé ramenant à `IN_PROGRESS` (pas d'état « ouverte » ni « renvoyée » distincts). L'enquête est exigée pour tout incident passé en `INVESTIGATING`. La séparation des tâches est active par défaut et se lève par site. « Pour la durée de l'enquête » s'entend jusqu'à l'approbation ; un retour la rouvre à l'équipe. Règles : `docs/ROLES-PERMISSIONS.md`, § « Enquêtes (lot P2-05) ».

### P2-06 — CAPA : création, affectation, suivi

- **Objectif.** Créer une action corrective ou préventive, autonome ou issue d'une source, l'affecter et suivre son échéance.
- **Dépendances.** P2-02.
- **Contenu.** Table des actions (numéro, type, priorité dont « critique », responsable, échéance, source = type + identifiant) ; endpoints et écrans : liste « mes actions », liste filtrable (retard, priorité, site), fiche. États de ce lot : `open` → `in_progress`.
- **Critères d'acceptation.**
  - [x] Une source est validée par le module concerné : source inexistante, d'un autre tenant ou hors périmètre refusée (`404`).
  - [x] Le responsable désigné doit appartenir au tenant et avoir accès au périmètre de l'action.
  - [x] Le retard est calculé par le serveur à partir de l'échéance et du fuseau du site (tests autour de minuit).
  - [x] Tout changement d'échéance ou de responsable exige un motif et est tracé (CC-3).
  - [x] La fiche d'un incident liste ses actions sans que le module CAPA lise les tables d'incidents (passage par les services publics).
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Seul type de source livré : l'incident (les autres modules ajouteront le leur). Le responsable doit détenir `capa:read` sur le site de l'action. Le démarrage (`open` → `in_progress`) est réservé au responsable. Le titre, la description, le type et la priorité se modifient sans motif mais avec la version ; la priorité est tracée avant/après. Règles : `docs/ROLES-PERMISSIONS.md`, § « Actions correctives et préventives (lot P2-06) ».

### P2-07 — CAPA : workflow, preuve, vérification d'efficacité, réouverture

- **Objectif.** Appliquer la règle du prompt maître (5.3) : pas de clôture d'une action critique sans preuve ni vérification d'efficacité, la vérification étant faite par une autre personne.
- **Dépendances.** P2-06. Décision : D-05.
- **Contenu.** États proposés : `in_progress` → `completed` → `pending_verification` → `verified` → `closed` ; `reopened` ; `cancelled` (motif obligatoire). Preuves (pièces jointes via P1-13) ; règles par site : preuve obligatoire, vérification obligatoire ; écran de vérification.
- **Critères d'acceptation.**
  - [x] Action critique, règle active : clôture refusée sans preuve ; clôture refusée sans vérification d'efficacité enregistrée (deux tests distincts).
  - [x] Le vérificateur ne peut **jamais** être le responsable de l'action, quelle que soit la configuration du site.
  - [x] Vérification « inefficace » : l'action repart en traitement avec motif ; elle ne peut pas être clôturée.
  - [x] Réouverture : permission dédiée, motif obligatoire, tracée.
  - [x] Test exhaustif de la table des transitions ; action clôturée en lecture seule.
  - [ ] Condition proposée (à valider, D-05) : un incident ne peut être clôturé tant qu'une de ses actions critiques est ouverte, si la règle du site l'exige. **Non livrée** : en attente de la réponse du responsable.
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** États retenus : `OPEN`, `IN_PROGRESS`, `COMPLETED` (vaut « en attente de vérification »), `VERIFIED`, `CLOSED`, `CANCELLED` ; une réouverture ramène l'action en `IN_PROGRESS` (ou `OPEN` si elle était annulée), sans état `reopened` distinct. La réalisation exige aussi la preuve d'une action critique. `capa:reopen` n'est pas donnée au Responsable QHSE (comme `incident:reopen`). Règles : `docs/ROLES-PERMISSIONS.md`, § « Cycle de vie des CAPA, preuves et vérification ».

### P2-08 — Matrices de risques configurables et versionnées

- **Objectif.** Un administrateur QHSE définit la matrice de risques de son tenant ou d'un site, et la fait évoluer par versions.
- **Dépendances.** P2-02. Décision : D-10 (contenu « DÉMO »).
- **Contenu.** Tables : matrice, versions, échelles de probabilité et de gravité, niveaux de risque, seuils, mesures obligatoires par niveau ; états d'une version : `draft` → `published` → `retired` ; écran d'édition avec aperçu de la grille.
- **Critères d'acceptation.**
  - [x] Une version publiée est immuable ; toute évolution crée une nouvelle version.
  - [x] Une seule version publiée par matrice et par périmètre à un instant donné (contrainte en base).
  - [x] Chaque case de la grille correspond à exactement un niveau (validation à la publication : ni trou, ni chevauchement).
  - [x] Dimensions non figées : matrices 4 × 4 et 5 × 5 couvertes par des tests.
  - [x] Résolution site → tenant testée ; une version utilisée par une évaluation ne peut pas être supprimée.
  - [x] Jeu « DÉMO » étiqueté, installé par le seed de démonstration uniquement.
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Les échelles, niveaux, seuils et mesures obligatoires sont portés par le contenu JSON de la version (validé par un schéma partagé), non par des tables séparées : une version se lit et se fige d'un bloc. « Une version utilisée par une évaluation ne peut pas être supprimée » : aucune suppression n'existe (déclencheur) ; la référence depuis une évaluation arrive avec P2-09. Règles : `docs/ROLES-PERMISSIONS.md`, § « Matrices de risques ».

### P2-09 — Registre des risques : évaluations initiale et résiduelle

- **Objectif.** Enregistrer un danger, évaluer le risque initial, définir les mesures de maîtrise, évaluer le risque résiduel et conserver toutes les versions.
- **Dépendances.** P2-08.
- **Contenu.** Tables : risque (numéro, site, activité, danger, conséquences), évaluations versionnées (initiale et résiduelle, **référence de la version de matrice utilisée**), mesures de maîtrise ; écrans registre, fiche, historique. Les méthodes HAZID, HAZOP et Bow-Tie ne font pas partie de ce lot.
- **Critères d'acceptation.**
  - [x] Le niveau de risque est calculé par le serveur à partir de la version de matrice ; une valeur envoyée par le client est ignorée (refusée par le schéma strict, `400`).
  - [x] Chaque évaluation conserve la référence de la version de matrice ; publier une nouvelle version ne modifie aucune évaluation existante (test).
  - [x] Réévaluer crée une nouvelle version d'évaluation ; les précédentes restent consultables et immuables.
  - [x] Si la matrice impose des mesures à un niveau donné, l'évaluation ne peut être validée sans au moins une mesure de maîtrise.
  - [x] Une action peut être créée depuis un risque (source de type risque, via P2-06 si disponible ; sinon reporté et consigné).
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Les mesures de maîtrise sont portées par l'évaluation (JSON validé par un schéma partagé) et non par une table séparée : elles se figent avec elle d'un bloc, comme le contenu d'une version de matrice. Un brouillon suit la matrice en vigueur ; la validation fige la version utilisée. CC-3 à CC-7 suivent le harnais commun (idempotence, version, audit, déclencheurs). Règles : `docs/ROLES-PERMISSIONS.md`, § « Registre des risques ».

### P2-10 — Modèles de checklists versionnés

- **Objectif.** Un responsable QHSE construit des modèles de checklist réutilisables.
- **Dépendances.** P2-02.
- **Contenu.** Tables : modèle, versions, sections, points de contrôle (types de réponse : conforme / non conforme / sans objet, valeur numérique, texte, photo requise) ; états d'une version : `draft` → `published` → `retired` ; écran de conception.
- **Critères d'acceptation.**
  - [x] Version publiée immuable ; la modification passe par une nouvelle version.
  - [x] Un modèle sans aucun point de contrôle ne peut pas être publié.
  - [x] Libellés des points saisis par le client dans ses langues ; aucun contenu normatif livré.
  - [x] Ordre des sections et des points stable et modifiable (test de réordonnancement).
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Les sections et les points sont portés par le contenu JSON de la version (validé par un schéma partagé), non par des tables séparées : une version se lit, se réordonne et se fige d'un bloc, comme une matrice (P2-08). Chaque point garde un identifiant stable d'une version à l'autre, que les réponses d'inspection (P2-11) référenceront avec la version figée. « Photo requise » est un attribut du point, pas un type de réponse. Le modèle lui-même s'archive (motif) et se restaure. Règles : `docs/ROLES-PERMISSIONS.md`, § « Modèles de checklists ».

### P2-11 — Inspections : planification, exécution, constats

- **Objectif.** Planifier une inspection, la réaliser sur tablette ou téléphone à partir d'un modèle, enregistrer les constats et en tirer des actions.
- **Dépendances.** P2-10, P2-06.
- **Contenu.** Tables : inspection (numéro, site, modèle et **version figée**, inspecteur, date prévue), réponses, constats ; états proposés : `planned` → `in_progress` → `completed` → `closed` ; `cancelled` (motif) ; écran d'exécution conçu d'abord pour le mobile (grandes cibles, enregistrement à chaque réponse).
- **Critères d'acceptation.**
  - [x] L'inspection fige la version du modèle au démarrage ; une version publiée ensuite ne la modifie pas.
  - [x] Elle ne peut être terminée que si tous les points obligatoires ont une réponse (et une photo quand elle est requise).
  - [x] Un point « non conforme » crée un constat ; une action peut être créée depuis un constat (source de type constat).
  - [x] Chaque réponse est enregistrée individuellement : recharger la page en cours d'inspection ne perd aucune réponse (vérifié dans l'application lancée).
  - [x] Une inspection terminée est en lecture seule.
  - [x] Statut « en retard » calculé par le serveur selon le fuseau du site.
  - [x] **CC-1, CC-2, CC-3 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-04.** Les constats sont créés à la fin de l'inspection, à partir des réponses « non conforme » (et non au fil des réponses) : une réponse modifiée avant la fin ne laisse donc aucun constat orphelin. Une photo demandée n'est pas exigée pour un point « sans objet ». L'inspecteur doit détenir `inspection:perform` et `inspection:read` sur le site. Le seed « DÉMO » contient une inspection planifiée et une en cours, pas de terminée : le point 1.3 du modèle « DÉMO » exige une photo et le seed n'écrit aucun fichier. Règles : `docs/ROLES-PERMISSIONS.md`, § « Inspections ».

### P2-12 — Heures travaillées

- **Objectif.** Saisir ou importer les heures travaillées par période, base de tous les taux.
- **Dépendances.** Phase 1 validée. Décision : **D-11 (tranchée le 2026-12-06)** — entreprise × site × mois × catégorie de population (personnel propre / sous-traitants) ; saisie manuelle et import CSV.
- **Contenu.** Table des heures ; saisie par période, import CSV avec rapport d'erreurs ; validation d'une période (verrouillage) ; écran de saisie.
- **Critères d'acceptation.**
  - [x] Unicité par entreprise, site, période et catégorie : une seconde saisie corrige la première, sans doublon.
  - [x] Valeurs négatives ou aberrantes refusées ; périodes futures refusées.
  - [x] Import : tout ou rien, avec la liste des lignes en erreur ; rejouer le même fichier ne double rien.
  - [x] Une période validée n'est modifiable qu'avec une permission dédiée et un motif, et la correction est tracée (CC-3).
  - [x] Une période sans saisie est distinguée d'une période à zéro heure (nécessaire à la règle « non calculable »).
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-06.** L'entreprise n'est pas une colonne : elle vient du site, l'unicité porte donc sur site × mois × population. Un mois validé n'est pas « rouvert » : il reste verrouillé, et chaque correction exige `worked-hours:validate` et un motif, tracés ; une validation ne s'annule pas. L'import est un texte CSV lu par le navigateur (corps JSON), les sites désignés par leur code. Règles : `docs/ROLES-PERMISSIONS.md`, § « Heures travaillées ».

### P2-13 — Moteur de KPI et dictionnaire en configuration

- **Objectif.** Calculer les indicateurs à partir de définitions versionnées, sans formule codée en dur.
- **Dépendances.** P2-12, P2-03. Décision : **D-11 (tranchée le 2026-12-06)** — candidats « DÉMO — à valider », facteur choisi par chaque tenant sans défaut implicite. `docs/KPI.md`.
- **Contenu.** Définitions de KPI en configuration par tenant (champs du dictionnaire) ; versions de définition ; service de calcul par période et périmètre ; endpoint de consultation ; écran « définitions des indicateurs ». Les KPI s'appuyant sur les CAPA et les inspections sont branchés quand P2-07 et P2-11 sont livrés.
- **Critères d'acceptation.**
  - [x] Dénominateur absent **ou nul** : le résultat est « non calculable » avec sa raison, jamais `0` (tests des deux cas, API et écran).
  - [x] Le facteur est lu dans la configuration du tenant : le même jeu de données donne des valeurs différentes pour 200 000 et 1 000 000 (test) ; aucun facteur n'apparaît dans le code.
  - [x] Chaque résultat renvoie la version de définition, la période, le périmètre, le numérateur et le dénominateur utilisés.
  - [x] Modifier une définition crée une version ; un calcul sur une période passée peut être refait avec la version alors en vigueur.
  - [x] Le calcul respecte le périmètre de l'utilisateur : aucun incident ni aucune heure hors périmètre n'entre dans le résultat (test).
  - [x] Résultats vérifiés sur des jeux de données calculés à la main, documentés dans les tests.
  - [x] `docs/KPI.md` mis à jour avec les définitions réellement livrées, toujours présentées comme configuration validable.
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-06.** Le dictionnaire se compose de mesures connues du code (incidents filtrés par codes de classification, actions échues, inspections planifiées, heures par population) et de trois formules (nombre, taux, pourcentage) ; facteur, numérateur, dénominateur, unité et décimales sont des données. Une version s'applique à partir de son mois ; une période prend la version en vigueur à son dernier mois. Une seule case d'heures manquante sur la période rend le taux non calculable (avec la liste des cases). Définitions : configuration du tenant entier (lecture avec `kpi:read` sur tout périmètre, gestion avec `kpi:manage` sur tout le tenant) ; résultats mesurés sur le périmètre. Cinq candidates « DÉMO … (à valider) » dans le seul seed de démonstration. Règles : `docs/ROLES-PERMISSIONS.md`, § « Indicateurs », et `docs/KPI.md`.

### P2-14 — Dashboard par rôle et périmètre

- **Objectif.** Chaque utilisateur voit, à la connexion, les indicateurs et les listes d'attention de son périmètre.
- **Dépendances.** P2-13, P2-07, P2-11. Décision : D-11.
- **Critères d'acceptation.**
  - [x] Toute valeur affichée vient d'un endpoint ; aucune donnée fictive ni aucun graphique factice ; les données du seed portent la mention « DÉMO ».
  - [x] Un KPI non calculable s'affiche « non calculable » avec sa raison, jamais 0 ni un graphique vide trompeur.
  - [x] Le contenu dépend des permissions : un widget dont l'utilisateur n'a pas la permission n'est ni affiché ni chargé (test côté serveur).
  - [x] Filtres de période et de site limités au périmètre de l'utilisateur.
  - [x] Chaque indicateur affiche sa définition (formule, facteur, période) et mène à la liste des enregistrements sous-jacents.
  - [x] Poids de la page et nombre de requêtes consignés ; chargement à la demande du module de graphiques ; dépendance de graphiques justifiée.
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint d'agrégat ; CC-4 à CC-7.
- **Livré le 2026-12-06.** `GET /dashboard` (session) assemble, pour les seules permissions détenues, les indicateurs et cinq listes d'attention lues par les listes des domaines ; `GET /kpi/records` donne les enregistrements sous-jacents d'une mesure, listés seulement là où l'on lit le domaine. Courbe mensuelle en SVG écrite dans le projet, chargée à la demande (2,0 ko), **sans dépendance de graphiques** : une seule série, un axe partant de zéro, valeurs aussi dans un tableau ; un mois non calculable interrompt la courbe et n'est jamais dessiné à zéro. Accueil après connexion : 19 requêtes dont 2 à l'API, 115 ko transférés. Règles : `docs/ROLES-PERMISSIONS.md`, § « Tableau de bord ».

### P2-15 — Exports CSV et XLSX

- **Objectif.** Exporter les listes (incidents, actions, risques, inspections) avec les filtres en cours.
- **Dépendances.** P2-03, P2-07 (étendu aux autres listes dès leur livraison).
- **Critères d'acceptation.**
  - [x] L'export contient exactement les lignes que l'utilisateur peut lister avec ces filtres : ni plus (périmètre), ni moins.
  - [x] Permission `…:export` distincte de la lecture ; chaque export est tracé (qui, quoi, filtres, nombre de lignes) (CC-3).
  - [x] Cellules commençant par `=`, `+`, `-` ou `@` neutralisées (test d'injection de formule).
  - [x] Volume maximal imposé par le serveur ; au-delà, refus explicite plutôt que troncature silencieuse.
  - [x] En-têtes de colonnes dans la langue de l'utilisateur ; dates avec fuseau explicite.
  - [x] Dépendance XLSX justifiée (licence, maintenance, poids).
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-05.** Une route par liste (`GET /<liste>/export`) qui réutilise la clause de la liste et son tri, restreinte aux sites où l'on détient `…:export` ; maximum de 5 000 lignes, refus `422` `export_too_large` au-delà ; CSV UTF-8 avec BOM et point-virgule ; XLSX écrit par le serveur et compressé par `fflate` (ADR 0009). La liste des inspections n'a pas de filtre de site : son export non plus. Les tenants existants ne reçoivent pas les permissions d'export : l'administrateur les ajoute au rôle. Règles : `docs/ROLES-PERMISSIONS.md`, § « Exports ».

### P2-16 — Exports PDF

- **Objectif.** Produire la fiche d'incident, le rapport d'enquête et la fiche d'action en PDF.
- **Dépendances.** P2-05, P2-07.
- **Critères d'acceptation.**
  - [x] Génération côté serveur, sans service externe ; fonctionne dans l'image Docker (testé dans le conteneur, pas seulement sur le poste de développement).
  - [x] Le PDF porte le numéro du dossier, la date et l'auteur de la génération, le statut du dossier à cet instant, et la mention « DÉMO » pour les données de démonstration.
  - [x] Aucune mention de certification ni de garantie de conformité.
  - [x] Contenu en FR ou EN selon l'utilisateur ; caractères accentués correctement rendus (test).
  - [x] Génération tracée (CC-3) ; **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-4 à CC-7.
- **Livré le 2026-12-05.** Trois routes (`GET /incidents/:id/pdf`, `/investigations/:id/pdf`, `/capa/:id/pdf`) lues comme la fiche, sans permission nouvelle ; PDF écrit par PDFKit avec la police Barlow embarquée (ADR 0010) ; génération tracée `<domaine>.pdf_generated` et visible dans l'historique. Vérifié dans un conteneur `node:22-slim` sans police système ni réseau ; il n'existe pas encore d'image Docker de production de l'API, qui devra copier `apps/api/assets/`. Règles : `docs/ROLES-PERMISSIONS.md`, § « Fiches PDF ».

### P2-17 — Notifications d'affectation et d'échéance (à confirmer)

- **Avertissement de périmètre.** Ce lot **ne figure pas** dans la liste de la Phase 2 du prompt maître. Il est proposé parce qu'un suivi d'actions sans rappel perd beaucoup de son intérêt ; il n'est réalisé que sur validation explicite. S'il est écarté, il est reporté en Phase 3.
- **Objectif.** Prévenir le responsable d'une action à l'affectation et à l'approche de l'échéance, par e-mail et dans l'application.
- **Dépendances.** P2-07. Décision : **D-03 (bloquant)**.
- **Critères d'acceptation (sous réserve de validation).**
  - [ ] Préférences de notification par utilisateur ; aucun envoi à un compte désactivé.
  - [ ] Un rappel n'est jamais envoyé deux fois pour la même échéance (idempotence du traitement planifié).
  - [ ] Le contenu de l'e-mail ne contient aucune donnée sensible : un lien vers l'application, soumis à l'authentification.
  - [ ] Si un planificateur ou une file d'attente (Redis + BullMQ) est introduit, un ADR le justifie.
  - [ ] **CC-1 et CC-2** pour chaque endpoint ; CC-3 à CC-7.
- **Reporté en Phase 3 le 2026-12-06** (décision du porteur du projet) : hors de la liste de la Phase 2 du prompt maître, et dépendant de D-03.

### P2-18 — Clôture de la Phase 2

- **Objectif.** Démontrer le critère de sortie et obtenir la validation humaine.
- **Dépendances.** Tous les lots P2 (hors P2-17 s'il est écarté).
- **Critères d'acceptation.**
  - [x] Test E2E automatisé : déclaration d'un incident → qualification → enquête approuvée → action critique créée → preuve → vérification par une **autre** personne → clôture de l'action → clôture de l'incident.
  - [x] Le même test vérifie, à chaque étape, qu'un rôle insuffisant est refusé et que le journal d'audit contient la transition (acteur, statuts, motif).
  - [x] Le même scénario, rejoué par un utilisateur d'un autre tenant et par un utilisateur d'un autre site, n'accède à rien.
  - [x] Revue d'isolation et de permission mise à jour pour tous les endpoints de la phase.
  - [x] Relecture des workflows par un praticien QHSE consignée (ou son absence écrite comme risque).
  - [x] Rapport de phase ; **arrêt et attente de validation** avant la Phase 3.
- **Livré le 2026-12-06.** Scénario `apps/api/test/phase2-exit.e2e-spec.ts` (4 tests) ; revue d'isolation à jour (165 routes) ; **aucune relecture par un praticien QHSE : absence écrite comme risque** dans `docs/rapports/RAPPORT-PHASE-2.md`, qui demande la validation de la phase.

---

# Phase 3 — Opérations industrielles

**Ouverte le 2026-12-06** après validation de la Phase 2 (`docs/rapports/RAPPORT-PHASE-2.md`, § 8).

**Sortie de phase (prompt maître) :** un permis ne peut pas être activé si une condition configurée manque, prouvé par les tests de la machine à états.

Comme en Phase 2, les états, les transitions et les contenus « DÉMO » sont des **propositions** à faire relire par un praticien QHSE (relecture acceptée avant le premier pilote, décision du 2026-12-06) ; chaque lot écrit sa table de transitions dans la documentation du module. L'ordre suit le prompt maître tant que D-04 (client pilote) est sans réponse.

## Synthèse et ordonnancement

| ID    | Titre                                                                 | Dépend de        | Décisions  | //  | Statut |
| ----- | --------------------------------------------------------------------- | ---------------- | ---------- | --- | ------ |
| P3-01 | Registre des intervenants                                             | Phase 2 validée  | D-14       | SEQ | Livré  |
| P3-02 | Habilitations et aptitudes : référentiel, attributions, échéances     | P3-01            | D-14, D-15 | SEQ | Livré  |
| P3-03 | Formations : sessions, présences, attestations                        | P3-02            | —          | A   | Livré  |
| P3-04 | Analyses de tâche JSA/JHA                                             | Phase 2 validée  | D-15       | B   | Livré  |
| P3-05 | Types de permis et conditions d'activation (configuration versionnée) | P3-02, P3-04     | D-15       | SEQ | Livré  |
| P3-06 | Permis de travail : workflow, approbations, activation, expiration    | P3-05            | D-05, D-15 | SEQ | Livré  |
| P3-07 | Consignation LOTO liée au permis                                      | P3-06            | D-15       | C   | Livré  |
| P3-08 | Coactivité / SIMOPS : zones et chevauchements de permis               | P3-07            | D-15       | C   | Livré  |
| P3-09 | Audits : programme, réalisation, constats                             | Phase 2 validée  | —          | D   | Livré  |
| P3-10 | Référentiels et registre de conformité                                | P3-09            | D-16       | D   | Livré  |
| P3-11 | EPI : catalogue, dotations, renouvellements                           | P3-01            | —          | E   | Livré  |
| P3-12 | Sous-traitants : registre, préqualification, intervenants, heures     | P3-01            | D-11, D-17 | E   | Livré  |
| P3-13 | Gestion documentaire : circuit de validation et diffusion             | Phase 2 validée  | —          | F   | Livré  |
| P3-14 | Notifications d'affectation et d'échéance (ex-P2-17)                  | P2-07            | **D-03**   | F   | Bloqué |
| P3-15 | Clôture de la Phase 3 : E2E du permis, rapport                        | Tous les lots P3 | —          | SEQ | Livré  |

### Parallélisation de la Phase 3

- **Séquentiel d'abord :** P3-01 → P3-02. Le registre des intervenants est la cible des habilitations, des formations, des EPI et des équipes de permis.
- **Chaîne du permis, séquentielle :** P3-05 → P3-06 → P3-07 → P3-08 (même module `permits`). P3-05 attend P3-02 (habilitations exigées) et P3-04 (analyse exigée).
- **Pistes ensuite** sur des modules et des tables distincts : **A** formations (P3-03) ; **B** JSA (P3-04, dès l'ouverture) ; **D** audits puis conformité (P3-09 → P3-10) ; **E** EPI et sous-traitants (P3-11, P3-12) ; **F** documents (P3-13).
- **Condition du parallélisme :** un permis lit les habilitations, les analyses et les intervenants par les services publics de leurs modules, jamais leurs tables (`FOREIGN_TABLES`), comme en Phase 2.
- Migrations intégrées une par une ; P3-14 reste bloqué tant que D-03 est ouverte.

## Lots détaillés

### P3-01 — Registre des intervenants

- **Objectif.** Tenir la liste des personnes qui interviennent sur les sites, qu'elles aient ou non un compte : c'est à elles que s'attachent habilitations, formations, EPI et équipes de permis.
- **Dépendances.** Phase 2 validée. Décision : D-14 (données personnelles et d'aptitude).
- **Contenu.** Table `people` (numéro métier, nom, prénom, matricule facultatif, employeur = entreprise du tenant, site d'affectation, compte utilisateur lié facultatif, archivage logique) ; endpoints liste, détail, création, modification, archivage, restauration ; écrans liste et fiche. Aucune donnée médicale, aucune pièce d'identité.
- **Critères d'acceptation.**
  - [x] Un intervenant appartient à un site ; ses droits de lecture et de gestion suivent le périmètre du site (permissions `people:read`, `people:manage`).
  - [x] Un compte ne se lie qu'à un intervenant de son tenant, et à un seul ; le lien n'ouvre aucun droit.
  - [x] Doublon de matricule refusé dans le tenant ; archivage et restauration audités, jamais de suppression.
  - [x] Seed « DÉMO » : intervenants fictifs (noms « DÉMO »).
  - [x] **CC-1, CC-2 et test de périmètre** pour chaque endpoint ; CC-3 à CC-7.

### P3-02 — Habilitations et aptitudes

- **Objectif.** Savoir, à une date donnée, si un intervenant est habilité (travail à chaud, espace confiné, travail en hauteur, électrique…) et apte, pour que le permis le vérifie au moment de l'activation.
- **Dépendances.** P3-01. Décisions : D-14 (aptitude), D-15 (types de référence).
- **Contenu.** Référentiel des types d'habilitation (données du tenant, codes immuables, durée de validité par défaut) ; attribution à un intervenant avec date d'obtention, date de fin, justificatif (fichier) ; retrait motivé ; statut d'aptitude séparé (apte, apte avec restrictions, inapte, date de fin) sans aucun détail médical, sous une permission distincte ; fonction partagée « habilité et apte à la date D » utilisée par le permis ; écrans.
- **Critères d'acceptation.**
  - [x] Validité calculée dans le fuseau du site ; une habilitation échue n'est jamais « valide ».
  - [x] Le statut d'aptitude n'est visible qu'avec sa permission ; un gestionnaire de permis ne voit que « apte / non apte à la date ».
  - [x] Attribution, retrait et changement d'aptitude audités, sans donnée médicale dans l'audit.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-03 — Formations

- **Objectif.** Planifier une session, enregistrer les présences et les résultats, et délivrer l'habilitation correspondante.
- **Dépendances.** P3-02.
- **Contenu.** Catalogue de formations (habilitation délivrée, durée de validité) ; sessions (site, dates, formateur) ; présences et résultats ; validation de la session qui crée les habilitations des reçus ; attestation PDF.
- **Critères d'acceptation.**
  - [x] Une session validée est immuable ; les habilitations délivrées référencent la session.
  - [x] Un absent ou un échec ne reçoit rien.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-04 — Analyses de tâche JSA/JHA

- **Objectif.** Décomposer une tâche en étapes, dangers et mesures de maîtrise, évaluées avec la matrice de risques du site, et faire valider l'analyse avant qu'un permis l'utilise.
- **Dépendances.** Phase 2 validée (matrices de risques). Décision : D-15.
- **Contenu.** Analyse (site, tâche, équipe) avec étapes ordonnées, dangers, mesures, risque avant et après mesures (rangs, niveau calculé par le serveur) ; workflow brouillon → soumise → validée → retirée ; une version validée est figée et référence la version de matrice ; copie d'une analyse validée comme point de départ.
- **Critères d'acceptation.**
  - [x] Une analyse validée ne change plus (déclencheur) ; la validation est faite par une autre personne que le rédacteur.
  - [x] Une étape sans danger ni mesure, ou un risque résiduel au-dessus du seuil du site sans justification, bloque la soumission (manques calculés par le serveur).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-05 — Types de permis et conditions d'activation

- **Objectif.** Configurer, par tenant et par site, les types de permis et ce qu'exige leur activation.
- **Dépendances.** P3-02, P3-04. Décision : D-15.
- **Contenu.** Type de permis versionné (comme les checklists) : durée maximale, prolongations admises, approbations exigées (permission et nombre, séparation des tâches), habilitations exigées des exécutants, analyse validée exigée ou non, checklist de vérification avant activation (modèle P2-10), consignation exigée ou non (utilisée en P3-07). Résolution site → tenant ; publication immuable.
- **Critères d'acceptation.**
  - [x] Une version publiée est immuable ; un permis référence la version de son type (la version applicable est fournie par `resolvedForSite` ; la colonne du permis arrive avec la table `permits` en P3-06).
  - [x] Une configuration incohérente est refusée (manques calculés par une fonction partagée).
  - [x] Seed « DÉMO » : quatre types « (à valider) ».
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-06 — Permis de travail

- **Objectif.** Demander, approuver, activer, suspendre, prolonger, terminer et clôturer un permis, l'activation n'étant possible que si **toutes** les conditions de sa version de type sont satisfaites à cet instant.
- **Dépendances.** P3-05. Décisions : D-05, D-15.
- **Contenu.** Table `permits` (numéro, site, type et version, lieu, description, début et fin prévus, demandeur, responsable, exécutants, analyse liée) ; machine à états : brouillon, soumis, en revue, approuvé, actif, suspendu, prolongé, terminé, clôturé, rejeté, expiré ; approbations enregistrées une à une ; contrôle d'activation côté serveur (approbations, habilitations et aptitudes des exécutants à la date, analyse validée, checklist complète, conditions refaites par un déclencheur) ; expiration calculée par le serveur ; fiche PDF ; écrans.
- **Critères d'acceptation.**
  - [x] **Critère de sortie :** pour chaque condition configurée, un test prouve que son absence refuse l'activation avec un code stable, et que sa présence la permet (`permits.e2e-spec.ts`, « activation conditions » ; la consignation est couverte par P3-07).
  - [x] Un permis expiré ne redevient jamais actif sans nouvelle approbation ; l'expiration ne dépend pas de l'heure du client (statut déduit de l'horloge du serveur, déclencheur sur les heures écrites par le serveur).
  - [x] Approbateurs distincts du demandeur ; chaque approbation, suspension, prolongation et clôture est motivée quand la table l'exige, et auditée.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-07 — Consignation LOTO

- **Objectif.** Lister les points d'isolement d'un permis, les poser, les vérifier, puis les déposer à la fin des travaux.
- **Dépendances.** P3-06. Décision : D-15.
- **Contenu.** Points d'isolement d'un permis (équipement, type d'énergie, moyen, cadenas), états posé → vérifié → déposé, auteur et vérificateur distincts ; condition d'activation « consignation vérifiée » ; condition de clôture « tout déposé ».
- **Critères d'acceptation.**
  - [x] Un permis qui exige une consignation ne s'active pas tant qu'un point n'est pas vérifié par une autre personne que celle qui l'a posé ; il ne se clôt pas tant qu'un point reste posé (`permits.e2e-spec.ts`, « lockout (exit criterion) » ; règles refaites par la base).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-08 — Coactivité / SIMOPS

- **Objectif.** Signaler les permis qui se chevauchent dans une même zone et sur la même période, et exiger une décision motivée avant d'activer le second.
- **Dépendances.** P3-07. Décision : D-15.
- **Contenu.** Zones d'un site (données du tenant) ; zone d'un permis ; détection des chevauchements par le serveur ; acceptation motivée par une permission dédiée, ou refus.
- **Critères d'acceptation.**
  - [x] Un chevauchement non accepté bloque l'activation ; l'acceptation est auditée avec son motif (`permits.e2e-spec.ts`, « coactivity (exit criterion) » ; règles refaites par la base).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-09 — Audits

- **Objectif.** Programmer des audits internes, les réaliser avec une grille, enregistrer les constats et en faire des sources d'actions CAPA.
- **Dépendances.** Phase 2 validée.
- **Contenu.** Programme annuel ; audit (site, périmètre, équipe, grille issue d'une checklist versionnée) ; constats classés (non-conformité majeure, mineure, observation, point fort) ; rapport PDF ; source CAPA `AUDIT` par le service public du module.
- **Critères d'acceptation.**
  - [x] Un auditeur n'audite pas son propre périmètre quand la règle du site l'interdit (séparation des tâches réglable).
  - [x] Un audit clôturé est immuable ; ses constats restent des sources CAPA jusqu'à la clôture des actions.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-10 — Référentiels et registre de conformité

- **Objectif.** Tenir, par site, l'état de conformité aux exigences des référentiels choisis par le client (normes, exigences internes, réglementaires), avec preuves.
- **Dépendances.** P3-09. Décision : D-16.
- **Contenu.** Référentiels et leurs versions en données (référence, numéro de clause, formulation propre au client — **aucun texte normatif reproduit**) ; exigences applicables à un site ; évaluation (conforme, partiel, non conforme, sans objet) avec preuve et date ; liens vers constats d'audit et CAPA.
- **Critères d'acceptation.**
  - [x] Aucun contenu normatif protégé dans le code, le seed ou les tests ; le seed n'utilise que des exigences « DÉMO » inventées.
  - [x] Une nouvelle version de référentiel ne modifie pas les évaluations passées.
  - [x] L'écran ne présente jamais le registre comme une certification ou une garantie de conformité.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-11 — EPI

- **Objectif.** Savoir quel EPI a été remis à quel intervenant, quand le renouveler, et ce qui manque pour un poste.
- **Dépendances.** P3-01.
- **Contenu.** Catalogue d'EPI (données du tenant, durée de vie) ; dotations (intervenant, article, taille, date, retour) ; échéances de renouvellement calculées dans le fuseau du site ; liste des renouvellements dus.
- **Critères d'acceptation.**
  - [x] Une dotation ne se supprime pas ; un retour ou une perte se trace.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.
- **Hors périmètre livré.** « Ce qui manque pour un poste » suppose une dotation type par poste, qu'aucun lot ne définit : rien n'est construit d'avance ; à préciser avec le client.

### P3-12 — Sous-traitants

- **Objectif.** Tenir le registre des entreprises sous-traitantes, leur préqualification, leurs intervenants et leurs heures.
- **Dépendances.** P3-01. Décisions : D-11 (heures par sous-traitant), D-17 (accès des sous-traitants).
- **Contenu.** Sous-traitant (raison sociale, statut de préqualification, documents exigés avec échéance) ; workflow de préqualification ; intervenants rattachés à un sous-traitant ; heures travaillées par sous-traitant (détail de la population « sous-traitants » de P2-12).
- **Critères d'acceptation.**
  - [x] Un sous-traitant non qualifié ou dont un document exigé est échu est signalé ; ses intervenants ne peuvent pas être exécutants d'un permis si la configuration du type l'exige.
  - [x] Les totaux d'heures par sous-traitant égalent la population « sous-traitants » quand le détail est saisi ; sinon « non saisi », jamais zéro.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-13 — Gestion documentaire : circuit de validation et diffusion

- **Objectif.** Faire passer une nouvelle version de document par rédaction, vérification et approbation, puis la diffuser avec accusé de lecture.
- **Dépendances.** Phase 2 validée (documents de P1-14).
- **Contenu.** Workflow de version (brouillon → en vérification → en approbation → publiée, ou renvoyée) avec vérificateur et approbateur distincts du rédacteur ; date de révision périodique ; diffusion à des destinataires et accusés de lecture.
- **Critères d'acceptation.**
  - [x] Seule une version approuvée devient courante (règle actuelle conservée) ; chaque étape est motivée si renvoyée, et auditée.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P3-14 — Notifications d'affectation et d'échéance

- Lot P2-17 reporté (critères au § P2-17). **Bloqué par D-03.**

### P3-15 — Clôture de la Phase 3

- **Objectif.** Démontrer le critère de sortie et obtenir la validation humaine.
- **Dépendances.** Tous les lots P3 (hors P3-14 s'il reste bloqué).
- **Critères d'acceptation.**
  - [x] Test E2E : un permis dont il manque, tour à tour, chaque condition configurée (approbation, habilitation, aptitude, analyse, checklist, consignation, coactivité) est refusé à l'activation ; complet, il s'active ; échu, il expire et ne se réactive pas.
  - [x] Le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien (`phase3-exit.e2e-spec.ts`).
  - [x] Revue d'isolation à jour ; rapport de phase (`docs/rapports/RAPPORT-PHASE-3.md`) ; **arrêt et attente de validation** (en cours).

---

# Phase 4 — Environnement et équipements

**Ouverte le 2026-12-10** après validation de la Phase 3 (`docs/rapports/RAPPORT-PHASE-3.md`, § 8).

**Sortie de phase.** Le prompt maître n'en fixe pas pour cette phase. Critère **proposé** (P4-11), à confirmer à la clôture :

- un équipement critique dont un contrôle ou un étalonnage obligatoire est échu, ou dont le dernier résultat est non conforme, est **indisponible** au jour de son site, sans que ce statut soit jamais écrit, jusqu'à un nouveau résultat conforme ;
- son QR code mène à sa fiche pour un utilisateur autorisé, et à la réponse d'un équipement inconnu pour un autre site ou un autre tenant ;
- un bordereau de déchets ne se clôt qu'une fois la réception saisie avec son justificatif, par un collecteur qualifié ;
- un relevé au-delà de la valeur limite en vigueur ce jour-là est signalé et devient une source d'action ;
- le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien.

Comme pour les phases précédentes, états, transitions et contenus « DÉMO » sont des **propositions** à faire relire par un praticien QHSE avant le premier pilote (décision du 2026-12-10). **Aucune nomenclature réglementaire, aucune valeur limite légale ni aucun facteur d'émission** n'est écrit dans le code, le seed ou les tests (D-18) : ce sont des données du tenant.

L'ordre adapte celui du prompt maître : les équipements d'abord, parce qu'un relevé environnemental cite l'instrument qui l'a mesuré (P4-08 après P4-03).

## Synthèse et ordonnancement

| ID    | Titre                                                             | Dépend de        | Décisions  | //  | Statut |
| ----- | ----------------------------------------------------------------- | ---------------- | ---------- | --- | ------ |
| P4-01 | Registre des équipements critiques                                | Phase 3 validée  | D-20       | SEQ | Livré  |
| P4-02 | Contrôles périodiques et maintenance HSE des équipements          | P4-01            | D-20       | SEQ | Livré  |
| P4-03 | Étalonnages des instruments de mesure                             | P4-02            | —          | SEQ | Livré  |
| P4-04 | QR codes et traçabilité des équipements                           | P4-01            | D-19       | A   | Livré  |
| P4-05 | Déchets : référentiel des types et registre de production         | Phase 3 validée  | D-18       | B   | Livré  |
| P4-06 | Déchets : enlèvements et bordereaux de suivi                      | P4-05            | D-18       | B   | Livré  |
| P4-07 | Déversements                                                      | Phase 3 validée  | —          | C   | Livré  |
| P4-08 | Émissions et rejets : points de mesure, valeurs limites, relevés  | P4-03            | D-18       | SEQ | Livré  |
| P4-09 | Consommations : eau, énergie, carburant                           | Phase 3 validée  | D-18       | C   | Livré  |
| P4-10 | Indicateurs environnementaux                                      | P4-05 à P4-09    | D-11, D-18 | SEQ | Livré  |
| P4-11 | Clôture de la Phase 4 : E2E équipements et environnement, rapport | Tous les lots P4 | —          | SEQ | Livré  |

### Parallélisation de la Phase 4

- **Chaîne des équipements, séquentielle :** P4-01 → P4-02 → P4-03 (même module `equipment`). P4-04 ne dépend que du registre.
- **Pistes ensuite** sur des modules distincts : **A** QR codes (P4-04) ; **B** déchets (P4-05 → P4-06) ; **C** déversements (P4-07) et consommations (P4-09).
- **Condition du parallélisme :** un module lit les autres par leurs services publics (`ContractorsService` pour le collecteur, `EquipmentService` pour l'instrument d'un relevé, `IncidentsService` pour l'incident d'un déversement), jamais leurs tables (`FOREIGN_TABLES`).
- Migrations intégrées une par une, comme aux phases précédentes.

## Lots détaillés

### P4-01 — Registre des équipements critiques

- **Objectif.** Savoir quels équipements comptent pour la sécurité et l'environnement sur chaque site, et dans quel état ils sont.
- **Dépendances.** Phase 3 validée. Décision : D-20 (lien avec une GMAO existante).
- **Contenu.** Catégories d'équipement (données du tenant : code immuable, libellés FR/EN, « instrument de mesure » oui/non) ; équipement (numéro `EQP-0001` tiré par le serveur, site, catégorie, désignation, fabricant, modèle, numéro de série, emplacement, criticité critique / important / standard) ; états en service → hors service (motivé) → remis en service, et réforme définitive motivée ; jamais de suppression ; fiche et liste filtrable (l'export viendra avec les indicateurs si un besoin apparaît).
- **Critères d'acceptation.**
  - [x] Un équipement ne se supprime jamais ; réformé, il est figé (déclencheur).
  - [x] Chaque changement d'état est motivé et audité.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P4-02 — Contrôles périodiques et maintenance HSE

- **Objectif.** Planifier les contrôles obligatoires de chaque équipement et savoir, chaque jour, lesquels sont dus ou échus.
- **Dépendances.** P4-01.
- **Contenu.** Types de contrôle (données du tenant : code, libellés, nature inspection / maintenance HSE / essai, périodicité en mois) ; plan d'un équipement (types applicables, obligatoire ou non, première échéance) ; contrôle réalisé en ajout seul (date au calendrier du site, réalisé par un intervenant ou un organisme, résultat conforme / avec réserves / non conforme, observations, rapport en fichier) ; prochaine échéance calculée ; **disponibilité déduite** (jamais écrite) au jour du site ; liste des contrôles dus et échus ; un non-conforme est une source CAPA.
- **Critères d'acceptation.**
  - [x] Un équipement critique dont un contrôle obligatoire est échu ou dont le dernier résultat est non conforme est indisponible, jusqu'à un contrôle conforme (service et déclencheur pour ce qui en dépend). La règle vaut pour tout équipement ; aucun module n'en dépend encore.
  - [x] Un contrôle ne se modifie ni ne se supprime ; une erreur se corrige par un nouveau contrôle motivé.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P4-03 — Étalonnages des instruments de mesure

- **Objectif.** S'assurer qu'un instrument de mesure est étalonné et dire quelles mesures sont à revoir quand il ne l'est plus.
- **Dépendances.** P4-02.
- **Contenu.** Étalonnage d'un instrument (catégorie « instrument de mesure ») : date, organisme, grandeur et plage, tolérance, écart constaté, résultat dans la tolérance / ajusté / hors tolérance, rapport en fichier, échéance ; même règle de disponibilité que P4-02 ; méthode publique « instrument étalonné à la date D » pour les relevés de P4-08.
- **Critères d'acceptation.**
  - [x] Un instrument hors tolérance ou dont l'étalonnage est échu est indisponible ; le résultat est calculé par le serveur à partir de l'écart et de la tolérance.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P4-04 — QR codes et traçabilité des équipements

- **Objectif.** Retrouver la fiche et l'historique d'un équipement en scannant son étiquette.
- **Dépendances.** P4-01. Décision : D-19 (contenu et accès d'une étiquette).
- **Contenu.** Étiquette aléatoire par équipement (aucun identifiant, aucun tenant lisible), régénérable avec motif ; adresse web `…/e/<étiquette>` ouverte après connexion ; planche d'étiquettes PDF (QR, numéro, désignation) ; historique de l'équipement (états, contrôles, étalonnages) lu dans le journal d'audit.
- **Critères d'acceptation.**
  - [x] Une étiquette d'un autre site ou d'un autre tenant répond comme une étiquette inconnue ; une étiquette régénérée ne mène plus à rien.
  - [x] Aucun accès sans connexion (hypothèse provisoire de D-19).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-6. CC-7 : parcours non rejoué dans un navigateur (dit dans les preuves).

### P4-05 — Déchets : référentiel et registre de production

- **Objectif.** Savoir quels déchets chaque site produit et ce qu'il a en stock en attente d'enlèvement.
- **Dépendances.** Phase 3 validée. Décision : D-18 (nomenclatures).
- **Contenu.** Types de déchets (données du tenant : code immuable, libellés FR/EN, dangereux oui/non, unité kg, t, L ou m³, filières admises) ; lot produit (numéro, site, type, quantité dans l'unité du type, date au calendrier du site, lieu de stockage) ; états en stock → enlevé (par P4-06), correction et annulation motivées ; stock par site et par type.
- **Critères d'acceptation.**
  - [x] Aucune nomenclature réglementaire dans le code ni le seed ; quantité positive, date jamais future ; un lot ne se supprime pas.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-6. CC-7 : parcours non rejoué dans un navigateur (dit dans les preuves).

### P4-06 — Déchets : enlèvements et bordereaux de suivi

- **Objectif.** Suivre chaque enlèvement du site jusqu'à la filière de traitement.
- **Dépendances.** P4-05 ; registre des sous-traitants (P3-12).
- **Contenu.** Bordereau (numéro tiré par le serveur) regroupant des lots en stock d'un même site et d'un même type ; collecteur choisi dans le registre des sous-traitants ; transporteur et destination ; workflow brouillon → enlevé → réceptionné → clôturé, annulation motivée avant l'enlèvement ; quantité reçue et filière effective à la réception, justificatif en fichier ; écart entre quantité enlevée et reçue motivé ; fiche PDF.
- **Critères d'acceptation.**
  - [x] Un lot ne figure que dans un seul bordereau actif ; un collecteur non qualifié au jour de l'enlèvement est refusé.
  - [x] Un bordereau ne se clôt que réceptionné avec son justificatif.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-6. CC-7 : parcours non rejoué dans un navigateur (dit dans les preuves).

### P4-07 — Déversements

- **Objectif.** Déclarer un déversement, le confiner, dépolluer et en garder la trace.
- **Dépendances.** Phase 3 validée.
- **Contenu.** Déversement (numéro, site, date locale, produit, quantité estimée et unité, milieu touché sol / eau douce / mer, mesures de confinement) ; workflow déclaré → confiné → dépollué → clôturé, renvoi motivé ; quantité récupérée ; lien facultatif vers un incident (par `IncidentsService`) ; photos comme les pièces jointes d'incident ; source CAPA ; fiche PDF.
- **Critères d'acceptation.**
  - [x] La clôture exige les mesures prises et la quantité récupérée (service et déclencheur).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-6. CC-7 : parcours non rejoué dans un navigateur (dit dans les preuves).

### P4-08 — Émissions et rejets

- **Objectif.** Enregistrer les mesures des points d'émission et de rejet et signaler tout dépassement.
- **Dépendances.** P4-03. Décision : D-18 (valeurs limites).
- **Contenu.** Points de mesure par site (nature émission atmosphérique / rejet liquide / eaux souterraines) ; paramètres (données du tenant : code, libellés, unité) ; valeurs limites par point et paramètre, datées d'entrée en vigueur, avec leur origine saisie par le client ; relevés en ajout seul (date, valeur, méthode, laboratoire, instrument facultatif, rapport en fichier) ; dépassement calculé par le serveur avec la limite en vigueur à la date du relevé, figé ; un relevé en dépassement est une source CAPA ; un relevé fait avec un instrument non étalonné ce jour-là est signalé.
- **Critères d'acceptation.**
  - [x] Une nouvelle valeur limite ne change pas les dépassements passés.
  - [x] Aucune valeur limite légale dans le code ni le seed.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P4-09 — Consommations

- **Objectif.** Suivre chaque mois les consommations d'eau, d'énergie et de carburant de chaque site.
- **Dépendances.** Phase 3 validée.
- **Contenu.** Postes de consommation (données du tenant : code, libellés, unité) ; une case par site × mois × poste, comme les heures travaillées (P2-12) : « non saisi » n'est jamais zéro, mois futur refusé dans le fuseau du site, validation mensuelle, correction motivée après validation, import CSV tout ou rien.
- **Critères d'acceptation.**
  - [x] Une saisie ne s'efface pas ; un mois validé ne change qu'avec un motif.
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7.

### P4-10 — Indicateurs environnementaux

- **Objectif.** Rendre les données environnementales mesurables par le moteur de KPI (P2-13) et le tableau de bord.
- **Dépendances.** P4-05 à P4-09.
- **Contenu.** Mesures publiées par chaque domaine (`…ForIndicator`) : quantités de déchets par catégorie, déversements et quantités, dépassements, consommations ; définitions « DÉMO (à valider) » ; aucun facteur d'émission dans le code (D-18).
- **Critères d'acceptation.**
  - [x] Une donnée manquante donne « non calculable » avec sa raison, jamais 0 (`consumption_missing` et les cases manquantes).
  - [x] **CC-1, CC-2 et test de périmètre** ; CC-3 à CC-7 (aucune route nouvelle : les routes `/kpi` existantes gardent leurs tests).

### P4-11 — Clôture de la Phase 4

- **Objectif.** Démontrer le critère de sortie et obtenir la validation humaine.
- **Dépendances.** Tous les lots P4.
- **Critères d'acceptation.**
  - [x] Test E2E du critère de sortie proposé ci-dessus (`phase4-exit.e2e-spec.ts`).
  - [x] Le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien.
  - [x] Revue d'isolation à jour ; rapport de phase (`docs/rapports/RAPPORT-PHASE-4.md`) ; **arrêt et attente de validation**.

---

# Phase 5 — Mobile et hors ligne

**Ouverte le 2026-12-19**, la Phase 4 ayant été validée (`docs/rapports/RAPPORT-PHASE-4.md`, § 8). ADR préalables : 0011 (application mobile, stockage chiffré, jetons sur l'appareil), 0012 (protocole de synchronisation), 0013 (périmètre hors ligne, conflits par type de donnée), tous **proposés**.

**Sortie de phase (prompt maître).** Des tests en réseau dégradé ne montrent ni perte ni doublon : coupure pendant l'envoi, rejeu d'événements, conflit sur une donnée sensible. Précision proposée pour P5-12 :

- une coupure **avant** et **après** le traitement serveur, pour une création, une transition et une photo, laisse exactement un enregistrement et une écriture d'audit, après rejeu ;
- un appareil révoqué, ou un droit retiré pendant la période hors ligne, voit ses événements refusés et signalés dans le journal de synchronisation, sans écriture métier ;
- une transition d'incident en conflit n'écrase jamais l'état du serveur : elle attend une décision humaine, et la décision repasse par la route normale ;
- le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien.

**Hypothèses provisoires.** D-07 option A (serveur central et mobile, aucune synchronisation site ↔ cloud). D-21 (nouvelle) : périmètre hors ligne de l'ADR 0013, appareils personnels ou partagés (une base par compte), distribution directe du fichier d'installation.

**Environnement de construction.** Le SDK Android se télécharge depuis `dl.google.com`, ouvert dans l'environnement `qhse-manager` depuis P5-06. Maven Central y limite le débit (`429`) : Gradle passe par le miroir officiel de Google (script d'initialisation propre au conteneur, hors dépôt, décrit dans l'ADR 0011).

## Synthèse et ordonnancement

| ID    | Titre                                                                | Dépend de        | Décisions  | //  | Statut           |
| ----- | -------------------------------------------------------------------- | ---------------- | ---------- | --- | ---------------- |
| P5-01 | Appareils enregistrés et sessions d'appareil                         | Phase 4 validée  | —          | SEQ | Livré            |
| P5-02 | Journal de synchronisation                                           | P5-01            | —          | SEQ | Livré            |
| P5-03 | Paquets hors ligne par site                                          | P5-01            | D-21       | A   | Livré            |
| P5-04 | Moteur de file d'attente et de synchronisation (TypeScript, sans RN) | P5-02            | —          | SEQ | Livré            |
| P5-05 | Pièces jointes différées : empreinte, contrôle serveur, reprise      | P5-04            | —          | SEQ | À faire          |
| P5-06 | Application Android : socle (Expo, SQLCipher, connexion, statuts)    | P5-03, P5-04     | D-21       | SEQ | Livré 2026-12-26 |
| P5-07 | Terrain : déclaration d'incident et de déversement hors ligne        | P5-05, P5-06     | D-21       | SEQ | À faire          |
| P5-08 | Terrain : QR d'équipement et contrôle hors ligne                     | P5-06            | D-19, D-21 | B   | À faire          |
| P5-09 | Terrain : exécution d'inspection hors ligne                          | P5-06            | D-21       | B   | À faire          |
| P5-10 | Terrain : permis en cours en lecture seule                           | P5-06            | D-21       | B   | À faire          |
| P5-11 | Conflits : écran d'arbitrage humain                                  | P5-07, P5-09     | —          | SEQ | À faire          |
| P5-12 | Clôture de la Phase 5 : réseau dégradé, revue d'isolation, rapport   | Tous les lots P5 | —          | SEQ | À faire          |

### Parallélisation de la Phase 5

- **Côté serveur, séquentiel :** P5-01 → P5-02 → P5-04 → P5-05. P5-03 peut avancer en parallèle (piste **A**) dès P5-01.
- **Côté terrain, piste B :** P5-08, P5-09 et P5-10 touchent des modules distincts une fois le socle P5-06 livré.
- Migrations intégrées une par une, comme aux phases précédentes.

## Lots détaillés

### P5-01 — Appareils enregistrés et sessions d'appareil

- **État.** Livré le 2026-12-19 (preuves dans `docs/PROGRESS.md`).
- **Objectif.** Un appareil de terrain se connecte avec ses propres sessions, de longue durée, qu'un administrateur ou l'utilisateur lui-même peut révoquer.
- **Dépendances.** Phase 4 validée ; ADR 0003 et 0011.
- **Contenu.**
  - Table `devices` : tenant, utilisateur, `id` client, libellé, plateforme, version de l'application, dernière activité, révocation. Les sessions sont liées à un appareil.
  - Routes publiques de connexion, de rafraîchissement et de déconnexion d'appareil, avec le jeton de rafraîchissement dans le corps ; ajoutées à la liste `CC-2`.
  - Durées `AUTH_DEVICE_SESSION_MAX_DAYS` et `AUTH_DEVICE_REFRESH_IDLE_DAYS`.
  - Routes « mes appareils » (session) et « appareils du tenant » (permission `device:manage`), révocation motivée.
  - Audit `device.registered` et `device.revoked`.
  - Écrans web FR/EN : mes appareils dans le profil, appareils du tenant dans l'administration.
- **Critères d'acceptation.**
  - [x] Réutilisation d'un jeton d'appareil : toute la session est révoquée et un audit est écrit, comme sur le web.
  - [x] Un appareil révoqué ne rafraîchit plus (`401`) ; ses sessions sont révoquées dans la même unité de travail que la révocation.
  - [x] Les réponses de connexion restent indiscernables (organisation, compte, mot de passe).
  - [x] **CC-1, CC-2 et test de périmètre** ; un appareil d'un autre tenant ou d'un autre utilisateur répond `404`.

### P5-02 — Journal de synchronisation

- **Objectif.** Chaque requête d'un appareil laisse un reçu consultable par un administrateur autorisé, y compris quand elle est refusée.
- **Dépendances.** P5-01 ; ADR 0012, § 2.
- **Contenu.**
  - Table `sync_receipts`, en ajout seul.
  - Un intercepteur, actif quand `X-Device-Id` est présent : appareil actif de l'utilisateur, sinon `401` (`device_revoked`) ; reçu dans l'unité de travail de l'écriture si elle est acceptée, après l'annulation si elle est refusée.
  - `IDEMPOTENCY_KEY_TTL_DAYS` passe à 45 jours.
  - Permission `sync-log:read`.
  - Écran web : journal filtrable et exportable.
- **Critères d'acceptation.**
  - [x] Accepté, rejoué, refusé (`403`, `404`, `422`) et conflit (`409`) laissent chacun exactement un reçu, avec leur code stable.
  - [x] Un droit retiré pendant la période hors ligne : la route refuse, le reçu le dit, aucune écriture métier.
  - [x] Aucun corps de requête ni donnée métier dans le reçu.
  - [x] **CC-1, CC-2 et test de périmètre.**

### P5-03 — Paquets hors ligne par site

- **État.** Livré le 2026-12-20 (preuves dans `docs/PROGRESS.md`).
- **Objectif.** Un appareil obtient, pour un site, tout ce qu'il faut pour travailler hors ligne, et seulement ce que son utilisateur peut voir.
- **Dépendances.** P5-01 ; ADR 0012, § 3 ; périmètre de l'ADR 0013 (D-21).
- **Contenu.**
  - `GET /offline/sites/:siteId/pack`, avec `ETag` et `If-None-Match`.
  - Contenu assemblé par les méthodes publiques des domaines (classification résolue, équipements et plans, inspections confiées et leurs versions de checklist, permis en cours) selon les permissions détenues sur ce site.
  - Plafonds par liste, `413` avec un code stable au-delà.
- **Critères d'acceptation.**
  - [x] Un changement de périmètre ou un archivage retire l'élément du paquet suivant.
  - [x] Un paquet inchangé répond `304`.
  - [x] Une section n'apparaît que si sa permission est détenue sur le site.
  - [x] **CC-1, CC-2 et test de périmètre.**

### P5-04 — Moteur de file d'attente et de synchronisation

- **État.** Livré le 2026-12-23 (preuves dans `docs/PROGRESS.md`).
- **Objectif.** Une file d'attente locale qui envoie dans l'ordre, rejoue sans doublon et donne à chaque événement l'un des six statuts de l'ADR 0012.
- **Dépendances.** P5-02.
- **Contenu.**
  - Paquet TypeScript sans dépendance à React Native, derrière deux interfaces (stockage, transport) : ordre, dépendances, délais croissants, statuts, abandon explicite.
  - Tests unitaires sous Node.
  - Tests d'intégration contre l'API avec un transport qui coupe avant ou après le traitement serveur.
- **Critères d'acceptation.**
  - [x] Une coupure avant ou après le traitement serveur, puis le rejeu : un seul enregistrement, une seule écriture d'audit.
  - [x] Un événement rejeté fait passer ses dépendants « à reprendre » sans les envoyer.
  - [x] Un `409` n'est jamais renvoyé automatiquement.

### P5-05 — Pièces jointes différées

- **État.** Livré le 2026-12-26 (preuves dans `docs/PROGRESS.md`).

- **Objectif.** Une photo prise hors ligne arrive une seule fois, intacte, après l'enregistrement qui la porte.
- **Dépendances.** P5-04 ; ADR 0012, § 4.
- **Contenu.**
  - En-tête `X-Content-SHA256` contrôlé par les routes de pièces jointes concernées (incident, déversement, inspection) ; `422` `content_hash_mismatch`.
  - Événements de pièce jointe dans le moteur, dépendants de leur enregistrement.
- **Critères d'acceptation.**
  - [x] Une coupure pendant l'envoi, puis le rejeu : un seul fichier stocké.
  - [x] Une empreinte fausse : rien n'est stocké, aucun audit, un reçu « refusé ».
  - [x] **CC-1, CC-2 et test de périmètre** sur les routes modifiées.

### P5-06 — Application Android : socle

- **Objectif.** Une application installable qui se connecte, ouvre une base chiffrée et montre l'état de sa file d'attente.
- **Dépendances.** P5-03, P5-04 ; ADR 0011 ; SDK Android joignable.
- **Contenu.**
  - `apps/mobile` (Expo, génération native locale).
  - `expo-sqlite` avec SQLCipher, contrôle `PRAGMA cipher_version` bloquant ; clé dans `expo-secure-store` ; une base par compte et par tenant.
  - Connexion (code d'organisation, e-mail, mot de passe), enregistrement de l'appareil ; paquets par site.
  - Écran de la file : statuts, motifs traduits, nouvel essai.
  - i18n FR/EN partagée avec le web pour les codes d'erreur.
- **Critères d'acceptation.**
  - [x] Sans SQLCipher dans le binaire, l'application refuse de démarrer.
  - [x] Déconnexion avec des éléments en attente : avertissement et nombre d'éléments affichés ; aucune perte silencieuse.
  - [x] Tests de composants sous Node ; construction Android vérifiée ; parcours sur un vrai téléphone demandé à une personne (à faire avant la clôture de la phase).

### P5-07 — Terrain : incident et déversement hors ligne

- **Objectif.** Déclarer sur place, sans réseau, un incident ou un déversement avec ses photos.
- **Dépendances.** P5-05, P5-06.
- **Contenu.**
  - Formulaires mobiles (heure locale du site, classification du paquet), référence locale provisoire remplacée par le numéro officiel.
  - Photos réduites, avec empreinte.
- **Critères d'acceptation.**
  - [ ] Saisie hors ligne puis synchronisation : numéro officiel, photos rattachées, aucun doublon après coupure.
  - [ ] Un site devenu hors périmètre : « rejeté » avec son motif.

### P5-08 — Terrain : QR d'équipement et contrôle hors ligne

- **Objectif.** Scanner une étiquette, voir l'état de l'équipement au dernier paquet et enregistrer un contrôle sans réseau.
- **Dépendances.** P5-06 ; P4-02 et P4-04.
- **Critères d'acceptation.**
  - [ ] Une étiquette absente du paquet donne la même réponse qu'une étiquette inconnue.
  - [ ] La disponibilité affichée porte la date du paquet.
  - [ ] Un contrôle hors ligne arrive une fois et recalcule l'échéance côté serveur.

### P5-09 — Terrain : exécution d'inspection hors ligne

- **Objectif.** Répondre à une inspection confiée sans réseau, point par point, et la terminer.
- **Dépendances.** P5-06 ; P2-11.
- **Critères d'acceptation.**
  - [ ] Les réponses partent une par une avec leur version ; un `409` passe en « conflit ».
  - [ ] « Terminer » n'est envoyé qu'après l'acceptation de toutes les réponses ; ses manques sont revérifiés par le serveur.

### P5-10 — Terrain : permis en cours en lecture seule

- **Objectif.** Montrer sur le lieu de travail le permis en cours et sa consignation, même sans réseau.
- **Dépendances.** P5-06 ; P3-06 et P3-07.
- **Critères d'acceptation.**
  - [ ] Aucune action sur un permis hors ligne (ADR 0013).
  - [ ] Statut « expiré » déduit à l'heure de l'appareil, avec la mention de la date du paquet.

### P5-11 — Conflits : arbitrage humain

- **Objectif.** Un conflit s'arbitre par une personne, en voyant la version du serveur et la saisie locale.
- **Dépendances.** P5-07, P5-09 ; ADR 0013, § 3.
- **Critères d'acceptation.**
  - [ ] « Garder le serveur » ou « réappliquer » produit un nouvel événement avec la version actuelle, audité normalement.
  - [ ] L'abandon d'une saisie est explicite, confirmé et compté.

### P5-12 — Clôture de la Phase 5

- **Objectif.** Démontrer le critère de sortie et obtenir la validation humaine.
- **Dépendances.** Tous les lots P5.
- **Critères d'acceptation.**
  - [ ] Test E2E du critère de sortie précisé ci-dessus (`phase5-exit.e2e-spec.ts`).
  - [ ] Le même scénario, rejoué par un autre tenant et un autre site, n'atteint rien.
  - [ ] Revue d'isolation à jour ; rapport de phase ; **arrêt et attente de validation**.

---

# Phases 6 et 7 — gros grain (non détaillées)

Ces phases **ne sont pas découpées en lots**. Elles le seront à leur ouverture, après validation de la phase précédente. Leur ordre peut changer selon D-04.

### Phase 6 — Offshore

- Installations et navires, POB, embarquement et débarquement, Muster List et exercices, MEDEVAC, plans d'urgence.
- Validation obligatoire avec des responsables opérationnels.

### Phase 7 — Industrialisation

- Tests de sécurité et de charge, pentest et corrections ; sauvegarde, restauration testée, PRA ; observabilité.
- Packaging SaaS, on-premise et hybride ; licence (D-08) ; synchronisation serveur de site ↔ cloud si retenue (D-07, ADR dédié obligatoire avant tout code) ; purge et archivage (D-06) ; hébergement (D-01) ; préparation du pilote.

---

# Points à clarifier relevés pendant le cadrage

Ambiguïtés du prompt maître traitées par une hypothèse dans ce backlog ; à confirmer lors de la validation du cadrage.

1. **Périmètres « projet » et « contrat ».** Le RBAC doit gérer ces périmètres (4.3), mais la Phase 1 ne cite que tenants, entreprises, sites et départements. Hypothèse : P1-07 rend le type de périmètre extensible sans créer ces entités ; elles arrivent avec le premier module qui en a besoin (Phase 3).
2. **Heures « par sous-traitant ».** Exigées pour les KPI de la Phase 2 (5.4), alors que le module Sous-traitants est en Phase 3. Traité par D-11.
3. **Notifications.** Citées dans la stack et dans les décisions à ouvrir, mais absentes de la liste des phases. Traité par le lot P2-17, soumis à validation.
4. **Tranche verticale et lots de fondation.** Un lot est défini comme migration + API + écran (section 7) ; P1-01 à P1-03 n'ont pas d'écran, faute d'objet utilisateur. Écart assumé et signalé.
5. **Identification du tenant à la connexion** et **opérateur de plateforme** : non décrits. Traités par D-12 et D-13.
6. **Gestion documentaire** : « de base » en Phase 1 et « avancée » en Phase 3, sans frontière écrite. Hypothèse : Phase 1 = dépôt sécurisé, versions, numérotation ; Phase 3 = circuit de validation et diffusion.
