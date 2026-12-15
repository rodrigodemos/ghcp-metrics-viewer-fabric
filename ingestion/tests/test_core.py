import io
from decimal import Decimal

import pytest

from metrics_fabric.core import (
    allocate, billing_items, normalize_parts, parse_ndjson, reconcile_billing,
    validate_intervals,
)


def parse(value):
    return list(parse_ndjson(io.BytesIO(value)))


def item(credits, **more):
    return {"product": "Copilot", "sku": "synthetic", "model": "demo", "unitType": "credits",
            "pricePerUnit": "0.01", "grossQuantity": str(credits), **more}


def test_ndjson_utf8_precision_and_envelopes():
    rows = parse(b'\xef\xbb\xbf{"day":"2026-01-01","n":9007199254740993,"d":0.001,"name":"caf\xc3\xa9"}\r\n\n')
    assert rows[0]["n"] == 9007199254740993
    assert rows[0]["d"] == Decimal("0.001")
    assert normalize_parts([[{"day_totals": rows}]], 1, "2026-01-01", "2026-01-01", "enterprise") == rows
    assert parse(b'{"day":"2026-01-01"}') == [{"day": "2026-01-01"}]


@pytest.mark.parametrize("data", [b'{"a":', b'[]', b'{"a":NaN}', b'{"name":"\xff"}', b'{"prompt":"private"}'])
def test_bad_input_never_becomes_empty_success(data):
    with pytest.raises((ValueError, UnicodeError)):
        parse(data)


def test_parts_window_duplicates_and_size():
    row = {"day": "2026-01-01", "user_id": 1}
    assert normalize_parts([[row], [row]], 2, "2026-01-01", "2026-01-01", "users") == [row]
    for parts, expected, start in [([[row]], 2, "2026-01-01"), ([[row]], 1, "2026-01-02"),
                                    ([[row, {**row, "extra": 1}]], 1, "2026-01-01")]:
        with pytest.raises(ValueError):
            normalize_parts(parts, expected, start, "2026-01-02", "users")
    with pytest.raises(ValueError):
        list(parse_ndjson(io.BytesIO(b'{"long":"xxxxxxxxxx"}'), max_line_bytes=10))


def test_windowed_user_envelopes_keep_identity_without_aggregate_double_count():
    rows = normalize_parts([[{"user_id": 42, "user_login": "synthetic",
                               "user_initiated_interaction_count": 999,
                               "day_totals": [{"day": "2026-01-01", "user_initiated_interaction_count": 3}]}]],
                           1, "2026-01-01", "2026-01-28", "users")
    assert rows == [{"user_id": 42, "user_login": "synthetic", "day": "2026-01-01",
                     "user_initiated_interaction_count": 3}]
    with pytest.raises(ValueError, match="identity"):
        normalize_parts([[{"user_id": 42, "day_totals": [{"day": "2026-01-01", "user_id": 43}]}]],
                        1, "2026-01-01", "2026-01-28", "users")


def test_allocation_conserves_and_mapping_boundaries():
    mapping = [{"repo": "demo/a", "project_id": "P1", "valid_from": "2026-01-01", "valid_to": "2026-02-01"}]
    rows = allocate("10", "2026-01-01", {"demo/a": "6", "demo/b": "4"}, mapping)
    assert [Decimal(r["credits"]) for r in rows] == [Decimal(6), Decimal(4)]
    assert rows[1]["project_id"] == "UNASSIGNED"
    assert allocate("1", "2026-02-01", {"demo/a": "1"}, mapping)[0]["project_id"] == "UNASSIGNED"
    tiny = allocate("0.000000001", "2026-01-01", {"demo/b": "1", "demo/a": "1"}, mapping)
    assert sum(Decimal(r["credits"]) for r in tiny) == Decimal("0.000000001")
    assert tiny[0]["credits"] == "1E-9"
    with pytest.raises(ValueError):
        validate_intervals(mapping + [{**mapping[0], "valid_to": None}])


@pytest.mark.parametrize("weights", [None, {}, {"demo/a": "0"}])
def test_strict_source_unassigned(weights):
    rows = allocate("123.000000001", "2026-01-01", weights, [], "0.01")
    assert rows[0]["project_id"] == "UNASSIGNED"
    assert Decimal(rows[0]["usd"]) == Decimal("1.23000000001")


def test_invalid_weights_price_and_precision():
    for weights in [{"a": "-1"}, {"a": float("nan")}]:
        with pytest.raises((ValueError, TypeError)):
            allocate("1", "2026-01-01", weights, [])
    with pytest.raises(ValueError):
        allocate("0.0000000001", "2026-01-01", None, [])


def test_billing_conservation_unknown_tokens_and_excess_details():
    authority = [item(10, tokenInput="9007199254740993")]
    rows, warnings = reconcile_billing(authority, {"alice": [item(6, tokenInput="9007199254740990")]})
    assert not warnings
    assert sum(Decimal(r["grossQuantity"]) for r in rows) == 10
    assert rows[-1]["user"] == "UNKNOWN"
    assert rows[-1]["tokenInput"] == "3"
    rows, warnings = reconcile_billing(authority, {"alice": [item(11)]})
    assert warnings == ["inconsistent_billing_snapshot"]
    assert len(rows) == 1 and rows[0]["grossQuantity"] == "10"
    rows, _ = reconcile_billing(authority, {"alice": [item(2)]})
    assert rows[-1]["tokenInput"] is None


def test_billing_contract_preserves_int64_and_rejects_units():
    rows = billing_items({"usageItems": [item(1, tokenInput=9007199254740993)]}, {"credits"})
    assert rows[0]["tokenInput"] == "9007199254740993"
    with pytest.raises(ValueError):
        billing_items({"usageItems": [item(1, unitType="requests")]}, {"credits"})


def test_large_fractional_valuation_and_equivalent_price_grains():
    from decimal import getcontext
    before = getcontext().prec
    rows = allocate("999999999999999999999.123456789", "2026-01-01", None, [], "0.123456")
    assert rows[0]["usd"] == "123455999999999999999.891785481342784"
    assert getcontext().prec == before
    rows, warnings = reconcile_billing([item(10, pricePerUnit="0.010")],
                                       {"alice": [item(10, pricePerUnit="0.01")]})
    assert not warnings
    assert len(rows) == 1 and rows[0]["user"] == "alice"
