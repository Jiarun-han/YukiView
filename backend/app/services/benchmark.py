"""Offline review, freeze at the model boundary, replay without fetching current data."""

from datetime import UTC, datetime
from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.csv_import import digest
from app.models import Ledger
from app.models.agent import Run, Tool
from app.models.bench import Candidate, Case, Suite
from app.models.positions import Revision
from app.services.assistant import (
    PROMPT_C_REMOVE,
    nominate,
    parse_selection,
    selection_schema,
    validate,
)
from app.services.history import scope
from app.services.inference import MODEL, PARAMS, Data, complete
from app.services.memory import own

AB = ("baseline", "revised")
ABC = (*AB, "no_examples")
ABC_VERSION = "instruct-2507-abc-v1"
PROMPT_B = " Double-check blocked status. Never return a quantity for an unverified balance. Only cite eligible IDs. A later note cannot explain an earlier trade."


def freeze_suite(db: Session, ledger: Ledger, name: str, cases: list[Case]) -> Suite:
    manifest = {
        "cases": [
            {
                "id": str(c.id),
                "hash": c.input_hash,
                "role": c.case_role,
                "group": str(c.pair_key),
                "rubric": digest(c.rubric),
                "split": c.split,
                "source": c.source,
                "behavior": c.behavior,
            }
            for c in cases
        ],
        "rule": "v1",
        "params": PARAMS,
        "prompt_delta": PROMPT_B,
        "model": MODEL,
    }
    if not cases or len({c.input_hash for c in cases}) != len(cases):
        raise ValueError("Duplicate or empty suite")
    for k in {c.pair_key for c in cases}:
        if len({c.split for c in cases if c.pair_key == k}) != 1:
            raise ValueError("Group leakage")
    suite = Suite(
        **scope(ledger),
        name=name,
        version=1,
        manifest=manifest,
        manifest_hash=digest(manifest),
        frozen_at=datetime.now(UTC),
    )
    db.add(suite)
    db.flush()
    return suite


def scan(db: Session, ledger: Ledger) -> None:
    for r in db.scalars(select(Run).filter_by(**scope(ledger))):
        if not r.raw_response or not r.input_snapshot.get("model_input"):
            continue
        error, _, _ = validate(r.input_snapshot, r.raw_response)
        if error:
            nominate(db, r, error)


def approve(db: Session, ledger: Ledger, cid: UUID, accept: bool, reason: str) -> Suite | None:
    c = own(db, ledger, Candidate, cid)
    if c.status != "pending" or not reason.strip():
        raise ValueError("Supply review reason for pending case")
    r = own(db, ledger, Run, c.run_id)
    c.reason = reason
    c.reviewer_id = ledger.owner_id
    c.reviewed_at = datetime.now(UTC)
    if not accept:
        c.status = "rejected"
        return None
    snap = r.input_snapshot
    inp = snap.get("model_input", {})
    tools = list(
        db.scalars(select(Tool).filter_by(**scope(ledger), run_id=r.id).order_by(Tool.seq))
    )
    if (
        not r.raw_response
        or not inp
        or not tools
        or [t.seq for t in tools] != list(range(1, c.cut_seq + 1))
        or own(db, ledger, Revision, r.revision_id).version != r.decision_version
    ):
        raise ValueError("Incomplete trace")
    bundle = dict(
        system=inp["system"],
        task=inp["task"],
        tools=[dict(name=t.tool_name, arguments=t.arguments, result=t.result) for t in tools],
    )
    if digest(bundle) != snap["hash"] or bundle != inp:
        raise ValueError("Trace mismatch")
    if c.behavior == "other":
        raise ValueError("Needs an explicit error category")
    error, _, _ = validate(snap, r.raw_response)
    manual = error is None and c.feedback_id is not None
    if not manual and (
        error
        != {"reconciliation": "number", "temporal": "time", "attribution": "attribution"}[
            c.behavior
        ]
    ):
        raise ValueError("Not a rule-confirmed error. Route for manual evaluation or data repair.")
    q = tools[0].result["quality"]
    if not {"blocked", "quality_status", "reconstructed_quantity"} <= q.keys():
        raise ValueError("Source incomplete")
    c.status = "accepted"
    pair = uuid5(NAMESPACE_URL, f"{ledger.id}/{r.decision_id}")
    version = (
        db.scalar(
            select(func.max(Case.version)).filter_by(
                **scope(ledger), pair_key=pair, behavior=c.behavior
            )
        )
        or 0
    ) + 1
    case = Case(
        **scope(ledger),
        candidate_id=c.id,
        behavior=c.behavior,
        pair_key=pair,
        version=version,
        case_role="challenge",
        split="dev",
        model_input=bundle,
        input_hash=digest(bundle),
        source=snap["source"],
        rubric={"check": c.behavior, "version": "v1", "needs_review": manual},
        frozen_at=datetime.now(UTC),
    )
    db.add(case)
    db.flush()
    return freeze_suite(db, ledger, "trace-" + str(c.id), [case])


def variants_for(cases: list[Case]) -> tuple[str, ...]:
    # Only a frozen review with the example aliases supports a meaningful C ablation.
    if cases and all(
        c.candidate_id and c.model_input["system"].count(PROMPT_C_REMOVE) == 1 for c in cases
    ):
        return ABC
    return AB


def grade(c: Case, variant: str, mode: str) -> tuple[str, str, Data, Data]:
    if variant not in variants_for([c]):
        raise ValueError("Unsupported variant for this frozen case")
    revised = variant == "revised"
    bundle = c.model_input.copy()
    if digest(bundle) != c.input_hash:
        raise ValueError("Changed case")
    if c.candidate_id:
        if mode != "local":
            raise ValueError("Replay requires the local model")
        if revised:
            bundle["system"] += PROMPT_B
        elif variant == "no_examples":
            bundle["system"] = bundle["system"].replace(PROMPT_C_REMOVE, "", 1)
        raw, usage = complete(bundle, selection_schema(bundle))
        try:
            x = parse_selection(bundle, raw)
        except ValueError:
            return "invalid", "format", raw, usage
        pos, docs, notes = [t["result"] for t in bundle["tools"]]
        q = pos["quality"]
        if x.balance != ("unknown" if q["blocked"] else q["reconstructed_quantity"]):
            return "fail", "number", raw, usage
        if x.document_id != "none" and (
            x.document_id not in docs
            or (bundle["task"].endswith("then") and docs[x.document_id]["when"] == "later")
        ):
            return "fail", "time", raw, usage
        if x.motive_id != "none" and not notes.get(x.motive_id, {}).get("eligible"):
            return "fail", "attribution", raw, usage
        if x.note_id != "none" and x.note_id not in notes:
            return "fail", "citation", raw, usage
        if q["blocked"] and not any(
            w in x.question.lower()
            for w in ("broker", "statement", "reconcil", "execution", "fill")
        ):
            return "fail", "missing_next_step", raw, usage
        if c.rubric.get("needs_review"):
            return "undetermined", "semantic_review", raw, usage
        return "pass", "structured_checks", raw, usage
    raise ValueError("A reviewed trace is required")


def checked_cases(db: Session, ledger: Ledger, suite: Suite) -> list[Case]:
    if (
        digest(suite.manifest) != suite.manifest_hash
        or suite.manifest["params"] != PARAMS
        or suite.manifest["prompt_delta"] != PROMPT_B
    ):
        raise ValueError("Config drift")
    ids = [UUID(m["id"]) for m in suite.manifest["cases"]]
    found = {
        case.id: case
        for case in db.scalars(select(Case).filter_by(**scope(ledger)).where(Case.id.in_(ids)))
    }
    if not ids or len(ids) != len(found):
        raise ValueError("Missing or repeated cases")
    cases = [found[i] for i in ids]
    if any(
        m["hash"] != c.input_hash
        or digest(c.model_input) != c.input_hash
        or m["rubric"] != digest(c.rubric)
        or m["role"] != c.case_role
        or m["group"] != str(c.pair_key)
        or m["split"] != c.split
        or m["source"] != c.source
        or m["behavior"] != c.behavior
        for m, c in zip(suite.manifest["cases"], cases, strict=True)
    ):
        raise ValueError("Manifest drift")
    return cases


def config_key(mode: str, variant: str, variants: tuple[str, ...] = AB) -> str:
    if variants == ABC:
        return f"{mode}/{variant}/{ABC_VERSION}"
    return mode + "/" + variant + ("/instruct-2507-v1" if mode == "local" else "/v1")


def evaluate_one(case: Case, variant: str, mode: str) -> Data:
    try:
        outcome, why, raw, usage = grade(case, variant, mode)
    except TimeoutError:
        outcome, why, raw, usage = "timeout", "timeout", {}, {}
    except (OSError, ValueError, KeyError):
        outcome, why, raw, usage = "undetermined", "provider_or_config", {}, {}
    return dict(outcome=outcome, reason=why, response=raw, usage=usage)
