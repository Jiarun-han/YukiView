"""Price comparisons in the UI come from the snapshot, never the model's arithmetic."""

import re
from decimal import Decimal as D

from app.services.public_context import Evidence


def _value(text: str, prefix: str) -> D | None:
    number = re.search(re.escape(prefix) + r" ([+-]\d+\.\d+)%", text)
    return D(number[1]) if number else None


def _movement(value: D, zh: bool) -> str:
    if not value:
        return "持平" if zh else "was flat"
    verb = ("上涨" if value > 0 else "下跌") if zh else ("rose " if value > 0 else "fell ")
    return f"{verb}{abs(value)}%"


def comparison(pack: Evidence, zh: bool) -> str:
    stock = next((x for x in pack.sources if x.kind == "market"), None)
    if stock is None:
        return ""
    prior = _value(stock.extract, "Prior session")
    if prior is None:
        return ""
    index = next(
        (x for x in pack.sources if x.kind == "benchmark" and x.published == stock.published), None
    )
    broad = _value(index.extract, "Prior session") if index else None
    move = _movement(prior, zh)
    text = f"前一交易日，个股{move}" if zh else f"In the prior session the stock {move}"
    if broad is not None:
        market = _movement(broad, zh)
        text += (
            f"，同期标普 500 ETF（SPY）{market}" if zh else f" while the S&P 500 ETF (SPY) {market}"
        )
        if abs(prior - broad) > D("0.02"):
            text += (
                ("，个股弱于大盘" if prior < broad else "，个股强于大盘")
                if zh
                else (
                    ", underperforming the market"
                    if prior < broad
                    else ", outperforming the market"
                )
            )
    text += "。" if zh else ". "
    gap = _value(stock.extract, "Execution vs prior close")
    if gap is None:
        return text.strip()
    if not gap:
        return text + ("成交价与前收基本持平。" if zh else "The fill was near the previous close.")
    direction = ("高于" if gap > 0 else "低于") if zh else ("above" if gap > 0 else "below")
    text += (
        f"成交价{direction}前收 {abs(gap)}%"
        if zh
        else f"The fill was {abs(gap)}% {direction} the previous close"
    )
    # Chain the two returns. Don't make a directional claim near rounding boundaries.
    net = prior + gap + prior * gap / 100
    if prior < 0 < gap and net < D("-0.02"):
        text += "，只收复了前一天的部分跌幅" if zh else ", recovering only part of the prior loss"
    elif prior > 0 > gap and net > D("0.02"):
        text += "，只回吐了前一天的部分涨幅" if zh else ", giving back just part of the prior gain"
    elif prior < 0 < gap and net > D("0.02"):
        text += "，已收复前一天的跌幅" if zh else ", more than reversing the prior loss"
    elif prior > 0 > gap and net < D("-0.02"):
        text += "，已回吐前一天的全部涨幅" if zh else ", erasing the prior gain"
    return text + ("。" if zh else ".")


# Older reports mixed company commentary and free-form price comparisons.
# Drop entire price sentences, including contradictions within a sentence.
_PRICE = re.compile(
    r"前收|前一交易日|昨日收盘|前日收盘|昨收|大盘|前一天股价|(?:previous|prior|last|yesterday.s) (?:day.s |session.s )?(?:close|session)|broad market|(?:the )?trade price|execution price|SPY\b",
    re.I,
)


def has_price_claim(text: str) -> bool:
    return bool(_PRICE.search(text) and re.search(r"\d+(?:\.\d+)?%", text))


def reasoning(original: str, pack: Evidence, zh: bool) -> tuple[str, bool]:
    intro = comparison(pack, zh)
    parts = re.split(r"(?<=[。！？])|(?<=[.!?])\s+", original.strip())
    kept = [p.strip() for p in parts if p.strip() and not _PRICE.search(p)]
    replaced = any(_PRICE.search(p) for p in parts)
    if replaced:
        # Keep the first self-contained business explanation. Avoid carrying over
        # subsequent fragments whose context was removed.
        kept = kept[:1] + [
            sentence for sentence in kept[1:] if re.search(r"\d+(?:\.\d+)?%", sentence)
        ]
    business = ("" if zh else " ").join(kept)
    value = "\n".join(x for x in [intro, business] if x)
    if not value:
        value = (
            "缺少可核实的行情，无法判断价格强弱。"
            if zh
            else "No verified prices were available to assess the move."
        )
    return value, replaced


def qualified(text: str) -> str:
    # Sources are a bounded sample. We cannot assert there was only one story.
    text = re.sub(r"(?:唯一当日|当日唯一(?:的)?|当天唯一(?:的)?)消息", "当时查到的公告", text)
    return re.sub(
        r"(?:the day['’]s only news|the only news (?:that day|today))",
        "the available announcement",
        text,
        flags=re.I,
    )
