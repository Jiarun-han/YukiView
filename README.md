# YukiView

[![CI](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-3853ee)](LICENSE) [中文说明](docs/README.zh-CN.md) · [Architecture](docs/architecture/README.md) · [Setup](docs/setup.md) · [Contributing](CONTRIBUTING.md)

**Trace a day’s P&L to the orders behind it. Check what the AI could have known at the time.**

YukiView is a local trading journal for US equities. Pick a session on the calendar, investigate the largest gain or loss, then open an order with its execution history and time-stamped evidence.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/night.png">
  <img alt="Realized P&L, the selected session and reconciled positions in YukiView" src="docs/media/overview.png" width="100%">
</picture>

[Light view](docs/media/overview.png) · [Dark view](docs/media/night.png) · [Order review](docs/media/review.png) · [Data pipeline](docs/media/warehouse.png) · [Trading coach](docs/media/coach.png)

*Screenshots use a separate synthetic ledger. A new installation starts empty. No sample transactions, evaluation cases or model weights are bundled.*

## Run locally

Install Python 3.10+ and Docker with the Compose plugin. Start Docker, then run

```sh
git clone https://github.com/Jiarun-han/YukiView.git
cd YukiView
python start.py
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). The launcher creates random database credentials in `private/workspace.env` and runs the migrations. Keep that file for future starts. `python start.py down` stops the application and preserves the database volume.

The workspace opens in English or Simplified Chinese. Use **EN / 中文** in the header to switch languages. Local analysis needs no model or paid account. **Trading coach** separates the largest losses from the rest of the account. Inspect an entry, compare a position cost limit with the actual outcome, then remove the largest improvement to check how dependent the result is on one trade. **AI review** separates realized P&L, attributed losses and risk remaining on open shares. Enter a proposed spend to test an existing holding locally.

**AI review** opens a searchable order list. Pick any trade to see its local review and compare earlier decisions in the same stock. A flagged model answer stays separate from the main report. The review shows a verdict, what worked and went wrong, the market context, a concrete alternative and one lesson. A [historical review](docs/setup.md#review-a-single-execution) uses the selected execution, prior sessions, the market benchmark and available company news and filings. One optional [DeepSeek Flash](docs/setup.md#deepseek-review) call with thinking disabled generates both languages. It sends a summary of position changes and public excerpts. The separate ledger coach sends calculated metrics. You can inspect them before generating. API usage is billed separately. In [TraceDance](docs/setup.md#deepseek-regression), inspect a flagged coaching answer, check the frozen inputs and compare two independent DeepSeek replies. The [local evaluator](docs/setup.md#local-model) handles evidence checks.

## From a losing day to an AI regression test

The session above closed with a realized loss. The largest contributor was MSFT. **AI review** opens just that day’s orders in New York time. Selecting the sale shows the change in position and the evidence available before the first fill.

![Order selection for the same trading day, including execution times, prices and position changes](docs/media/review.png)

A review can cite the ledger for the number of shares sold. It needs a separate record to explain the trader’s intent. Use **Check evidence** in the order view to inspect and flag a local result in **TraceDance**. This flow grades local evidence checks separately from DeepSeek coaching. A human approves the evidence before it becomes a frozen regression case.

For a review that included example identifiers, TraceDance replays the same frozen inputs with three prompts. A keeps the original instructions. B adds evidence checks. C removes just the example identifiers to test whether the model copies them when sources are empty. Each score is scoped to the selected round and its cases. [Inspect the checks and limitations](docs/setup.md#interpreting-a-review).

[See how regression cases are built](docs/architecture/README.md#review-and-regression)

## Review a trading day

1. **Create a portfolio.** Give the ledger a short alias. Keep paper and live records separate.
2. **Reconcile the statement.** Preview the import, inspect duplicates and rejected rows, then confirm. Supply opening positions, any required cost basis and a closing broker snapshot. See the [CSV formats](docs/setup.md#import-your-records).
3. **Run Data pipeline.** Pick a date in the overview. Open the day's orders or drill into the symbols that explain the realized P&L. Unverified balances block publication.
4. **Open Trading coach.** Compare complete holding cycles, examine unusually large losses and inspect individual executions. The selected day is the cutoff for cumulative statistics.
5. **Check the review.** Compare *At the trade* with *In hindsight*. Inspect citations and flag unsupported claims.

| Reconcile a day | Investigate a trading pattern |
| --- | --- |
| [![Daily attribution and processing stages](docs/media/warehouse.png)](docs/media/warehouse.png) | [![Trading coach showing cycle-level evidence](docs/media/coach.png)](docs/media/coach.png) |

## Architecture

![Browser, API, ledger, leased worker and local analytics paths](docs/architecture/system.svg)

The React client uses types generated from the FastAPI contract. PostgreSQL stores the ledger and the worker queue. dbt runs against PostgreSQL. FakeSnow checks Snowflake SQL locally. There is no hosted Snowflake dependency.

[Follow a report through dbt](docs/architecture/README.md#data-pipeline) · [Follow a flagged answer to a frozen test](docs/architecture/README.md#review-and-regression) · [OpenAPI](contracts/openapi.json)

## Scope and privacy

Designed for one user on a trusted local machine. The app has no internet-facing login. Keep it on loopback. A broker export, local prompts, evaluation traces and backups may contain sensitive information. Keep them out of Git and public issues. [Privacy and reporting](SECURITY.md)

This is a retrospective research tool. It cannot place orders. Results depend on statement coverage, cost basis and the selected calculation method.

[MIT license](LICENSE)
