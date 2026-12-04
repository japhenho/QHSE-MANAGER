# Revue d'isolation des endpoints (Phase 1, lot P1-15)

Cette revue recense **chaque route de l'API** avec sa règle d'accès et les tests qui
prouvent :

- **l'isolation (CC-1)** : un utilisateur d'un autre tenant, ou hors de son périmètre
  (ADR 0007), n'atteint rien et reçoit la réponse d'une ressource inexistante (`404`) ;
- **la permission (CC-2)** : refus sans session (`401`) et sans la permission (`403`).

## Comment elle reste juste

La table ci-dessous est **générée** depuis `apps/api/test/support/endpoint-review.ts`. Le
test `apps/api/test/endpoint-review.e2e-spec.ts` échoue si :

1. une route enregistrée dans l'application manque dans la liste, ou l'inverse ;
2. la règle d'accès indiquée diffère de celle que déclare le gestionnaire de la route
   (`@Public()`, `@AuthenticatedOnly()`, `@RequirePermission(P, { scoped })`) ;
3. une route n'a aucun test de permission, ou ni test d'isolation ni motif d'exception ;
4. un test cité n'existe plus sous ce titre exact dans le fichier cité ;
5. cette page n'est plus la table générée.

Ajouter un endpoint impose donc de l'inscrire dans la liste, avec ses tests. Pour
régénérer la table après une modification de la liste :

```bash
pnpm --filter @qhse/api docs:generate
```

## Lecture

- **publique** : sans jeton ; la liste exacte est verrouillée par `auth.e2e-spec.ts`.
- **session** : tout utilisateur connecté, sur son propre compte uniquement ; la liste
  exacte est verrouillée par `rbac.e2e-spec.ts`.
- **(tout le tenant)** : la permission doit être détenue sur tout le tenant.
- **(périmètre)** : la permission détenue sur une entreprise, un site ou un département
  suffit pour entrer ; la route filtre alors par `actor.scopeOf(P)`.
- Les tests de `phase1-exit` rejouent le scénario de sortie de phase sur le jeu de
  démonstration : un chef de site limité au site S1 face au site S2 et au tenant B.

## Constats de la revue

- Quatre routes de compte (connexion, changement de son mot de passe, mot de passe
  oublié, réinitialisation) n'avaient pas de test avec **la même adresse e-mail dans deux
  tenants**. Ils sont ajoutés dans `phase1-exit.e2e-spec.ts`.
- `GET /files/policy` et `GET /health/*` ne lisent aucune donnée de tenant : l'isolation
  est sans objet (motif indiqué dans la table).
- `GET /files/content/{token}` est publique par construction (ADR 0008) : le lien signé
  n'est délivré qu'après le contrôle de permission, et un lien forgé reçoit la réponse
  d'un lien inconnu.
- Aucune route ne lit le tenant ailleurs que dans la session (`request.auth`) : vérifié par
  les tests CC-1 et par `src/architecture.spec.ts`.

## Table

<!-- prettier-ignore-start -->
<!-- review:begin -->

| Route | Accès | Isolation (CC-1, périmètre) | Permission (CC-2) |
| --- | --- | --- | --- |
| `GET /health/live` | publique | sans objet : aucune donnée de tenant | `auth` › answers 401 without a token on every other registered route |
| `GET /health/ready` | publique | sans objet : aucune donnée de tenant | `auth` › answers 401 without a token on every other registered route |
| `POST /auth/login` | publique | `phase1-exit` › login: the organisation code decides; the password of B never opens A<br>`auth` › answers identically for an unknown organisation, an unknown account and a wrong password | `auth` › answers 401 without a token on every other registered route |
| `POST /auth/refresh` | publique | `auth` › CC-1: a refresh token of tenant A presented as tenant B is refused, and A is unaffected | `auth` › answers 401 without a token on every other registered route |
| `POST /auth/logout` | publique | `auth` › ends the session: cookie cleared, refresh and access token refused, event recorded<br>`auth` › does not end the other sessions of the user | `auth` › answers 401 without a token on every other registered route |
| `GET /auth/me` | session (son propre compte) | `auth` › CC-1: a token of tenant B only ever yields data of B | `auth` › answers 401 without a token on every other registered route<br>`rbac` › every registered route either is public, or needs a permission, or is explicitly open to any signed-in user |
| `PATCH /auth/me` | session (son propre compte) | `profile` › CC-1: only ever changes the caller — never a user of the same tenant, nor of another tenant | `profile` › CC-2: refused without a valid session<br>`rbac` › every registered route either is public, or needs a permission, or is explicitly open to any signed-in user |
| `POST /auth/password` | session (son propre compte) | `phase1-exit` › changing one's password changes the caller only, not the same address in B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint<br>`rbac` › every registered route either is public, or needs a permission, or is explicitly open to any signed-in user |
| `POST /auth/activate` | publique | `users` › every unusable link gets the same answer<br>`phase1-exit` › "forgot password" for A sends one link, which resets A only | `auth` › answers 401 without a token on every other registered route |
| `POST /auth/password/forgot` | publique | `phase1-exit` › "forgot password" for A sends one link, which resets A only | `auth` › answers 401 without a token on every other registered route |
| `POST /auth/password/reset` | publique | `phase1-exit` › "forgot password" for A sends one link, which resets A only<br>`users` › every unusable link gets the same answer | `auth` › answers 401 without a token on every other registered route |
| `GET /users` | `user:read` (tout le tenant) | `rbac` › CC-1: lists and totals of tenant B contain nothing of tenant A | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `GET /users/{userId}` | `user:read` (tout le tenant) | `users` › CC-1: a user of tenant A does not exist for an administrator of tenant B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/invitations` | `user:manage` (tout le tenant) | `users` › the same e-mail is refused twice in a tenant, accepted in another tenant | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/{userId}/invitation` | `user:manage` (tout le tenant) | `users` › CC-1: a user of tenant A does not exist for an administrator of tenant B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/{userId}/password-reset` | `user:manage` (tout le tenant) | `users` › CC-1: a user of tenant A does not exist for an administrator of tenant B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/{userId}/disable` | `user:manage` (tout le tenant) | `users` › CC-1: a user of tenant A does not exist for an administrator of tenant B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/{userId}/enable` | `user:manage` (tout le tenant) | `users` › CC-1: a user of tenant A does not exist for an administrator of tenant B | `users` › CC-2: 401 without a token, 403 without the permission, on every administration endpoint |
| `POST /users/{userId}/role-assignments` | `role:assign` (périmètre) | `rbac` › CC-1: roles and users cannot be combined across tenants<br>`access-scope` › cannot assign outside their scope: another site, the company above, the whole tenant | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `DELETE /users/{userId}/role-assignments/{assignmentId}` | `role:assign` (périmètre) | `rbac` › CC-1: roles and users cannot be combined across tenants<br>`access-scope` › cannot assign to themselves, and cannot withdraw an assignment made outside their scope | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `GET /roles` | `role:read` (tout le tenant) | `rbac` › CC-1: lists and totals of tenant B contain nothing of tenant A | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `GET /roles/{id}` | `role:read` (tout le tenant) | `rbac` › CC-1: a role of tenant A does not exist for an administrator of tenant B | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `POST /roles` | `role:manage` (tout le tenant) | `rbac` › refuses two roles with the same name in a tenant, but allows the same name in another tenant | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `PATCH /roles/{id}` | `role:manage` (tout le tenant) | `rbac` › CC-1: a role of tenant A does not exist for an administrator of tenant B | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `DELETE /roles/{id}` | `role:manage` (tout le tenant) | `rbac` › CC-1: a role of tenant A does not exist for an administrator of tenant B | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `GET /audit-events` | `audit-log:read` (tout le tenant) | `rbac` › CC-1: lists and totals of tenant B contain nothing of tenant A<br>`rbac` › returns the most recent events first, with the actor, and never another tenant | `rbac` › CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403) |
| `GET /files/policy` | `file:upload` (tout le tenant) | sans objet : configuration du serveur, identique pour tous les tenants | `files` › CC-2: every file route needs its permission |
| `POST /files` | `file:upload` (tout le tenant) | `files` › stores a PDF: type recognised from the content, hash, server-chosen key<br>`files` › list: none of the files of A | `files` › CC-2: every file route needs its permission |
| `GET /files` | `file:read` (tout le tenant) | `files` › list: none of the files of A | `files` › CC-2: every file route needs its permission |
| `GET /files/{id}` | `file:read` (tout le tenant) | `files` › metadata and download link: same answer as an unknown file | `files` › CC-2: every file route needs its permission |
| `POST /files/{id}/download-link` | `file:read` (tout le tenant) | `files` › metadata and download link: same answer as an unknown file | `files` › CC-2: every file route needs its permission |
| `GET /files/content/{token}` | publique | `files` › refuses a forged or altered link with the answer given to an unknown one | `auth` › answers 401 without a token on every other registered route<br>`files` › goes through a short-lived signed link, issued after the permission check |
| `GET /companies` | `organization:read` (périmètre) | `organization` › CC-1: lists, filters and totals of another tenant contain nothing of A<br>`access-scope` › lists only S1 and its departments; no company; nothing of S2<br>`phase1-exit` › no list of tenant A mentions S2 or tenant B, whatever the filter asked | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /companies/{id}` | `organization:read` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a scope never gives access to what contains it<br>`phase1-exit` › a record of S2, of the company above, or of tenant B answers as if it did not exist | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /companies` | `organization:manage` (périmètre) | `organization` › a code is unique within a tenant, and free in another tenant<br>`access-scope` › cannot create outside the scope: a department in S2 (404), a site in C1 (404), a company (403) | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `PATCH /companies/{id}` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a scope never gives access to what contains it | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /companies/{id}/archive` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a scope never gives access to what contains it | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /companies/{id}/restore` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a scope never gives access to what contains it | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /sites` | `organization:read` (périmètre) | `organization` › CC-1: lists, filters and totals of another tenant contain nothing of A<br>`access-scope` › lists only S1 and its departments; no company; nothing of S2<br>`phase1-exit` › no list of tenant A mentions S2 or tenant B, whatever the filter asked | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /sites/{id}` | `organization:read` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore<br>`phase1-exit` › a record of S2, of the company above, or of tenant B answers as if it did not exist | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /sites` | `organization:manage` (périmètre) | `organization` › CC-1: a child cannot be attached to a parent of another tenant — refused by the API<br>`access-scope` › cannot create outside the scope: a department in S2 (404), a site in C1 (404), a company (403) | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `PATCH /sites/{id}` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /sites/{id}/archive` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore<br>`phase1-exit` › writes stay inside S1 | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /sites/{id}/restore` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /departments` | `organization:read` (périmètre) | `organization` › CC-1: lists, filters and totals of another tenant contain nothing of A<br>`access-scope` › lists only S1 and its departments; no company; nothing of S2<br>`phase1-exit` › no list of tenant A mentions S2 or tenant B, whatever the filter asked | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /departments/{id}` | `organization:read` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore<br>`phase1-exit` › a record of S2, of the company above, or of tenant B answers as if it did not exist | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /departments` | `organization:manage` (périmètre) | `organization` › CC-1: a child cannot be attached to a parent of another tenant — refused by the API<br>`access-scope` › cannot create outside the scope: a department in S2 (404), a site in C1 (404), a company (403) | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `PATCH /departments/{id}` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /departments/{id}/archive` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `POST /departments/{id}/restore` | `organization:manage` (périmètre) | `organization` › CC-1: for another tenant each record is indistinguishable from one that does not exist<br>`access-scope` › a department of S2 — same tenant — does not exist for them: read, update, archive, restore | `organization` › CC-2: 401 without a token, 403 without the permission, on all 18 endpoints |
| `GET /documents` | `document:read` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents<br>`phase1-exit` › no list of tenant A mentions S2 or tenant B, whatever the filter asked | `documents` › CC-2: every route needs its permission |
| `GET /documents/{id}` | `document:read` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents<br>`phase1-exit` › a record of S2, of the company above, or of tenant B answers as if it did not exist | `documents` › CC-2: every route needs its permission |
| `POST /documents` | `document:manage` (périmètre) | `documents` › refuses a site of another company, an unknown place and an invalid body<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents<br>`phase1-exit` › writes stay inside S1 | `documents` › CC-2: every route needs its permission |
| `GET /documents/{id}/versions` | `document:read` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents | `documents` › CC-2: every route needs its permission |
| `POST /documents/{id}/versions` | `document:manage` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents | `documents` › CC-2: every route needs its permission |
| `POST /documents/{id}/versions/{versionId}/download-link` | `document:read` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents | `documents` › CC-2: every route needs its permission |
| `POST /documents/{id}/archive` | `document:manage` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents<br>`phase1-exit` › writes stay inside S1 | `documents` › CC-2: every route needs its permission |
| `POST /documents/{id}/restore` | `document:manage` (périmètre) | `documents` › CC-1: a user of another tenant gets the answer of an unknown document<br>`documents` › a role limited to site S1 sees and manages S1 only, not the company-wide documents | `documents` › CC-2: every route needs its permission |
| `GET /incident-classification/values` | `incident-classification:read` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a reader of S1 sees the tenant values and S1, nothing of S2 | `incident-classification` › CC-2: every route needs its permission |
| `GET /incident-classification/values/{id}` | `incident-classification:read` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a reader of S1 sees the tenant values and S1, nothing of S2 | `incident-classification` › CC-2: every route needs its permission |
| `POST /incident-classification/values` | `incident-classification:manage` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a manager of S1 manages S1 only — not S2, not the tenant values<br>`incident-classification` › scope: a manager of company C1 manages the values of its sites, not of C2 | `incident-classification` › CC-2: every route needs its permission |
| `PATCH /incident-classification/values/{id}` | `incident-classification:manage` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a manager of S1 manages S1 only — not S2, not the tenant values | `incident-classification` › CC-2: every route needs its permission |
| `POST /incident-classification/values/{id}/deactivate` | `incident-classification:manage` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a manager of S1 manages S1 only — not S2, not the tenant values | `incident-classification` › CC-2: every route needs its permission |
| `POST /incident-classification/values/{id}/activate` | `incident-classification:manage` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a manager of S1 manages S1 only — not S2, not the tenant values | `incident-classification` › CC-2: every route needs its permission |
| `GET /incident-classification/resolved` | `incident-classification:read` (périmètre) | `incident-classification` › CC-1: a user of another tenant gets the answer of an unknown value<br>`incident-classification` › scope: a reader of S1 sees the tenant values and S1, nothing of S2 | `incident-classification` › CC-2: every route needs its permission |
| `GET /incidents` | `incident:read` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reader of S1 sees the submitted incidents of S1, nothing of S2<br>`incidents` › scope: a reader of company C1 sees S1 and S2, not S3<br>`incidents` › is visible to its author alone, not even to a tenant administrator | `incidents` › CC-2: every route needs its permission |
| `GET /incidents/{id}` | `incident:read` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reader of S1 sees the submitted incidents of S1, nothing of S2<br>`incidents` › scope: a reader of company C1 sees S1 and S2, not S3<br>`incidents` › is visible to its author alone, not even to a tenant administrator | `incidents` › CC-2: every route needs its permission |
| `GET /incidents/reporting-sites` | `incident:report` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reporter of S1 reports on S1 only | `incidents` › CC-2: every route needs its permission |
| `GET /incidents/reporting-sites/{siteId}/classification` | `incident:report` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reporter of S1 reports on S1 only | `incidents` › CC-2: every route needs its permission |
| `POST /incidents` | `incident:report` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reporter of S1 reports on S1 only | `incidents` › CC-2: every route needs its permission |
| `PATCH /incidents/{id}` | `incident:report` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › scope: a reporter of S1 reports on S1 only<br>`incidents` › is visible to its author alone, not even to a tenant administrator | `incidents` › CC-2: every route needs its permission |
| `POST /incidents/{id}/transitions` | `incident:read` (périmètre) | `incidents` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incidents` › is visible to its author alone, not even to a tenant administrator<br>`incident-review` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incident-review` › scope: a qualifier of S1 neither sees nor qualifies an incident of S2 | `incidents` › CC-2: every route needs its permission<br>`incident-review` › CC-2: the history needs incident:read, the qualification incident:qualify |
| `GET /incidents/{id}/history` | `incident:read` (périmètre) | `incident-review` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incident-review` › scope: a qualifier of S1 neither sees nor qualifies an incident of S2<br>`incidents` › scope: a reader of S1 sees the submitted incidents of S1, nothing of S2 | `incident-review` › CC-2: the history needs incident:read, the qualification incident:qualify |
| `GET /incidents/{id}/applicable-classification` | `incident:read` (périmètre) | `incident-review` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incident-review` › scope: a qualifier of S1 neither sees nor qualifies an incident of S2 | `incident-review` › CC-2: the history needs incident:read, the qualification incident:qualify |
| `PUT /incidents/{id}/qualification` | `incident:qualify` (périmètre) | `incident-review` › CC-1: a user of another tenant gets the answer of an unknown incident<br>`incident-review` › scope: a qualifier of S1 neither sees nor qualifies an incident of S2 | `incident-review` › CC-2: the history needs incident:read, the qualification incident:qualify |

<!-- review:end -->
<!-- prettier-ignore-end -->
