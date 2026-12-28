"""Read dated company announcements or a secondary historical EPS table."""

import re
from collections.abc import Callable
from datetime import date, datetime, time, timedelta
from html import unescape
from urllib.parse import urljoin, urlsplit

from app.domain.csv_import import NY

Read = Callable[[str], str]


def fiscal_event(text: str, published: date, cutoff: date) -> date | None:
    pattern = r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},\s+20\d\d"
    # First announced future date, even if it is now past. Never use a later
    # conference in the same release as a substitute for an expired event.
    for token in re.findall(pattern, text, flags=re.I):
        month, rest = token.split(maxsplit=1)
        try:
            event = datetime.strptime(month[:3] + " " + rest, "%b %d, %Y").date()
        except ValueError:
            continue
        if event > published:
            return event if cutoff <= event <= cutoff + timedelta(days=65) else None
    return None


def _links(host: str, feed: str, cut: datetime, read: Read) -> list[tuple[datetime, str, str]]:
    day = cut.astimezone(NY).date()
    base = "https://" + host
    entries = []
    if feed == "dated-sitemap":
        for href in re.findall(r"<loc>([^<]+)</loc>", read(base + "/sitemap.xml")):
            path = urlsplit(href).path
            m = re.search(r"/(\d{4}-\d{1,2}-\d{1,2})-([a-zA-Z0-9-]+)$", path)
            if not m or "/press-releases/" not in path:
                continue
            try:
                dt = datetime.strptime(m[1], "%Y-%m-%d").date()
            except ValueError:
                continue
            # A date alone is not enough for same-day use.
            if 1 <= (day - dt).days <= 185:
                entries.append(
                    (datetime.combine(dt, time(23, 59, 59), NY), m[2].replace("-", " "), href)
                )
    if feed == "ir-archive":
        for page in range(1, 7):
            url = base + "/news-events/press-releases" + (f"?page={page}" if page > 1 else "")
            records = re.findall(r"<article\b[^>]*>(.*?)</article>", read(url), re.I | re.S)
            if not records:
                break
            oldest = day
            for record in records:
                a = re.search(
                    r'<a\s[^>]*href="([^"]+/detail/[^"]+)"[^>]*>(.*?)</a>', record, re.I | re.S
                )
                m = re.search(
                    r'<time[^>]*datetime="([^"]+)"[^>]*>[^<]*\b(EST|EDT)\s*</time>', record, re.I
                )
                if not a or not m:
                    continue
                try:
                    when = datetime.fromisoformat(m[1])
                except ValueError:
                    continue
                if when.tzinfo is None:
                    when = when.replace(tzinfo=NY)
                when = when.astimezone(NY)
                oldest = min(oldest, when.date())
                if when < cut and (day - when.date()).days <= 185 and when.tzname() == m[2]:
                    entries.append((when, unescape(a[2]).strip(), urljoin(base, a[1])))
            if oldest < day - timedelta(days=185) or any(
                _kind(t) == "earnings" for _, t, _ in entries
            ):
                break
    return sorted(entries, reverse=True)


def _kind(title: str) -> str:
    if re.search(r"\b(?:quarter|earnings|results|q[1-4])\b", title, re.I):
        if re.search(
            r"\b(?:to report|will report|to announce|schedules?|to release)\b", title, re.I
        ):
            return "calendar"
        if re.search(r"\b(?:reports|announces|releases)\b", title, re.I):
            return "earnings"
    return "news"


def read_archive(
    host: str, feed: str, cut: datetime, read: Read, plain: Callable[[str], str]
) -> list[dict[str, str]]:
    day = cut.astimezone(NY).date()
    found: set[str] = set()
    releases = []
    for when, title, url in _links(host, feed, cut, read):
        kind = _kind(title)
        if kind in found or (kind == "news" and (day - when.date()).days > 10):
            continue
        if urlsplit(url).netloc != host or not url.startswith("https://") or "\\" in url:
            continue
        if kind == "calendar" and (day - when.date()).days > 65:
            continue
        try:
            doc = read(url)
        except (OSError, ValueError):
            continue
        page = plain(doc)
        date_text = re.search(
            when.strftime("%B") + r"\s+0?" + str(when.day) + ", " + str(when.year), page, re.I
        )
        if feed == "dated-sitemap" and not date_text:
            continue
        if date_text:
            page = page[date_text.start() :]
        heading = re.search(r"<title[^>]*>(.*?)</title>", doc, re.S | re.I)
        if heading and feed == "dated-sitemap":
            title = plain(heading[1]).split(" | ")[0]
        if kind == "earnings" and not re.search(
            r"\b(?:revenue|sales|income|earnings)\b", page[:4000], re.I
        ):
            continue
        if kind == "calendar" and not fiscal_event(page[:1000], when.date(), day):
            continue
        found.add(kind)
        releases.append(
            {
                "PressReleaseDate": when.strftime("%m/%d/%Y %H:%M:%S"),
                "Headline": title,
                "Body": page[:24000],
                "LinkToDetailPage": url,
            }
        )
    return releases


def eps_table(doc: str, symbol: str, cut: datetime) -> tuple[datetime, str] | None:
    """Historical third-party EPS only. Ignore the current price, outlook and future rows."""
    if not re.search(r"\(" + re.escape(symbol) + r"\)\s*-\s*Earnings History", doc, re.I):
        return None
    day = cut.astimezone(NY).date()
    result = []
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", doc, re.S | re.I):
        cells = [c.strip() for c in re.findall(r"<td\b[^>]*>([^<]+)</td>", tr, re.I)]
        if len(cells) != 4 or not re.fullmatch(r"\$?-?\$?\d+(?:\.\d+)?", cells[-1]):
            continue
        try:
            released = date.fromisoformat(cells[0])
        except ValueError:
            continue
        if 1 <= (day - released).days <= 185:
            result.append((datetime.combine(released, time(23, 59, 59), NY), cells[-1]))
    return max(result) if result else None
