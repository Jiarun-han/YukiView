"""Only closed, earlier rounds can explain repetition. No external I/O."""

import json
from datetime import timedelta

from app.services import account_habits as ah
from app.services import review_history as rh
from tests.test_review_reasoning import T, chain


def setup_history(rounds):
    pairs = []
    for j, spec in enumerate(rounds):
        start = -86400 * (j + 3)
        rows = chain([(start + t, q, p) for t, q, p in spec])
        pairs.extend((f"CASE{j}", row) for row in rows)
    closed = tuple(reversed(rh.rounds(pairs, T + timedelta(days=2))))
    return rh.Index((), tuple(x.at for x in closed), closed)


def test_matching_uses_context_before_response_and_no_future_result():
    prefix = [(0, 5, 100), (500, 2, 85)]
    take = prefix + [(700, -2, 99)]
    cases = [
        take + [(900, -5, 90)],
        take + [(900, -5, 112)],
        take + [(900, 1, 93), (1000, -6, 89)],
        prefix + [(700, -7, 99)],
        prefix + [(700, -7, 84)],
        [(0, 5, 100), (500, 2, 108), (700, -2, 109), (900, -5, 93)],
    ]
    idx = setup_history(cases)
    profile = ah.profile(idx, chain(take), "OTHER", False)
    hit = profile.path
    assert hit and hit.action == "restore" and hit.step == 3
    assert (hit.same, hit.situations, hit.stocks) == (3, 4, 3)
    assert hit.repeat and hit.below == hit.above == 1 and hit.measured == 2
    assert hit.opposite_n == 1 and hit.opposite_same == 0
    assert hit.against and hit.supporting
    assert hit.prior and hit.prior.step == 2 and hit.prior.action == "add_lower"
    assert not any("CASE" in json.dumps(x) for x in ah.selected(profile, 3).values())
    exit = ah.profile(idx, chain(prefix + [(700, -7, 99)]), "OTHER", False).path
    assert exit and exit.situations == 4 and exit.same == 1 and exit.action == "exit"
    assert exit.opposite_n == exit.opposite_same == 1
    assert not exit.repeat and exit.measured == 0
    assert exit.below == 0 and exit.above == 0


def test_one_vote_per_round_no_inference_from_current_or_open_round():
    prefix = [(0, 10, 20), (600, 1, 16)]
    idx = setup_history([prefix + [(800, 1, 15), (900, 1, 14), (1000, -13, 13)], prefix])
    x = ah.profile(idx, chain(prefix), "OTHER", False).path
    assert x and x.same == 1 and x.situations == 1 and x.measured == 0 and not x.repeat
    # Round with an exit exactly at the new opening is ineligible.
    idx = setup_history([[(0, 10, 20), (600, 1, 16), (3 * 86400, -11, 25)]])
    before = ah.profile(idx, chain(prefix), "OTHER", False)
    assert before.closed == 0 and before.path and before.path.situations == 0


def test_split_sensitivity_does_not_turn_partial_fill_into_averaging():
    spec = [(0, 5, 25), (50, 1, 24.99), (130, -6, 23)]
    idx = setup_history([spec] * 4)
    h = ah.profile(idx, chain(spec), "OTHER", False)
    assert h.path and h.path.prior and h.path.prior.action == "possible_split"
    assert "after_lower" not in h.path.context
    assert h.path.sensitive and h.path.losses == 4 and h.path.measured == 0
    assert h.path.supporting is None and h.path.against is None


def test_same_day_reopen_is_observed_at_entry_not_inferred_from_its_result():
    idx = setup_history([[(0, 4, 20), (400, -4, 19)]] * 4)
    hit = ah.profile(idx, chain([(0, 3, 10)]), "OTHER", True).path
    assert hit and hit.action == "reopen" and hit.same == 0 and not hit.repeat


def test_price_blending_only_uses_the_prefix_and_distinguishes_earlier_adds():
    from app.services import behavior_paths as paths
    from app.services import review_episodes as ep

    spec = [(0, 5, 50), (20, 2, 49.94), (400, 2, 48), (540, 2, 47.95), (720, -2, 50), (930, -9, 48)]
    steps = chain(spec)
    events = paths.events(steps, False)
    for j in range(len(steps)):
        prefix = paths.events(steps[: j + 1], False)
        assert events[j] == prefix[-1]
        grouped = ep.lower_events(ep.legs(steps[:j], True))
        if j:
            assert ("after_lower" in events[j].context) == bool(grouped)
    assert events[-1].sensitive and events[-1].action == "exit"


def test_opposite_directions_are_disjoint_when_price_crosses_in_a_round():
    seq = [(0, 8, 50), (400, 3, 44), (620, -1, 48), (850, -1, 39), (980, -1, 55), (1800, -8, 56)]
    idx = setup_history([seq])
    p = ah.profile(idx, chain(seq[:3] + [(850, -1, 54)]), "OTHER", False).path
    assert p and p.situations == 0 and p.opposite_n == p.opposite_same == 1
