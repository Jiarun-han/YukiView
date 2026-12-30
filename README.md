# YukiView

[![CI](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiarun-han/YukiView/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-3853ee)](LICENSE) [中文说明](docs/README.zh-CN.md) · [Setup](docs/setup.md) · [Review guide](docs/reviews.md) · [Architecture](docs/architecture/README.md) · [Contributing](CONTRIBUTING.md)

**What drove a day’s P&L, and what did you know when you made the trade?**

YukiView is a local journal for US equities. Reconcile a broker statement, find the orders behind a gain or loss and compare a decision with your own earlier trades. An optional bilingual AI review uses the evidence available at each step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/night.png">
  <img alt="Realized P&L, the selected session and reconciled positions in YukiView" src="docs/media/overview.png" width="100%">
</picture>

[Light view](docs/media/overview.png) · [Dark view](docs/media/night.png) · [Order review](docs/media/review.png) · [Trading coach](docs/media/coach.png) · [Data pipeline](docs/media/warehouse.png)

*The screenshots use a separate synthetic account. Every installation starts empty. No sample transactions, evaluation cases or model weights are bundled.*

## Run locally

Start Docker with Linux containers and the Compose plugin. With Python 3.10+ installed, run

```sh
git clone https://github.com/Jiarun-han/YukiView.git
cd YukiView
python start.py
```

Open [YukiView on this machine](http://127.0.0.1:8080). Switch between English and Simplified Chinese in the header. Keep `private/workspace.env` for future starts. Run `python start.py down` to stop the services and retain the volume.

## Review a trading day

| Question | Where to start | What to check |
| --- | --- | --- |
| Can I trust the ledger? | [Imports and Data quality](docs/setup.md#import-your-records) | Confirm starting shares, preview fills and reconcile against a separate broker snapshot. |
| What moved my results? | [Overview and Performance](docs/setup.md#read-the-ledger) | Follow a session to a sale. Distinguish realized P&L, remaining shares and statement cash adjustments. |
| Is the pattern recurring? | [Trading coach](docs/reviews.md#review-account-habits) | Compare closed rounds across the portfolio through your cutoff. Open both a supporting example and a counterexample. |
| Was this particular action justified? | [AI review](docs/reviews.md#review-a-single-execution) | Find an entry, add, trim or exit. Compare earlier actions with the public evidence available at that point. |
| Can I reproduce the report? | [Data pipeline](docs/architecture/README.md#data-pipeline) | Follow a verified snapshot through dbt, cross-check the daily totals and inspect the last successful publication. |

## Where AI fits

Ledger calculations, historical comparisons and reading saved answers require no model. Requesting historical sources contacts external providers. A confirmed single-order review or habit analysis makes one billable DeepSeek request for both languages with thinking disabled. Check [what leaves the machine](docs/reviews.md#before-you-confirm) first.

For a partial sale, a useful answer explains both the amount sold and the exposure retained. An accurate account of an earlier purchase can still miss that question. YukiView preserves readable disputed replies alongside the checks.

[TraceDance](docs/reviews.md#review-and-regression) supports local evidence replays and a separate regression workflow for earlier ledger suggestions. Current single-order and account-habit reviews do not automatically become benchmark cases.

## Architecture

![Browser, API, ledger, leased worker and local analytics paths](docs/architecture/system.svg)

React and TypeScript use a [generated FastAPI contract](contracts/openapi.json). PostgreSQL owns the ledger and durable jobs. Redis caches encrypted results, coordinates paid calls and delivers job IDs to Celery. dbt builds reports in candidate schemas. FakeSnow checks Snowflake-style SQL locally. [Explore the code and diagrams](docs/architecture/README.md)

## Scope and privacy

Run YukiView on a trusted machine for one user. Keep the listener on loopback. Account files, model responses, evaluation traces and backups can contain private information. The application cannot place orders. Results depend on statement coverage, opening cost and the chosen accounting basis.

[Privacy and reporting](SECURITY.md) · [MIT license](LICENSE)
