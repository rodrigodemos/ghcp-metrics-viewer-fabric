# Copilot Metrics Viewer on Microsoft Fabric

Planning baseline: 2026-12-07. Status: approved for local implementation;
Fabric deployment remains gated.

This document preserves the approved planning baseline. At the planning handoff,
only this file existed. The user subsequently authorized implementation.
See README.md and MIGRATION.md for delivered local artifacts and actual parity
gaps. Approval does not authorize deployment to Fabric; no deployment, live
ingestion, commit or push has been performed.

## 1. Scope and resolved decisions

The source was inspected read-only at
`C:\local\repos\github\github-copilot-resources\copilot-metrics-viewer`,
commit `09d58422fca35bdbe8da8d5b91c477d688675149`, package version `3.12.2`.
All source references below refer to that snapshot, not an assumed upstream
release. The target is this isolated workspace for
`rodrigodemos/ghcp-metrics-viewer-fabric`, not its primary checkout.

The user answered the following questions before this file was written:

| Decision | Resolved answer and consequence |
| --- | --- |
| Missing user/day/repository allocation signal | Keep the specified sources. Preserve all costs in `UNASSIGNED` when weights are unavailable. Do not invent coverage, import another activity source, or substitute PR counts. |
| GitHub permissions versus complete viewer parity | Keep exactly **Enterprise Copilot metrics: read** and **Enterprise billing: read**. Inaccessible organization reports, seats, and current rosters are explicit parity gaps, not reasons to add credentials or permissions. |
| Writable business entities | Use an explicit Fabric SQL Database for mappings, manually entered values, pricing, and edit audit. Keep analytics in Lakehouse Delta. |
| Billing detail completeness | Approve bounded filtered billing fan-out with conservative residuals and explicit unavailable dimensions. A partial roster is never claimed to be a complete billing ledger. |
| App audience and peripheral integrations | Internal Entra-authenticated analysts and administrators. Analysts read approved metadata; administrators edit/import controls. Defer My Usage; drop anonymous/PAT login, AI Q&A, Entra reporting hierarchy/SAML joins, and live PR search. Keep report-based PR and agent dashboards. |
| Accounting | Use credit-unit Copilot `grossQuantity` as consumed credits; default configured valuation is USD 0.01/credit. Retain API prices, net quantities/amounts, and token counts separately. Monthly UTC value periods; negative value is valid. `measured`, `estimated`, and `booked` are distinct accounting states/versions. Invoice reconciliation is optional and disabled by default. |

### Important capability limit

The current documented user report has user/day metrics but no repository.
The repository report has repository/day PR metrics but no user. Neither report
provides a user-by-repository activity cross-tab. Joining their marginal totals
does not create that cross-tab. See [G2] and [G3].

Consequently, the initial app can deliver billing visibility, mapping/value
editing, and an honest attribution page, but **cannot deliver defensible nonzero
project attribution from the approved sources today**. Even a mapped repository
does not make a user's credits attributable to it. With positive, complete
billing and no valid activity weights, project coverage is 0% and all cost remains
Unassigned. A future source or schema change requires explicit approval before it
can unlock proportional allocations.

No material design question remains unanswered. Tenant availability, actual
resource coordinates, endpoint access, and source reconciliation remain
implementation acceptance checks, not presumed successes.

## 2. Current solution inventory

### 2.1 Stack and execution boundaries

| Area | Actual source |
| --- | --- |
| Framework | Nuxt 4 (`^4.7.1`), Vue, TypeScript `~5.9`, SSR enabled, Nitro/H3 server handlers, Vite 8. `package.json:1-62`; `nuxt.config.ts:6-44`. |
| UI | Vuetify 3, Material Design Icons, Roboto/webfontloader, Chart.js 4 with vue-chartjs 5, Sass, date-holidays. `package.json:19-61`; `app/plugins/vuetify.ts`; `app/plugins/webfontloader.ts`. |
| Authentication | nuxt-auth-utils `0.5.7`, sealed server session, GitHub App JWT/installation tokens or PAT; optional OAuth providers GitHub, Google, Microsoft, Auth0, Keycloak. Separate MSAL/Graph path supports reports-to filters. `nuxt.config.ts:95-184`; `package-lock.json:12963-12965`. |
| Persistence | PostgreSQL through `pg`; JSONB metric/report payloads, normalized billing rows, versioned roster/usage publication tables. `server/storage/db.ts:1-265`; `server/storage/roster-foundation-schema.ts:1-70`. |
| Synchronization | Standalone Node/tsx-compatible sync entry, bulk reports, daily/backfill/gap helpers, separate billing CSV export ingestion, admin-triggered actions. `server/sync-entry.ts:1-161`; `server/services/sync-service.ts:92-405`. |
| Existing quality tooling | Vitest, Nuxt/Vue test utilities, pg-mem/PostgreSQL integration tests, Playwright, ESLint and typecheck scripts. These were inspected, not executed. `package.json:6-17,43-62`; `tests`; `integration-tests`; `e2e-tests`. |
| Packaging | Web and sync Dockerfiles, Compose, Kubernetes and Azure deployment assets. These deployment models are replaced, not transplanted into Fabric. |

Browser components call same-origin `/api/*` handlers; GitHub credentials and
external data requests are server-side. `MainComponent.vue:219-288,480-561`,
`TeamsComponent.vue:1197-1461`, and `BillingCreditsViewer.vue:761-838` establish
this boundary. `Options.ts` contains GitHub URL builders, but those builders are
used by server handlers, not for direct browser GitHub access
(`app/model/Options.ts:7-23,344-453`).

The GitHub authorization redirect is a browser navigation, not a browser-held
GitHub API credential. The optional MSAL path does acquire a delegated Microsoft
token in the browser and forwards it to server Graph handlers; that integration
is outside the new scope.

### 2.2 Direct API and Historical modes

**Direct API mode:** without `DATABASE_URL`, the server obtains GitHub headers,
requests the latest aggregate 28-day report and signed download URLs, transforms
daily records into the viewer's older `CopilotMetrics` shape, and filters the
requested range. User views fetch per-user reports; teams resolve current
members and filter user/day rows. Seats are fetched with pagination. This is not
an arbitrary-range archive. Legacy `/copilot/metrics` is only selected by
`USE_LEGACY_API=true`; its cache is token-fingerprint-bound with a five-minute
TTL. Mock mode bypasses real GitHub and database access.

Evidence: `server/utils/metrics-util-v2.ts:43-147,245-279`;
`shared/utils/metrics-util.ts:55-145`;
`server/api/user-metrics.ts:300-358`; `server/api/seats.ts:203-365`.

**Historical mode:** `DATABASE_URL` enables database-backed reads and the public
mode flag. Aggregate and user/day history are persisted; on empty-range reads
some handlers fetch and store live reports. This does not imply that every
partially populated range is automatically complete. Team analytics combine
stored user/day data with today's membership, not historic membership.
`user-metrics-storage.ts` derives period/monthly results from `user_day_metrics`;
there is no separate current `user_metrics` table.

The standalone sync defaults to 28 days, skips existing aggregate days, publishes
user-report coverage only after all parts complete, and has helpers for daily
loads and gap/backfill ranges. Seats have a separate snapshot helper. The
standalone entry calls bulk usage sync plus optional billing CSV ingestion; it
does not itself call every helper. Billing CSV ingestion requires its own billing
credential, requests/polls an asynchronous report, downloads signed CSV files,
and transactionally replaces successful date chunks. DB-first billing reads
require completed export coverage; otherwise eligible reads use the live JSON
endpoint. Some source comments describe historical API restrictions that no
longer match current docs.

Evidence: `nuxt.config.ts:173-180`;
`server/utils/metrics-util-v2.ts:155-243`;
`server/storage/user-metrics-storage.ts:1-18`;
`server/sync-entry.ts:35-153`;
`server/services/sync-service.ts:92-174,260-405,453-507`;
`server/services/roster-foundation-sync.ts:144-175`;
`server/services/billing-csv-ingester.ts:270-350`;
`server/api/billing-credits.get.ts:126-175`.

### 2.3 Every GitHub network operation and its current version

Versions below describe the source, not the target. REST version headers do not
version GitHub GraphQL or OAuth endpoints. The default header is `2022-11-28`
unless a call overrides it.

| Method and endpoint | Current version/boundary | Call sites |
| --- | --- | --- |
| GET `/orgs/{org}/copilot/metrics/reports/organization-1-day?day=...` | `2026-03-10`, server | `server/services/github-copilot-usage-api.ts:627-686` |
| GET `/orgs/{org}/copilot/metrics/reports/organization-28-day/latest` | `2026-03-10`, server | Same builder and `fetchLatestReport`, lines 627-805 |
| GET `/enterprises/{enterprise}/copilot/metrics/reports/enterprise-1-day?day=...` | `2026-03-10`, server | Same builder, lines 627-686 |
| GET `/enterprises/{enterprise}/copilot/metrics/reports/enterprise-28-day/latest` | `2026-03-10`, server | Same builder, lines 627-805 |
| GET `/orgs/{org}/copilot/metrics/reports/users-1-day?day=...` | `2026-03-10`, server/worker | Same file, lines 863-920; `roster-foundation-sync.ts:144-175` |
| GET `/orgs/{org}/copilot/metrics/reports/users-28-day/latest` | `2026-03-10`, server/worker | Same user-report builder |
| GET `/enterprises/{enterprise}/copilot/metrics/reports/users-1-day?day=...` | `2026-03-10`, server/worker | Same user-report builder |
| GET `/enterprises/{enterprise}/copilot/metrics/reports/users-28-day/latest` | `2026-03-10`, server/worker | Same user-report builder |
| GET each signed report download URL, including all parts | No GitHub REST version or bearer header; server/worker | Same file, lines 724-734,928-990; `roster-foundation-sync.ts:109-142` |
| GET `/orgs/{org}/copilot/metrics[?since=...&until=...]` | Inherited `2022-11-28`; opt-in legacy server path | `app/model/Options.ts:344-374`; `shared/utils/metrics-util.ts:71-145` |
| GET `/enterprises/{enterprise}/copilot/metrics[?... ]` | Inherited `2022-11-28`; opt-in legacy server path | Same legacy builder/handler |
| GET `/orgs/{org}/copilot/billing/seats` | Inherited `2022-11-28`; paged server/worker | `Options.ts:379-399`; `server/api/seats.ts:203-365`; `sync-service.ts:472-499` |
| GET `/enterprises/{enterprise}/copilot/billing/seats` | Inherited `2022-11-28`; paged server/worker | Same seats call sites |
| GET `/orgs/{org}/teams` | Inherited `2022-11-28`; server | `Options.ts:406-427`; `server/api/teams.ts:80-116` |
| GET `/enterprises/{enterprise}/teams` | Overridden `2026-03-10`; server | Same team handler |
| GET `/orgs/{org}/teams/{team}/members` | Inherited `2022-11-28`; paged server/worker | `Options.ts:435-457`; `seats.ts:117-150`; `roster-foundation-sync.ts:16-51` |
| GET `/enterprises/{enterprise}/teams/{team}/memberships` | Overridden `2026-03-10`; paged server/worker | Same membership helpers |
| GET `/orgs/{org}/teams/{team}/memberships/{login}` | Inherited headers (`2022-11-28` normally); server authorization check | `server/utils/team-membership.ts:93-110` |
| GET `/enterprises/{enterprise}/settings/billing/ai_credit/usage` | `2026-03-10`; dedicated billing PAT in current source | `server/utils/billing-url.ts:24-34`; `billing-credits.get.ts:236-279`; `billing-credits-by-user.get.ts:202-245`; `my-usage.get.ts:417-441` |
| GET `/organizations/{org}/settings/billing/ai_credit/usage` | `2026-03-10`; standalone-org billing alternative | `billing-url.ts:35-40` and same billing consumers |
| POST `/enterprises/{enterprise}/settings/billing/reports` with `report_type=ai_credit` | `2026-03-10`; sync/admin worker | `server/services/billing-csv-ingester.ts:49-50,287-309` |
| GET `/enterprises/{enterprise}/settings/billing/reports/{jobId}` | `2026-03-10`; polling worker | Same file, lines 312-341 |
| GET signed billing CSV download URLs | No GitHub REST version or bearer header | Same file, lines 343-350 |
| GET `/app/installations?per_page=100&page=...` | `2022-11-28`, App JWT, server/worker | `server/modules/github-app-auth.ts:85-130` |
| POST `/app/installations/{id}/access_tokens` | `2022-11-28`, App JWT, server/worker | Same file, lines 140-159; `server/utils/sync-auth.ts:54-87` |
| GET `/user/installations?per_page=100` | `2022-11-28`, OAuth user token, server login callback | `server/routes/auth/github.get.ts:51-69` |
| POST `/graphql`: `enterprise(slug).organizations` with cursor pagination | GraphQL, inherits REST header but not REST-versioned | `server/api/enterprise-orgs.ts:82-139` |
| POST `/graphql`: organization SAML external identities | GraphQL, no explicit REST version | `server/services/github-saml-service.ts:19-39,79-109` |
| POST `/graphql`: PR search/counts, AI-touched PR searches, pagination and rate-limit data | GraphQL, no explicit REST version | `server/services/team-pr-search.ts:383-475` |
| GET `https://github.com/login/oauth/authorize` | OAuth, browser redirect; no REST API version | `server/routes/auth/github.get.ts:6-14`; pinned helper [S-OAuth] |
| POST `https://github.com/login/oauth/access_token` | OAuth, server code exchange; no REST API version | Pinned helper [S-OAuth] |
| GET `https://api.github.com/user` | Server OAuth helper, no explicit version header | Pinned helper [S-OAuth] |
| GET `https://api.github.com/user/emails` | Conditional server helper if `emailRequired` is configured and public email absent; no explicit version header | Pinned helper [S-OAuth]; not enabled by this route's explicit defaults |

The `/api/installations` comment mentions `/user/orgs`, but its implementation
returns organizations cached by the login callback; it does not make that call
(`server/api/installations.get.ts:19-69`). Browser `/api/_auth/*` session
reads/logout are local nuxt-auth-utils operations, not GitHub API calls. There
is no refresh-token exchange implemented in the repository's own auth code.

Other external integrations, not GitHub calls: Microsoft Graph v1.0 user,
direct/transitive report and user-search endpoints
(`server/services/microsoft-graph-service.ts:25-112`); an OpenAI-compatible chat
completion service configured server-side (`server/api/ai/chat.post.ts:64-101`).
These will not be carried into the initial Fabric app.

### 2.4 Authentication today

Application sign-in and GitHub data authentication are separate. Server data
credential precedence is mock, GitHub App, PAT, then the signed-in user's OAuth
token (`server/modules/authentication.ts:6-65`). App credentials sign a
short-lived RS256 JWT, find an installation matching scope/account, and obtain an
installation token. The web helper caches tokens by installation, refreshes five
minutes before expiration and caches installation discovery for five minutes
(`server/modules/github-app-auth.ts:14-26,65-70,85-177,188-237`).

GitHub OAuth authorizes the profile before creating a session; tokens are stored
in the secure portion of the session, while the public user profile is rendered
in the UI. The route defaults to `read:user`, not the `read:org` mentioned in its
comment. Session configuration is six hours; the helper does not implement a
refresh loop. A pinned org/enterprise bypasses the picker. Public installation
selection uses the user's accessible installations; the private-key installation
enumerator is forbidden in public-app mode.

Authentication-enabled API routes require a validated session, and admin actions
also require the server admin check. Historical reads can proceed without a
GitHub credential when stored data suffices; that does not waive configured
application sign-in. Usage-admin and row-restriction helpers limit other users'
details, with distinct aggregate visibility. Optional providers and anonymous
deployment are current features, not target requirements.

Evidence: `server/routes/auth/github.get.ts:6-82`;
`server/api/installations.get.ts:19-69`;
`server/middleware/github.ts:27-67`; `server/utils/usage-admin.ts:1-18,161`;
`server/utils/restrict-user-rows.ts:1-45`; `nuxt.config.ts:110-150`.

### 2.5 Every dashboard tab and its data

Tab registration and conditional visibility:
`app/components/MainComponent.vue:219-288,574-647,667-677`.
The first tab is named for organization, enterprise or team scope. Teams is
inserted on organization/enterprise pages; My Usage needs sign-in; Billing is
server-capability/admin gated; configured hidden tabs are removed.

| Tab/surface | Current data and calculations | Target treatment |
| --- | --- | --- |
| Organization / Enterprise / Team overview | Aggregate report plus transformed completion metrics: active users, adoption, top model/feature, interactions, completions, accepted/suggested LOC, inline acceptance, daily/rolling trends. `MetricsViewer.vue:1-180,468-711`. | Keep enterprise overview; derive team slices only from supported historical joins. Org overview remains a permission-gated gap. |
| Teams | Current team roster + user/day usage; deep dives/comparisons, scorecards, leaderboards, adoption heatmap and AI LOC trends. Optional org discovery, Entra reports-to and explicit-action weekly PR searches. `TeamsComponent.vue:1-40,1197-1461`; `TeamPrWeekly.vue:102`. | Change to activity-day user-teams reports; omit undersized/unreported teams rather than infer membership. Drop Graph/SAML and live PR searches. |
| Languages | `totals_by_language_feature`, language/model breakdowns and legacy completion breakdowns: activity, LOC, distribution, acceptance, trends, display aliases. `BreakdownComponent.vue:1-155`. | Keep available fields; do not fabricate missing language/model cross-tabs. |
| Editors | `totals_by_ide` and completion breakdowns, user-derived activity, separate CLI session/request/token summaries. `BreakdownComponent.vue:14-18,65-89,136-149`. | Keep; label CLI/client data and inline-only acceptance separately. |
| Copilot Chat | Transformed chat interactions, apply/insert/copy code-action counts, action rate and daily active-chat trends. `CopilotChatViewer.vue:6-12,34-89,204-239`. | Keep supported metadata counters. Do not imply response content is stored or that action rate measures delivered business value. |
| Agent Activity | Report LOC added/deleted and feature/model/language splits; `agent_edit` direct-file changes versus user-applied suggestions. `AgentActivityViewer.vue:6-69,79-155,296-433`. | Keep, with existing caveat: not AI share of all shipped code. |
| Pull Requests | Report `pull_requests` created/reviewed/merged counts, Copilot contributions, review suggestions. `PullRequestViewer.vue:185-234`. | Keep report-backed metrics, not general repository search parity. |
| Models | `totals_by_model_feature`, feature/model summaries, active-user/adoption trends plus legacy model/editor structures; `/api/github-stats` derives results from the same metrics service. `AgentModeViewer.vue:148-214,474`; `server/api/github-stats.ts:54-62,200-286`. | Keep supported dimensions; no model multipliers invented as billing prices. |
| Seat Analysis | Paginated seat assignments, deduplicated assignees, assigning team, last activity/editor, never-active/inactivity counts and stored seat history. `SeatsAnalysisViewer.vue:122-142,283-337`; `server/services/sync-service.ts:453-507`. | Explicit initial parity gap under the two-permission rule; never label active users as licensed seats. |
| User Metrics | Per-user/day activity aggregated by window; interactions, generations/acceptances, active days, LOC, features/models/IDE, credits, trends, CSV and admin drill-downs. `UserMetricsViewer.vue:604-643,800-835,1017-1026`; `server/storage/user-metrics-storage.ts:1-18,63-130`. | Keep for authorized internal analysts/admins, including absent-versus-zero handling. |
| My Usage | Session-selected user usage and CLI token trends, AI credits, feature/model/IDE/version data and separate billing spend. `MyUsageViewer.vue:172-192,280-323,413,571-644`; `server/api/my-usage.get.ts:417-441`. | Defer; Entra identity is not automatically a GitHub login. No email-name heuristic. |
| Billing | Aggregate/per-model gross/net credits and cost, quota when available, paginated per-user spend, DB-wide top spenders, CLI token leaderboard from usage reports. `BillingCreditsViewer.vue:180-380,761-838`. | Change to curated billing, show detailed-ledger coverage and residuals. Global top-user claims require complete user coverage; unavailable quota stays unavailable. |
| API Response | Metrics/seat JSON, data-quality action, clipboard and summary/full CSV exports. `ApiResponse.vue:1-39`. | Change to authorized curated metadata diagnostics/export; never show signed links, credentials, raw unfiltered payloads or inaccessible seats. |
| Admin panel, not a tab | Sync/status, coverage, backfill/billing CSV actions. `AdminPanel.vue:563-685`. | Replace with read-only Fabric load/coverage status plus authorized control editing/import. Do not expose a generic SQL/GitHub proxy or add a new pipeline-trigger privilege. |
| AI Q&A panel, not a tab | Browser questions sent to server LLM/tool loop over metrics. `AiChatPanel.vue:229`; `server/api/ai/chat.post.ts:64-101`. | Drop from initial scope. |
| New Attribution page | Not present upstream. | Add cost by project, credit coverage, Unassigned, value and net value, plus mapping/value editors and CSV import. Show the strict-source limitation prominently. |

Shared date ranges, weekend/holiday presentation, theme, accessible loading/error
states, sorting/pagination, CSV export and configurable tab visibility are kept
where applicable. Date filters never mutate stored financial facts. Rolling
active-user metrics are not summed across days; ratios use their underlying
counts. Daily medians cannot be averaged into a correct period median.

## 3. Target architecture and documented data path

```mermaid
flowchart LR
  GH["GitHub metadata APIs, REST 2026-03-10"]
  KV["Key Vault"]
  RUN["Scheduled Fabric pipeline + parameterized notebook"]
  B["Lakehouse bronze files + manifests"]
  S["Lakehouse silver Delta facts"]
  SQL["Fabric SQL Database: mappings, values, pricing, audit"]
  APP["Rayfin Universal App: Entra + React/TypeScript"]
  FN["Rayfin server Functions: validated control edits/imports"]
  GH --> RUN
  KV --> RUN
  RUN --> B --> S
  SQL -->|"Spark SQL read, versioned snapshot"| RUN
  S -->|"read-only fabric-sqlanalytics, server-routed"| APP
  SQL -->|"read-only delegated connector surface"| APP
  APP --> FN
  FN -->|"app-identity SQL, guarded transactions"| SQL
```

### 3.1 Chosen read/write option

Use Rayfin **`fabric-sqlanalytics`** to query curated Lakehouse SQL analytics
tables. It is explicitly read-only; it is not a way to write Delta tables.
Use **`fabric-sqldatabase`** entities for typed discovery/read access to the
separately provisioned business-control database. That connector supports CRUD,
but this app restricts its browser-accessible surface to read; validated edits
and CSV commits go through Functions to enforce interval, audit and batch rules.

This choice follows [R2], [R3], and [R4], not an assumption that Rayfin-owned
entities automatically read arbitrary OneLake tables. A Warehouse control store
is supported but not selected: SQL Database supplies enforced keys, transactional
constraints and normal read-after-write semantics for these small mutable
entities. No second warehouse copy of the analytics is required.

**Concrete path back into ingestion:** the scheduled notebook reads the explicit
SQL Database control tables using Fabric's preinstalled Spark SQL connector
(`spark.read...mssql`, documented in [F5]), under an authorized Entra execution
identity. It snapshots a committed control revision into Lakehouse before
building cost/value facts. Do not depend on direct SQL access to Rayfin's private
managed entity database or an undocumented notebook-to-Rayfin token exchange.

### 3.2 Connector keys and security

Discover actual SQL metadata before writing connector entity definitions.
`metadata.json` is authoritative and is never manually edited.

Lakehouse metadata commonly lacks PK/FK constraints. Such tables must remain
keyless (`primaryKey: []`), relationship-free and read-only; do not infer keys
from `id` column names or sample uniqueness. Plan logical Delta grain keys for
deduplication without misrepresenting them as discovered SQL constraints.
Use paged projection/filter queries on those tables, not `findByKey`.

The SQL Database controls have actual UUID primary keys and explicit unique
business constraints. Connector entity key declarations must match discovered
metadata, including any composite-key ordering. Give every entity explicit
read permissions; no anonymous or default full-CRUD grant.

Use **delegated** connectors so runtime SQL access and supported claim policies
refer to the caller, with explicit source grants to the approved analyst/admin
audience. Application-auth connectors are not a substitute for per-user
authorization [R5]. The broad internal analyst audience is intentional; this is
not employee self-service and does not imply team-private isolation.

Functions require sign-in and validate the trusted `ctx.user.id` against an
operator-managed administrator allowlist before any privileged SQL operation.
Never accept a subject, role, owner or admin flag from request parameters.
The Function SQL connection uses `ctx.Tokens.Sql` as the app identity and must
implement authorization explicitly; external SQL does not inherit
`ctx.getDataClient()` entity policies. Restrict its database grants to the
required control operations. Analysts have no direct control-table write grants.
Audit actor IDs are protected personal metadata, not diagnostic log fields.

### 3.3 Universal App and version contract

After approval, use the Universal App layout:
`rayfin\rayfin.yml`, `packages\frontend`, `packages\data`,
`packages\shared`, and `packages\functions`. Choose React/TypeScript and the
template-compatible UI primitives; rebuild the Vue/Vuetify dashboard behavior,
not the Nuxt SSR server. Reuse Chart.js calculations only where their current
semantics remain correct; use React bindings rather than vue-chartjs.

Pin all `@microsoft/rayfin-*` packages and the Functions worker to one exact
compatible release, with 2.0.0 as the documentation baseline. Read actual
generated manifests before using APIs. Use TC39 Stage 3 decorators,
`ESNext.Decorators`, bounded text, explicit permissions and configured package
paths. Do not enable legacy TypeScript decorators.

Use `RayfinClient.create`, auth/connectors/functions service adapters and
configuration resolution. Register server handlers using
`@microsoft/fabric-user-data-functions` and `udf.func`; do not hand-edit generated
types. Secrets use `ctx.Secrets`; external tokens use declared `ctx.Tokens`
audiences. Use the documented SQL SDK connection [R8], not experimental
`ctx.sql` against the app's managed DB. Explicitly configure auth, static hosting
as `protected`, Functions application authentication, and Data's enabled state.
The external connector design need not create duplicate managed data entities.

**Documentation inconsistencies:** Learn's Universal App pages describe
`packages/*`; Rayfin agent-rule examples also show the valid flat `rayfin/data`
alternative. Follow generated `services.*.path`, never create both layouts.
Learn authentication text mentions local password/local-backend patterns and
older client construction options; Rayfin 2.0 agent rules say Fabric is the
managed backend. Use Entra/Fabric SSO and the selected SDK's current factory
contract. Learn's sample foreign key is `@text`; current agent rules require
`@uuid` for managed UUID relationships. Connector relationships instead follow
discovered external metadata. [F1-F4], [R1-R8].

## 4. Current-to-target table mapping

There are **14 current application tables**. `SERIAL` IDs, PostgreSQL JSONB and
cache state do not dictate the new analytical grain. No production PostgreSQL
dump is available or assumed; this is a logical mapping and an API backfill plan,
not a claim that existing history has been migrated.

For the first seven tables see `server/storage/db.ts:61-265`; for the next seven
see `server/storage/roster-foundation-schema.ts:6-67`.

| Current table and schema/grain | Target table(s) and migration treatment |
| --- | --- |
| `metrics`: serial ID; scope, identifier, team_slug, metrics_date; data/report_data JSONB; created/updated. Unique scope+identifier+team+date. | `silver.usage_scope_day` plus `silver.usage_breakdown_day`; bronze original metadata report. Enterprise rows authoritative for enterprise totals. Team output derived from daily membership, not copied current-roster caches. |
| `sync_status`: serial ID; same scope/day uniqueness; status, error, attempts, last attempt/completed/created timestamps. | `ops.load_run`, `ops.load_partition`, `ops.dataset_publication`; retain meaningful operational history only if a later migration is approved. New completeness is per source/scope/day/part, not a row-exists check. |
| `seats`: serial ID; scope+identifier+snapshot_date unique; seats JSONB; created/updated. | Reserved `silver.seat_snapshot_day`, one seat/user/assignment scope per snapshot day, with distinct-user summary. Initial source is disabled under permission constraints; no fake backfill of historic seat state. |
| `user_day_metrics`: serial ID; scope, identifier, user_login, optional bigint user_id, metrics_date, data JSONB, timestamps; unique scope+identifier+login+day. | `silver.usage_user_day` plus user-level `silver.usage_breakdown_day`. Prefer stable user ID; retain observed login and normalization/rename provenance. No additional period aggregate table is needed as a source of truth. |
| `team_pr_metrics`: serial ID; scope+identifier+team+since+until unique; data JSONB and timestamps. | No like-for-like search cache. `silver.usage_repo_day` and report-backed PR fields in scope/user facts support available PR dashboards; live-search weekly AI-touched semantics are dropped. |
| `billing_credit_usage`: PK enterprise+date+sku+username+organization+repository+model; product, cost_center_name, unit_type; price/quantity/gross/net/discount/AI-credit/quota numerics; input/output/cache-read/cache-write tokens; ingested timestamp. | `silver.billing_credit_day` for a single canonical ledger; separate `silver.billing_query_snapshot` for non-additive aggregate/filter evidence. Keep `cost_center_id` and name separately. Source has no guaranteed repo field in target API; use null, never a fabricated repository. Preserve token categories including image tokens newly documented by the target API. |
| `billing_csv_sync_status`: serial ID, enterprise, dates, upstream job ID, status, row/download counts, error, actor, timestamps; fetched/skipped JSON chunks, dismissed_at; unique partial in-flight enterprise index. | `ops.load_run`/`ops.load_partition`. Retire CSV job/poll machinery because target source is the approved JSON usage endpoint. Keep attempt/coverage semantics; no copied signed download URLs. |
| `team_membership_snapshots`: UUID version; scope/id, team_kind=github, source, team_key/github_org, staging/complete/failed and times. | `ops.load_partition` publication metadata and `silver.team_membership_day`; replace current-state snapshots with documented daily user-teams reports. |
| `team_membership_rows`: PK version+normalized_login; optional user_id; FK snapshot. | `silver.team_membership_day`: scope+scope_id+date+team_id+user_id, plus observed slug/login and source revision. |
| `team_membership_publications`: PK scope+id+team_kind+team_key+github_org; version FK. | `ops.dataset_publication` identifies the complete source/day revision consumed by a published analytics batch. |
| `user_usage_snapshots`: UUID version; scope/id, source, since/until, expected_parts, state, times. | `ops.load_run`/`ops.load_partition`, including expected/downloaded/validated parts, authoritative window, hashes and source revision. |
| `user_usage_rows`: PK version+date+normalized_login; user_id; nonnegative numeric prompt/output tokens; snapshot FK. | `silver.usage_user_day` token/coverage projection plus source lineage. CLI tokens remain distinct from all-surface billing tokens; do not sum overlapping token surfaces. |
| `user_usage_parts`: PK version+part_index. | `ops.load_part`: per-part download/validation/checksum evidence; publish only when all expected parts complete. |
| `user_usage_publications`: PK scope+identifier+date; version FK. | `ops.dataset_publication`: atomic complete revision selector for each source/scope/day and derived batch. |

### New target contracts

All time-series Delta facts are partitioned by UTC `date`; batch/run metadata and
small control dimensions use their natural revision keys. Partitioning controls
by an unrelated day would not make their interval semantics safer.

| Entity/table | Contract and grain |
| --- | --- |
| SQL `repo_project_map` | UUID id; canonical repo (`owner/name`, stable repo ID when available), project_id, WBS, customer, valid_from, optional valid_to, revision and protected edit audit. One effective project per repo/day. `UNASSIGNED` is reserved, not a normal mapping destination. |
| SQL `value_fact` | Required business columns: project_id, period, baseline_hours, actual_hours, hours_avoided, rate, status. Additional id/revision/audit; one selected version per project/month/status scenario. |
| SQL `pricing_config` | Effective-dated USD/credit price, default `0.01`, version and provenance. Retain invoice reference/approved reconciliation version only when enabled. No hidden per-model multiplier substitution. |
| SQL `control_revision` and `control_audit` | Batch IDs, changed-entity revisions, timestamps and protected actors; immutable evidence and consistent notebook snapshot selection. |
| Delta `silver.ai_cost_fact` | Required columns **date, user, org, repo, project_id, model, credits, usd, source, status**. Add enterprise, billing-row key, cost_center_id, price/price-version, mapping revision, allocation rule version, source batch, reason and accounting version for lineage and unambiguous grain. |
| Delta `silver.value_fact` | Published SQL value projection at project/month/accounting version, with the required columns above and control snapshot lineage. |
| Delta control snapshots | `silver.repo_project_map_snapshot`, `silver.pricing_snapshot`, `silver.control_snapshot`: immutable/reproducible inputs for derived facts. |
| Delta `silver.usage_scope_day` | scope+scope_id+date; direct aggregate counts and nullable source fields. Never mix enterprise and organization rollups. |
| Delta `silver.usage_user_day` | scope+scope_id+date+user_id; user metrics and non-overlapping source projections. |
| Delta `silver.usage_breakdown_day` | scope+scope_id+date+[user_id]+breakdown_type+documented dimension tuple. Separate marginal feature, IDE, language/model and model/feature rows; never cross-join them. |
| Delta `silver.usage_repo_day` | scope+scope_id+date+repo_id; repository metadata and report-provided PR counters only. It is **not** a user/repo allocation-weight table. |
| Delta `silver.team_membership_day` | scope+scope_id+date+team_id+user_id; activity-day historical joins. Missing/suppressed teams are unknown, not empty. |
| Delta `silver.billing_credit_day` | enterprise+date+sku+model+price/unit+canonical disjoint dimension cell+ledger version; preserve quantities, monetary values and nullable token categories with filter provenance and residual flags. |
| Delta `silver.billing_query_snapshot` | source query grain, exact normalized filters, observed result and version; diagnostic/control totals, **not an additive fact**. |
| Delta `ops.*` | Run, partition, part, publication, error category and control-input revisions. No credentials, signed URLs or payload bodies in logs. |

## 5. Ingestion, API contracts and idempotence

### 5.1 Scheduled workloads

Use one scheduled Fabric pipeline to orchestrate a parameterized notebook, with
explicit source/scope, inclusive UTC start/end days, replay mode and reprocessing
revision. Keep the ingestion worker independent of interactive dashboard loads.
The notebook, not a 240-second Rayfin Function, owns report downloads, backfills
and billing fan-out.

Every target GitHub REST request uses `X-GitHub-Api-Version: 2026-03-10`,
appropriate Accept and short-lived installation bearer authentication. App JWT
and token issuance stay server-side; read-only resource permissions do not
prohibit the authentication POST needed to obtain an installation token.

| Approved source | Target endpoints/use |
| --- | --- |
| Enterprise aggregate usage | `/enterprises/{enterprise}/copilot/metrics/reports/enterprise-1-day?day=YYYY-MM-DD`; `/enterprise-28-day/latest` under the same reports prefix. |
| Enterprise per-user usage | Same reports prefix with `users-1-day?day=...` and `users-28-day/latest`. Required for user dashboards and candidate billing usernames, not repo allocation. |
| Enterprise team/repository metadata | Same reports prefix with `user-teams-1-day?day=...` and `repos-1-day?day=...`. Only ingest fields needed for current team/PR dashboards; no PR content queries. |
| Organization reports | Inventory includes aggregate/user 1-day and 28-day organization reports. They require separate Organization Copilot metrics permission in the current permissions matrix [G4]. Do not execute them or request new org installations under the approved scope; show this parity gap. |
| Billing | `/enterprises/{enterprise}/settings/billing/ai_credit/usage` with explicit year/month/day and validated user, model, organization and cost_center_id filters where needed. |
| Seats/current memberships | Disabled unless documentation and a permission-safe check establish access with the two approved enterprise permissions. Do not automatically add Members, Copilot Business, org Administration, enterprise team, repository or Graph permissions. Daily user-teams reports are the selected team source. |

Usage reports have expiring multipart download links. Fetch all parts promptly;
do not forward GitHub bearer headers to the signed storage hosts. Restrict
download URLs/redirects to HTTPS and approved storage hosts, stream the files,
and redact their query strings. If a link expires, obtain a fresh manifest for
that report; deduplicate by report identity and content, not by the signed URL.

Use a conservative initial availability cutoff of UTC today minus two days,
checking the manifest's actual processed window before publication. Availability
is not an SLA: unavailable recent days remain pending and are retried. Official
usage history is up to one year, with reports beginning 2025-10-10 [G1].
As of this plan, a one-year replay is bounded by the current rolling window,
not by an assumption that October 2025 is still retrievable. Source sync's
yesterday cutoff is not copied.

28-day/latest is bootstrap and recent-window reconciliation, not an additive
second fact and not an arbitrary historical-window endpoint. Use daily endpoints
for older eligible days. Retain archive data in Fabric according to the agreed
metadata retention policy rather than expecting GitHub to serve it indefinitely.

### 5.2 Bronze and publication

Bronze stores the approved metadata report bytes under source/scope/day/run/part,
plus nonsecret manifests containing report window, part count, checksum, request
filter contract, fetched time, schema version and load outcome. Raw billing
JSON is preserved as returned with its filters; it is not NDJSON by assumption.
Reject unexpected prohibited content fields without logging/publishing their
bodies. Bronze is restricted to ingestion operators, not the application audience.

Stream-decode strict UTF-8 NDJSON. Handle CRLF, a BOM at the start, blank lines,
missing final newline and chunk boundaries; apply record/line limits. Normalize
documented 28-day aggregate `day_totals` envelopes versus flat daily records
explicitly. Allow documented JSON wrappers only via format-aware adapters, not
an exception handler that treats corrupted NDJSON as successful empty data.
Missing optional fields stay null/unknown, not zero.

Stage every expected part, validate row identities/window/schema and reject
conflicting duplicate keys. Identical repeated records deduplicate. A malformed
line, missing part, truncated download or inconsistent window fails publication
for that source partition; keep the prior complete revision visible. An explicit
204/no-data response is recorded as such, separately from a network failure or
an unprocessed day. Empty validated datasets and unavailable datasets differ.

For daily facts, perform atomic Delta replacement of the complete validated
source/scope/day slice, or a full-grain MERGE with deletion of obsolete rows in
that slice. Never append repeated billing snapshots or skip a refresh merely
because a row already exists. Serialize overlapping runs for the same slice;
parallelize disjoint days within rate/capacity limits.

Use deterministic business keys, payload hashes, source revision selection and
an explicit published batch pointer. Delta commits are atomic per table, not a
multi-table transaction: dependent tables are staged under a common batch and
the app reads only a fully published compatible batch. SQL analytics visibility
can lag Delta commits, so expose processed/as-of dates and do not advance the
visible app batch until its required tables are queryable.

Replaying the same raw inputs and control snapshot must yield the same selected
facts and totals. Corrections can replace a partition without duplicating money.
Changing effective mappings/prices reprocesses only affected periods under a new
derived revision. Preserve prior published/booked versions for audit.

### 5.3 Billing grain, fan-out and conservation

Current GitHub billing documentation explicitly permits an **enterprise-installed
GitHub App installation token with read access to enterprise billing** and says
24 months are accessible [G5]. This supersedes source comments claiming that
App tokens are universally rejected or only 90 days are available. Do not copy
the separate classic billing PAT design. Actual enterprise authorization remains
a required permission-safe acceptance check after approval.

The JSON response is a filter-scoped aggregate: it carries `timePeriod`,
optional selected user/org/model/costCenter, and `usageItems` containing
product, sku, model, unitType, pricePerUnit, gross/discount/net quantities and
amounts plus tokenInput, tokenOutput, tokenImageInput, tokenImageOutput,
tokenCacheRead and tokenCacheWrite. These are not automatically item-level
user/org/cost-center dimensions. There is no repository query parameter in this
contract and no endpoint here that enumerates every billing user.

For each enterprise/day:

1. Fetch unfiltered billing totals as the authority, grouped at compatible
   product/SKU/model/unit/price grain.
2. Build candidate user names from current and retained historical enterprise
   user reports, plus any accessible approved seat history. No Graph lookup or
   extra roster permission is implied. Preserve explicit aliases only when
   operator supplied; do not guess EMU/login identity mappings.
3. Perform bounded, checkpointed `user=` queries. Add org/cost-center filters
   only when a configured/observed list and the API's filter semantics support
   disjoint cells. `cost_center_id=none` is distinct from unknown coverage.
   Avoid an unbounded Cartesian product of users, orgs, models and cost centers.
4. Choose exactly one non-overlapping child partition per authoritative
   aggregate. Do not add a user total to its org/cost-center/model children or
   combine marginal queries into a fictional joint row. Keep coarser rows when
   detail cannot be established. Query/provenance tables preserve other totals.
5. Retain any positive difference between parent credits and accepted disjoint
   details as an explicit unknown-user/dimension residual. If child queries
   fail, the authority is still available but detailed coverage is incomplete.
   Unknown is not zero. Missing IDs and unobservable dimensions remain explicit.
6. If details exceed their parent, flag inconsistent snapshots/overlap, retry a
   coherent revision, and retain the parent-only canonical ledger if unresolved.
   Never clamp away the difference or publish both parent and children.

For every published day and authority grain:
`sum(canonical detail credits + residual credits) = authoritative credits`.
Preserve corresponding gross/net amounts and token totals only where their
availability and disjointness support the same reconciliation. A missing token
field is not a measured zero. Billing still records costs when usage reports
have no user record, are delayed or have aged out.

Use `grossQuantity` only for documented Copilot credit-unit rows. Other unit
types are retained in source evidence and surfaced as unsupported billing
categories, not silently counted as credits. `ai_credits_used` from usage reports
is a consumption-analysis cross-check, not an invoicing replacement or another
amount to add to billing.

Honor primary/secondary rate limits, Retry-After/reset headers, token expiration,
bounded concurrency, resumable checkpoints and exponential backoff with jitter.
Authentication/permission errors stop the affected source with a clear error;
they never trigger PAT fallback or broader permissions. Prior complete data can
remain visible with a stale/error indicator, never a false success.

## 6. Project cost and value logic

### 6.1 Effective mappings and imports

Mapping intervals use UTC dates and half-open validity:
`valid_from <= date < valid_to`, with null `valid_to` meaning open-ended.
Reject inverted or overlapping intervals for the same canonical repository,
including overlaps within a CSV batch. Require project_id, WBS and customer
fields; trim/validate identifiers without treating display name changes as new
repositories. Reserve sentinel IDs for missing attribution.

The server validates proposed changes and commits a consistent control revision
and audit records in one SQL transaction with concurrency checks. Editing an
effective interval does not silently rewrite booked history. A new complete
control snapshot must be consumed by recomputation before the app shows updated
analytics; show both edit time and analytics-as-of time.

CSV import offers a preview with row-specific errors, fixed allowed columns,
date/decimal validation, duplicate detection and an explicit commit. A failed
batch makes no partial edits. Repeated commits use an idempotency key/content
hash. Bound payloads below the deployed Functions request limit and transaction
runtime; large imports use validated staged chunks and one final publication,
not partial live mappings. Defend CSV exports against spreadsheet-formula
injection. Mapping/value CSVs contain business metadata only, never prompts,
responses or code.

### 6.2 `ai_cost_fact` and allocation

At the required business projection:

`date, user, org, repo, project_id, model, credits, usd, source, status`

retain nullable unknown dimensions and stable source/ledger keys internally.
Use `project_id='UNASSIGNED'` whenever attribution cannot be established.
Use a reserved unknown-user marker only for genuine billing residuals; do not
pretend that an enterprise total belongs to a known individual.

When and only when a future approved report provides real user/day/repo
activity, the specified rule is:

`weight(user, day, repo) = activity(user, day, repo) / sum(activity(user, day, all repos))`

`allocated_credits = daily_user_billing_credits * weight`

Split each user's canonical model/cost-center billing slices using the same
documented daily repo weights; do not infer model-specific repo activity.
Resolve each repo share against its date-effective project mapping. Unmapped
repo shares still retain that repo but go to `UNASSIGNED`. No-activity,
zero-denominator, missing-user, missing-weight or missing-mapping cases retain
all applicable credits; never divide by zero, allocate equally, carry forward
yesterday's weights, or discard the record.

**Initial behavior under the resolved decision:** user/repo weights are absent,
so no proportional allocation executes against production data. Preserve
billing rows as `repo=null, project_id='UNASSIGNED'`, with an explicit
`missing_user_repo_activity` reason. Repo project mappings are editable but cannot
alone raise coverage. The pure allocation logic is still specified and tested
with synthetic inputs, without enabling a new ingestion source.

### 6.3 Precision, price and status

Use fixed-precision Decimal arithmetic end-to-end for credits, rates and money,
with an explicit canonical scale (initially 9 fractional digits for credits,
6 for USD/credit and 15 for internal USD, preserving their exact product) and
range/scale validation. Bound accepted magnitudes to the storage precision. Preserve
raw API values before normalization; reject unsupported precision rather than
silently round financial source values. Token counts are exact nonnegative
integers, not floating currency.

At a future proportional split, use deterministic largest-remainder assignment
at the credit quantum with stable repository-key tie-breaking. Allocated credits
must conserve their parent exactly. Compute
`usd = credits * effective_configured_price`; round only displayed/export
presentation values with an explicit rounding convention. Use exact decimal
serialization across SQL/Functions/JavaScript boundaries, not IEEE-number
accumulation for ledger totals.

`pricePerUnit`, API gross/net amounts and configured valuation are separate
fields/concepts. Default configured price is `0.01`; preserve its effective
date/revision. The attribution page labels configured gross valuation separately
from net billed/invoiced spend.

| Status | Meaning |
| --- | --- |
| `measured` | Observed billing credits valued using configured price. Measured credits do **not** imply measured repository attribution; initial measured rows remain Unassigned. |
| `estimated` | A proportional repo allocation using an explicitly supported activity signal; not enabled for real data in the initial strict-source release. |
| `booked` | Finance-approved period/version, with price/reconciliation and source lineage frozen. Not a third amount added to the measured and estimated views. |

Use accounting-version/selected-scenario filters to ensure measured parent and
estimated children, or current and booked versions, are never added together.
Preserve source lineage independently of status.

### 6.4 Optional invoice reconciliation

Off by default. Accept only a finance-approved, comparable Copilot AI-credit
USD invoice total and period; exclude subscription fees, taxes and other
products unless separately approved. Retain the original billing/configured
valuation. Record the invoice comparison and residual.

If finance elects reconciliation, create a separate booked price version with
an auditable factor applied to the configured credit price(s), so booked
`usd = credits * booked_price` still holds and raw credits do not change.
Use higher exact precision where necessary and an explicit display-rounding
residual; never force an exact arbitrary invoice cent total by changing observed
credits. Nonzero invoice with zero credits, incompatible scope/currency, or
unsupported source precision blocks automatic booking. This optional process
does not invent project allocation: invoice-adjusted costs can remain Unassigned.

### 6.5 Value and Attribution page

Manual entry/import uses calendar-month UTC `period` values.
Compute `hours_avoided = baseline_hours - actual_hours`;
`value_usd = hours_avoided * rate`;
`net_value_usd = value_usd - selected_ai_cost_usd`.
Require nonnegative baseline/actual hours and rate; negative hours avoided and
net value remain valid. Missing value is unknown, not zero or proof of no return.
Value status records the selected estimate/measurement/finance-approved version;
manual entry alone is not evidence that a saving was measured.

Attribution shows cost by project, model/user/org filters when genuinely known,
credit-based project coverage, Unassigned credits/USD, financial basis/status,
source coverage/as-of dates, entered value and net value for matching periods.
Coverage is:

`100 * credits(project_id != 'UNASSIGNED') / authoritative_selected_credits`.

Use all authoritative credits, including unknown-user residuals, in the
denominator. For zero credits show N/A; for unavailable authority show
incomplete/N/A, not 100%. Current positive complete billing with unavailable
weights produces 0%. Never redistribute Unassigned costs across mapped projects
to make their ROI appear complete. Display enterprise Unassigned cost next to
project net values and explain that project ROI is not a full-cost estimate
while attribution is unavailable.

## 7. Privacy, permissions and operations

Keep MIT copyright/license text and prominent attribution/link to the original
Copilot Metrics Viewer when implementation begins
(`LICENSE.txt:1-21`; `app/layouts/default.vue:8`). This plan does not copy `.env`,
private fixtures or deployment configuration.

Only documented metadata endpoints are permitted. No prompt, response, source
code, PR body, diff or review-comment content is collected. Do not broaden the
strict sources for allocation. Counts of prompts/tokens are metadata, not prompt
text. GitHub usernames, repo/project/WBS/customer mappings and protected editor
audit identities still require access controls, retention and deletion handling.
Do not expose bronze files to the browser or log source payloads.

Store the GitHub App private key in Key Vault for ingestion; Rayfin secrets are
available for server-only secrets if needed. No GitHub secret is required in
the frontend or for normal dashboard reads. Cache installation tokens only
server-side with expiration-aware refresh; redact Authorization, signed URLs,
database resource tokens and secret values from errors/output. Never commit
secrets, generated token-bearing environment files, or downloaded real reports.

Entra/Fabric SSO replaces GitHub user login. Protect static assets and app
execution; scope redirect origins. Sign-in failures must be visible. Grant
approved users only required SQL views/tables and app execution access; isolate
ingestion/operator access from analytics readers. Functions' downstream access
uses the app item owner's identity in current Fabric docs, so ownership changes
require rechecking resource grants. Do not mistake function invocation access
for downstream user delegation.

Operational status includes source/day coverage, retry/error category, stale
data, schema drift, published revision, billing residual and unknown-dimension
coverage. An absent optional feature is visibly unavailable, never a silent
success-shaped fallback. Apply a documented metadata retention policy at
deployment review, including historical usernames and protected edit audits;
deployment must not proceed without it.

## 8. Implementation phases after approval

1. Establish the reviewed package/version contract and Universal App scaffold
   **in the isolated target only**; retain license/attribution. Create synthetic
   fixtures and pure parser/allocation/accounting tests before service wiring.
2. Implement parameterized Fabric ingestion, bronze manifests, Delta schema,
   replay/publication controls and canonical billing reconciliation. Author
   notebook/pipeline artifacts locally without running them in Fabric.
3. Define SQL control entities/constraints and guarded Rayfin Functions for
   mapping/value/pricing editing and transactional CSV import. Implement the
   documented SQL-to-Spark snapshot read path.
4. Build the report-backed dashboards and Attribution page, with the approved
   scope reductions and explicit unavailable-data states. Do not add UI-only
   project-cost estimates to hide the missing source signal.
5. Run local synthetic unit tests, typecheck/lint and frontend build as supported
   by the generated project. Do not use `rayfin dev` as a local-only test runner.
   Complete source review and present exact commands, outputs and remaining
   tenant-dependent checks.
6. Deliver README deployment prerequisites/commands and short `MIGRATION.md`
   parity gaps, then stop for a separate deployment authorization.

### Focused acceptance tests

| Area | Cases and required result |
| --- | --- |
| NDJSON | Multipart input, BOM/CRLF, blank lines, Unicode across chunks, no trailing newline, flat daily versus aggregate envelope. Correct normalized records/window with no data loss. |
| Parse/publication failures | Malformed/truncated lines, invalid UTF-8, oversize records, conflicting duplicates, wrong day/scope, missing part, expired URL and reissued links. Explicit failure, no partial published partition or false empty success. |
| Replay/idempotence | Same run twice; daily versus overlapping 28-day inputs; corrected/deleted source row; concurrent overlapping runs. One selected complete daily revision and unchanged totals on identical replay. |
| Billing | User missing from roster, absent dimensions/token fields, API failures, overlapping filter queries, excess details, partial fan-out and unknown residual. Parent conservation, no parent+child double counting, unknown not zero. |
| Allocation | Synthetic 60/40 weights, missing mapping, exact effective-date boundaries, overlaps, missing user, zero/all-missing activity, rounding ties, multiple models, very small credits and repeatability. Exact credit conservation and retained Unassigned. |
| Strict-source behavior | User totals plus repo totals without user/repo weights. No cross-join allocation; all applicable credits Unassigned and positive complete coverage exactly 0%. |
| Price/status/invoice | Effective prices, exact decimal math, status/version selection, zero-credit invoice, mismatched period/currency and booked-price lineage. No mixed-version totals or altered source credits. |
| Value | Baseline minus actual, negative savings, missing values, monthly cost alignment and duplicate import/version. Correct formulas and no optimistic zero defaults. |
| Controls/access | Analyst write denied, untrusted admin/actor input ignored, invalid CSV batch rolls back, replayed import idempotent, interval concurrency conflict surfaced. No secret/token/payload leaks. |
| Dashboard semantics | Enterprise totals not summed from orgs/teams, distinct active users not day sums, source null distinct from zero, no averaged medians, billable tokens separate from CLI tokens, no global top-user claim on partial ledger. |

All checked-in fixtures are newly generated synthetic metadata. Do not copy
the source checkout's reports/fixtures as if they were guaranteed synthetic.
No source builds, scripts, tests or git mutations are needed for conversion.

## 9. Deployment prerequisites and explicit gates

The eventual README must cover a Fabric-enabled tenant/capacity and workspace
with supported Apps, Functions, Lakehouse, SQL analytics endpoint, Fabric SQL
Database, notebook/pipeline scheduling and compatible region/runtime; deployment
Contributor/Member/Admin permissions; required app execution/source grants;
Entra authentication; approved execution identities; Key Vault access; outbound
GitHub/download connectivity; actual resource endpoints/IDs; and approved
metadata retention.

Use placeholders until coordinates are supplied/discovered with permission.
Do not fabricate workspace IDs, endpoint hostnames or database names. Developer
schema discovery and deployed connector identity need separate source grants.
Validate discovered connector keys, then eventually prove the deployed query
path returns authorized rows before declaring parity [R2-R5].

Required documented sequence:

```powershell
npx rayfin login
npx rayfin up --dry-run
# STOP: review the preview and obtain explicit Fabric deployment authorization.
npx rayfin up
npx rayfin up status
```

Commands above are **future documentation, not commands executed in this task**.
After implementation approval, local commands may run and their outputs will be
shown. Login and dry-run should also be reviewed for the selected CLI contract;
they are not a blanket grant to mutate Fabric.

`npm run dev` in the Rayfin scaffold runs `rayfin dev`, which provisions/applies
the backend in Fabric. `up db apply`, connector apply, Functions deployment,
pipeline import/run/scheduling, notebook execution and any schema/resource
creation all cross the no-deployment gate. Do not run them before separate
authorization, including as a supposed validation shortcut. `rayfin dev` also
does not wire connectors, so it cannot prove the final connector path.

### Command-output evidence for this planning task

Only read-only source/git inventory commands and documentation reads were used.
The first inventory command ran:

```powershell
$source = 'C:\local\repos\github\github-copilot-resources\copilot-metrics-viewer'
git -C $source rev-parse HEAD
git -C $source status --short
Get-ChildItem -LiteralPath $source -Force | Select-Object Name,Mode
git status --short
Get-ChildItem -Force | Select-Object Name,Mode
```

Observed SHA output:
`09d58422fca35bdbe8da8d5b91c477d688675149`.
Source and target `status --short` produced no entries before this plan.
The source listing showed the Nuxt app/server/shared/tests, deployment assets,
license and manifests; the target listing contained only its worktree `.git`
file. Secret-bearing `.env` contents were not read.

A read-only official GitHub permissions-document query printed:

```text
Organization permissions for "Organization Copilot metrics"
GET /orgs/{org}/copilot/metrics/reports/organization-1-day | read | UAT, IAT
Organization permissions for "Members"
GET /orgs/{org}/teams | read | UAT, IAT
GET /orgs/{org}/teams/{team_slug}/members | read | UAT, IAT
Organization permissions for "GitHub Copilot Business"
GET /orgs/{org}/copilot/billing/seats | read | UAT, IAT | additional permissions
```

The repository's own source bodies and package lock were read, not executed.
No install/build/test/dev/login/deployment command was run in either checkout.
The app-managed branch was renamed before this file was created. Final read-only
checks used `GIT_OPTIONAL_LOCKS=0` and returned:

```text
TARGET STATUS
?? PLAN.md
SOURCE SHA
09d58422fca35bdbe8da8d5b91c477d688675149
SOURCE STATUS
(no entries)
```

`git diff --no-index --check -- NUL PLAN.md` reported no whitespace errors.
Its exit code 1 indicates that the new file differs from the empty input, not
a failed application test. No application validation was run for this
documentation-only change.

## 10. References

Read on 2026-12-07. Local evidence uses paths and line ranges at the source SHA
in section 1. Documentation is a design baseline, not evidence that this tenant
has the services deployed or the required permissions granted.

| ID | Documentation and reliance |
| --- | --- |
| F1 | [Create a Fabric app with the Rayfin CLI](https://learn.microsoft.com/fabric/apps/create-app-with-cli): Universal App layout, dry-run, dev backend provisioning and deployment flow. |
| F2 | [Define data models](https://learn.microsoft.com/fabric/apps/data-models): runtime/shared registration, managed UUID keys, decorators and configured paths. |
| F3 | [Authentication](https://learn.microsoft.com/fabric/apps/authentication): Entra/Fabric SSO, execution access, opaque sessions and deployed auth requirements. |
| F4 | [Functions](https://learn.microsoft.com/fabric/apps/functions): server boundary, app-owner downstream identity versus caller-scoped data, 240-second timeout and service limits. |
| F5 | [Spark connector for SQL databases](https://learn.microsoft.com/fabric/data-engineering/spark-sql-connector): supported Fabric SQL Database read path, Entra/access-token authentication and SQL/item grants. |
| R1 | [Rayfin coding-agent rules](https://rayfin.ai/docs/reference/agent-rules.md): matched 2.0 versions, decorators, explicit permissions, Functions secrets/tokens and deployment behavior. |
| R2 | [Connectors](https://rayfin.ai/docs/connectors.md): server-routed Lakehouse/SQL connectors; read-only analytics versus CRUD SQL; connectors need deployment, not dev alone. |
| R3 | [Fabric SQL sources](https://rayfin.ai/docs/connectors/sql-sources.md): read/query/pagination surface, keyless limitations, SQL Database versus Warehouse writes. |
| R4 | [Generating entity files](https://rayfin.ai/docs/connectors/entity-generation.md): metadata as source of truth; no inferred PK/FK, especially on Lakehouse. |
| R5 | [Connector authentication](https://rayfin.ai/docs/connectors/auth.md): delegated versus application access and independent discovery/runtime grants. |
| R6 | [Permissions](https://rayfin.ai/docs/data/permissions.md): explicit actions and supported policy behavior; missing decorator is unsafe full CRUD. |
| R7 | [Functions](https://rayfin.ai/docs/functions.md) and [Writing functions](https://rayfin.ai/docs/functions/writing-functions.md): registration, `ctx.user.id`, generated types and worker compatibility. |
| R8 | [Function connections](https://rayfin.ai/docs/functions/connections.md): `AudienceType.Sql`, app-identity token, external Fabric SQL SDK connection and resource coordinates. |
| G1 | [Copilot usage report endpoints, API 2026-03-10](https://docs.github.com/en/rest/copilot/copilot-usage-metrics?apiVersion=2026-03-10): report endpoints, daily/latest windows, signed links and one-year usage availability. |
| G2 | [Usage metrics API/export fields](https://docs.github.com/en/copilot/reference/copilot-usage-metrics/metrics-api-fields): user versus scope/repository grains, nullable metrics and consumption-credit meaning. |
| G3 | [Example schemas](https://docs.github.com/en/copilot/reference/copilot-usage-metrics/example-schema): no user/repo cross-tab; user-teams joins and omitted teams with fewer than five seated users. |
| G4 | [Permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps?apiVersion=2026-03-10): enterprise metrics IAT permission; separate org metrics, Members and seat permissions. |
| G5 | [Enterprise billing usage, API 2026-03-10](https://docs.github.com/en/enterprise-cloud@latest/rest/billing/usage?apiVersion=2026-03-10): enterprise installation-token billing support, filters, aggregate response, token fields and 24-month billing availability. |
| G6 | [Copilot user management](https://docs.github.com/en/rest/copilot/copilot-user-management?apiVersion=2026-03-10): seat-assignment endpoint is distinct from usage metrics. |
| S-OAuth | [nuxt-auth-utils v0.5.7 GitHub helper](https://github.com/atinux/nuxt-auth-utils/blob/v0.5.7/src/runtime/server/lib/oauth/github.ts): authorization/code-exchange/profile and conditional email calls hidden behind the source's OAuth helper. |

**Approval requested:** approve the architecture and explicit reduced parity,
especially the inability to allocate credits to projects from the approved
sources. Stop here until the user approves implementation.
