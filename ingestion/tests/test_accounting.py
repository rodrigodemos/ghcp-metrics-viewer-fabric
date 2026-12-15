from copy import deepcopy
from decimal import Decimal, localcontext
from types import SimpleNamespace

import pytest

from metrics_fabric.accounting import book_month, month_days, require_pipeline
from metrics_fabric.core import digest, exact_json
from metrics_fabric.fabric import publish_bookings, run

VERSION = "550e8400-e29b-41d4-a716-446655440000"
INVOICE = {"id": VERSION, "enterprise": "synthetic", "period": "2026-01",
           "usd": "0.01", "currency": "USD", "basis": "copilot-ai-credit-only",
           "approval": "FINANCE_APPROVED", "approval_reference": "synthetic-finance-1",
           "approved_by": "synthetic-authorized-subject", "approved_at": "2026-02-04T06:00:00+00:00"}


def sources():
    publications = [{"date": day, "enterprise": "synthetic", "batch_id": "base-" + day}
                    for day in month_days("2026-01")]
    row = {"date": "2026-01-01", "enterprise": "synthetic", "batch_id": "base-2026-01-01",
           "row_key": "row1", "status": "measured", "accounting_version": "current",
           "period": "2026-01", "credits": "3", "usd": "0.03", "price": "0.01",
           "repo": None, "project_id": "UNASSIGNED", "user": "synthetic",
           "source": "synthetic-billing", "reason": "missing_user_repo_activity", "lineage": "{}"}
    return [row], publications


def test_invoice_repeating_factor_keeps_exact_credits_prices_and_residual_lineage():
    rows, publications = sources()
    before = deepcopy(rows)
    booked, metadata = book_month(INVOICE, rows, publications)
    assert rows == before
    assert booked[0]["credits"] == "3" and booked[0]["project_id"] == "UNASSIGNED"
    assert booked[0]["status"] == "booked" and booked[0]["accounting_version"] == VERSION
    with localcontext() as context:
        context.prec = 140
        assert Decimal(booked[0]["usd"]) == Decimal("3") * Decimal(booked[0]["price"])
        assert Decimal(metadata["residual_usd"]) == Decimal("0.01") - Decimal(booked[0]["usd"])
        assert Decimal(metadata["residual_usd"]) != 0
    assert Decimal(metadata["display_rounding_residual_usd"]) == 0
    assert metadata["source_publications"][0]["batch_id"] == "base-2026-01-01"
    assert metadata["approval_hash"] == digest(INVOICE)


def test_invoice_applies_factor_to_each_effective_price_not_to_credits():
    rows, publications = sources()
    rows.append({**rows[0], "date": "2026-01-02", "row_key": "row2", "batch_id": "base-2026-01-02",
                 "credits": "1", "price": "0.02", "usd": "0.02"})
    booked, metadata = book_month({**INVOICE, "usd": "0.07"}, rows, publications)
    assert [Decimal(row["price"]) for row in booked] == [Decimal("0.014"), Decimal("0.028")]
    assert sum(Decimal(row["credits"]) for row in booked) == 4
    assert Decimal(metadata["booked_usd"]) == Decimal("0.07")


@pytest.mark.parametrize("change", [{"currency": "EUR"}, {"basis": "all-products"}, {"approval": ""},
                                  {"approved_by": ""}, {"approved_at": ""}, {"usd": "0.001"}])
def test_incomparable_or_unauthorized_invoice_is_rejected(change):
    rows, publications = sources()
    with pytest.raises(ValueError):
        book_month({**INVOICE, **change}, rows, publications)


def test_invoice_rejects_partial_mixed_or_duplicate_sources_and_nonzero_zero_activity():
    rows, publications = sources()
    for bad_rows, bad_publications in [(rows, publications[:-1]), (rows + rows, publications),
                                      ([{**rows[0], "enterprise": "other"}], publications),
                                      ([{**rows[0], "status": "booked"}], publications), ([], publications)]:
        with pytest.raises(ValueError):
            book_month(INVOICE, bad_rows, bad_publications)
    booked, metadata = book_month({**INVOICE, "usd": "0"}, [], publications)
    assert booked == [] and Decimal(metadata["booked_usd"]) == 0


def test_published_version_is_not_rewritten_or_rebased_on_new_daily_sources():
    _, metadata = book_month(INVOICE, *sources())

    class Spark:
        def table(self, table):
            assert table == "ops.accounting_publication", "Frozen version must not reread current facts"
            return self

        def where(self, predicate):
            return self

        def collect(self):
            return [{"date": "2026-01-31", "enterprise": "synthetic", "batch_id": VERSION,
                     "payload": exact_json(metadata)}]

    controls = {"invoice_approval": [INVOICE]}
    config = {"enterprise": "synthetic", "invoice_reconciliation_enabled": True, "invoice_approval_ids": [VERSION]}
    assert publish_bookings(Spark(), controls, config, "2026-02-02") == [{"version": VERSION, "status": "already_booked"}]
    with pytest.raises(ValueError, match="lineage"):
        publish_bookings(Spark(), {"invoice_approval": [{**INVOICE, "usd": "0.02"}]}, config, "2026-02-02")
    for field, invalid in [("status", "pending"), ("period", "2026-02"), ("accounting_version", "other")]:
        original = metadata[field]
        metadata[field] = invalid
        with pytest.raises(ValueError, match="lineage"):
            publish_bookings(Spark(), controls, config, "2026-02-02")
        metadata[field] = original
    assert publish_bookings(None, {}, {}, "2026-02-02") == []


@pytest.mark.parametrize("flags", [{}, {"isForPipeline": False},
                                 {"isForPipeline": True, "isForInteractive": True, "isReferenceRun": False},
                                 {"isForPipeline": True, "isForInteractive": False, "isReferenceRun": True}])
def test_manual_reference_and_unknown_runs_rejected_before_any_spark_write(flags):
    with pytest.raises(ValueError, match="rejected"):
        run(None, SimpleNamespace(runtime=SimpleNamespace(context=flags)), {})


def test_pipeline_gate_requires_reviewed_exact_workspace_and_notebook():
    config = {"single_pipeline_reviewed": True, "workspace_id": VERSION, "notebook_id": VERSION}
    context = {"isForPipeline": True, "isForInteractive": False, "isReferenceRun": False,
               "currentWorkspaceId": VERSION, "currentNotebookId": VERSION}
    require_pipeline(context, config)
    with pytest.raises(ValueError):
        require_pipeline(context, {**config, "single_pipeline_reviewed": False})
    with pytest.raises(ValueError):
        require_pipeline({**context, "currentNotebookId": "other"}, config)
