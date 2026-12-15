"""Fabric runtime adapter, called only by the explicitly executed notebook."""
from __future__ import annotations

import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from .core import (
    allocate, billing_items, digest, effective, exact_accounting, exact_json, reconcile_billing,
    validate_intervals,
)
from .github import GitHub, UpstreamError
from .accounting import book_month, month_days, require_pipeline
from .detail import refine_details

ENVELOPE = "date string, enterprise string, batch_id string, row_key string, payload string"
COST_SCHEMA = """date string, enterprise string, batch_id string, row_key string,
user string, org string, repo string, project_id string, model string,
credits string, usd string, source string, status string, reason string,
accounting_version string, period string, price string, lineage string"""
REPORT_TABLES = {"enterprise": "usage_scope_day", "users": "usage_user_day",
                 "repos": "usage_repo_day", "user-teams": "team_membership_day"}
TABLES = (*REPORT_TABLES.values(), "usage_breakdown_day", "billing_credit_day", "value_fact", "ai_cost_fact")


def controls_snapshot(spark: Any, jdbc_url: str) -> dict[str, Any]:
    if not jdbc_url.startswith("jdbc:sqlserver://") or "password=" in jdbc_url.lower():
        raise ValueError("Configure actual Entra-authenticated SQL Database JDBC URL without password")
    # Each SELECT observes committed data. Revision checks detect interleaved writes.
    # Writers advance revision in the same SQL transaction as their mutations.
    def read(table: str) -> list[dict[str, Any]]:
        frame = spark.read.option("url", jdbc_url).mssql(f"dbo.{table}")
        if frame.limit(501).count() > 500:
            raise ValueError(f"{table} exceeds reviewed control capacity")
        return [r.asDict(recursive=True) for r in frame.collect()]

    for _ in range(3):
        before = read("control_revision")
        if len(before) != 1 or before[0]["id"] != 1:
            raise ValueError("Invalid control revision state")
        snapshot = {name: read(name) for name in ("repo_project_map", "value_fact", "pricing_config", "invoice_approval")}
        after = read("control_revision")
        if before == after:
            snapshot["revision"] = str(before[0]["revision"])
            # SQL date objects become canonical UTC dates, decimals exact strings.
            snapshot = json.loads(exact_json(_dates(snapshot)))
            validate_intervals(snapshot["repo_project_map"])
            validate_intervals(snapshot["pricing_config"], None)
            return snapshot
    raise RuntimeError("Controls changed while reading; retry ingestion")


def _dates(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _dates(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_dates(v) for v in value]
    if isinstance(value, datetime):
        return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return value


def envelope(day: str, enterprise: str, batch: str, table: str, payload: dict[str, Any],
             identity: Any = None) -> dict[str, str]:
    return {"date": day, "enterprise": enterprise, "batch_id": batch,
            "row_key": digest([table, day, enterprise, identity if identity is not None else payload]),
            "payload": exact_json(_wire_numbers(payload))}


def _wire_numbers(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _wire_numbers(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_wire_numbers(item) for item in value]
    if isinstance(value, int) and not isinstance(value, bool) and abs(value) > 9007199254740991:
        return str(value)
    return value


@exact_accounting
def build_tables(day: str, enterprise: str, reports: dict[str, list[dict[str, Any]]],
                 ledger: list[dict[str, Any]], controls: dict[str, Any],
                 billing_warnings: list[str], as_of: str) -> tuple[str, dict[str, list[dict[str, Any]]], dict[str, Any]]:
    price_row = effective(controls["pricing_config"], day)
    if controls["pricing_config"] and price_row is None:
        raise ValueError("Configured prices do not cover this day; no silent default in a pricing gap")
    price = str(price_row["price"]) if price_row else "0.01"
    batch = digest({"date": day, "enterprise": enterprise, "reports": reports, "ledger": ledger,
                    "controls": controls, "rule": "strict-unassigned-v1"})
    tables: dict[str, list[dict[str, Any]]] = {name: [] for name in TABLES}
    for family, table in REPORT_TABLES.items():
        for row in reports[family]:
            if row.get("day", row.get("date")) != day:
                continue
            tables[table].append(envelope(day, enterprise, batch, table, row))
            if family in ("enterprise", "users"):
                for field in ("totals_by_model_feature", "totals_by_language_feature", "totals_by_ide",
                              "totals_by_feature", "totals_by_model", "totals_by_language_model"):
                    children = row.get(field, [])
                    if not isinstance(children, list):
                        raise ValueError(f"Invalid report breakdown {field}")
                    for child in children:
                        if not isinstance(child, dict):
                            raise ValueError("Invalid breakdown record")
                        payload = {"breakdown_type": field, "user_id": row.get("user_id"),
                                   "scope": "user" if family == "users" else "enterprise", **child}
                        tables["usage_breakdown_day"].append(envelope(day, enterprise, batch, "usage_breakdown_day", payload))
    for billing_row in ledger:
        key = digest(billing_row)
        tables["billing_credit_day"].append(envelope(day, enterprise, batch, "billing_credit_day", billing_row))
        # Deliberately never join user totals to repository totals to manufacture weights.
        split = allocate(billing_row["grossQuantity"], day, None, controls["repo_project_map"], price)[0]
        tables["ai_cost_fact"].append({
            "date": day, "enterprise": enterprise, "batch_id": batch, "row_key": key,
            "user": billing_row["user"], "org": billing_row.get("org"), "repo": None,
            "project_id": "UNASSIGNED", "model": billing_row.get("model"),
            "credits": format(Decimal(split["credits"]), "f"), "usd": format(Decimal(split["usd"]), "f"),
            "source": "github-billing-ai-credit", "status": split["status"], "reason": split["reason"],
            "accounting_version": "current", "period": day[:7], "price": price,
            "lineage": exact_json({"billing_row": key, "control_revision": controls["revision"]}),
        })
    for value in controls["value_fact"]:
        # Daily copies preserve the precise control revision used for this batch.
        # The app chooses the last snapshot for a project/month/status, not their sum.
        if value["period"] == day[:7]:
            avoided = Decimal(value["baseline_hours"]) - Decimal(value["actual_hours"])
            tables["value_fact"].append(envelope(day, enterprise, batch, "value_fact", {
                **value, "hours_avoided": str(avoided), "control_revision": controls["revision"],
            }, value["id"]))
    for name, rows in tables.items():
        if len({r["row_key"] for r in rows}) != len(rows):
            raise ValueError(f"Duplicate curated grain in {name}")
    publication = {
        "table_counts": {name: len(rows) for name, rows in tables.items()},
        "as_of": as_of, "billing_complete": True,
        "user_detail_complete": not billing_warnings and not any(r.get("residual") for r in ledger),
        "warnings": billing_warnings, "control_revision": controls["revision"],
        "price": price, "price_revision": str(price_row["revision"]) if price_row else "default-0.01",
        "sources": {name: "complete" for name in REPORT_TABLES},
        "attribution": "No approved user/day/repository activity; all costs UNASSIGNED",
    }
    return batch, tables, publication


def _write_slice(spark: Any, table: str, rows: list[dict[str, Any]], schema: str,
                 day: str, enterprise: str, batch: str, publication: bool = False) -> None:
    predicate = f"date = '{day}' AND enterprise = '{enterprise}'"
    if not publication:
        predicate += f" AND batch_id = '{batch}'"
    frame = spark.createDataFrame(rows, schema=schema)
    if not spark.catalog.tableExists(table):
        frame.write.format("delta").partitionBy("date").mode("errorifexists").saveAsTable(table)
    else:
        frame.write.format("delta").mode("overwrite").option("replaceWhere", predicate).saveAsTable(table)


def run(spark: Any, notebookutils: Any, config: dict[str, Any],
        start_day: str = "", end_day: str = "") -> dict[str, Any]:
    """Uses the notebook's built-in Spark session; never creates a local Spark app."""
    context = notebookutils.runtime.context
    require_pipeline(context, config)
    if not context["defaultLakehouseId"]:
        raise ValueError("Attach the reviewed schema-enabled default Lakehouse before execution")
    workspace_id = context["currentWorkspaceId"]
    is_pipeline = context["isForPipeline"]
    enterprise = config["enterprise"]
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", enterprise):
        raise ValueError("Invalid enterprise slug")
    cutoff = datetime.now(timezone.utc).date() - timedelta(days=2)
    start = date.fromisoformat(start_day) if start_day else cutoff
    end = date.fromisoformat(end_day) if end_day else cutoff
    if end > cutoff or start > end or start < max(cutoff - timedelta(days=363), date(2025, 10, 10)):
        raise ValueError("Requested range must be processed UTC days within the rolling one-year usage window")
    if (end - start).days + 1 > int(config.get("max_days_per_run", 31)):
        raise ValueError("Range exceeds configured bounded backfill; split the run")
    # CREATE SCHEMA itself enforces that the attached lakehouse supports schemas.
    # There is no fallback to another default lakehouse or nameless storage.
    spark.sql("CREATE SCHEMA IF NOT EXISTS silver")
    spark.sql("CREATE SCHEMA IF NOT EXISTS ops")
    controls = controls_snapshot(spark, config["control_sql_jdbc_url"])
    for table, schema in (("silver.ai_cost_booked", COST_SCHEMA), ("ops.accounting_publication", ENVELOPE)):
        if not spark.catalog.tableExists(table):
            spark.createDataFrame([], schema).write.format("delta").partitionBy("date").mode("errorifexists").saveAsTable(table)
    private_key = notebookutils.credentials.getSecret(config["key_vault_url"], config["app_private_key_secret"])
    client = GitHub(str(config["app_id"]), str(config["installation_id"]), private_key,
                    enterprise, config["download_hosts"])
    run_id = uuid.uuid4().hex
    root = Path("/lakehouse/default/Files/copilot-metrics/bronze") / enterprise
    root.mkdir(parents=True, exist_ok=True)
    completed = []
    try:
        for offset in range((end - start).days + 1):
            day = (start + timedelta(days=offset)).isoformat()
            day_dir = root / day / run_id
            day_dir.mkdir(parents=True, exist_ok=True)
            try:
                reports: dict[str, list[dict[str, Any]]] = {}
                sources = {}
                for family in REPORT_TABLES:
                    reports[family], sources[family] = client.report(family, day, day_dir / family)
                # Optional latest-28 reconciliation is evidence only; day facts remain
                # selected from their complete daily report, never additive overlap.
                if config.get("reconcile_latest_28", False) and day == cutoff.isoformat():
                    for family in ("enterprise", "users"):
                        _, sources[f"{family}-28"] = client.report(family, day, day_dir / f"{family}-28", latest=True)
                control_path = day_dir / "controls.json"
                control_path.write_text(exact_json(controls), encoding="utf-8")
                authority_raw = client.billing(day)
                (day_dir / "billing-authority.json").write_text(exact_json(authority_raw), encoding="utf-8")
                units = {str(u).lower() for u in config.get("credit_unit_types", ["credits"])}
                authority = billing_items(authority_raw, units)
                candidates = {str(r.get("user_login") or r.get("login")) for r in reports["users"]
                              if r.get("user_login") or r.get("login")}
                if spark.catalog.tableExists("silver.usage_user_day"):
                    history = spark.table("silver.usage_user_day").where(f"enterprise = '{enterprise}'").select("payload")
                    # Includes retained historical identities, not only today's users.
                    for old in history.toLocalIterator():
                        payload = json.loads(old["payload"])
                        login = payload.get("user_login") or payload.get("login")
                        if login:
                            candidates.add(str(login))
                            if len(candidates) > int(config.get("max_billing_users", 10000)):
                                raise ValueError("Historical identity set exceeds configured capacity")
                limit = int(config.get("max_billing_users", 10000))
                if len(candidates) > limit:
                    raise ValueError("Billing fan-out exceeds configured user capacity")
                details = {}
                warnings = []
                query_budget = config.get("billing_detail", {}).get("max_queries_per_day", 20000)
                if isinstance(query_budget, bool) or not isinstance(query_budget, int) or not 1 <= query_budget <= 50000:
                    raise ValueError("Billing query budget must be an integer from 1 to 50000")
                queries_used = 1
                for user in sorted(candidates):
                    if queries_used >= query_budget:
                        warnings.append("user_detail_query_budget_exhausted")
                        break
                    queries_used += 1
                    try:
                        raw = client.billing(day, user)
                        # Only trusted query context supplies the dimension. Reject mismatched echoes.
                        if raw.get("user") not in (None, user):
                            raise ValueError("Billing user response does not match request filter")
                        details[user] = billing_items(raw, units)
                        (day_dir / f"billing-user-{digest(user)}.json").write_text(exact_json(raw), encoding="utf-8")
                    except UpstreamError as error:
                        if error.status in (401, 403):
                            raise
                        warnings.append("user_detail_unavailable")
                ledger, reconciliation_warnings = reconcile_billing(authority, details)
                warnings.extend(reconciliation_warnings)
                ledger, detail_warnings = refine_details(client, day, day_dir / "billing-filters", ledger,
                                                        units, config, queries_used)
                warnings.extend(detail_warnings)
                as_of = datetime.now(timezone.utc).isoformat()
                batch, tables, publication = build_tables(day, enterprise, reports, ledger, controls,
                                                         sorted(set(warnings)), as_of)
                publication["source_manifests"] = sources
                for name, rows in tables.items():
                    _write_slice(spark, f"silver.{name}", rows, COST_SCHEMA if name == "ai_cost_fact" else ENVELOPE,
                                 day, enterprise, batch)
                for name, payload in (("repo_project_map_snapshot", {"rows": controls["repo_project_map"]}),
                                      ("pricing_snapshot", {"rows": controls["pricing_config"]}),
                                      ("control_snapshot", {"revision": controls["revision"]})):
                    _write_slice(spark, f"silver.{name}", [envelope(day, enterprise, batch, name, payload)],
                                 ENVELOPE, day, enterprise, batch)
                # Atomic one-table pointer is advanced only after every data-table commit.
                # App compares table counts against this batch to handle SQL endpoint lag.
                _write_slice(spark, "ops.dataset_publication",
                             [envelope(day, enterprise, batch, "publication", publication)],
                             ENVELOPE, day, enterprise, batch, publication=True)
                (day_dir / "complete.json").write_text(exact_json(publication), encoding="utf-8")
                completed.append({"date": day, "batch_id": batch})
            except Exception as error:
                # The safe manifest intentionally omits exception text/URLs and private data.
                failure = {"status": "failed", "error_type": type(error).__name__, "date": day, "run_id": run_id}
                (day_dir / "failed.json").write_text(exact_json(failure), encoding="utf-8")
                raise RuntimeError(f"Ingestion failed for {day}; see restricted bronze failure manifest") from None
    finally:
        client.close()
    bookings = publish_bookings(spark, controls, config, cutoff.isoformat())
    return {"status": "complete", "run_id": run_id, "workspace_id": workspace_id,
            "pipeline": is_pipeline, "days": completed, "bookings": bookings}


def publish_bookings(spark: Any, controls: dict[str, Any], config: dict[str, Any], cutoff: str) -> list[dict[str, Any]]:
    if config.get("invoice_reconciliation_enabled", False) is not True:
        return []
    selected = config.get("invoice_approval_ids")
    if not isinstance(selected, list) or not selected or len(selected) > 50 or len(set(selected)) != len(selected):
        raise ValueError("Opt-in booking requires 1-50 explicit approved invoice version IDs")
    from uuid import UUID
    selected = [str(UUID(value)) for value in selected]
    approvals = {str(row["id"]): row for row in controls["invoice_approval"]}
    if any(value not in approvals or approvals[value]["enterprise"] != config["enterprise"] for value in selected):
        raise ValueError("Selected invoice approval is absent or belongs to another enterprise")
    results = []
    for version in selected:
        invoice = approvals[version]
        period, enterprise = invoice["period"], invoice["enterprise"]
        days = month_days(period)
        existing = spark.table("ops.accounting_publication").where(
            f"enterprise = '{enterprise}' AND batch_id = '{version}'").collect()
        if existing:
            if len(existing) != 1:
                raise ValueError("Immutable booked approval lineage conflicts")
            state = json.loads(existing[0]["payload"])
            if (state.get("approval_hash") != digest(invoice) or state.get("status") != "complete"
                    or state.get("period") != period or state.get("accounting_version") != version
                    or existing[0]["date"] != days[-1] or existing[0]["enterprise"] != enterprise):
                raise ValueError("Immutable booked approval lineage conflicts")
            results.append({"version": version, "status": "already_booked"})
            continue
        publications = [r.asDict() for r in spark.table("ops.dataset_publication").where(
            f"enterprise = '{enterprise}' AND date >= '{days[0]}' AND date <= '{days[-1]}'").collect()]
        if days[-1] > cutoff or {p["date"] for p in publications} != set(days):
            results.append({"version": version, "status": "pending", "reason": "month_incomplete"})
            continue
        candidates = [r.asDict() for r in spark.table("silver.ai_cost_fact").where(
            f"enterprise = '{enterprise}' AND date >= '{days[0]}' AND date <= '{days[-1]}'").limit(100001).collect()]
        if len(candidates) > 100000:
            raise ValueError("Monthly booking exceeds reviewed row bound")
        rows = []
        for publication in publications:
            state = json.loads(publication["payload"])
            chosen = [r for r in candidates if r["date"] == publication["date"] and r["batch_id"] == publication["batch_id"]]
            if state.get("billing_complete") is not True or len(chosen) != state["table_counts"]["ai_cost_fact"]:
                raise ValueError("Monthly source publication is incomplete")
            rows.extend(chosen)
        booked, metadata = book_month(invoice, rows, publications)
        for day in days:
            _write_slice(spark, "silver.ai_cost_booked", [r for r in booked if r["date"] == day],
                         COST_SCHEMA, day, enterprise, version)
        _write_slice(spark, "ops.accounting_publication",
                     [envelope(days[-1], enterprise, version, "accounting", metadata)],
                     ENVELOPE, days[-1], enterprise, version)
        results.append({"version": version, "status": "booked"})
    return results
