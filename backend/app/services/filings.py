"""On-demand US filings metadata. No broker rows or user-supplied URLs leave the app."""

import http.client
import json
import os
import re
from datetime import datetime, time, timedelta
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY
from app.errors import Problem
from app.models import Ledger
from app.models.memory import Evidence, Job
from app.schemas.coach import FilingResult
from app.services.history import scope
from app.services.inference import Data
from app.services.memory import attach, schedule


def download(cik: str) -> Data:
    ua = os.getenv("SEC_USER_AGENT", "")
    if not ua or "@" not in ua:
        raise Problem(409, "sec_not_configured")
    from app.accelerator import public_bytes

    raw = public_bytes("filing", ["submission", cik], 21600, lambda: _submission(cik, ua))
    result: Data = json.loads(raw)
    return result


def _submission(cik: str, ua: str) -> bytes:
    conn = http.client.HTTPSConnection("data.sec.gov", timeout=8)
    try:
        conn.request(
            "GET",
            f"/submissions/CIK{cik}.json",
            headers={"User-Agent": ua, "Accept": "application/json"},
        )
        r = conn.getresponse()
        if r.status != 200:
            raise ValueError("unavailable")
        data = json.loads(r.read(6000000))
        if not isinstance(data, dict):
            raise ValueError
        return json.dumps(data).encode()
    finally:
        conn.close()


def select_rows(data: Data, cik: str, symbol: str, now: datetime) -> list[Data]:
    if str(data["cik"]).zfill(10) != cik or symbol not in data["tickers"]:
        raise Problem(422, "issuer_mismatch")
    recent = data["filings"]["recent"]
    rows = []
    for index, form in enumerate(recent["form"]):
        if form not in ("10-K", "10-Q", "8-K", "20-F", "6-K", "10-K/A", "10-Q/A", "8-K/A"):
            continue
        accession = recent["accessionNumber"][index]
        doc = recent["primaryDocument"][index]
        if not re.fullmatch(r"[0-9]{10}-[0-9]{2}-[0-9]{6}", accession) or not re.fullmatch(
            r"[a-zA-Z0-9_\-.]{1,160}", doc
        ):
            continue
        day = datetime.strptime(recent["filingDate"][index], "%Y-%m-%d").date()
        if day > now.astimezone(NY).date():
            continue
        at = datetime.combine(day, time.min, NY)
        url = (
            f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{doc}"
        )
        rows.append(
            dict(
                symbol=symbol,
                kind="notice",
                evidence_key="SEC-" + accession,
                label=f"{symbol} · {form} · {day}",
                body=f"SEC {form} · {accession} · filing metadata only",
                source_ref=url,
                precision="day",
                published_at=at,
            )
        )
        if len(rows) >= 5:
            break
    return rows


def sync(db: Session, ledger: Ledger, symbol: str, cik: str, now: datetime) -> FilingResult:
    ids = scope(ledger)
    prev = db.scalar(select(Job).filter_by(**ids, kind="sec_sync").order_by(Job.created_at.desc()))
    if prev and prev.available_at > now:
        return FilingResult(added=0, status="cooldown", retry_at=prev.available_at)
    job = Job(
        **ids,
        kind="sec_sync",
        dedup_key=str(uuid4()),
        status="succeeded",
        payload={"symbol": symbol, "cik": cik},
        created_at=now,
        available_at=now + timedelta(seconds=5),
        finished_at=now,
    )
    db.add(job)
    try:
        rows = select_rows(download(cik), cik, symbol, now)
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, IndexError):
        job.status = "failed"
        job.error_code = "source_unavailable"
        job.available_at = now + timedelta(minutes=5)
        return FilingResult(added=0, status=job.status, retry_at=job.available_at)
    added = 0
    for data in rows:
        current = db.scalar(
            select(Evidence)
            .filter_by(**ids, symbol=symbol, evidence_key=data["evidence_key"])
            .order_by(Evidence.version.desc())
        )
        if current and all(getattr(current, k) == v for k, v in data.items()):
            continue
        e = Evidence(
            **ids,
            **data,
            ingested_at=now,
            version=current.version + 1 if current else 1,
            supersedes_id=current.id if current else None,
        )
        attach(db, ledger, e)
        schedule(db, ledger, "notice", e.id, now)
        added += 1
    return FilingResult(added=added, status=job.status, retry_at=None)
