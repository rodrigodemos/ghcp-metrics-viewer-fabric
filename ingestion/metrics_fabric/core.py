"""Exact accounting and strict report parsing, independent of Fabric and networks."""
from __future__ import annotations

import codecs
import hashlib
import json
from datetime import date
from decimal import Decimal, ROUND_FLOOR, localcontext
from functools import wraps
from typing import Any, BinaryIO, Iterable

CREDIT_QUANTUM = Decimal("0.000000001")
PROHIBITED = frozenset({"prompt", "prompts", "response", "responses", "code", "body", "diff", "review_comment"})
TOKEN_FIELDS = ("tokenInput", "tokenOutput", "tokenImageInput", "tokenImageOutput", "tokenCacheRead", "tokenCacheWrite")
QUANTITY_FIELDS = ("grossQuantity", "grossAmount", "discountQuantity", "discountAmount", "netQuantity", "netAmount")


def exact_accounting(function):
    @wraps(function)
    def call(*args, **kwargs):
        with localcontext() as context:
            context.prec = 70
            return function(*args, **kwargs)
    return call


@exact_accounting
def decimal(value: Any, scale: int = 9) -> Decimal:
    if isinstance(value, (bool, float)) or value is None:
        raise ValueError("Financial values require exact decimal strings or integers")
    result = Decimal(value)
    if not result.is_finite() or result < 0 or result.adjusted() > 20:
        raise ValueError("Nonnegative finite decimal within supported range required")
    if result != result.quantize(Decimal(1).scaleb(-scale)):
        raise ValueError(f"Value exceeds supported scale {scale}")
    return result


def exact_json(value: Any) -> str:
    return json.dumps(value, default=lambda v: str(v) if isinstance(v, Decimal) else _unsupported(v),
                      ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _unsupported(value: Any) -> Any:
    raise TypeError(f"Unsupported JSON type {type(value).__name__}")


def digest(value: Any) -> str:
    return hashlib.sha256(exact_json(value).encode("utf-8")).hexdigest()


def metadata_only(value: Any) -> None:
    if isinstance(value, dict):
        if PROHIBITED.intersection(str(k).lower() for k in value):
            raise ValueError("Prohibited content field in metadata response")
        for item in value.values():
            metadata_only(item)
    elif isinstance(value, list):
        for item in value:
            metadata_only(item)


def parse_ndjson(stream: BinaryIO, max_line_bytes: int = 1_048_576,
                 max_records: int = 250_000) -> Iterable[dict[str, Any]]:
    """Bound memory per line; parse decimals and integer tokens without IEEE loss."""
    first = True
    records = 0
    while True:
        raw = stream.readline(max_line_bytes + 1)
        if not raw:
            break
        if len(raw) > max_line_bytes:
            raise ValueError("Report line exceeds byte limit")
        if first and raw.startswith(codecs.BOM_UTF8):
            raw = raw[len(codecs.BOM_UTF8):]
        first = False
        text = raw.decode("utf-8", errors="strict").strip()
        if not text:
            continue
        value = json.loads(text, parse_float=Decimal, parse_constant=lambda _: _invalid_constant())
        if not isinstance(value, dict):
            raise ValueError("Each report line must be a JSON object")
        metadata_only(value)
        records += 1
        if records > max_records:
            raise ValueError("Report record bound exceeded; increase reviewed capacity limit")
        yield value


def _invalid_constant() -> Any:
    raise ValueError("Non-finite JSON number")


def normalize_parts(parts: list[Iterable[dict[str, Any]]], expected_parts: int,
                    start: str, end: str, family: str) -> list[dict[str, Any]]:
    if len(parts) != expected_parts or expected_parts < 1:
        raise ValueError("Incomplete report parts")
    date.fromisoformat(start)
    date.fromisoformat(end)
    output: dict[str, dict[str, Any]] = {}
    for part in parts:
        for envelope in part:
            rows = envelope.get("day_totals", [envelope])
            if not isinstance(rows, list):
                raise ValueError("day_totals must be an array")
            for row in rows:
                if not isinstance(row, dict):
                    raise ValueError("Report row must be an object")
                if "day_totals" in envelope:
                    identity = {key: envelope[key] for key in
                                ("user_id", "user_login", "login", "repository_id", "repo_id",
                                 "repository_name", "repo_name") if key in envelope}
                    if any(key in row and row[key] != value for key, value in identity.items()):
                        raise ValueError("Conflicting report envelope identity")
                    row = {**identity, **row}
                day = row.get("day") or row.get("date")
                if not isinstance(day, str) or not start <= day <= end:
                    raise ValueError("Report day is outside the authoritative window")
                date.fromisoformat(day)
                user_id = row.get("user_id")
                repo_id = row.get("repository_id", row.get("repo_id"))
                if family in ("users", "user-teams") and user_id is None:
                    raise ValueError("User report row lacks user_id")
                if family == "repos" and repo_id is None:
                    raise ValueError("Repository report row lacks repository_id")
                key = exact_json([day, user_id if family in ("users", "user-teams") else
                                  repo_id if family == "repos" else family])
                previous = output.get(key)
                if previous is not None and exact_json(previous) != exact_json(row):
                    raise ValueError("Conflicting duplicate report key")
                output[key] = row
    return [output[k] for k in sorted(output)]


def validate_intervals(rows: list[dict[str, Any]], key: str | None = "repo") -> None:
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        start = date.fromisoformat(str(row["valid_from"]))
        end = date.fromisoformat(str(row["valid_to"])) if row.get("valid_to") else None
        if end and end <= start:
            raise ValueError("Inverted mapping or price interval")
        groups.setdefault(str(row[key]).lower() if key else "", []).append(row)
    for group in groups.values():
        ordered = sorted(group, key=lambda r: r["valid_from"])
        for a, b in zip(ordered, ordered[1:]):
            if not a.get("valid_to") or b["valid_from"] < a["valid_to"]:
                raise ValueError("Overlapping effective intervals")


def effective(rows: list[dict[str, Any]], day: str) -> dict[str, Any] | None:
    matches = [r for r in rows if str(r["valid_from"]) <= day and
               (not r.get("valid_to") or day < str(r["valid_to"]))]
    if len(matches) > 1:
        raise ValueError("Ambiguous effective mapping or price")
    return matches[0] if matches else None


@exact_accounting
def allocate(credits: Any, day: str, weights: dict[str, Any] | None,
             mappings: list[dict[str, Any]], price: Any = "0.01") -> list[dict[str, Any]]:
    """Pure future-signal allocation. Production ingestion always passes weights=None."""
    amount = decimal(credits)
    cost_price = decimal(price, 6)
    validate_intervals(mappings)
    parsed = {repo: decimal(weight) for repo, weight in (weights or {}).items()}
    denominator = sum(parsed.values(), Decimal(0))
    if not denominator:
        return [{"repo": None, "project_id": "UNASSIGNED", "credits": str(amount),
                 "usd": str(amount * cost_price), "status": "measured",
                 "reason": "missing_user_repo_activity"}]
    with localcontext() as ctx:
        ctx.prec = 70
        units = int(amount / CREDIT_QUANTUM)
        exact = {repo: Decimal(units) * weight / denominator for repo, weight in parsed.items()}
        floors = {repo: int(weight.to_integral_value(rounding=ROUND_FLOOR)) for repo, weight in exact.items()}
        remaining = units - sum(floors.values())
        order = sorted(exact, key=lambda repo: (-(exact[repo] - floors[repo]), repo))
        for repo in order[:remaining]:
            floors[repo] += 1
        rows = []
        for repo in sorted(parsed):
            part = CREDIT_QUANTUM * floors[repo]
            mapping = effective([r for r in mappings if str(r["repo"]).lower() == repo.lower()], day)
            rows.append({"repo": repo, "project_id": mapping["project_id"] if mapping else "UNASSIGNED",
                         "credits": str(part), "usd": str(part * cost_price), "status": "estimated",
                         "reason": "proportional_activity" if mapping else "unmapped_repo"})
        return rows


@exact_accounting
def billing_key(row: dict[str, Any]) -> str:
    return exact_json([row.get(k) for k in ("product", "sku", "model", "unitType")] +
                      [format(decimal(row["pricePerUnit"], 12).normalize(), "f")])


@exact_accounting
def billing_items(response: dict[str, Any], credit_units: set[str]) -> list[dict[str, Any]]:
    metadata_only(response)
    items = response.get("usageItems")
    if not isinstance(items, list):
        raise ValueError("Billing response lacks usageItems")
    result = []
    for row in items:
        if not isinstance(row, dict):
            raise ValueError("Invalid billing usage item")
        if str(row.get("product", "")).lower() != "copilot" or str(row.get("unitType", "")).lower() not in credit_units:
            raise ValueError("Unsupported billing product/unit; review source contract before publication")
        normalized = dict(row)
        normalized["pricePerUnit"] = str(decimal(row["pricePerUnit"], 12))
        for field in QUANTITY_FIELDS:
            if row.get(field) is not None:
                normalized[field] = str(decimal(row[field], 12 if "Amount" in field else 9))
        if "grossQuantity" not in normalized:
            raise ValueError("Billing item lacks grossQuantity")
        for field in TOKEN_FIELDS:
            if row.get(field) is not None:
                value = row[field]
                if isinstance(value, bool) or str(value).strip() != str(int(value)) or int(value) < 0:
                    raise ValueError("Billing token count must be an exact nonnegative integer")
                normalized[field] = str(int(value))
        result.append(normalized)
    if len({billing_key(r) for r in result}) != len(result):
        raise ValueError("Duplicate authority billing grain")
    return result


@exact_accounting
def reconcile_billing(authority: list[dict[str, Any]],
                      users: dict[str, list[dict[str, Any]]]) -> tuple[list[dict[str, Any]], list[str]]:
    """One canonical non-additive parent/detail cut; all unknown money is retained."""
    parents = {billing_key(r): r for r in authority}
    if len(parents) != len(authority):
        raise ValueError("Duplicate billing parent")
    warnings = []
    children: dict[str, list[dict[str, Any]]] = {k: [] for k in parents}
    for user, items in users.items():
        for row in items:
            key = billing_key(row)
            if key not in parents:
                warnings.append("detail_outside_authority")
                continue
            children[key].append({**row, "user": user, "org": None, "cost_center_id": None, "residual": False})
    if warnings:
        return [{**r, "user": "UNKNOWN", "org": None, "cost_center_id": None, "residual": True}
                for r in authority], sorted(set(warnings))
    result = []
    for key, parent in parents.items():
        detail = children[key]
        quantity = decimal(parent["grossQuantity"])
        consumed = sum((decimal(r["grossQuantity"]) for r in detail), Decimal(0))
        residual = dict(parent)
        inconsistent = consumed > quantity
        for field in (*QUANTITY_FIELDS, *TOKEN_FIELDS):
            if parent.get(field) is None:
                residual[field] = None
            elif any(r.get(field) is None for r in detail):
                residual[field] = None
            else:
                difference = Decimal(parent[field]) - sum((Decimal(r[field]) for r in detail), Decimal(0))
                if difference < 0:
                    inconsistent = True
                residual[field] = str(difference)
        if inconsistent:
            warnings.append("inconsistent_billing_snapshot")
            result.append({**parent, "user": "UNKNOWN", "org": None, "cost_center_id": None, "residual": True})
            continue
        result.extend(detail)
        # Keep zero-credit residuals if other monetary/token values remain.
        residual["grossQuantity"] = str(quantity - consumed)
        if not detail or any(Decimal(str(residual.get(f) or "0")) != 0 for f in (*QUANTITY_FIELDS, *TOKEN_FIELDS)):
            result.append({**residual, "user": "UNKNOWN", "org": None, "cost_center_id": None, "residual": True})
    if sum((decimal(r["grossQuantity"]) for r in result), Decimal(0)) != sum(
            (decimal(r["grossQuantity"]) for r in authority), Decimal(0)):
        raise ValueError("Billing conservation failed")
    return result, sorted(set(warnings))
