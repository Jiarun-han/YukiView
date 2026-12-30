# YukiView

[![YukiView checks](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-06675f)](LICENSE) **[中文说明](docs/README.zh-CN.md)** · [Quick start](#quick-start) · [Review a trade](#review-a-trade) · [Architecture](docs/architecture/README.md) · [Contributing](CONTRIBUTING.md)

**A local trading journal for US equities.** Trace a day's profit or loss to the orders behind it, compare a decision with your own earlier trades and inspect what was public when you acted. Optional AI reviews cover both English and Simplified Chinese.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/night.png">
  <img alt="YukiView portfolio overview with a realized P&amp;L chart, trading calendar and separate tabs for open and closed positions" src="docs/media/overview.png" width="100%">
</picture>

[Light view](docs/media/overview.png) · [Dark view](docs/media/night.png) · [Trading coach](docs/media/coach.png) · [Order review](docs/media/review.png) · [Data pipeline](docs/media/warehouse.png)

*All screenshots show the same synthetic paper portfolio. A new workspace starts empty. No broker statements, preloaded trades, benchmark cases or model weights are bundled.*

## Quick start

Install Python 3.10+ and start Docker with Linux containers and the Compose plugin. The ledger, trading profile and reporting pipeline work without an AI key or a cloud warehouse.

```sh
git clone https://github.com/Jiarun-han/YukiView.git
cd YukiView
python start.py
```

Open [the workspace](http://127.0.0.1:8080). Create a portfolio, enter opening positions and preview a **Revolut Stocks** export or standard execution CSV. Reconcile against a separate broker snapshot before relying on the totals. [File headers and first import](docs/setup.md#import-your-records)

Use `python start.py down` to stop the stack and retain the database volume. Keep `private/workspace.env` and `private/redis/` private. [Setup and recovery](docs/setup.md) · [Worker status](http://127.0.0.1:8080/api/v1/runtime)

## Review a trade

In the [example order](docs/media/review.png), a trader sells five shares after adding to a position. Ten shares remain. **Was the sale a sensible way to reduce exposure, and what justified keeping the rest?** The realized gain answers neither question on its own.

1. **Find the order.** Select a session in Overview. Follow the day's P&L to a fill, then open its review. Check the position before and after the order.
2. **Look for a pattern.** Trading coach compares completed rounds across the portfolio through your selected date. In this example, 221 rounds have closed by that cutoff. Only 218 had closed before this position opened. The order review uses that earlier history to find comparable choices and exceptions.
3. **Reconstruct the decision.** Inspect the entry, add and sale. Each step has its own cutoff for prices, benchmark sessions and company disclosures. You can add a remembered plan or position limit. The record alone cannot establish intent.
4. **Request a review if useful.** Check the proposed input first. The review asks what worked, which decision deserves scrutiny, what action was feasible and what evidence would change that judgment. Read the original reply alongside any flagged claims.

[How the time boundaries work](docs/architecture/review.svg) · [Evidence, limits and examples](docs/reviews.md) · [Account habits](docs/reviews.md#review-account-habits)

## Architecture

![React and FastAPI exchange typed requests. PostgreSQL owns the ledger and jobs. Redis caches encrypted results and delivers job IDs to Celery. External lookups and AI reviews are optional.](docs/architecture/system.svg)

| Follow the code | What to look for |
| --- | --- |
| [React + TypeScript](web/src) and [FastAPI](backend/app) | The client uses [generated OpenAPI types](contracts/api.d.ts). The server reconciles executions and constructs time-bounded evidence. |
| [Redis and Celery](docs/architecture/README.md#redis-and-background-jobs) | Short-lived encrypted results, model request limits and delivery of committed job IDs. Workers claim PostgreSQL leases and can fall back to database polling. |
| [Reporting pipeline](docs/architecture/README.md#data-pipeline) | Seven dbt models build a candidate report in PostgreSQL. FakeSnow checks Snowflake-style SQL locally. Publication requires matching totals and a current ledger version. |
| [TraceDance](docs/architecture/README.md#review-and-regression) | Failed checks and feedback become candidates for human review and frozen local replay. Earlier ledger suggestions have a separate paid A/B workflow. Current order and habit reviews stay outside automatic benchmark creation. |

[System diagrams and source map](docs/architecture/README.md) · [Design decisions](DESIGN.md) · [Automated checks](.github/workflows/ci.yml)

## Privacy and model usage

Use a trusted, single-user machine and keep the workspace on loopback. Viewing orders, switching language and checking saved replies make **zero model calls**. Historical lookups send symbols and date ranges to external providers. A confirmed new order or habit review sends one bilingual request to DeepSeek Flash with thinking disabled and no automatic paid retry. Relative figures and public excerpts may still reveal trading behavior or company identity.

Review [what leaves the machine](docs/reviews.md#before-you-confirm) before generating. YukiView cannot place orders. Model output can be wrong. Keep statements, keys, logs, saved responses and database backups out of public issues and commits.

[Security](SECURITY.md) · [MIT license](LICENSE)
