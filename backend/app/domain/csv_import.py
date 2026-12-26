"""Pure canonical CSV parsing. No file paths, database handles or network access."""

import csv
import hashlib
import io
import json
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.errors import Problem

NY = ZoneInfo("America/New_York")
VERSION = "canonical_v1.0"
HEADERS = {
    "fills": "ledger_id fill_id order_id symbol side quantity price_usd executed_at",
    "openings": "ledger_id mode symbol opening_at quantity",
    "snapshots": "ledger_id symbol as_of quantity basis",
}


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, default=str, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


@dataclass
class Row:
    line: int
    data: dict[str, str]
    key: str | None
    row_hash: str
    id: UUID
    result: str = "added"
    reason: str | None = None
    matched: UUID | None = None

    def reject(self, reason: str) -> None:
        self.result = "quarantined"
        self.reason = reason


def amount(raw: str, field: str, allow_zero: bool = False) -> str:
    if re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,8})?", raw) is None:
        raise ValueError(f"invalid_{field}")
    n = Decimal(raw)
    if n == 0 and not allow_zero:
        raise ValueError(f"invalid_{field}")
    return format(n.normalize(), "f")


def timestamp(raw: str) -> datetime:
    if not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])",
        raw,
    ):
        raise ValueError("invalid_timestamp")
    return datetime.fromisoformat(raw).astimezone(UTC)


def normalize(raw: dict[str, str], kind: str, line: int) -> Row:
    symbol = raw["symbol"].upper()
    data = {"symbol": symbol} if re.fullmatch(r"[A-Z][A-Z0-9.-]{0,29}", symbol) else {}
    row = Row(line, data, None, digest([kind, raw]), uuid4())
    try:
        if not data:
            raise ValueError("invalid_symbol")
        if kind == "fills":
            for key in ("fill_id", "order_id"):
                if not re.fullmatch(r"[a-zA-Z0-9._:/-]{0,128}", raw[key]):
                    raise ValueError(f"invalid_{key}")
                data[key] = raw[key]
            row.key = data["fill_id"] or None
            if raw["side"].upper() not in ("BUY", "SELL"):
                raise ValueError("unsupported_side")
            data["side"] = raw["side"].upper()
            data["price_usd"] = amount(raw["price_usd"], "price_usd")
            value = raw["executed_at"]
            if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
                data["trade_date"] = date.fromisoformat(value).isoformat()
                data["precision"] = "day"
            else:
                dt = timestamp(value)
                data["executed_at"] = dt.isoformat().replace("+00:00", "Z")
                data["trade_date"] = dt.astimezone(NY).date().isoformat()
                data["precision"] = "second"
        elif kind == "openings":
            row.key = symbol
            data["opening_at"] = timestamp(raw["opening_at"]).isoformat().replace("+00:00", "Z")
        else:
            data["as_of"] = timestamp(raw["as_of"]).isoformat().replace("+00:00", "Z")
            if not re.fullmatch(r"[a-z_]{1,32}", raw["basis"]):
                raise ValueError("invalid_basis")
            data["basis"] = raw["basis"]
            row.key = f"{symbol}/{data['as_of']}/{data['basis']}"
        data["quantity"] = amount(raw["quantity"], "quantity", kind != "fills")
        row.row_hash = digest([kind, data])
        if not row.key:
            row.reject("missing_fill_id")
    except (ValueError, OverflowError) as exc:
        reason = str(exc)
        row.reject(
            reason
            if re.fullmatch(r"(?:invalid|unsupported)_[a-z_]+", reason)
            else "invalid_timestamp"
        )
    return row


def parse(
    content: bytes,
    kind: str,
    ledger_code: str,
    mode: str,
    timezone: str,
    max_bytes: int = 5242880,
    max_rows: int = 10000,
) -> list[Row]:
    if len(content) > max_bytes:
        raise Problem(413, "file_too_large", "file")
    if kind not in HEADERS:
        raise Problem(415, "unsupported_kind", "kind")
    try:
        if not re.fullmatch(r"[a-zA-Z0-9._+/-]{1,100}", timezone):
            raise ValueError("invalid_timezone")
        ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise Problem(422, "invalid_timezone", "source_timezone") from exc
    rows: list[Row] = []
    try:
        stream = io.StringIO(content.decode("utf-8-sig"), newline="")
        reader = csv.reader(stream, strict=True)
        header = next(reader, [])
        if sorted(header) != sorted(HEADERS[kind].split()):
            raise Problem(422, "invalid_header", "file")
        while True:
            line = reader.line_num + 1
            fields = next(reader, None)
            if fields is None:
                break
            if not fields or (len(fields) == 1 and not fields[0].strip()):
                continue
            if len(rows) >= max_rows:
                raise Problem(422, "too_many_rows", "file")
            if len(fields) != len(header) or any('"' in s or "\x00" in s for s in fields):
                raise Problem(422, "malformed_csv", f"file.{line}")
            raw = {k: v.strip() for k, v in zip(header, fields, strict=True)}
            if raw.pop("ledger_id") != ledger_code or raw.pop("mode", mode) != mode:
                raise Problem(422, "ledger_mismatch", f"file.{line}")
            rows.append(normalize(raw, kind, line))
    except (UnicodeDecodeError, csv.Error) as exc:
        raise Problem(422, "malformed_csv", "file") from exc
    if not rows:
        raise Problem(422, "empty_file", "file")
    return rows


def classify(rows: list[Row], existing: dict[str, Row]) -> list[Row]:
    """Group before choosing a winner. Never guess which conflicting new row is correct."""
    groups: dict[str, list[Row]] = defaultdict(list)
    missing: set[str] = set()
    for r in rows:
        if r.key and r.result == "added":
            groups[r.key].append(r)
        elif r.reason == "missing_fill_id":
            if r.row_hash in missing:
                r.reject("possible_duplicate_missing_id")
            missing.add(r.row_hash)
    for key, group in groups.items():
        accepted = existing.get(key)
        if not accepted and len({r.row_hash for r in group}) > 1:
            for r in group:
                r.reject("conflicting_group")
            continue
        for r in group:
            if accepted is None:
                accepted = r
                continue
            r.matched = accepted.id
            if r.data == accepted.data:
                r.result = "skipped"
                r.reason = "duplicate"
            else:
                r.reject("key_conflict")
    return rows
