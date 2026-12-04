# Guide de contribution — QHSE MANAGER

Les règles générales sont dans `AGENTS.md` et dans le prompt maître. Ce guide décrit les gestes récurrents.

## Avant de commiter

```bash
pnpm format
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e      # nécessite PostgreSQL et les variables TEST_* (voir README)
```

Commits au format Conventional Commits, en anglais. Un lot ne se termine que si tous ces contrôles passent.

## Ajouter un endpoint

1. **Schémas d'entrée** dans `packages/shared` (zod), utilisés par l'API (`ZodValidationPipe`) et par le web.
2. **Permission** : `@RequirePermission(PERMISSIONS.X)` sur la route. Sans déclaration, la route répond `403`. Par défaut la permission est exigée sur toute l'organisation. Pour une ressource située dans l'organisation (rattachée à un site, un département…), déclarer `@RequirePermission(PERMISSIONS.X, { scoped: true })` **et** filtrer chaque lecture et chaque écriture avec `actor.scopeOf(PERMISSIONS.X)` (`AccessScope` : `siteFilter()`, `coversSite(...)`, etc. — ADR 0007).
3. **Accès aux données** : uniquement `TenantDatabase.run(...)`. Le tenant vient de la session ; ne jamais le lire dans la requête.
4. **Audit** : toute action sensible appelle `AuditService.record(tx, …)` dans la même unité de travail.
5. **Création** : accepter un `id` facultatif fourni par le client (schéma partagé, voir `clientId` dans `packages/shared/src/organization.ts`) ; même `id` et même contenu → renvoyer la fiche existante ; contenu différent → `409 id_taken`, identique au cas d'un `id` pris dans un autre tenant (ADR 0004).
6. **Modification** : exiger la `version` lue et la vérifier dans le filtre de la mise à jour (`updateMany({ where: { id, version } })`), sinon `409 stale_version`.
7. **Idempotence** : rien à faire côté API (intercepteur global). Côté web, envoyer `idempotencyKey` (classe `IdempotencyKeys`) sur toute écriture.
8. **Tests obligatoires** (critères CC-1 et CC-2), avec le harnais ci-dessous.
9. **Revue d'isolation** : inscrire la route dans `apps/api/test/support/endpoint-review.ts` avec sa règle d'accès et les titres exacts de ses tests d'isolation et de permission, puis `pnpm --filter @qhse/api docs:generate` (met à jour `docs/REVUE-ISOLATION.md` et `docs/api/openapi.json`). `endpoint-review.e2e-spec.ts` échoue sinon (route absente, règle différente de celle du contrôleur, test cité introuvable).

## Numéro métier et fichier joint

- **Numéro lisible** (ADR 0004 § 2) : appeler `NumberingService.next(tx, '<domaine>.<type>', { prefix, padding })` (module `numbering`) **dans la même unité de travail** que la création, juste avant l'insertion. Ne jamais calculer un numéro côté client ni le dériver d'un `count`. Ajouter `UNIQUE (tenant_id, number)` sur la table et un déclencheur qui refuse la modification du numéro.
- **Fichier porté par un enregistrement** (ADR 0008, complément P1-14) : recevoir le fichier sur la route du module (`FileInterceptor`, `UploadErrorsInterceptor`, `@SkipIdempotency()` et un `id` client pour la reprise), puis `files.inspect` → `files.scan` → `files.putContent` hors unité de travail → `files.recordStored` dans l'unité de travail de l'enregistrement → `files.discard` en cas d'échec. Exclure ces fichiers des routes `/files` (relation à tester comme `documentVersion`) et délivrer le lien de téléchargement par la route du module (`files.signLink`) après son propre contrôle de permission, tracé.

## Harnais de tests d'un endpoint

Fichiers : `apps/api/test/support/auth.ts` et `apps/api/test/support/endpoint-contract.ts`.

Préparer les acteurs :

```ts
const adminA = await seedAccount(owner, 'mon-module-alpha', { administrator: true });
const sansRole = await addUser(owner, adminA, 'nobody'); // connecté, aucun droit
const lecteur = await addUser(owner, adminA, 'reader', { permissions: [PERMISSIONS.X_READ] });
const adminB = await seedAccount(owner, 'mon-module-bravo', { administrator: true });
const jeton = (await openSession(app, adminA)).accessToken;
```

Puis, pour **chaque** endpoint :

```ts
// CC-2 : 401 sans jeton, 403 sans la permission
await expectPermissionRequired(app, { method: 'get', url: `/api/v1/choses/${id}` }, jetonSansRole);

// CC-1, ressource unique : pour un autre tenant, même réponse que pour un identifiant inexistant
await expectInvisibleAcrossTenants(
  app,
  { method: 'get', url: `/api/v1/choses/${idDeA}` },
  `/api/v1/choses/${uuidv7()}`,
  jetonAdminB,
);

// CC-1, liste : aucun identifiant de A, et un total qui ne les compte pas
await expectListExcludes(app, '/api/v1/choses', jetonAdminB, [idDeA]);
```

Pour une route `scoped`, ajouter les **tests de périmètre** (même tenant, autre site) :

```ts
const chefS1 = await addUser(owner, adminA, 'chef-s1', {
  permissions: [PERMISSIONS.X_READ],
  scope: { type: 'site', id: siteS1 },
});
// fiche d'un autre site : même réponse que pour un identifiant inexistant
await expectInvisibleOutsideScope(
  app,
  { method: 'get', url: `/api/v1/choses/${idDansS2}` },
  `/api/v1/choses/${uuidv7()}`,
  jetonChefS1,
);
// liste : seulement ce que le périmètre couvre
await expectListLimitedToScope(app, '/api/v1/choses', jetonChefS1, {
  visibleIds: [idDansS1],
  hiddenIds: [idDansS2],
});
```

Le test générique de `rbac.e2e-spec.ts` (« deny by default ») parcourt toutes les routes : une route ajoutée sans permission le fait échouer. Une route publique ou ouverte à tout utilisateur connecté doit être ajoutée explicitement à sa liste, ce qui en fait une décision visible en revue.

Pour simuler le temps (expiration, verrouillage) : `FakeClock`, passé à `createTestApp({}, { clock })`.

## Textes, langues et formats

- **Clés de traduction** : `domaine.sousPartie.texte` en camelCase (`organization.fields.timeZone`), suffixes `_one` / `_other` pour les pluriels, codes stables de l'API tels quels (`errors.codes.NOT_FOUND`). Un test vérifie la forme des clés et que le français et l'anglais ont exactement les mêmes.
- **Erreurs de l'API** : ne jamais afficher `apiError.message` (texte anglais pour développeurs). Utiliser `describeError` (`apps/web/src/lib/errors.ts`), qui traduit à partir du code ; pour un motif précis, lire `details.reason` et prévoir sa traduction (voir `features/organization/errors.ts`).
- **Dates** : stockées en UTC, affichées avec `formatDateTime` / `formatDate` (`packages/shared/src/format.ts`) dans le fuseau **du site** concerné ; à défaut de site, dans le fuseau de l'appareil (`deviceTimeZone()`), et le dire à l'écran. Le décalage horaire est toujours écrit.
- **Montants** : `formatAmount(montant, devise, langue)` ; les décimales suivent la devise (aucune pour le XAF).
- **Ajouter une langue** : son code dans `SUPPORTED_LOCALES` (`packages/shared/src/locales.ts`), un fichier `apps/web/src/i18n/locales/<code>.ts` et son entrée dans `LOCALE_REGISTRY`. Rien d'autre.

## Ajouter une table

1. Modèle dans `apps/api/prisma/schema/<domaine>.prisma`, avec `tenantId`, les contraintes d'unicité incluant `tenantId` et les clés étrangères composites `(tenantId, …)`.
2. `pnpm --filter @qhse/api prisma:migrate -- --create-only --name <nom>`, puis ajouter à la main dans la migration : `ENABLE` et `FORCE ROW LEVEL SECURITY`, et la politique `tenant_isolation`. Le test de catalogue échoue sinon.
3. Déclarer le modèle dans `TENANT_SCOPE` (`apps/api/src/tenancy/tenant-scope.ts`) — la compilation échoue sinon.
4. `pnpm --filter @qhse/api docs:generate` pour mettre à jour `docs/SCHEMA-BDD.md` (généré depuis le catalogue de la base de test migrée ; `generated-docs.e2e-spec.ts` échoue sinon).
5. Si le jeu de démonstration doit montrer la table, la compléter dans `apps/api/src/tenancy/provisioning/seed-demo.ts` (noms préfixés « DÉMO », aucune donnée réelle).

## Ajouter une variable d'environnement

1. Schéma dans `apps/api/src/config/env.schema.ts` (variable vide = absente ; message d'erreur sans la valeur).
2. Exemple **sans secret réel** dans `.env.example`, et ligne dans `docs/VARIABLES-ENVIRONNEMENT.md` (défaut, secret ou non, rôle). `env-docs.spec.ts` échoue sinon.

## Documentation générée

| Fichier                   | Source                                   | Vérifiée par                  |
| ------------------------- | ---------------------------------------- | ----------------------------- |
| `docs/api/openapi.json`   | routes de l'API (`buildOpenApiDocument`) | `generated-docs.e2e-spec.ts`  |
| `docs/SCHEMA-BDD.md`      | catalogue de la base migrée              | `generated-docs.e2e-spec.ts`  |
| `docs/REVUE-ISOLATION.md` | `test/support/endpoint-review.ts`        | `endpoint-review.e2e-spec.ts` |

Ne jamais les modifier à la main dans les zones générées : `pnpm --filter @qhse/api docs:generate` (nécessite la base et le stockage de test, comme `pnpm test:e2e`).

## Ajouter un écran web

1. Route dans `apps/web/src/app/routes.tsx`, sous `RequirePermission` si elle demande un droit.
2. Entrée de menu dans `NAV_ITEMS` (`navigation.ts`) avec sa `permission`.
3. Textes dans `i18n/locales/fr.ts` **et** `en.ts` ; aucun texte en dur.
4. Composants communs de `components/ui` (catalogue vivant : `/design-system`, servi en développement seulement), jamais de classes recopiées d'un autre écran :
   - champs : `TextField`, `SelectField`, `TextAreaField`, `Checkbox` (libellé, aide et erreur reliés au champ ; erreur passée en `error`, jamais par la seule couleur) ; `FormField` pour un contrôle particulier ;
   - listes : `SearchBar` (recherche à la soumission, filtres en enfants), `DataTable` (colonnes typées, tri annoncé par `aria-sort`), `Pagination`, et `DataStates` pour les états chargement / erreur / vide (`ListStates` dans les modules d'accès) ;
   - messages : `Notice` dans une zone `role="alert"` ou `role="status"` déjà présente avant le message ; `Badge` pour un statut ;
   - confirmation : `ConfirmDialog` (modale, focus sur « Annuler », Échap, retour du focus) ; `UnsavedChangesDialog` avec `useUnsavedChangesWarning`.
     Un composant affiche seulement les textes qu'on lui passe (test « no hard-coded text ») ; tout élément interactif fait au moins 44 × 44 px (`min-h-touch`, `size-touch`, et `shrink-0` dans un conteneur flexible).
5. Formulaire : validation avec le schéma partagé avant l'appel, envoi de la `version` lue, et `useUnsavedChangesWarning(dirty)` avec `<UnsavedChangesDialog blocker={blocker} />` pour avertir avant une perte de saisie (appeler `allowNextNavigation()` juste avant la redirection qui suit un enregistrement réussi).
6. Tests avec `renderApp(chemin, { status: 'authenticated', identity: identityWith([...]) })`.
