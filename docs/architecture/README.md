# Architecture

[Overview](../../README.md) · [Setup](../setup.md) · [中文导览](../README.zh-CN.md)

## System boundary

![System map](system.svg)

The browser sends typed requests to FastAPI. In Compose, Nginx serves the compiled client and forwards calls through the shared network namespace. Only the web port is bound to the host loopback interface. The API and worker use an application role without superuser privileges.

| Boundary | Invariant | Implementation |
| --- | --- | --- |
| Browser → API | Response metadata must match the selected portfolio. | [Client](../../web/src/api.ts) · [Contract](../../contracts/api.d.ts) |
| Write → ledger | Reuse an idempotency key on retry. Check the expected version before confirming. | [Transactions](../../backend/app/services/transactions.py) · [Imports](../../backend/app/services/imports.py) |
| Queue → worker | Claim one job using a row lock and a lease. Reject a stale completion. | [Worker](../../backend/app/worker.py) |
| Ledger → model | Limit evidence to the decision scope. Validate returned identifiers. | [Review](../../backend/app/services/assistant.py) · [Inference](../../backend/app/services/inference.py) |

## Optional coaching

The [replay service](../../backend/app/services/replay.py) derives historical comparisons locally. A read returns both the local result and the exact allowlisted metrics available to the model. The [insights API](../../backend/app/api/insights.py) recomputes the snapshot and checks its signature on explicit generation. A [dedicated adapter](../../backend/app/services/deepseek.py) sends only those metrics and the task instructions to DeepSeek. The receipt contains the validated reply. Key storage bypasses the receipt writer. TraceDance uses a separate local path for original evidence.

### TraceDance for coaching

The [coaching evaluation API](../../backend/app/api/coach_evaluations.py) uses a separate portfolio-scoped set of PostgreSQL tables added by migration 009. A validated review and its local trace commit together. The [scorer](../../backend/app/services/coach_scoring.py) records deterministic triage alongside the verbatim structured output. An independent direction audit checks a subset of stated falsifiers on read. Its results can change with the audit version. Votes append separate events.

The [replay service for frozen cases](../../backend/app/services/coach_regression.py) verifies the source and manifest, checks field names and values, then sends the same approved indicators to the two prompts. The confirmation, idempotency key and case lock guard duplicate submissions during normal operation. A provider charge can outlive an interrupted database transaction. A pair stores separate prompt digests, answers and errors. The model alias alone cannot guarantee identical completions.

Local historical comparisons are separate from prompt input. Neither the old textual answer, the screen, the local tool history nor user feedback enters the model request. The public checkout contains no imported reviews, cases, pair results or provider credentials.

## Data pipeline

![From import validation through dbt and an independent local SQL check](pipeline.svg)

**Read.** Take a repeatable-read snapshot. Check opening quantities, cost basis, closing broker quantities and fill order before handing the input to an isolated analytics process. This releases the database transaction before dbt runs.

**Build.** Create a candidate schema. For incremental work, compare fingerprints by instrument. A correction can change every later cost allocation for that symbol, so the build recomputes its history. Unchanged instruments can reuse prior results. Full rebuild and date-based repair are available.

**Check.** The [dbt project](../../warehouse/dbt/models) builds seven models. The daily mart aggregates by portfolio and New York trading day. A separate local FakeSnow run checks the SQL output and the [monthly ranking](../../warehouse/snowflake/monthly.sql). It does not measure hosted Snowflake performance.

**Publish.** Compare the ledger totals and daily figures. If the underlying version changes or checks fail, keep the previous successful release. [Overview](../../web/src/portfolio.tsx) hides a stale report. [Data pipeline](../../web/src/Pipeline.tsx) retains the run history.

Source paths include the [snapshot service](../../backend/app/services/pipeline.py), [warehouse build](../../warehouse/orchestration/build.py) and [daily mart](../../warehouse/dbt/models/mart_portfolio_review.sql).

## Review and regression

![TraceDance candidate, approval, frozen input and paired evaluation](evaluation.svg)

Consider an answer that explains an order using a note written after the trade. A validator can flag the unsupported attribution. An investor can also report it directly.

1. **Nominate.** Keep the original run, the selected decision revision and the ordered tool responses. Duplicate nominations share the run, behavior, cutoff and rule version.
2. **Review.** A reviewer confirms the error category and records a reason. The backend checks the original decision version, tool sequence, input hash and evidence. Incomplete traces cannot be frozen.
3. **Freeze.** The accepted trace becomes a versioned challenge case in a development suite. The input contains the task, system instruction and original tool results. The failed answer and feedback stay outside the prompt.
4. **Replay.** A local model runs the baseline and revised instructions against the same evidence. The system compares case outcomes, flags fixes and regressions, and records human judgements separately. A prompt change does not retrain the model.

The public edition starts with an empty evaluation queue. A case derived from a reported error is a targeted regression test. Its pass rate alone cannot establish general model quality.

[Candidate API](../../backend/app/api/evaluations.py) · [Case construction](../../backend/app/services/benchmark.py) · [Regression worker](../../backend/app/services/regression.py) · [TraceDance UI](../../web/src/TraceDance.tsx)
