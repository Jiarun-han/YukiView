"""Synthetic audit cases. No sample transactions are loaded by the application."""

from datetime import UTC, datetime
from fractions import Fraction
from uuid import uuid4

import pytest

from app.schemas.coach import Execution
from app.services.deepseek import Interpretation
from app.services.exposure import analyze, bounded, third_groups, trial
from app.services.reading import audit


def fills(*legs: tuple[int, str]) -> list[Execution]:
    qty = 0
    rows = []
    for size, price in legs:
        qty += size
        rows.append(
            Execution(
                id=uuid4(),
                decision=uuid4(),
                at=datetime.now(UTC),
                side="BUY" if size > 0 else "SELL",
                price=price,
                shares=str(abs(size)),
                balance=str(qty),
                amount=None,
                gap=None,
            )
        )
    return rows


def test_partial_sales_release_budget_and_conserve_attribution() -> None:
    rows = fills((2, "10"), (-1, "11"), (1, "8"), (2, "6"), (-2, "5"), (-2, "7"))
    story = analyze(rows, "A")
    assert [r.contribution for r in story.purchases] == ["-3.00", "-2.00", "0.00"]
    assert story.purchases[-1].mark_before == "-6.00"
    assert (story.net, story.adds, story.beyond_two) == ("-5.00", "-2.00", "0.00")
    assert (story.first_unit_cost, story.peak_unit_cost, story.peak_shares) == (
        "10.00",
        "7.50",
        "4.00",
    )
    assert story.stress == []
    result = bounded(rows, "A", Fraction(1))
    assert result and (result.first_hit, result.before, result.allowed) == (3, "18.00", "2.00")
    assert result.modeled == result.original == "-5.00"
    assert bounded(rows, "A", Fraction(2)) is None
    opened = analyze(rows[:-1], "A")
    assert opened.net == "-4.00" and opened.stress[0] == "-9.00"
    assert not opened.adds and all(r.contribution is None for r in opened.purchases)
    with pytest.raises(ValueError):
        bounded(rows[:-1], "A", Fraction(1))
    with pytest.raises(ValueError):
        bounded(rows, "A", Fraction(0))


def test_open_stress_rounds_half_cent_away_from_zero() -> None:
    row = analyze(fills((1, "10.10")), "B")
    assert len(row.stress) == 31 and row.stress[5] == "-0.51"
    rows = fills((1, "10"), (1, "9"), (-2, "8"))
    rows[0].amount = "10.02"
    rows[-1].amount = "15.98"
    story = analyze(rows, "B")
    assert story.net == "-3.04"
    assert story.purchases[1].mark_before == "-1.02"
    assert story.adds == "-1.01"


def test_rule_shows_the_cost_of_missed_winners() -> None:
    loss = fills((1, "10"), (2, "10"), (-3, "5"))
    profit = fills((1, "10"), (2, "10"), (-3, "12"))
    rule = trial([("C", profit), ("D", loss)], Fraction(2), set())
    assert (rule.affected, rule.better, rule.worse) == (2, 1, 1)
    assert (rule.change, rule.without_best) == ("3.00", "-2.00")
    assert [r.symbol for r in rule.examples] == ["D", "C"]


def answer(line: str) -> Interpretation:
    return Interpretation(
        verdict="Test observation",
        explanation=line,
        challenge="No alternate claim.",
        experiment="Review the budget, then sell all after three days.",
        evidence=["clip_n", "clip_help"],
    )


def test_separate_verified_excerpt_from_unsupported_model_instructions() -> None:
    data = {
        "tail_n": "3",
        "clip_n": "9",
        "clip_help": "6",
        "clip_hurt": "3",
        "retained_pct": "8.50",
        "tail_add_loss_pct": "56.25",
    }
    line = "持仓上限触发9轮，6轮改善、3轮变差，去掉最好的一轮后只剩8.50%。"
    result = audit(data, answer(line + "另有六天后直接退出的建议。"))
    assert result.analysis == line and result.action == "budget"
    for altered in [
        line.replace("9轮", "10轮"),
        line.replace("6轮改善、3轮变差", "3轮改善、6轮变差"),
        line.replace("8.50%", "9%"),
        line.replace("。", "，立即卖光。"),
    ]:
        assert audit(data, answer(altered)).analysis is None
    tail = {k: v for k, v in data.items() if k != "retained_pct"}
    assert audit(tail, answer("亏损最大的3轮里，追加部分占净亏的56.25%。")).basis == "adds"
    assert audit({}, answer("Buy more now to lower your cost.")).analysis is None


def test_single_cycle_must_agree_with_the_sign_of_the_first_purchase() -> None:
    data = {
        "buys": "4",
        "underwater_count": "2",
        "first_result": "negative",
        "cycle_realized": "negative",
        "added_result": "negative",
        "add_loss_pct": "60.00",
    }
    line = "首笔亏损，追加买入占这轮净亏的60.00%。"
    assert audit(data, answer(line)).analysis == line
    assert audit(data, answer(line.replace("首笔亏损", "首笔盈利"))).analysis is None
    assert audit(data, answer(line.replace("60.00", "61.00"))).analysis is None


def test_third_buy_mark_excludes_realized_cash_and_subsequent_outcome() -> None:
    a = fills((2, "10"), (-1, "30"), (1, "8"), (1, "7"), (-3, "9"))
    b = fills((1, "10"), (1, "9"), (1, "12"), (-3, "11"))
    c = fills((1, "9"), (1, "7"), (1, "8"), (-3, "8"))
    d = fills((1, "10"), (1, "9"), (1, "8"), (-3, "4"))
    groups = third_groups([("A", a), ("B", b), ("C", c), ("D", d)])
    assert [(g.state, g.cycles, g.negative, g.net) for g in groups] == [
        ("loss", 2, 1, "-2.00"),
        ("gain", 1, 1, "-1.00"),
        ("flat", 1, 0, "0.00"),
    ]
    assert groups[0].symbol == "D" and groups[0].without_worst == "2.00"
