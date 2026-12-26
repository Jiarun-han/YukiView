from collections import Counter
from datetime import date, datetime, timedelta
from decimal import Decimal
from hashlib import sha256

from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.domain import revolut
from app.domain.csv_import import VERSION, Row, classify, digest, parse
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.imports import Batch, Fill, Opening, RawRow
from app.models.quality import Snapshot
from app.repositories.ledger import existing_rows
from app.schemas import Confirmation, Confirmed
from app.services.quality import refresh


def row_signature(r: Row) -> list[object]:
    return [r.id, r.line, r.row_hash, r.key, r.data, r.result, r.reason, r.matched]


def loaded(r: RawRow) -> Row:
    return Row(
        r.line_no,
        r.normalized,
        r.source_key,
        r.row_hash,
        r.id,
        r.disposition,
        r.reason_code,
        r.matched_row_id,
    )


def checksum(batch: Batch, rows: list[Row]) -> str:
    return digest(
        [
            batch.portfolio_id,
            batch.ledger_id,
            batch.file_sha256,
            batch.parser_version,
            batch.kind,
            batch.format,
            batch.source_timezone,
            batch.scope_confirmed,
            batch.base_data_version,
            batch.added,
            batch.skipped,
            batch.quarantined,
            batch.affected_symbols,
            [row_signature(r) for r in rows],
        ]
    )


def preview(
    db: Session,
    p: Portfolio,
    ledger: Ledger,
    settings: Settings,
    now: datetime,
    content: bytes,
    kind: str,
    format_name: str,
    timezone: str,
    scope_confirmed: bool,
) -> Batch:
    if format_name not in ("canonical_v1", *revolut.FORMATS) or (
        format_name in revolut.FORMATS and kind != "fills"
    ):
        raise Problem(415, "unsupported_format", "format")
    if not scope_confirmed:
        raise Problem(422, "scope_required", "scope_confirmed")
    if kind == "fills" and db.scalar(
        select(Batch.id)
        .filter_by(ledger_id=ledger.id, kind=kind, status="confirmed")
        .where(
            Batch.added > 0,
            Batch.format.not_in(
                revolut.FORMATS if format_name in revolut.FORMATS else (format_name,)
            ),
        )
        .limit(1)
    ):
        raise Problem(409, "mixed_fill_sources")
    if format_name in revolut.FORMATS:
        timezone = "UTC"
        rows = revolut.parse_statement(
            content, settings.max_bytes, settings.max_rows, skip_eur=format_name == revolut.USD_ONLY
        )
    else:
        rows = parse(
            content,
            kind,
            ledger.ledger_code,
            p.mode,
            timezone,
            settings.max_bytes,
            settings.max_rows,
        )
    existing = existing_rows(db, ledger, kind, rows)
    if format_name in revolut.FORMATS:
        # Legacy imports stored fills without the statement amount. Preserve the
        # original records and avoid treating their re-export as new trades.
        for r in rows:
            prior = existing.get(r.key) if r.key else None
            if prior and "statement_total_usd" not in prior.data and r.result == "added":
                if {k: v for k, v in r.data.items() if k != "statement_total_usd"} == prior.data:
                    r.result, r.reason, r.matched = "skipped", "legacy_duplicate", prior.id
    classify(rows, existing)
    counts = Counter(r.result for r in rows)
    b = Batch(
        portfolio_id=p.id,
        ledger_id=ledger.id,
        kind=kind,
        format=format_name,
        source_timezone=timezone,
        scope_confirmed=True,
        parser_version=revolut.VERSION if format_name in revolut.FORMATS else VERSION,
        file_sha256=sha256(content).hexdigest(),
        base_data_version=p.data_version,
        created_at=now,
        updated_at=now,
        expires_at=now + timedelta(days=1),
        row_count=len(rows),
        added=counts["added"],
        skipped=counts["skipped"],
        quarantined=counts["quarantined"],
        affected_symbols=sorted(
            {r.data["symbol"] for r in rows if r.result != "skipped" and "symbol" in r.data}
        ),
    )
    b.preview_digest = checksum(b, rows)
    db.add(b)
    db.flush()
    db.execute(
        insert(RawRow),
        [
            dict(
                id=r.id,
                portfolio_id=p.id,
                ledger_id=ledger.id,
                batch_id=b.id,
                line_no=r.line,
                row_hash=r.row_hash,
                normalized=r.data,
                source_key=r.key,
                disposition=r.result,
                reason_code=r.reason,
                matched_row_id=r.matched,
                created_at=now,
            )
            for r in rows
        ],
        execution_options={"render_nulls": True},
    )
    return b


def persist_facts(db: Session, b: Batch, rows: list[Row], version: int, now: datetime) -> None:
    facts = []
    for r in rows:
        if r.result != "added":
            continue
        d = r.data
        base = dict(
            portfolio_id=b.portfolio_id,
            ledger_id=b.ledger_id,
            raw_row_id=r.id,
            data_version=version,
            symbol=d["symbol"],
            quantity=Decimal(d["quantity"]),
            created_at=now,
        )
        if b.kind == "snapshots":
            facts.append(
                dict(
                    **base,
                    source="broker",
                    as_of=datetime.fromisoformat(d["as_of"]),
                    basis=d["basis"],
                )
            )
        elif b.kind == "openings":
            facts.append(dict(**base, opening_at=datetime.fromisoformat(d["opening_at"])))
        else:
            facts.append(
                dict(
                    **base,
                    fill_id=d["fill_id"],
                    order_id=d["order_id"] or None,
                    side=d["side"],
                    price_usd=Decimal(d["price_usd"]),
                    trade_date=date.fromisoformat(d["trade_date"]),
                    precision=d["precision"],
                    executed_at=datetime.fromisoformat(d["executed_at"])
                    if "executed_at" in d
                    else None,
                )
            )
    if facts:
        db.execute(
            insert({"openings": Opening, "snapshots": Snapshot, "fills": Fill}[b.kind]),
            facts,
            execution_options={"render_nulls": True},
        )


def outcome(b: Batch) -> Confirmed:
    assert b.result_data_version is not None
    return Confirmed(
        batch_id=b.id,
        data_version=b.result_data_version,
        affected_symbols=b.affected_symbols,
        added=b.added,
        skipped=b.skipped,
        quarantined=b.quarantined,
    )


def confirm(
    db: Session, p: Portfolio, ledger: Ledger, b: Batch, request: Confirmation, now: datetime
) -> Confirmed:
    if b.status == "confirmed":
        if request.version != b.version - 1 or request.base_data_version != b.base_data_version:
            raise Problem(409, "version_conflict")
        return outcome(b)
    if now >= b.expires_at:
        raise Problem(409, "preview_expired")
    if (
        request.version != b.version
        or request.base_data_version != b.base_data_version
        or p.data_version != b.base_data_version
    ):
        raise Problem(409, "stale_preview")
    records = db.scalars(
        select(RawRow)
        .filter_by(portfolio_id=p.id, ledger_id=ledger.id, batch_id=b.id)
        .order_by(RawRow.line_no)
        .with_for_update()
    )
    rows = [loaded(r) for r in records]
    if (
        b.parser_version != (revolut.VERSION if b.format in revolut.FORMATS else VERSION)
        or checksum(b, rows) != b.preview_digest
    ):
        raise Problem(409, "preview_changed")
    # Re-check against committed keys after taking the portfolio lock.
    existing = existing_rows(db, ledger, b.kind, rows)
    if any(r.result == "added" and r.key in existing for r in rows):
        raise Problem(409, "stale_preview")
    quarantined = {r.row_hash for r in rows if r.result == "quarantined"}
    if quarantined:
        prior = db.scalars(
            select(RawRow.row_hash)
            .join(Batch, Batch.id == RawRow.batch_id)
            .where(
                RawRow.portfolio_id == p.id,
                RawRow.ledger_id == ledger.id,
                RawRow.disposition == "quarantined",
                Batch.status == "confirmed",
                RawRow.row_hash.in_(quarantined),
            )
        )
        quarantined.difference_update(prior)
    if b.added or quarantined:
        p.data_version += 1
        p.updated_at = now
    persist_facts(db, b, rows, p.data_version, now)
    b.status = "confirmed"
    b.confirmed_at = b.updated_at = now
    b.version += 1
    b.result_data_version = p.data_version
    db.flush()
    if b.added or quarantined:
        refresh(db, p, ledger, now, b)
    return outcome(b)
