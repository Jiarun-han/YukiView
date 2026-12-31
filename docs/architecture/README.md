# Architecture

[Home](../../README.md) · [Setup](../setup.md) · [Review guide](../reviews.md) · [中文导览](../README.zh-CN.md)

[System](#system-boundary) · [Redis and jobs](#redis-and-background-jobs) · [Order review](#single-order-review) · [Data pipeline](#data-pipeline) · [TraceDance](#review-and-regression)

This page follows the running code. The [V9 implementation notes](../review/implementation.md) and [product requirements](../review/product.md) distinguish offline verification from proposed acceptance tests.

## System boundary

![Browser, API, ledger, leased worker and local analytics paths](system.svg)

The browser connects to a single-user FastAPI service on loopback. PostgreSQL holds the source ledger, saved reviews and durable job state. Historical lookups and confirmed AI requests use separate endpoints. Neither opening a saved order nor running a warehouse build triggers a paid review.

| Follow a request | Start in the client | Follow the server |
| --- | --- | --- |
| Find a portfolio or import | [Portfolio](../../web/src/portfolio.tsx) · [Import and quality](../../web/src/operations.tsx) | [Import](../../backend/app/services/imports.py) · [Reconciliation](../../backend/app/services/quality.py) |
| Account for a sale | [Position tabs](../../web/src/PositionTabs.tsx) · [Performance](../../web/src/Performance.tsx) | [Valuation](../../backend/app/services/valuation.py) · [Positions](../../backend/app/models/positions.py) |
| Compare habits | [Trading coach](../../web/src/RecentCoach.tsx) | [Round history](../../backend/app/services/review_history.py) · [Portfolio profile](../../backend/app/services/behavior_profile.py) · [Habit analysis](../../backend/app/services/coach_focus.py) |
| Inspect an order | [Order search](../../web/src/review.tsx) · [Decision brief](../../web/src/DecisionBrief.tsx) | [Review API](../../backend/app/api/trade_briefs.py) · [Report storage](../../backend/migrations/versions/010_trade_brief.py) |
| Publish a report | [Data pipeline](../../web/src/Pipeline.tsx) | [Snapshot service](../../backend/app/services/pipeline.py) · [Worker](../../backend/app/worker.py) |
| Evaluate a failure | [Original evidence](../../web/src/TraceDance.tsx) · [Ledger suggestions](../../web/src/CoachEval.tsx) | [Evidence cases](../../backend/app/services/benchmark.py) · [Ledger regression](../../backend/app/services/coach_regression.py) |

The [HTTP client](../../web/src/api.ts) uses [generated TypeScript types](../../contracts/api.d.ts) from the [OpenAPI snapshot](../../contracts/openapi.json). The operation IDs below can be searched directly in that snapshot.

## Redis and background jobs

| Path | Normal operation | If delivery or cache access fails |
| --- | --- | --- |
| [Read a result](../../backend/app/accelerator.py) | Redis stores short-lived, encrypted values. Review and profile reads depend on their input versions. | The API can read saved records or recompute derived results. PostgreSQL keeps the durable copy. |
| [Confirm a paid request](../../backend/app/services/review_dispatch.py) | [Quota checks](../../backend/app/services/quota.py) allow six requests per owner per rolling minute. A paid comparison consumes two. | Database reservations and request identifiers survive Redis loss. An uncertain attempt still counts. Check saved status before authorizing a new one. |
| [Deliver a job](../../backend/app/job_queue.py) | A dispatcher reads committed, due jobs and sends their IDs through Redis to Celery. The [worker](../../backend/app/worker.py) claims a database lease before processing. | The worker can claim work directly from PostgreSQL. Delivery can repeat. The lease and version checks guard publication. |

**Inspect the running stack.** `GET /ready` checks the database. `GET /api/v1/runtime` (R68) reports Redis connectivity and the worker acknowledgement. A healthy broker with a recent acknowledgement returns `{"redis":"ready","queue":"celery"}`. The queue can show `unconfirmed` during startup or long tasks, and `postgresql` when Redis is disabled or offline. [Startup and cache durations](../setup.md#redis-and-jobs) · [Integration tests](../../backend/tests/test_redis.py)

## Single-order review

![A position timeline showing the cutoff for earlier rounds and the evidence available at a partial sale](review.svg)

The selected order fixes the time boundary. Sources, settings and a paid generation are separate requests. Let `P` stand for `/api/v1/portfolios/{portfolio_id}` and `B` for `P/decisions/{decision_id}/brief`.

| Operation | Request | Responsibility |
| --- | --- | --- |
| R61 | `GET B` | Load the order, available context and saved reports. |
| R67 | `POST B/settings` | Save review-specific recollections, exposure and benchmark preferences. |
| R62 | `POST B/sources` | Query historical sources explicitly, with no model generation. |
| R63 | `POST B/analyze` | Check the signature. Reuse an existing report, reparse eligible stored text locally, or make one confirmed bilingual request. |
| R64 | `GET P/trade-briefs` | Filter the newest eight records with report creation times. Return at most three current, issue-free summaries. Use R61 to inspect an individual order. |
| R65 / R66 | `GET P/coach/focus` and `POST P/coach/focus/analyze` | Read portfolio comparisons or independently request an account-level analysis. |

1. [Order selection](../../backend/app/services/order_window.py) sets the position cycle and the target step. [Historical sources](../../backend/app/services/public_context.py) and the [step timeline](../../backend/app/services/review_timeline.py) restrict public evidence to its availability time.
2. [Grouping](../../backend/app/services/review_episodes.py) tests whether nearby purchases could belong to one plan. [Personal history](../../backend/app/services/account_habits.py) evaluates multiple signals against rounds already closed before entry. The [portfolio profile](../../backend/app/services/behavior_profile.py) uses the coach's selected cutoff. The [order comparison](../../backend/app/services/decision_profile.py) reads the pre-entry history, identifies comparable choices and includes counterexamples where available.
3. [Decision input and response handling](../../backend/app/services/decision_memo.py) prepare the preview and process the bilingual reply. The [credential store](../../backend/app/services/vault.py) is separate from the review record.
4. [Evidence checks](../../backend/app/services/decision_checks.py) and [reasoning checks](../../backend/app/services/review_reasoning.py) identify selected conflicts. [Review context](../../web/src/ReviewContext.tsx) shows the original input and relevant flags. Checking stored text does not request another model response.

Compare the implementation with the [review tests](../../backend/tests/test_trade_briefs.py), [context tests](../../backend/tests/test_review_context.py), [habit tests](../../backend/tests/test_account_habits.py) and [V9 cases](../../backend/tests/test_review_v9.py). A passing test cannot establish whether a suggestion addressed the user's actual decision.

## Data pipeline

![From import validation through dbt and a local SQL cross-check](pipeline.svg)

1. **Read.** Take a repeatable-read snapshot. Check opening quantities, cost basis, closing broker quantities and fill order. Release the database transaction before dbt runs.
2. **Build.** Create a candidate schema. Compare fingerprints per instrument. Earlier corrections can affect all later cost allocations, so a changed instrument is rebuilt from the beginning. Unchanged instruments can reuse prior results.
3. **Check.** The [dbt project](../../warehouse/dbt/models) builds seven models. The [daily mart](../../warehouse/dbt/models/mart_portfolio_review.sql) aggregates by portfolio and New York trading day. A [local build process](../../warehouse/orchestration/build.py) cross-checks output with FakeSnow and [monthly ranking SQL](../../warehouse/snowflake/monthly.sql). Both paths share the input. Broker reconciliation remains independent. Hosted Snowflake performance is outside this check.
4. **Publish.** Verify totals, version and job lease. Retain the previous successful release on failure. The pipeline page keeps the job history. A source change can make an older report stale.

### Following one run

- [Submit](../../backend/app/api/pipeline.py) with `POST /api/v1/portfolios/{portfolio_id}/pipeline` (R51). A 202 response identifies the job. The first default run builds in full. Identical launches for the same ledger revision share an active job. Conflicting active work returns 409. Invalid mode combinations and future backfill dates return 422.
- The [dispatcher](../../backend/app/job_queue.py) reads committed jobs. Celery passes only a job ID as its business argument. A [worker](../../backend/app/worker.py) obtains a 270-second PostgreSQL lease before running the build. If publication fails or the worker loses its lease, it attempts to remove only its own candidate schema.
- The [React client](../../web/src/usePipeline.ts) checks `GET …/pipeline/runs/{job_id}` (R69) about every 1.6 seconds during a run. It reads `GET …/pipeline` (R50) after completion. A failed read keeps the last report visible with an unconfirmed status. The client retries reads with backoff and reconciles against R50 after repeated failures. It never automatically resubmits the launch.

[Delivery tests](../../backend/tests/test_pipeline_delivery.py) · [UI tests](../../web/src/Pipeline.test.tsx)

## Review and regression

![Evidence workflow from a failed check through human approval, freezing and local replay](evaluation.svg)

**Original evidence workflow.** [Candidate routes](../../backend/app/api/evaluations.py) expose scanning and human review. Approved cases preserve evidence and verified input hashes. [Local replay](../../backend/app/services/regression.py) runs prompt variants on frozen evidence. Judgments remain separate from mechanical checks.

**Earlier ledger coaching.** The [comparison service](../../backend/app/services/replay.py) derives restricted metrics locally. The [insights API](../../backend/app/api/insights.py) checks their signature. The [coaching evaluation API](../../backend/app/api/coach_evaluations.py) supports frozen comparisons, [response checks](../../backend/app/services/coach_scoring.py) and two explicitly confirmed billable calls.

**Coverage limit.** The diagram describes original evidence cases. Single-order and account-habit replies have independent storage and validation. Their warnings do not automatically enter either regression workflow. [Review eligibility and costs](../reviews.md#review-and-regression)
