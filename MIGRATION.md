# Migration and parity

The source inventory, endpoint versions, 14-table mapping and approved architecture
are in [PLAN.md](PLAN.md). This is a new Fabric implementation, not an in-place
PostgreSQL migration. No source database or production data has been copied.

| Area | Implemented behavior / gap |
|---|---|
| Runtime | React 19/Vite, exact Rayfin 2.0 packages, protected Universal App and Entra/Fabric SSO. No Nuxt server, PostgreSQL daemon or standalone sync service. |
| Dashboards | Overview, activity-day Teams, Languages, Editors, Chat, Agent, PR metadata, Models, Users, Billing, Attribution, Controls and Diagnostics. Sort/paging/CSV export and theme are present. This is a compact rebuild, not pixel or every-chart parity. |
| Source authority | Enterprise 1-day reports only for additive daily facts. Optional latest-28-day enterprise/user downloads are retained as evidence on the current processed day, not yet a full discrepancy-comparison UI. Organization reports are intentionally not called under the two approved enterprise permissions. |
| Missing legacy metrics | Seats/utilization, current team roster, My Usage identity mapping, Graph reports-to filters, content/GraphQL PR searches, quota when absent, holiday/workday adjustments, legacy acceptance/CLI/version-specific charts and administrator sync endpoints are not reproduced. Unsupported counters show unavailable rather than synthetic estimates. |
| Attribution | Full mapping editor/import, exact cost fact, coverage and Unassigned KPIs. **All production costs remain UNASSIGNED** because allowed sources lack user/day/repo weights. A pure tested future allocation helper does not authorize or invent telemetry. |
| Billing | Aggregate authority plus bounded current/historical-user queries, conservative residuals, prices, net/gross/discount amounts and available tokens. Optional reviewed org/cost-center cuts are accepted only with verified context and full additive conservation; otherwise coarse rows/unknowns survive. Joint filters require separate explicit review and a total query budget. Alias import remains deferred. No complete enterprise top-spender claim. |
| Value and invoice | Monthly manual/imported hours/rates and immutable booked values. Optional explicit finance-approved comparable monthly USD input creates a separate frozen booked cost version with factor/price/source lineage and residuals; disabled by default. Attribution selects a cost basis/version and compatible monthly value scenario without double-counting. Unknown project cost still prevents a misleading net value. |
| Control reads/writes | Explicit SQL Database, delegated read-only projection views, Functions-only validated edits with revision/idempotency/audit. Projection views intentionally have no inferred keys. The guarded admin snapshot Function is not the analyst read path. |
| Storage and execution | Raw restricted Files bronze, date-partitioned versioned Delta, daily and separate immutable accounting publications. Exact monetary values are strings on the app boundary. Direct/manual/reference notebook entry is rejected before writes. All scheduled/manual/backfill triggers must use one reviewed concurrency-one pipeline; runtime context cannot identify the caller pipeline, so cross-pipeline locking is not claimed. No automatic pruning or distributed lease. See README's explicit enablement/acceptance restriction. |
| Deployment | Offline-authored notebook and unbound pipeline/app config. Resource discovery, connector contract comparison, SQL execution, identity/grants, publish, schedule and tenant acceptance remain gated. |

Keep the original MIT attribution. Do not import historical rows by summing
organization/team scopes, adding overlapping report windows or manufacturing
repository identities. Reingest authorized history in bounded date ranges after
the tenant setup is approved.
