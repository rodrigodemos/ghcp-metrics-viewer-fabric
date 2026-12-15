"""Bounded reviewed filter cuts. Never join marginal billing aggregates."""
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any
from uuid import UUID

from .core import QUANTITY_FIELDS, TOKEN_FIELDS, billing_items, billing_key, decimal, digest, exact_accounting, exact_json
from .github import UpstreamError


@exact_accounting
def refine_partition(parent: list[dict[str, Any]], cells: dict[str, list[dict[str, Any]]],
                     dimension: str) -> tuple[list[dict[str, Any]], bool]:
    if dimension not in {"org", "cost_center_id"}:
        raise ValueError("Unsupported billing dimension")
    parents = {billing_key(row): row for row in parent}
    if len(parents) != len(parent):
        raise ValueError("Duplicate parent grain in refinement")
    children: dict[str, list[dict[str, Any]]] = {key: [] for key in parents}
    for label, rows in cells.items():
        if len({billing_key(row) for row in rows}) != len(rows):
            return parent, False
        for row in rows:
            key = billing_key(row)
            if key not in parents:
                return parent, False
            children[key].append({**row, "user": parents[key]["user"],
                                  "org": parents[key].get("org"),
                                  "cost_center_id": parents[key].get("cost_center_id"),
                                  dimension: label, "residual": False,
                                  "filter_context": {"user": parents[key]["user"],
                                                     "org": label if dimension == "org" else parents[key].get("org"),
                                                     "cost_center_id": label if dimension == "cost_center_id" else parents[key].get("cost_center_id")}})
    for key, original in parents.items():
        cut = children[key]
        if not cut or sum((decimal(row["grossQuantity"]) for row in cut), Decimal(0)) != decimal(original["grossQuantity"]):
            return parent, False
        for field in (*QUANTITY_FIELDS, *TOKEN_FIELDS):
            if original.get(field) is not None and (
                    any(row.get(field) is None for row in cut) or
                    sum((Decimal(row[field]) for row in cut), Decimal(0)) != Decimal(original[field])):
                return parent, False
    return [row for key in parents for row in children[key]], True


def refine_details(client: Any, day: str, directory: Path, ledger: list[dict[str, Any]],
                   units: set[str], config: dict[str, Any], queries_used: int) -> tuple[list[dict[str, Any]], list[str]]:
    options = config.get("billing_detail", {})
    if options.get("enabled", False) is not True:
        return ledger, []
    if options.get("reviewed_disjoint") is not True or not options.get("review_reference"):
        return ledger, ["detail_config_unreviewed"]
    orgs = options.get("organizations", [])
    centers = options.get("cost_center_ids", [])
    if (not isinstance(orgs, list) or not isinstance(centers, list) or len(orgs) > 20 or len(centers) > 20
            or len(set(orgs)) != len(orgs) or len(set(centers)) != len(centers)
            or len({str(org).lower() for org in orgs}) != len(orgs)):
        raise ValueError("Reviewed detail values must be unique lists of at most 20 values per axis")
    for org in orgs:
        if not isinstance(org, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,99}", org):
            raise ValueError("Invalid reviewed organization")
    for center in centers:
        if center != "none":
            UUID(center)
    budget = options.get("max_queries_per_day", 20000)
    if isinstance(budget, bool) or not isinstance(budget, int) or not 1 <= budget <= 50000:
        raise ValueError("Billing query budget must be an integer from 1 to 50000")
    warnings = []

    def axis(parent: list[dict[str, Any]], labels: list[str], dimension: str) -> list[dict[str, Any]]:
        nonlocal queries_used
        if not labels:
            return parent
        if queries_used + len(labels) > budget:
            warnings.append("detail_query_budget_exhausted")
            return parent
        user, organization = parent[0]["user"], parent[0].get("org")
        cells = {}
        for label in labels:
            kwargs = {"organization": label if dimension == "org" else organization,
                      "cost_center_id": label if dimension == "cost_center_id" else None}
            queries_used += 1
            try:
                raw = client.billing(day, user, **kwargs)
                period = raw.get("timePeriod", {})
                center = raw.get("costCenter")
                center = center if isinstance(center, dict) else {}
                expected = [int(value) for value in day.split("-")]
                if (not isinstance(period, dict)
                        or any(type(period.get(key)) is not int for key in ("year", "month", "day"))
                        or [period.get(key) for key in ("year", "month", "day")] != expected
                        or str(raw.get("user", "")).lower() != user.lower()
                        or (kwargs["organization"] is not None and str(raw.get("organization", "")).lower() != str(kwargs["organization"]).lower())
                        or (kwargs["cost_center_id"] is not None and center.get("id") != kwargs["cost_center_id"])):
                    warnings.append("detail_filter_unverified")
                    return parent
                try:
                    cells[label] = billing_items(raw, units)
                except (ValueError, TypeError, InvalidOperation):
                    warnings.append("detail_contract_unverified")
                    return parent
                directory.mkdir(parents=True, exist_ok=True)
                (directory / f"filter-{digest([user, kwargs])}.json").write_text(exact_json({
                    "query_filters": {"user": user, **kwargs}, "review_reference": options["review_reference"],
                    "billing_metadata": raw,
                }), encoding="utf-8")
            except UpstreamError as error:
                if error.status in (401, 403):
                    raise
                warnings.append("detail_query_unavailable")
                return parent
        refined, accepted = refine_partition(parent, cells, dimension)
        if not accepted:
            warnings.append("detail_partition_not_proven")
        return refined

    output = []
    users: dict[str, list[dict[str, Any]]] = {}
    for row in ledger:
        if row["user"] == "UNKNOWN" or row.get("residual"):
            output.append(row)
        else:
            users.setdefault(row["user"], []).append(row)
    for user_rows in users.values():
        by_org: dict[str | None, list[dict[str, Any]]] = {}
        for row in axis(user_rows, orgs, "org"):
            by_org.setdefault(row.get("org"), []).append(row)
        for org, org_rows in by_org.items():
            if org is not None and centers and options.get("joint_filters_reviewed") is not True:
                output.extend(org_rows)
                warnings.append("joint_filter_semantics_unreviewed")
            else:
                output.extend(axis(org_rows, centers, "cost_center_id"))
    return [{**row, "filter_review": options["review_reference"]} if row.get("filter_context") else row
            for row in output], sorted(set(warnings))
