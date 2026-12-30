"""On-demand public evidence. Providers never receive a position, account or order ID."""

import gzip
import html
import io
import json
import logging
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal as D
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET

from pydantic import AwareDatetime, BaseModel, Field

from app.domain.csv_import import NY
from app.services import issuer_archive

Kind = Literal["market", "earnings", "news", "calendar", "benchmark"]


class SessionBar(BaseModel):
    day: date
    close: D | None = None
    move: str | None = None
    opening_gap: str | None = None
    open_at: AwareDatetime | None = None


class Source(BaseModel):
    precision: Literal["instant", "date"] = "instant"
    period: str | None = None
    basis: str | None = None
    verified: bool = True
    comparable: bool = True
    sessions: list[SessionBar] = Field(default_factory=list)
    for_day: date | None = None
    kind: Kind
    provider: str
    published: AwareDatetime
    title: str
    extract: str
    url: str
    event: date | None = None
    opening_at: AwareDatetime | None = None
    opening_gap: str | None = None


class Evidence(BaseModel):
    sector: Source | None = None
    sector_symbol: str | None = None
    sources: list[Source] = Field(default_factory=list)
    flags: list[str] = Field(default_factory=list)
    checked: AwareDatetime


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


_sec_lock = threading.Lock()
_sec_next = 0.0


def fetch(url: str, cap: int = 12_000_000) -> bytes:
    from app.accelerator import public_bytes

    host = urlsplit(url).hostname or ""
    if host.endswith(".yahoo.com"):
        kind, ttl = "market", 300
    elif host in {"www.sec.gov", "data.sec.gov", "www.alphaquery.com"}:
        kind, ttl = "filing", 21600
    else:
        kind, ttl = "news", 900

    # Cache only the public resource. The time cut and price checks always run per decision.
    def cacheable(raw: bytes) -> bool:
        try:
            if host == "news.google.com":
                if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
                    return False
                return ET.fromstring(raw).find("channel") is not None
            if kind == "market" or host.endswith(".sec.gov") or "/feed/PressRelease" in url:
                data = json.loads(raw)
                if not isinstance(data, dict) or not data or data.get("error"):
                    return False
                if kind == "market":
                    return bool(
                        isinstance(data.get("chart"), dict)
                        and data["chart"].get("result")
                        and not data["chart"].get("error")
                    )
                return True
            return not any(
                x in raw[:8096].lower()
                for x in (b"captcha", b"access denied", b"too many requests")
            )
        except (ValueError, ET.ParseError, LookupError):
            return False

    return public_bytes(kind, [url, cap], ttl, lambda: _download(url, cap), valid=cacheable)


def _download(url: str, cap: int) -> bytes:
    global _sec_next
    if urlsplit(url).hostname in {"data.sec.gov", "www.sec.gov"}:
        with _sec_lock:
            time.sleep(max(0, _sec_next - time.monotonic()))
            _sec_next = time.monotonic() + 0.25
    request = Request(
        url,
        headers={
            "User-Agent": "YukiView/1.0 (personal research; https://github.com/Jiarun-han/YukiView)",
            "Accept": "*/*",
        },
    )
    with build_opener(NoRedirect).open(request, timeout=8) as response:
        payload: bytes = response.read(cap + 1)
        if payload.startswith(b"\x1f\x8b"):
            with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
                payload = stream.read(cap + 1)
        if len(payload) > cap:
            raise ValueError("Oversized public response")
        return payload


def get(url: str) -> dict[str, Any]:
    data = json.loads(fetch(url))
    if not isinstance(data, dict):
        raise ValueError("Expected object")
    return data


def plain(raw: str) -> str:
    body = re.sub(r"<(style|script)\b[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", body)).split())


def summary(text: str) -> str:
    return re.split(
        r"\b(?:Forward[- ]Looking Statements|About the Company|Cautionary Statement)\b",
        text,
        maxsplit=1,
        flags=re.I,
    )[0].strip()


def chart_days(first: datetime, cut: datetime) -> int:
    """Coarse ranges only. The first fill timestamp is never a quote query parameter."""
    want = (cut.astimezone(NY).date() - first.astimezone(NY).date()).days + 14
    return next((n for n in (49, 98, 196, 392, 784) if n >= want), 1568)


def market(symbol: str, cut: datetime, fill: D | None, *, days: int = 49) -> list[Source]:
    """Use only previous finished sessions. Never substitute the day's eventual closing bar."""
    day = cut.astimezone(NY).date()
    start = int(datetime.combine(day - timedelta(days=days), datetime.min.time(), NY).timestamp())
    # A daily bar may be returned in full. Only its earlier regular opening
    # print is eligible on the selected day. Do not query the fill time.
    end = int(
        datetime.combine(
            day + timedelta(days=int(fill is not None)), datetime.min.time(), NY
        ).timestamp()
    )
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?period1={start}&period2={end}&interval=1d&events=splits"
    chart = get(url)["chart"]["result"][0]
    meta = chart["meta"]
    if meta["symbol"].upper() != symbol or meta["currency"] != "USD":
        raise ValueError("Wrong security")
    q = chart["indicators"]["quote"][0]
    closes = {}
    opening_by_day: dict[date, tuple[datetime, D]] = {}
    open_at = None
    opening = None
    for i, stamp in enumerate(chart["timestamp"]):
        bar = datetime.fromtimestamp(stamp, NY).date()
        if bar >= day:
            when = datetime.fromtimestamp(stamp, NY)
            opens = q.get("open") or []
            if (
                fill is not None
                and bar == day
                and when < cut
                and (when.hour, when.minute) == (9, 30)
                and i < len(opens)
                and opens[i] is not None
            ):
                candidate = D(str(opens[i]))
                if candidate.is_finite() and candidate > 0:
                    open_at, opening = when, candidate
            continue
        if q["close"][i] is None:
            continue
        close = D(str(q["close"][i]))
        if close > 0:
            closes[bar] = (close, int(q["volume"][i] or 0))
            when = datetime.fromtimestamp(stamp, NY)
            values = q.get("open") or []
            if i < len(values) and values[i] and (when.hour, when.minute) == (9, 30):
                printed = D(str(values[i]))
                if printed.is_finite() and printed > 0:
                    opening_by_day[bar] = (when, printed)
    dates = sorted(closes)
    if len(dates) < 2 or (day - dates[-1]).days > 6:
        return []
    last = dates[-1]
    close, vol = closes[last]
    prev = closes[dates[-2]][0]

    def change(to: D, ref: D) -> str:
        return f"{(to / ref - 1) * 100:+.2f}%"

    split = bool((chart.get("events") or {}).get("splits"))
    gap = (
        change(opening, close)
        if opening and not split and abs(opening / close - 1) <= D("0.4")
        else None
    )
    sessions = []
    for ix, d in enumerate(dates):
        when_open, print_open = opening_by_day.get(d, (None, None))
        ref = closes[dates[ix - 1]][0] if ix else None
        sessions.append(
            SessionBar(
                day=d,
                close=None if split else closes[d][0],
                move=change(closes[d][0], ref) if ref else None,
                open_at=when_open if not split else None,
                opening_gap=change(print_open, ref)
                if print_open and ref and not split and abs(print_open / ref - 1) <= D("0.4")
                else None,
            )
        )
    desc = f"Prior session {change(close, prev)}."
    if fill is None:
        desc = ("Broad US market (SPY). " if symbol == "SPY" else "Sector proxy. ") + desc
    elif not split and abs(fill / close - 1) <= D("0.4"):
        desc += f" Execution vs prior close {change(fill, close)}."
    else:
        # Adjusted historical prices can be incomparable with the original statement.
        desc = f"Prior session {change(close, prev)}. Fill comparison omitted (large gap or split)."
    if len(dates) >= 21:
        avg = sum(closes[d][1] for d in dates[-21:-1]) / 20
        desc += f" Prior close vs five sessions earlier {change(close, closes[dates[-6]][0])}."
        if avg and vol:
            desc += f" Prior volume {vol / avg:.2f}x preceding 20-session mean."
    return [
        Source(
            kind="benchmark" if fill is None else "market",
            sessions=sessions,
            for_day=day,
            opening_at=open_at if gap else None,
            opening_gap=gap,
            comparable=not split,
            basis="close_to_close",
            provider="Yahoo Finance",
            published=datetime(last.year, last.month, last.day, 16, tzinfo=NY),
            title=f"{symbol} · {prev:.2f} → {close:.2f} USD",
            extract=desc,
            url=f"https://finance.yahoo.com/quote/{symbol}/history/",
        )
    ]


def issuer_host(symbol: str) -> tuple[str, str] | None:
    """Operator-maintained US issuer allowlist. No URLs from clients or from search results."""
    folder = os.getenv("YUKIVIEW_PRIVATE_DIR")
    if not folder:
        return None
    path = Path(folder) / "issuers.json"
    if not path.is_file():
        return None
    hosts = json.loads(path.read_text(encoding="utf-8-sig"))
    host = hosts.get(symbol)
    feed = "q4"
    if isinstance(host, dict):
        feed = host.get("feed", "q4")
        host = host.get("host")
        if feed not in ("q4", "dated-sitemap", "ir-archive"):
            return None
    if (
        isinstance(host, str)
        and re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,18}", host)
        and host.rsplit(".", 1)[-1] in {"com", "net", "org", "io", "us"}
    ):
        return host, feed
    return None


def selected_text(t: str) -> str:
    # Preserve the issuer's wording about expectations, periods and qualifications.
    sentences = re.split(r"(?<=[.!?])\s+(?=[A-Z])", t)
    chosen = []
    for pattern in (
        r"\b(?:total |net )?revenue\b",
        r"\b(?:EPS|earnings per share|net income)\b",
        r"\btotal originations\b",
        r"\bpersonal loan originations\b",
        r"\b(?:management|we|company) expects (?:to deliver |to generate )?(?:adjusted |net |total )*(?:revenue|sales)\b",
        r"annualized charge-off rate",
        r"\b(?:data ?center|cloud) (?:segment )?revenue\b",
        r"\b(?:expects?|anticipates?) (?:second|third|first|fourth|adjusted|revenue|quarterly)",
    ):
        candidate = next(
            (
                x
                for x in sentences
                if re.search(pattern, x, re.I)
                and re.search(r"\d", x)
                and 25 < len(x) < 480
                and x not in chosen
            ),
            None,
        )
        if candidate:
            chosen.append(candidate)
    return " ".join(chosen)[:1500] or t[:350]


def release_url(a: dict[str, Any], host: str) -> str:
    path = str(a.get("LinkToDetailPage") or "")
    if path.startswith("/news/") and "\\" not in path:
        return "https://" + host + path
    for value in (a.get("DocumentPath"), path):
        u = urlsplit(str(value))
        if u.scheme == "https" and (
            u.netloc == host or re.fullmatch(r"s\d+\.q4cdn\.com", u.netloc)
        ):
            return str(value)
    return "https://" + host + "/"


def parse_releases(records: list[dict[str, Any]], host: str, cut: datetime) -> list[Source]:
    result: list[Source] = []
    day = cut.astimezone(NY).date()
    for a in sorted(records, key=lambda a: str(a.get("PressReleaseDate", "")), reverse=True):
        try:
            when = datetime.strptime(a["PressReleaseDate"], "%m/%d/%Y %H:%M:%S").replace(tzinfo=NY)
        except (KeyError, ValueError, TypeError):
            continue
        if (
            when >= cut
            or (day - when.date()).days > 185
            or (when.time() == datetime.min.time() and when.date() == day)
        ):
            continue
        title = plain(a.get("Headline") or "")[:210]
        if not title:
            continue
        event = None
        kind: Kind
        if re.search(
            r"schedule|will (?:announce|release|report)|to (?:announce|release|report)|sets date|to (?:hold|host).*call",
            title,
            re.I,
        ) and re.search(r"quarter|results|Q[1-4]|financial|earnings", title, re.I):
            body = summary(plain(a.get("Body") or "")[:3000])
            event = issuer_archive.fiscal_event(body, when.date(), day)
            if not event:
                continue
            kind = "calendar"
            description = (
                f"Previously announced results call on {event.isoformat()}. Results not included."
            )
        elif re.search(r"reports?|announces?|releases?", title, re.I) and re.search(
            r"\b(?:quarter|q[1-4]|earnings|fiscal|results)\b", title, re.I
        ):
            if re.search(
                r"preview|conference call|to discuss|to release|to announce|schedule|to report|will report",
                title,
                re.I,
            ):
                continue
            kind = "earnings"
            body = summary(plain((a.get("Body") or "")[:1_600_000]))
            description = selected_text(body) if body else title
        elif (day - when.date()).days <= 10 and not re.search(
            r"\b(?:sponsorship|concert|charity|nominees|awards?|sweepstakes|scholarship)\b",
            title,
            re.I,
        ):
            kind = "news"
            description = plain((a.get("Body") or "")[:80000])[:550] or title
            if len(description) > 340:
                stop = description.find(". ", 270)
                description = description[: stop + 1] if stop >= 0 else description[:340] + "…"
        else:
            continue
        result.append(
            Source(
                kind=kind,
                provider=host,
                published=when,
                precision="date" if when.time() == datetime.min.time() else "instant",
                title=title,
                extract=description,
                url=release_url(a, host),
                event=event,
            )
        )
    result.sort(key=lambda r: r.published, reverse=True)
    return [
        r for k in ("earnings", "calendar", "news") for r in [x for x in result if x.kind == k][:1]
    ]


def issuer(host: str, cut: datetime, feed: str = "q4") -> list[Source]:
    if feed != "q4":
        archive_rows = issuer_archive.read_archive(
            host, feed, cut, lambda url: fetch(url).decode("utf8", "replace"), plain
        )
        return parse_releases(archive_rows, host, cut)

    day = cut.astimezone(NY).date()

    def year(y: int) -> list[Source]:
        base = "https://" + host + "/feed/PressRelease.svc/GetPressReleaseList"
        url = (
            base
            + f"?year={y}&excludeSelection=1&LanguageId=1&pressReleaseDateFilter=3&categoryId=00000000-0000-0000-0000-000000000000&bodyType=1&pageSize=0&pageNumber=0&includePressReleaseDetails=true"
        )
        return parse_releases(get(url)["GetPressReleaseListResult"], host, cut)

    rows = year(day.year)
    if day.month <= 5 and not any(r.kind == "earnings" for r in rows):
        rows.extend(s for s in year(day.year - 1) if s.kind not in {r.kind for r in rows})
    return rows


def filing(symbol: str, cut: datetime) -> list[Source]:
    """Use the accepted accession, not later amendments in today's companyfacts file."""
    tickers = get("https://www.sec.gov/files/company_tickers.json")
    company = next(
        (x for x in tickers.values() if str(x.get("ticker", "")).upper() == symbol), None
    )
    if not company:
        return []
    cik = int(company["cik_str"])
    hist = get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")["filings"]["recent"]
    for i, form in enumerate(hist["form"]):
        if form not in ("10-K", "10-Q", "20-F"):
            continue
        when = datetime.fromisoformat(hist["acceptanceDateTime"][i])
        if not when.tzinfo or when >= cut or (cut - when).days > 200:
            continue
        num = hist["accessionNumber"][i]
        period = hist["reportDate"][i]
        fields = get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json")["facts"].get(
            "us-gaap", {}
        )
        parts = []
        for name, options, unit in (
            (
                "revenue",
                [
                    "RevenueFromContractWithCustomerExcludingAssessedTax",
                    "Revenues",
                    "SalesRevenueNet",
                ],
                "USD",
            ),
            ("net income", ["NetIncomeLoss", "ProfitLoss"], "USD"),
            ("diluted EPS", ["EarningsPerShareDiluted"], "USD/shares"),
        ):
            matches = [
                r
                for k in options
                for r in fields.get(k, {}).get("units", {}).get(unit, [])
                if r.get("accn") == num and r.get("end") == period and r.get("start")
            ]
            if matches:
                selected = max(matches, key=lambda r: r["start"])
                parts.append(f"{name} {selected['val']} {unit} ({selected['start']} to {period})")
        if not parts:
            return []
        link = f"https://www.sec.gov/Archives/edgar/data/{cik}/{num.replace('-', '')}/{hist['primaryDocument'][i]}"
        return [
            Source(
                kind="earnings",
                provider="SEC EDGAR",
                period=str(period),
                basis="filing USD",
                published=when,
                title=f"{symbol} · {form} · {period}",
                extract=". ".join(parts),
                url=link,
            )
        ]
    return []


def historical_eps(symbol: str, cut: datetime) -> list[Source]:
    url = f"https://www.alphaquery.com/stock/{symbol}/earnings-history"
    result = issuer_archive.eps_table(fetch(url, 1_000_000).decode("utf8", "replace"), symbol, cut)
    if not result:
        return []
    when, eps = result
    return [
        Source(
            kind="earnings",
            provider="AlphaQuery · historical EPS",
            precision="date",
            basis="secondary EPS",
            published=when,
            title=f"{symbol} · Historical EPS · {when.date()}",
            extract=f"Secondary source, EPS only. Reported diluted EPS before non-recurring items {eps}. Historical series can be split-adjusted. No revenue, margins or outlook supplied.",
            url=url,
        )
    ]


def relevant_headline(title: str) -> bool:
    return not re.search(
        r"\b(?:calls?|puts?)\s*\(|\b[A-Z.]{1,10}\d{6}[CP]\d{8}\b|stock price,? news|quote & history|options chain|could (?:still )?be a bargain|undervalued|overvalued|should you|best stocks|target price|to buy|to sell|buy now|prediction|forecast|analyst rating|buy the dip|is it time to|price history",
        title,
        re.I,
    )


def headlines(symbol: str, cut: datetime) -> list[Source]:
    # RSS summaries are discovery only. Same-day entries without trustworthy times are excluded.
    day = cut.astimezone(NY).date()
    q = f'"{symbol}" stock after:{day - timedelta(days=12)} before:{day}'
    url = "https://news.google.com/rss/search?" + urlencode(
        {"q": q, "hl": "en-US", "gl": "US", "ceid": "US:en"}
    )
    raw = fetch(url, 1_000_000)
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        return []
    result = []
    for node in ET.fromstring(raw).findall("channel/item"):
        title = plain(node.findtext("title") or "")[:210]
        link = node.findtext("link") or ""
        if urlsplit(link).netloc != "news.google.com" or not link.startswith("https://"):
            continue
        try:
            when = parsedate_to_datetime(node.findtext("pubDate") or "")
        except (ValueError, TypeError):
            continue
        if not when.tzinfo or not 1 <= (day - when.astimezone(NY).date()).days <= 12:
            continue
        if not re.search(r"\b" + re.escape(symbol) + r"\b", title) or not relevant_headline(title):
            continue
        result.append(
            Source(
                kind="news",
                provider="Google News · " + (node.findtext("source") or "")[:50],
                published=when,
                title=title,
                extract="Unverified headline only. Do not treat this as company disclosure.",
                url=link,
            )
        )
    return sorted(result, key=lambda r: r.published, reverse=True)[:2]


def collect(
    symbol: str, cut: datetime, fill: D, existing: Evidence | None = None, *, days: int = 49
) -> Evidence:
    if not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,13}", symbol) or cut.tzinfo is None:
        raise ValueError("invalid scope")

    def safe(name: str) -> list[Source]:
        try:
            if name == "market":
                return (
                    market(symbol, cut, fill, days=days) if days > 49 else market(symbol, cut, fill)
                )
            if name == "benchmark":
                return (
                    market("SPY", cut, None, days=days) if days > 49 else market("SPY", cut, None)
                )
            if name == "issuer":
                host = issuer_host(symbol)
                return issuer(host[0], cut, host[1]) if host else []
            if name == "filing":
                try:
                    direct = filing(symbol, cut)
                except (OSError, ValueError, TypeError, KeyError, IndexError):
                    direct = []
                return direct or historical_eps(symbol, cut)
            return headlines(symbol, cut)
        except Exception as e:
            logging.getLogger("yukiview").warning(
                "Public source unavailable: %s (%s)", name, type(e).__name__
            )
            return []

    kinds = ["market", "earnings", "news", "calendar"]
    if symbol != "SPY":
        kinds.append("benchmark")
    sources = (
        [
            x
            for x in existing.sources
            if x.published < cut
            if x.kind != "news"
            or not x.provider.startswith("Google News")
            or relevant_headline(x.title)
        ]
        if existing
        else []
    )

    def needed(kind: str) -> bool:
        return kind in kinds and not any(
            s.kind == kind and (kind != "news" or not s.provider.startswith("Google News"))
            for s in sources
        )

    with ThreadPoolExecutor(max_workers=3) as pool:
        price = pool.submit(safe, "market") if needed("market") else None
        index = pool.submit(safe, "benchmark") if needed("benchmark") else None
        if any(needed(k) for k in ("calendar", "earnings", "news")):
            sources.extend(r for r in safe("issuer") if r.published < cut and needed(r.kind))
        tasks = []
        if needed("earnings"):
            tasks.append(pool.submit(safe, "filing"))
        if needed("news") and not any(x.kind == "news" for x in sources):
            tasks.append(pool.submit(safe, "news"))
        if price:
            sources = price.result() + sources
        sources.extend(s for task in tasks for s in task.result())
        if index:
            sources.extend(index.result())
    unique = []
    news_titles: set[str] = set()
    news_urls: set[str] = set()
    has_verified = any(
        x.kind == "news" and not x.provider.startswith("Google News") and x.published < cut
        for x in sources
    )
    for row in sources:
        if row.published >= cut:
            continue
        if row.kind == "news":
            if has_verified and row.provider.startswith("Google News"):
                continue
            title = re.sub(r"[^a-z0-9一-鿿]", "", row.title.lower())
            url = row.url.partition("?")[0].partition("#")[0]
            if (title and title in news_titles) or url in news_urls:
                continue
            news_titles.add(title)
            news_urls.add(url)
        unique.append(row)
    sources = unique
    equity = next((s for s in sources if s.kind == "market"), None)
    if equity:
        sources = [s for s in sources if s.kind != "benchmark" or s.published == equity.published]
    return Evidence(
        sources=sources,
        flags=[k for k in kinds if needed(k)],
        checked=datetime.now(UTC),
        sector=existing.sector if existing else None,
        sector_symbol=existing.sector_symbol if existing else None,
    )


def extend_sessions(
    pack: Evidence,
    symbol: str,
    cut: datetime,
    fill: D,
    sector: str | None,
    *,
    days: int = 49,
    refresh_before: date | None = None,
) -> Evidence:
    """Only on an explicit source request. Use the same daily chart for all earlier actions."""

    def chart(ticker: str, price: D | None) -> Source | None:
        try:
            values = (
                market(ticker, cut, price, days=days) if days > 49 else market(ticker, cut, price)
            )
        except (OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError):
            return None
        return next((x for x in values if x.published < cut and x.sessions), None)

    for i, source in enumerate(pack.sources):
        if (
            source.kind not in ("market", "benchmark")
            or (
                source.sessions
                and (refresh_before is None or min(x.day for x in source.sessions) < refresh_before)
            )
            or source.provider != "Yahoo Finance"
        ):
            continue
        # Older cached summaries did not keep the adjacent bar dates.
        if source.kind == "market":
            extra = chart(symbol, fill)
        else:
            extra = chart("SPY", None)
        if extra and extra.published == source.published:
            pack.sources[i] = extra
    if not sector or sector != pack.sector_symbol:
        pack.sector = None
        pack.sector_symbol = None
    if sector and (
        pack.sector is None
        or (refresh_before and not any(x.day < refresh_before for x in pack.sector.sessions))
    ):
        updated = chart(sector, None)
        if updated:
            pack.sector = updated
            pack.sector_symbol = sector
    return pack
