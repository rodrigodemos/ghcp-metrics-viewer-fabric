"""Opt-in immutable monthly invoice versions; never alter observed credits."""
from __future__ import annotations

from calendar import monthrange
from datetime import date
from decimal import Decimal, ROUND_HALF_EVEN, localcontext
from typing import Any
from uuid import UUID

from .core import decimal, digest, exact_json


def month_days(period: str) -> list[str]:
    start = date.fromisoformat(period + "-01")
    if start.strftime("%Y-%m") != period:
        raise ValueError("Expected a UTC calendar month")
    return [f"{period}-{day:02d}" for day in range(1, monthrange(start.year, start.month)[1] + 1)]


def require_pipeline(context: Any, config: dict[str, Any]) -> None:
    """No filesystem lock is claimed: only the reviewed single pipeline may run."""
    if (context.get("isForPipeline") is not True or context.get("isForInteractive") is not False
            or context.get("isReferenceRun") is not False):
        raise ValueError("Direct, interactive, reference or unknown execution rejected; trigger the single concurrency-one pipeline")
    if config.get("single_pipeline_reviewed") is not True:
        raise ValueError("Single-pipeline concurrency and trigger permissions must be reviewed before execution")
    for field, key in (("currentWorkspaceId", "workspace_id"), ("currentNotebookId", "notebook_id")):
        expected = config.get(key, "")
        UUID(expected)
        if context.get(field) != expected:
            raise ValueError("Execution is outside the reviewed notebook/workspace")


def book_month(invoice: dict[str, Any], rows: list[dict[str, Any]],
               publications: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if (invoice.get("approval") != "FINANCE_APPROVED" or not invoice.get("approved_by")
            or not invoice.get("approved_at") or not invoice.get("approval_reference")
            or invoice.get("currency") != "USD" or invoice.get("basis") != "copilot-ai-credit-only"):
        raise ValueError("An authorized comparable Copilot AI-credit-only USD approval is required")
    version = str(UUID(str(invoice["id"])))
    period, enterprise = invoice["period"], invoice["enterprise"]
    expected = month_days(period)
    if (len(publications) != len(expected) or sorted(p["date"] for p in publications) != expected
            or any(p["enterprise"] != enterprise for p in publications)):
        raise ValueError("Booking requires exactly one complete publication per UTC day of the month")
    seen = set()
    chosen_batches = {p["date"]: p["batch_id"] for p in publications}
    for row in rows:
        if (row["status"] != "measured" or row["enterprise"] != enterprise or row["date"] not in expected
                or row["period"] != period or row["accounting_version"] != "current"
                or chosen_batches.get(row["date"]) != row["batch_id"]):
            raise ValueError("Incompatible cost basis, enterprise or period")
        key = (row["date"], row["batch_id"], row["row_key"])
        if key in seen:
            raise ValueError("Duplicate measured cost lineage")
        seen.add(key)
    with localcontext() as context:
        context.prec = 140
        amount = decimal(invoice["usd"], 2)
        credits = sum((decimal(row["credits"]) for row in rows), Decimal(0))
        total = sum((decimal(row["usd"], 15) for row in rows), Decimal(0))
        if amount and (not credits or not total):
            raise ValueError("A nonzero invoice cannot be booked against zero credits or zero configured valuation")
        factor = (amount / total).quantize(Decimal("1e-36"), rounding=ROUND_HALF_EVEN) if total else Decimal(1)
        output = []
        for row in rows:
            quantity, price = decimal(row["credits"]), decimal(row["price"], 6)
            if quantity * price != Decimal(row["usd"]):
                raise ValueError("Measured USD does not equal credits times configured price")
            booked_price = price * factor
            output.append({
                **row, "batch_id": version, "row_key": digest([version, row["date"], row["row_key"]]),
                "status": "booked", "accounting_version": version, "price": format(booked_price, "f"),
                "usd": format(quantity * booked_price, "f"), "source": "invoice-reconciled",
                "lineage": exact_json({"approval_id": version, "base_batch": row["batch_id"],
                                       "base_row": row["row_key"], "base_usd": row["usd"],
                                       "base_price": row["price"], "factor": format(factor, "f")}),
            })
        booked = sum((Decimal(row["usd"]) for row in output), Decimal(0))
        if sum((Decimal(row["credits"]) for row in output), Decimal(0)) != credits:
            raise ValueError("Invoice booking changed observed credits")
        return output, {
            "status": "complete", "period": period, "accounting_version": version,
            "approval": invoice, "approval_hash": digest(invoice), "currency": "USD",
            "configured_usd": str(total), "invoice_usd": str(amount), "booked_usd": str(booked),
            "credits": str(credits), "factor": format(factor, "f"),
            "residual_usd": str(amount - booked),
            "display_rounding_residual_usd": str(amount - booked.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)),
            "source_publications": [{"date": p["date"], "batch_id": p["batch_id"]} for p in publications],
            "rule": "invoice-factor-36-half-even-v1", "row_count": len(output),
        }
