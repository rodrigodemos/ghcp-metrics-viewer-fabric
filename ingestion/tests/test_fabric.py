from decimal import Decimal

import json

from metrics_fabric.fabric import build_tables, envelope, _write_slice


def test_build_publication_is_reproducible_conserves_and_never_joins_repo_weights():
    reports = {"enterprise": [{"day": "2026-01-01", "daily_active_users": 1}],
               "users": [{"day": "2026-01-01", "user_id": 1, "user_login": "synthetic"}],
               "repos": [{"day": "2026-01-01", "repository_id": 1, "repo": "demo/app"}],
               "user-teams": [{"day": "2026-01-01", "user_id": 1, "teams": []}]}
    controls = {"repo_project_map": [{"repo": "demo/app", "project_id": "P1",
                                     "valid_from": "2026-01-01", "valid_to": None}],
                "pricing_config": [], "value_fact": [], "revision": "0"}
    ledger = [{"user": "synthetic", "grossQuantity": "9.000000001", "model": "demo", "residual": False}]
    first = build_tables("2026-01-01", "synthetic", reports, ledger, controls, [], "now")
    second = build_tables("2026-01-01", "synthetic", reports, ledger, controls, [], "later")
    assert first[0] == second[0]
    assert first[1] == second[1]
    costs = first[1]["ai_cost_fact"]
    assert costs[0]["project_id"] == "UNASSIGNED" and costs[0]["repo"] is None
    assert sum(Decimal(r["credits"]) for r in costs) == Decimal("9.000000001")
    assert first[2]["table_counts"]["ai_cost_fact"] == 1


def test_curated_json_keeps_large_metadata_integers_exact():
    row = envelope("2026-01-01", "synthetic", "batch", "users",
                   {"user_id": 9007199254740993, "count": 0, "active": True})
    payload = json.loads(row["payload"])
    assert payload == {"user_id": "9007199254740993", "count": 0, "active": True}


def test_idempotent_slice_and_last_publication_scope():
    class Spark:
        def __init__(self):
            self.options = {}
            self.catalog = self
            self.write = self

        def tableExists(self, table):
            return True

        def createDataFrame(self, rows, schema):
            return self

        def format(self, value):
            assert value == "delta"
            return self

        def mode(self, value):
            assert value == "overwrite"
            return self

        def option(self, key, value):
            self.options[key] = value
            return self

        def saveAsTable(self, table):
            self.table = table

    spark = Spark()
    _write_slice(spark, "silver.usage_user_day", [], "schema", "2026-01-01", "synthetic", "abc")
    assert spark.options["replaceWhere"] == "date = '2026-01-01' AND enterprise = 'synthetic' AND batch_id = 'abc'"
    _write_slice(spark, "ops.dataset_publication", [], "schema", "2026-01-01", "synthetic", "abc", publication=True)
    assert spark.options["replaceWhere"] == "date = '2026-01-01' AND enterprise = 'synthetic'"
