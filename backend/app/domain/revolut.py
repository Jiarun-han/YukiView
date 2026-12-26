"""Revolut English stock transaction export. Never persist non-trade cash amounts."""

import csv
import io
import re
from collections import Counter
from datetime import UTC, datetime
from uuid import uuid4

from app.domain.csv_import import Row, amount, digest, normalize
from app.errors import Problem

FORMAT = "revolut_v1"
USD_ONLY = "revolut_usd_v1"
FORMATS = (FORMAT, USD_ONLY)
VERSION = "revolut_v1.1"
HEADER = "Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate".split(",")
CASH = {
    "CASH TOP-UP",
    "CASH WITHDRAWAL",
    "DIVIDEND",
    "CUSTODY FEE",
    "DIVIDEND TAX",
    "WITHHOLDING TAX",
    "CASH TOP UP",
    "INTEREST",
}


def usd(raw: str, field: str, zero: bool = False) -> str:
    value = re.fullmatch(
        r"(?:USD\s+|\$\s*)?((?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,8})?)", raw
    )
    if not value:
        raise ValueError(f"invalid_{field}")
    return amount(value[1].replace(",", ""), field, zero)


def convert(raw: dict[str, str], line: int) -> Row:
    symbol = raw["Ticker"].upper()
    action = raw["Type"].upper()
    data = {"symbol": symbol} if re.fullmatch(r"[A-Z][A-Z0-9.-]{0,29}", symbol) else {}
    row = Row(line, data, None, digest([FORMAT, raw]), uuid4())
    if action in CASH:
        row.result = "skipped"
        row.reason = "non_trade_" + action.lower().replace(" ", "_").replace("-", "_")
        return row
    if not re.fullmatch(r"(BUY|SELL)( - (MARKET|LIMIT|STOP|STOP LIMIT|STOP LOSS))?", action):
        row.reject("corporate_action_or_unknown")
        return row
    if raw["Currency"].upper() != "USD":
        row.reject("non_usd")
        return row
    stamp = raw["Date"]
    try:
        if not re.fullmatch(
            r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
            stamp,
        ):
            raise ValueError
        dt = datetime.fromisoformat(stamp).astimezone(UTC)
    except (ValueError, OverflowError):
        row.reject("invalid_timestamp")
        return row
    try:
        price = usd(raw["Price per share"], "price_usd")
        total = usd(raw["Total Amount"], "statement_total", True) if raw["Total Amount"] else None
    except ValueError as ex:
        row.reject(str(ex))
        return row
    # Match within one ledger by symbol and UTC instant, so corrected prices conflict.
    stamp = dt.isoformat().replace("+00:00", "Z")
    key = "rv1-" + digest([symbol, stamp])
    item = normalize(
        dict(
            symbol=symbol,
            side=action.split()[0],
            quantity=raw["Quantity"],
            price_usd=price,
            fill_id=key,
            order_id="",
            executed_at=dt.replace(microsecond=0).isoformat(),
        ),
        "fills",
        line,
    )
    if item.result == "added":
        item.data["executed_at"] = stamp
        if total is not None:
            item.data["statement_total_usd"] = total
        item.row_hash = digest(["fills", item.data])
    return item


def parse_statement(
    content: bytes, max_bytes: int, max_rows: int, *, skip_eur: bool = False
) -> list[Row]:
    if len(content) > max_bytes:
        raise Problem(413, "file_too_large", "file")
    rows: list[Row] = []
    try:
        reader = csv.reader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
        header = [c.strip() for c in next(reader, [])]
        if sorted(header) != sorted(HEADER):
            raise Problem(422, "revolut_header", "file")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells or len(cells) == 1 and not cells[0].strip():
                continue
            if len(rows) >= max_rows:
                raise Problem(422, "too_many_rows", "file")
            if len(cells) != len(header) or any(
                "\x00" in c or "\n" in c or "\r" in c for c in cells
            ):
                raise Problem(422, "malformed_csv", f"file.{line}")
            raw = {k: v.strip() for k, v in zip(header, cells, strict=True)}
            if skip_eur and raw["Currency"].upper() == "EUR":
                row = Row(
                    line,
                    {"currency": "EUR"},
                    None,
                    digest([USD_ONLY, raw]),
                    uuid4(),
                    result="skipped",
                    reason="excluded_eur",
                )
            else:
                row = convert(raw, line)
            rows.append(row)
    except (csv.Error, UnicodeDecodeError) as exc:
        raise Problem(422, "malformed_csv", "file") from exc
    if not rows:
        raise Problem(422, "empty_file", "file")
    counts = Counter(r.key for r in rows if r.key)
    for r in rows:
        if r.key and counts[r.key] > 1:
            r.reject("ambiguous_revolut_execution")
    return rows
