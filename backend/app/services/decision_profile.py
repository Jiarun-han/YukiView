"""Join the historical account snapshot to one decision. Only coarse aggregates go on the wire."""

import re
from typing import Any

from app.domain.csv_import import digest
from app.services import account_habits as ah
from app.services import behavior_paths as paths
from app.services import review_history as rh


def topic_for(x: paths.PathSummary) -> rh.Topic | None:
    if x.action in ("entry", "reopen"):
        return "reopen"
    if x.action == "add_lower":
        return "lower"
    if x.action == "add_other":
        return "add"
    if x.context[0] == "sale":
        return "trim"
    return None


BASE_LABEL = {
    "trim": "staged exits / closed rounds",
    "reopen": "same-day reentries / known entries",
    "lower": "lower buys / rounds with adds",
    "add": "added / closed rounds",
}


def _base(profile: rh.HabitProfile, point: paths.PathSummary) -> str:
    topic = topic_for(point)
    if topic is None:
        return "possible split"
    t = next(v for v in profile.trends if v.topic == topic)
    if not t.eligible:
        return "no eligible rounds"
    description = f"{BASE_LABEL[topic]} {t.count}/{t.eligible}"
    if (t.grouped_count, t.grouped_eligible) != (t.count, t.eligible):
        description += f", grouping fills {t.grouped_count}/{t.grouped_eligible}"
    if t.comparable:
        description += f", last30 {t.recent}/{t.recent_eligible}"
    return description


def _comparison(p: paths.PathSummary) -> dict[str, Any]:
    x: dict[str, Any] = dict(step=p.step, action=p.action, same=p.same, situations=p.situations)
    if p.same:
        x.update(stocks=p.stocks, round_losses=p.losses, repeat=p.repeat)
    if p.same and p.contrast:
        c = p.contrast
        x["loss_rate_vs_other_choices"] = c.state
        if c.other:
            x["peer_round_losses"] = f"{c.other_losses}/{c.other}"
    if p.opposite_n:
        # Keep the SAME action, change both price references. No implied inverse trade.
        x["same_action_when"] = (
            "above cost and last buy" if "below_cost" in p.context else "below cost and last buy"
        )
        x["opposite"] = [p.opposite_same, p.opposite_n]
    if p.measured:
        x["later_avg_sale_vs_fill_no_more_buys"] = dict(n=p.measured, above=p.above, below=p.below)
    return x


def evidence(a: ah.AccountHabits | None, step: int) -> dict[str, Any]:
    if not a or not a.path or a.path.step != step or not a.baseline:
        return {"missing": "no_history"}
    x = a.path
    out: dict[str, Any] = {"pre_entry_rounds": a.closed, "path": _comparison(x)}
    if a.primary:
        # A robust historical drag is at most a reason to investigate this *side*.
        # A final sale following a trim cannot use a single-exit comparison.
        sig = a.primary
        if (
            ah.attribution(sig, a) == "consistent_association"
            and not (x.action == "exit" and "after_sale" in x.context)
            and x.action != "possible_split"
        ):
            worse = (sig.consistency == "lower") == (sig.selected_side == "matches")
            out["whole_round_link"] = (
                ("lower" if worse else "higher")
                + " paired gross return: "
                + ("second" if sig.selected_side == "others" else "first")
                + " group of "
                + ah.DESCRIPTIONS[sig.comparison.topic]
            )
    if a.interpretation and a.interpretation.bundles:
        out["possible_splits"] = [[b.first, b.last] for b in a.interpretation.bundles]
    if step == 1 and a.smaller_openings is not None:
        out["smaller_first_outlays"] = a.smaller_openings
    if not a.closed:
        return out
    out["account"] = _base(a.baseline, x)
    if x.prior:
        out["path"]["prior_add"] = _comparison(x.prior)
        out["prior_base"] = _base(a.baseline, x.prior)
    if x.linked:
        out["same_round_pair"] = x.linked.model_dump()
    # Only the selected action is bound to the reference, not the earlier purchase.
    if x.situations:
        out["id"] = digest([a.baseline.key, x.key, step, out])[:12]
    return out


def binding(h: dict[str, Any]) -> dict[str, Any] | None:
    if not h.get("id"):
        return None
    if "account" not in h:  # V7/V8 comparison
        return {k: h[k] for k in ("id", "topic", "step", "n")}
    p = h["path"]
    return dict(
        id=h["id"], topic=p["action"], step=p["step"], n=[p["same"], p["situations"] - p["same"]]
    )


def audit_input(h: dict[str, Any]) -> dict[str, Any]:
    """Recover typed aliases for old checks without modifying either saved input."""
    if "account" not in h:
        return h

    def normalize(x: dict[str, Any]) -> dict[str, Any]:
        result = dict(x)
        if "opposite" in x:
            result["same_flipped_cost_buy"] = x["opposite"]
        if "later_avg_sale_vs_fill_no_more_buys" in x:
            result["later_sales_vs_fill_no_rebuy"] = x["later_avg_sale_vs_fill_no_more_buys"]
        if "prior_add" in x:
            result["prior_add"] = normalize(x["prior_add"])
        return result

    return {**h, **(binding(h) or {}), "path": normalize(h["path"])}


def sample_pairs(h: dict[str, Any]) -> set[tuple[int, int]]:
    linked = h.get("same_round_pair")
    ratios = {
        (int(a), int(b))
        for key in ("account", "prior_base")
        for a, b in re.findall(r"(\d+)/(\d+)", h.get(key, ""))
    }
    path = h.get("path", {})
    for sample in (path, path.get("prior_add", {})):
        if sample.get("peer_round_losses"):
            x, y = sample["peer_round_losses"].split("/")
            ratios.add((int(x), int(y)))
    if linked and linked["eligible"]:
        ratios.add((linked["count"], linked["eligible"]))
        if linked["count"]:
            ratios.add((linked["losses"], linked["count"]))
    return ratios


def sample_numbers(h: dict[str, Any]) -> set[int]:
    return {n for pair in sample_pairs(h) for n in pair}
