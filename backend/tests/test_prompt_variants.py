"""Prompt routing is independent of any portfolio or installed model."""

from uuid import uuid4

import pytest

from app.domain.csv_import import digest
from app.models.bench import Case
from app.services import benchmark as bench
from app.services.assistant import DAILY_SYSTEM, SYSTEM, Selection, selection_schema
from app.services.regression import key_for


def test_c_uses_only_original_evidence_without_example_aliases(monkeypatch):
    original = {"system": SYSTEM, "tools": [], "task": "Review"}
    frozen = Case(candidate_id=uuid4(), model_input=original, input_hash=digest(original))
    seen = []

    def capture(bundle, schema):
        seen.append(bundle)
        return {}, {}

    monkeypatch.setattr(bench, "complete", capture)
    variants = bench.variants_for([frozen])
    assert variants == ("baseline", "revised", "no_examples")
    for variant in variants:
        assert bench.grade(frozen, variant, "local")[:2] == ("invalid", "format")
    assert seen == [
        original,
        dict(original, system=SYSTEM + bench.PROMPT_B),
        dict(original, system=SYSTEM.replace(" (D1, N1 etc)", "")),
    ]
    assert digest(frozen.model_input) == frozen.input_hash
    old = key_for(bench.config_key("local", "baseline"), 1)
    new = {key_for(bench.config_key("local", v, variants), 1) for v in variants}
    assert len(new) == 1 and old not in new


def test_no_noop_c_or_unknown_variants():
    original = {"system": SYSTEM.replace(" (D1, N1 etc)", "")}
    case = Case(candidate_id=uuid4(), model_input=original, input_hash=digest(original))
    assert bench.variants_for([case]) == ("baseline", "revised")
    for variant in ("no_examples", "typo"):
        with pytest.raises(ValueError, match="Unsupported variant"):
            bench.grade(case, variant, "local")
    with pytest.raises(ValueError, match="requires the local model"):
        bench.grade(case, "baseline", "fixed")


def test_daily_choices_are_bound_to_frozen_evidence():
    quality = dict(quality_status="verified", blocked=False, reconstructed_quantity="0")
    bundle = dict(
        system=DAILY_SYSTEM,
        task="Review view: then",
        tools=[dict(result=dict(quality=quality)), dict(result={}), dict(result={})],
    )

    def options():
        schema = selection_schema(bundle).model_json_schema()
        return {
            key: spec["enum"]
            for key, spec in schema["properties"].items()
            if "enum" in spec and key != "question"
        }

    assert options() == dict(
        balance=["0"], document_id=["none"], note_id=["none"], motive_id=["none"]
    )
    quality["blocked"] = True
    assert options()["balance"] == ["unknown"]
    quality.update(blocked=False, quality_status="unverified")
    assert options()["balance"] == ["unknown"]
    bundle["tools"][1]["result"] = {"D1": {"when": "later"}, "D2": {"when": "before"}}
    bundle["tools"][2]["result"] = {"N1": {"eligible": False}, "N2": {"eligible": True}}
    assert options()["document_id"] == ["none", "D2"]
    assert options()["motive_id"] == ["none", "N2"]
    assert options()["note_id"] == ["none", "N1", "N2"]
    bundle["task"] = "Review view: later"
    assert options()["document_id"] == ["none", "D1", "D2"]
    for raw in (SYSTEM, SYSTEM + bench.PROMPT_B, SYSTEM.replace(" (D1, N1 etc)", "")):
        assert selection_schema({"system": raw}) is Selection
