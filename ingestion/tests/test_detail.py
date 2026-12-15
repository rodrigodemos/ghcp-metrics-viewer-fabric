from copy import deepcopy
from decimal import Decimal

import pytest

from metrics_fabric.detail import refine_details, refine_partition
from metrics_fabric.github import UpstreamError

CENTER = "550e8400-e29b-41d4-a716-446655440000"


def item(quantity):
    return {"product": "Copilot", "sku": "synthetic", "model": "synthetic", "unitType": "credits",
            "pricePerUnit": "0.01", "grossQuantity": str(quantity),
            "grossAmount": str(Decimal(quantity) / 100), "tokenInput": str(quantity)}


def parent():
    return [{**item(10), "user": "synthetic", "org": None, "cost_center_id": None, "residual": False}]


def config(**overrides):
    return {"billing_detail": {"enabled": True, "reviewed_disjoint": True, "review_reference": "synthetic-review",
                               "organizations": ["org-a", "org-b"], "cost_center_ids": [CENTER, "none"],
                               "joint_filters_reviewed": True, "max_queries_per_day": 20, **overrides}}


class Client:
    def __init__(self):
        self.calls = []

    def billing(self, day, user, *, organization=None, cost_center_id=None):
        self.calls.append((user, organization, cost_center_id))
        value = 6 if organization == "org-a" else 4
        if cost_center_id:
            value //= 2
        return {"timePeriod": {"year": 2026, "month": 1, "day": 1}, "user": user,
                "organization": organization, "costCenter": {"id": cost_center_id},
                "usageItems": [item(value)]}


def test_reviewed_joint_filters_replace_parents_without_double_count_or_inferred_dimensions(tmp_path):
    original = parent()
    before = deepcopy(original)
    client = Client()
    rows, warnings = refine_details(client, "2026-01-01", tmp_path, original, {"credits"}, config(), 1)
    assert not warnings and len(client.calls) == 6 and len(rows) == 4
    assert original == before
    assert sum(Decimal(row["grossQuantity"]) for row in rows) == 10
    assert sum(Decimal(row["grossAmount"]) for row in rows) == Decimal("0.1")
    assert {row["org"] for row in rows} == {"org-a", "org-b"}
    assert {row["cost_center_id"] for row in rows} == {CENTER, "none"}


@pytest.mark.parametrize("cells", [{"a": [item(7)], "b": [item(7)]},
                                 {"a": [item(2)]},
                                 {"a": [{**item(10), "tokenInput": "9"}]},
                                 {"a": [{**item(10), "grossAmount": None}]}])
def test_overlap_partial_or_incomplete_metrics_preserve_coarser_unknowns(cells):
    original = parent()
    rows, accepted = refine_partition(original, cells, "org")
    assert not accepted and rows == original and rows[0]["org"] is None


def test_unreviewed_budget_or_joint_semantics_do_not_fan_out(tmp_path):
    client = Client()
    rows, warnings = refine_details(client, "2026-01-01", tmp_path, parent(), {"credits"},
                                   config(reviewed_disjoint=False), 1)
    assert not client.calls and rows == parent() and warnings == ["detail_config_unreviewed"]
    rows, warnings = refine_details(client, "2026-01-01", tmp_path, parent(), {"credits"},
                                   config(max_queries_per_day=2), 1)
    assert not client.calls and rows == parent() and "detail_query_budget_exhausted" in warnings
    rows, warnings = refine_details(client, "2026-01-01", tmp_path, parent(), {"credits"},
                                   config(joint_filters_reviewed=False), 1)
    assert len(client.calls) == 2 and len(rows) == 2
    assert all(row["cost_center_id"] is None for row in rows)
    assert "joint_filter_semantics_unreviewed" in warnings


def test_unverified_filter_echo_or_auth_error_never_becomes_claimed_detail(tmp_path):
    class BadEcho(Client):
        def billing(self, *args, **kwargs):
            raw = super().billing(*args, **kwargs)
            raw["organization"] = "wrong-org"
            return raw

    rows, warnings = refine_details(BadEcho(), "2026-01-01", tmp_path, parent(), {"credits"},
                                   config(cost_center_ids=[]), 1)
    assert rows == parent() and "detail_filter_unverified" in warnings

    class ChangedContract(Client):
        def billing(self, *args, **kwargs):
            raw = super().billing(*args, **kwargs)
            raw["usageItems"][0]["unitType"] = "requests"
            return raw

    rows, warnings = refine_details(ChangedContract(), "2026-01-01", tmp_path, parent(), {"credits"},
                                   config(cost_center_ids=[]), 1)
    assert rows == parent() and "detail_contract_unverified" in warnings

    class Forbidden:
        def billing(self, *args, **kwargs):
            raise UpstreamError(403, "api")

    with pytest.raises(UpstreamError):
        refine_details(Forbidden(), "2026-01-01", tmp_path, parent(), {"credits"}, config(), 1)
