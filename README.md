# Copilot Metrics for Microsoft Fabric

Metadata-only Copilot usage, AI-credit accounting and transparent project attribution.
This is a React/TypeScript Rayfin Universal App plus an offline-authored Fabric
ingestion notebook. It replaces the upstream Nuxt/PostgreSQL synchronization path.
Original project: [GitHub Copilot Metrics Viewer](https://github.com/github-copilot-resources/copilot-metrics-viewer).
MIT license and attribution are preserved in [LICENSE](LICENSE) and [NOTICE](NOTICE).

**Deployment is intentionally not performed.** `rayfin.yml` has no bound connectors;
there are no invented workspace/item IDs, generated discovery results or credentials.
Local builds do not prove tenant compatibility. Read [MIGRATION.md](MIGRATION.md)
for actual parity gaps and the [approved plan](PLAN.md) for the source inventory.

## What the solution does

```mermaid
flowchart LR
  G[GitHub enterprise metadata reports] --> N[Scheduled Fabric notebook]
  K[Key Vault App private key] --> N
  N --> B[Lakehouse Files bronze]
  B --> S[Curated Delta silver]
  N --> P[Last complete daily publication]
  S --> C[Read-only delegated SQL analytics connector]
  P --> C
  C --> A[Protected Rayfin app]
  D[Fabric SQL Database controls] --> N
  D --> R[Read-only delegated controls connector]
  R --> A
  A --> F[Server-authorized Functions]
  F --> D
```

Ingestion uses REST version **2026-03-10** and a GitHub App installation token:
Enterprise Copilot metrics read and Enterprise billing read only. It downloads
all signed NDJSON parts over HTTPS, without forwarding GitHub authorization,
then parses local files. It never gives Spark an expiring external URL.
Enterprise 1-day aggregate, user, repository and activity-day team reports feed
the dashboards; optional latest-28-day downloads are evidence only, not additional
usage. Organization data and seats are not fetched with broader permissions.

The enterprise billing aggregate is authoritative. Bounded user queries provide
one non-overlapping detail cut. Unknown-user residuals remain in the ledger.
Models, API prices, gross/net/discount amounts and available token categories are
preserved. Optional reviewed organization/cost-center cuts use the same enterprise
endpoint and must conserve every available additive metric before replacing a
coarser row. Missing tokens or unobservable dimensions remain unknown.
Unsupported credit units fail publication instead of being silently dropped.

**Attribution is deliberately honest:** approved reports do not supply joint
user/day/repository activity. All initial AI cost is therefore `UNASSIGNED`,
even when repository mappings exist. Mapping enterprise repo totals to user
totals would manufacture a relationship and is not implemented. Pure future
weighted allocation is tested with synthetic fixtures only.

`usd = credits × effective configured price`, default **$0.01**. This valuation
is not the billing API's net amount or an invoice. Credits and monetary values
remain exact decimal strings on the Delta/JSON app boundary, not JavaScript
floating-point numbers. Large metadata integers are also encoded as strings in
curated JSON; bronze retains downloaded source bytes.

## Local development and validation

Use **Node.js 24 LTS**, npm, and Python 3.11+ (validated with Python 3.13).
All Rayfin SDK/CLI packages and the Functions worker are pinned to 2.0.0.
No global Rayfin installation is required.

```powershell
node --version
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ingestion\requirements.txt
node tools\validate.mjs
.\.venv\Scripts\python.exe ingestion\build_notebook.py
Push-Location ingestion
..\.venv\Scripts\python.exe -m pytest -q
Pop-Location
npm audit --omit=dev
```

`tools\validate.mjs` rejects unsupported Node majors and runs all workspace
typechecks, Vitest, the production UI build and the Functions bundle without
calling Fabric. The notebook generator validates nbformat, leaves outputs empty
and execution counts null, and creates the ignored local resource
`ingestion\artifacts\metrics_fabric.zip`. Rebuild that zip after Python edits.
No credentials are required by the synthetic tests.
If npm reports withheld install scripts, review them individually before any
future CLI login. Do not blanket-enable scripts to bypass an installation policy.

Local verification of this revision: **14 TypeScript tests and 46 Python tests
passed**, all four workspace typechecks and both production bundles passed, and
the generated notebook passed structural validation without execution. Edge
checked all 13 tabs, mobile overflow, CSV export and invalid-range recovery
against localhost synthetic data with no page errors or external resources.
The full-month accounting preview also confirmed $31 measured versus $46.50
booked, unchanged 3,100 Unassigned credits, explicit version/value selection,
and unavailable booked cost for partial periods.
An earlier production dependency audit reported zero advisories; the final audit
refresh was blocked by the package feed's HTTP 429 limit. Tenant checks below
remain unperformed, and the binding preflight intentionally fails while unbound.

```powershell
npm run preview:synthetic
```

Open the localhost URL printed by Vite. Synthetic mode is compile-time opt-in,
restricted to localhost, conspicuously labeled, and cannot save controls.
The normal production build does not substitute sample data for missing
configuration, failed queries, sign-in or incomplete publications.
**Do not use `rayfin dev` for offline preview:** it deploys/applies a Fabric backend.

## Fabric prerequisites - separate authorization required

The following are a future deployment runbook, **not completed setup**:

1. A Fabric-capacity-backed workspace with Fabric apps/Rayfin and notebook execution
   enabled; an Entra analyst group authorized for this internal shared-data app.
   This is not employee self-service or team-private row-level isolation.
2. A schema-enabled Lakehouse with a SQL analytics endpoint, attached as the
   notebook's **default** Lakehouse. The runtime fails instead of selecting another.
   Give its execution identity Lakehouse write access. Review retention and source
   API availability before backfill.
3. An explicit Fabric SQL Database. After approval, an administrator applies
   `sql\controls.sql`, then `sql\control-views.sql` using a GO-aware SQL client.
   These scripts have not been executed or integration-tested against a tenant.
4. Grant the analyst group delegated SELECT on `dbo.app_control_revision` and
   `dbo.app_control_snapshot`, and read access to curated analytics/publications.
   Do not grant source or connector DML to analysts.
   Grant the notebook identity SELECT on `repo_project_map`, `value_fact`,
   `pricing_config`, `invoice_approval` and `control_revision`.
   The Functions **app identity/current app owner** requires control-table
   SELECT/INSERT/UPDATE/DELETE, revision SELECT/UPDATE and audit SELECT/INSERT;
   restrict `invoice_approval` to SELECT/INSERT only, with no UPDATE/DELETE.
   Never grant `db_owner`. External SQL does not inherit entity policies.
5. A GitHub App installed on the intended enterprise with exactly the two approved
   read permissions. Confirm this installation's enterprise-report and billing
   entitlement in a separately authorized smoke test; there is no PAT fallback,
   org installation discovery, current roster lookup or permission expansion.
6. Azure Key Vault containing the App's PEM private key and secret-read access
   for the notebook execution identity. No token/private key belongs in app
   environment variables, a committed config, notebook outputs or browser storage.
7. A reviewed Fabric Environment containing the versions in
   `ingestion\requirements.txt` needed at runtime (`requests`, `PyJWT[crypto]`).
   `pytest`/`nbformat` are local authoring dependencies. Use Fabric's built-in
   Spark session, SQL connector and `notebookutils`.

### Bind and schedule ingestion

Import `ingestion\notebooks\copilot_metrics.ipynb`. Attach the default Lakehouse and
Environment, then upload `metrics_fabric.zip` and a private `config.json` as
**built-in notebook resources**. Start from `ingestion\config.example.json`.
Fill actual enterprise/App/installation IDs, Key Vault URL/secret name, and the
Entra-authenticated SQL Database JDBC URL. Never embed a password.
Bind `workspace_id` and `notebook_id` to the actual authorized execution context.
Populate `download_hosts` with the exact operator-reviewed HTTPS report hostnames:
no wildcard, arbitrary host or bearer-authenticated blob download is permitted.
Set `configured` to true only after review. Keep the private config out of Git.

Bind the empty workspace/notebook IDs in `ingestion\pipeline.template.json` to
actual resources. It is an **unbound activity template**, not a provisioned pipeline
or schedule. Preserve secure input/output and concurrency 1. Configure a daily
06:00 UTC schedule after approval, with a pipeline execution identity that has
the required SQL, Lakehouse and Key Vault grants.

Empty `start_day`/`end_day` select UTC today minus two days. Data can still be
unavailable; a 204 or failed source does not become an empty successful day.
For backfill, pass inclusive ISO dates in batches of at most 31 days, within the
rolling API window and not before 2025-10-10. Do not mix organization and enterprise
authorities, or add 1-day and 28-day windows together.

**One approved pipeline is the only supported writer.** The notebook rejects
interactive, direct/manual, reference and unknown execution contexts before any
Spark write or secret access. It also checks the configured workspace/notebook
against trusted runtime context, and rejects execution until
`single_pipeline_reviewed` is explicitly true. Leave that flag false until the
operational restrictions and tenant queue behavior below have been verified.

All scheduled, manually triggered and backfill jobs must use **the same pipeline
item with concurrency 1**. Never run the notebook directly, clone the writer
pipeline, trigger it through a second pipeline, or change the concurrency policy.
Restrict pipeline/Notebook edit and trigger rights accordingly. The published
[runtime context](https://learn.microsoft.com/fabric/data-engineering/notebookutils/notebookutils-runtime)
does not identify the calling pipeline, so this code cannot authenticate that item
or claim a global distributed lease across different pipelines. In particular,
two independently authorized pipelines targeting this notebook are unsupported.
No OneLake/FUSE lock-file atomicity is assumed.

Before enabling ingestion, tenant acceptance must demonstrate that overlapping
manual triggers plus the scheduled trigger queue/serialize under the **same**
bound pipeline's concurrency setting. This has not been run locally or in a
tenant. If that policy cannot be established, **do not enable this writer**;
a tenant-backed transactional lease is required instead.

Within that supported single-writer boundary, reruns with identical inputs
produce the same batch ID. Bronze is partitioned by enterprise/day/run; Delta
tables are partitioned by date and versioned by enterprise/day/content batch.
Each bounded slice replaces only itself. A final atomic daily publication
pointer advances only after every table write. Failed runs leave the previous
complete pointer; protected bronze contains safe failure category manifests.

The app requires every selected UTC day and verifies published batch row counts
against all SQL analytics tables. SQL synchronization lag fails visibly with a
retry message, rather than displaying half a batch. Keep obsolete batches until
SQL visibility and retention have been reviewed; no automatic VACUUM is run.
The interactive query bound is 100,000 rows per table and 93 selected days;
narrow the date range when it is exceeded.

### Bind and deploy the app

These commands require separate authorization. Resolve real workspace, Lakehouse
SQL endpoint and SQL Database item IDs from the tenant, not placeholders.

```powershell
npx rayfin login
npx rayfin connector add --type fabric-sqlanalytics --name analytics --workspace-id <workspace-id> --item-id <sql-endpoint-item-id> --auth delegated --operations read
npx rayfin connector add --type fabric-sqldatabase --name controls --workspace-id <workspace-id> --item-id <sql-database-item-id> --auth delegated --operations read
```

Read each discovered `metadata.json`; **never hand-edit or fabricate it**.
The repository provides authored candidate contracts in `packages\data\src`.
Compare every exposed table/view, column, type and key with real discovery.
Lakehouse tables and the two control projection views are keyless/read-only.
Logical batch hashes are not SQL primary keys. Do not invent relationships.

Connector add may scaffold the corresponding `schema.ts`. Preserve the authored
contracts and restore the small re-export only after comparing real discovery;
do not blindly rerun add with `--yes` over authored files. Reconcile any generated
client wiring with this Universal App's existing `service.ts`.
The controls projection views intentionally expose decimal/revision/UUID values
as text. Three delegated reads bracket the control snapshot with the revision;
a concurrent edit fails instead of returning an inconsistent collection.
All browser control writes go through the guarded transaction Function.

```powershell
npm run verify:binding
npx rayfin up --dry-run
```

`verify:binding` is an offline presence/auth/operation guard, **not** a substitute
for comparing discovery or a connectivity test. Its expected result in this
checkout is failure because both connectors are intentionally unbound.
Configure `ADMIN_SUBJECT_IDS` (JSON array of actual injected Rayfin subject IDs),
`CONTROL_SQL_SERVER` and `CONTROL_SQL_DATABASE` through approved Rayfin secret
management, consulting `npx rayfin secret --help` for the installed CLI.
Do not pass secret values in shared terminal transcripts.

Inspect the dry-run, permissions and deployment changes and **stop for approval**.
Only after explicit approval:

```powershell
npx rayfin up
```

Confirm Entra SSO, analyst denial of writes, server admin enforcement, SQL decimal
types, keyless pagination, control conflicts/idempotency and SQL publication
visibility against a synthetic tenant dataset before enabling real ingestion.
No tenant acceptance, provisioning, deployment or live ingestion is claimed here.

### Optional reviewed billing detail

`billing_detail.enabled` defaults to false. Configure only exact reviewed
`organizations` and/or `cost_center_ids` (at most 20 unique values per axis),
set `reviewed_disjoint` and a nonempty `review_reference`, and enable it only
after reviewing the categorical filter semantics. No organization/roster API or
additional GitHub permission is introduced.

The collector refines a known user's canonical rows by organization, then by
cost center only when `joint_filters_reviewed` is explicitly true. Without joint
review it preserves known org rows with unknown cost center; when org is unknown,
a separately reviewed user/cost-center cut can still be considered. It never
joins independent marginals. Unknown-user residuals remain coarser.

Every accepted cut needs matching day/user/filter echoes and exact conservation
per product/SKU/model/unit/price of gross credits and **every available** monetary
and token total. Partial, overlapping, missing-field, failed or mismatched cuts
retain the original coarse rows and an explicit publication warning. Numeric
agreement alone is not proof of disjoint source semantics, hence the separate
review prerequisite. `cost_center_id="none"` remains distinct from unknown/null.
Filter context, review reference and source metadata are retained in restricted
bronze and canonical ledger lineage.

`max_queries_per_day` caps logical billing queries, including the authority and
user calls, at 1-50,000 (default 20,000); each request also has bounded retries.
Exhausting it preserves authority/residuals instead of dropping credits.
The existing `max_billing_users` bound still applies. Never enable an unbounded
users x organizations x cost-centers fan-out.

## Controls and accounting

The Controls page supports single-row staging and CSV **whole-collection**
replacement (immutable invoice approvals are additions instead), with validation,
preview and explicit confirmation. Dates are UTC
half-open `[valid_from, valid_to)`; blank `valid_to` means open-ended.
Overlapping repo/price intervals and duplicate project/month/status are rejected.
Changes use optimistic revision checks, an idempotency key and a before/after
SQL audit in one guarded transaction. A successful edit affects analytics only
after recomputing the relevant days with a fresh control snapshot.

CSV headers:

```csv
repo,project_id,wbs,customer,valid_from,valid_to
project_id,period,baseline_hours,actual_hours,rate,status
valid_from,valid_to,price,status
enterprise,period,usd,currency,basis,approval_reference,approval
```

Each header is for its own collection. Periods are `YYYY-MM`; decimal values have
up to 6 fractional digits. Limits: 500 rows per collection and 512 KB per import.
Value is `(baseline_hours - actual_hours) × rate`; negative savings are valid.
`measured`, `estimated`, `booked` are separate states, never added together.
Booked values cannot be changed/deleted through normal edits. Attribution
explicitly selects measured/estimated/booked cost, one accounting version, and
an estimated/measured/booked value scenario. Unsupported estimated attribution
is unavailable, not zero. Net value remains unavailable for a partial month,
a mismatched accounting period, missing value or unknown project cost.

### Optional monthly invoice reconciliation

This is **disabled by default**, independently of the ability to store approvals.
An authorized administrator can append an explicit finance-approved monthly
input in Controls or via its CSV additions workflow. The required fields are
enterprise, UTC `YYYY-MM`, USD amount (at most two fractional digits), literal
currency `USD`, basis `copilot-ai-credit-only`, a finance approval reference,
and literal approval `FINANCE_APPROVED`. This attests that subscriptions, taxes
and other products are excluded. The guarded server records the actual trusted
actor and UTC approval time. Existing approvals cannot be edited or deleted;
correct an input by appending a new approval/reference and UUID version.

After review, opt in in the private ingestion configuration:

```json
{
  "invoice_reconciliation_enabled": true,
  "invoice_approval_ids": ["<actual-finance-approved-version-uuid>"]
}
```

Select 1-50 existing approvals for the configured enterprise explicitly. A
complete, processed UTC month is required: exactly one selected complete daily
publication and all its measured rows for each day, including known zero days.
An unfinished month stays pending. Unsupported precision/scope/currency, or a
nonzero invoice against zero credits or zero configured valuation, blocks booking.

The original measured cost/price/credits remain untouched. Reconciliation computes
`factor = invoice USD / configured USD`, rounded half-even to 36 fractional
digits, then freezes each row's `booked_price = configured_price × factor` and
exact `booked_usd = unchanged_credits × booked_price`. Both raw comparison
residual and aggregate cent-display rounding residual are recorded. No credit is
altered and no residual is hidden by forcing arbitrary row rounding.

`silver.ai_cost_booked` is separate from `silver.ai_cost_fact`.
`ops.accounting_publication` is written only after all month slices, with the
approved version, actor/time/reference, configured/invoice/booked totals, factor,
rounding rule and every selected source daily batch. Row lineage retains its
original measured batch/key/price/USD. Once the version publication exists,
reruns verify the immutable approval hash and skip recomputation, even if newer
measured publications exist. A changed invoice requires a new version.
Retain all referenced source batches under the approved retention policy.

In Attribution, choose exactly the invoice's full calendar month, cost basis
`booked`, then its explicit frozen version. Measured/current, estimated and booked
versions are alternatives, never additive. The value scenario is independently
selected but must cover the same complete period for net value. Booked costs
remain `UNASSIGNED` when no approved repository signal exists.
For an offline demonstration, change the synthetic preview's through date to
`2026-01-31`: measured cost is $31, the synthetic booked version is $46.50,
and both retain 3,100 Unassigned credits.

Exports quote formula-leading spreadsheet cells. No prompts, responses, code,
PR bodies or diffs are intentionally captured. Unexpected content fields reject
the report and remove downloaded parts; source metadata, user IDs and audit
subjects still require restricted storage and an organizational retention policy.

## References

The read path is based on [Rayfin connectors](https://rayfin.ai/docs/connectors)
and [Fabric SQL sources](https://rayfin.ai/docs/connectors/sql-sources):
`fabric-sqlanalytics` is read-only, and `fabric-sqldatabase` can be limited to read.
Also see [agent rules](https://rayfin.ai/docs/reference/agent-rules.md),
[Create a Fabric app with CLI](https://learn.microsoft.com/fabric/apps/create-app-with-cli),
[data models](https://learn.microsoft.com/fabric/apps/data-models),
[authentication](https://learn.microsoft.com/fabric/apps/authentication) and
[Functions](https://learn.microsoft.com/fabric/apps/functions).
