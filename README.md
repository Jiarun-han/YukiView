# Investment Cockpit

[![CI](https://github.com/Jiarun-han/investment-cockpit/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiarun-han/investment-cockpit/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-087965)](LICENSE) [中文说明](docs/README.zh-CN.md) · [Architecture](docs/architecture/README.md) · [Setup](docs/setup.md) · [Contributing](CONTRIBUTING.md)

A local-first workspace for US equity investors. Start with a losing day, find the fills behind the number, and check whether an AI review used evidence that was available at the time.

![Portfolio overview with a realized P&L curve, daily calendar and reconciled positions](docs/media/overview.png)

*All product screenshots use simulated trades from a separate development environment. A fresh installation has zero portfolios, trades and evaluation cases. No sample ledger or model weights are distributed.*

## Run locally

Install Python 3.10+ and Docker with the Compose plugin. Start Docker, then run

```sh
git clone https://github.com/Jiarun-han/investment-cockpit.git
cd investment-cockpit
python start.py
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). The launcher creates random database credentials in `private/workspace.env` and runs the migrations. Keep that file for future starts. `python start.py down` stops the application and preserves the database volume.

The default setup needs no paid account, model or API key. It uses deterministic checks. Generative review and prompt replay require a [separately configured local model](docs/setup.md#local-model). The interface includes English navigation and Chinese coaching, analytics and evaluation panels.

## Review a trading day

1. **Create a portfolio.** Give the ledger a short alias. Keep paper and live records separate.
2. **Reconcile the statement.** Preview the import, inspect duplicates and rejected rows, then confirm. Supply opening positions, any required cost basis and a closing broker snapshot. See the [CSV formats](docs/setup.md#import-your-records).
3. **Run Data pipeline.** Pick a date in the overview. Open the day's orders or drill into the symbols that explain the realized P&L. Unverified balances block publication.
4. **Open Trading coach.** Compare complete holding cycles, examine unusually large losses and inspect individual executions. The selected day is the cutoff for cumulative statistics.
5. **Check the review.** Flag a wrong quantity, an unavailable source or an unsupported motive. TraceDance captures a candidate, asks for a review, then freezes the approved evidence for prompt regression tests.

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
