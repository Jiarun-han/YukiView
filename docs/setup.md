# Local setup and first import

[Home](../README.md) · [中文导览](README.zh-CN.md) · [Order and account reviews](reviews.md) · [Architecture](architecture/README.md)

## Docker

Start Docker with Linux containers and the Compose plugin. Run the following from the repository root with Python 3.10 or later. Replace `python` with `python3` if needed. The launcher uses the standard library.

| Command | Effect |
| --- | --- |
| `python start.py check` | Create local credentials if missing and validate the Compose configuration. |
| `python start.py` | Build the images, start PostgreSQL and Redis, migrate, start the services and wait for readiness. |
| `python start.py logs` | Inspect recent service logs. Keep logs private. |
| `python start.py down` | Stop services and retain the named volume. |

Open the [workspace](http://127.0.0.1:8080) and check [readiness](http://127.0.0.1:8080/ready). Keep `private/workspace.env` alongside the volume. Replacing the file does not reset an initialized database's passwords. A new workspace contains no portfolios or demo records. See [the review guide](reviews.md) for all optional model features.

## Redis and jobs

The launcher generates a separate random Redis secret under `private/redis/`. Keep the private directory outside version control. The full stack shares a loopback network namespace and does not publish the Redis port. [Check task delivery](http://127.0.0.1:8080/api/v1/runtime) to see Redis connectivity and the last worker acknowledgement. Allow time for startup. Long tasks can delay that acknowledgement.

- Redis holds encrypted, disposable cached data. A manual quote lasts 60 seconds, price history five minutes, news 15 minutes and financial disclosures six hours. Order time and publication checks still run for each request.
- A saved review lasts ten minutes in cache. It remains in PostgreSQL. Reopening a review issues a fresh confirmation and makes no AI calls. Ledger revisions invalidate affected profiles. Profile summaries live for an hour, dashboard summaries for 15 minutes.
- The owner budget allows six model requests per rolling minute. A paired run reserves two. The API returns HTTP 429 before dispatch on exhaustion. An uncertain provider response still counts. Database reservations, request keys and confirmation checks remain in force across cache loss.
- Celery messages carry only due job IDs. Workers claim a database lease, commit progress and validate the lease before writing results. A lost message can be recovered after 15 seconds. The database scheduler takes over if Redis becomes unavailable. Paid reviews stay outside the task queue.
- To test with a native backend, run `python tools/redis_local.py`, then `docker compose -f infra/containers/redis.yml up -d --wait`. Point `YUKIVIEW_REDIS_PASSWORD_FILE` at the absolute path to `private/redis/password`. The standalone port is 16379 on loopback. Run the isolated Python tests before the browser tests. Without this file the backend uses PostgreSQL alone and skips broker-specific tests.

## Import your records

Choose **New portfolio**. Give the ledger an alias, select its mode and use one account and one execution format per ledger. Keep broker account numbers out of names and attachments. Use UTF-8, comma-separated files. These are headers only.

| Import | Header |
| --- | --- |
| Opening positions | `ledger_id,mode,symbol,opening_at,quantity` |
| Standard executions | `ledger_id,fill_id,order_id,symbol,side,quantity,price_usd,executed_at` |
| Revolut Stocks | `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate` |
| Broker snapshot | `ledger_id,symbol,as_of,quantity,basis` |

For a standard execution, use a unique `fill_id` and `BUY` or `SELL`. Fills from one order can share an `order_id`. For an independent snapshot, `basis` must be exactly `trade_date` for reconciliation. The symbol and exact `as_of` time must match the comparison. Another lowercase value may parse but cannot verify the position. Obtain a trade-date balance if the broker only supplied a settlement-date balance. Do not relabel it.

1. In **Data quality**, record each symbol's opening quantity and time. Set zero only when the opening balance is known. Fills at or before that time belong to the opening balance. Use timestamps with an explicit UTC offset.
2. In **Imports**, preview the statement. Check the source, currency, direction, duplicates, skipped rows and quarantined events. Confirm the valid rows when they match your records.
3. In **Data quality**, add an independent broker snapshot on a trade-date basis, at or after the last fill. Recheck. Investigate transfers, missing fills and corporate actions if quantities disagree.
4. In **Performance**, supply the cost per share for existing opening positions. Add dated USD prices to value current holdings. Review the input history after corrections.

### Revolut limitations

Use the eight-column English Stocks export. It lacks unique execution identifiers. Same-symbol rows at the same instant in one batch are quarantined. Importing matching records again skips duplicates. Conflicting fields require investigation. If the broker genuinely executed separate trades at the same instant, use unique execution IDs and a separate standard ledger.

The USD-only option explicitly excludes EUR rows. It performs no FX conversion. Recognized non-trade events are skipped. Inspect unresolved corporate actions before trusting balances. Bank statements, workbooks and PDFs require another export.

## Read the ledger

- **Overview** uses New York trading dates. Follow a day to the orders behind it. Clear the date filter to find other sessions.
- **Performance** separates holdings, closed positions and holdings awaiting verification. A sale releases moving-average cost. A partial exit realizes a result while shares remain open. Statement cash differences can include rounding and costs.
- **Trading coach** compares completed flat-to-flat rounds through a selected date. An open round can contribute realized P&L before it appears in closed-round statistics.
- **Data pipeline** starts with a full build by default. Choose **Incremental** to recalculate changed symbols, **Full rebuild** to recompute everything, or **Backfill by date** to rebuild the history of symbols traded on or after a chosen New York date. The last successful report stays available if a build fails. [Follow one run](architecture/README.md#following-one-run)

You can inspect a single order without rebuilding the warehouse or generating an AI answer.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| The browser cannot connect | Check port 8080, the readiness URL and `python start.py logs`. Keep the existing volume and credential file together. |
| A position has no value | Check opening shares, opening cost, the latest holding time and the date of the available price. |
| **Stale report** | Compare the displayed report and ledger versions. If a correction arrived during the build, wait for the active job to finish, check the latest trades and run the pipeline again. |
| **Status unconfirmed** or a lost submission response | Allow the page to reconnect or use **Refresh status**. Check the latest runs before retrying. The page retries reads automatically and never resubmits the build on its own. |
| A build remains queued | Check [worker status](#redis-and-jobs) and the worker logs. A recent Redis health check alone cannot confirm that a worker is consuming messages. |
| A review has missing sources or an interrupted request | [Inspect the saved status and input](reviews.md#saved-and-disputed-answers) before considering a new billable request. |

## Native development

Use Python 3.12, uv, Node 24, pnpm 11 and PostgreSQL. Provide a local non-superuser role that owns the empty `yukiview_dev` database and can create schemas. Use local libpq settings and the variable names in [backend/.env.example](../backend/.env.example). Export them in your terminal. Keep credentials outside the checkout. The sample file is a reference and is not loaded automatically.

Run the following commands from the repository root in a POSIX shell. Use the corresponding `Scripts/python.exe` path for a Windows virtual environment.

```sh
(cd contracts && npm ci --ignore-scripts)
(cd web && pnpm install --frozen-lockfile && pnpm build)
uv venv warehouse/.venv --python 3.12
uv pip install --python warehouse/.venv/bin/python -r warehouse/requirements.txt
cd backend
uv sync --locked
uv run alembic upgrade head
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open [the native workspace](http://127.0.0.1:8000). Leave `SEPARATE_WORKER` unset for the embedded worker. Back up existing ledgers before upgrading. The [CI file](../.github/workflows/ci.yml) documents the separate test database and verification commands.

## DeepSeek review

<a id="review-a-single-execution"></a>
<a id="review-recent-habits"></a>
<a id="review-account-habits"></a>
<a id="step-by-step-trade-context"></a>

Generation is optional. [Inspect request scope and charges](reviews.md#before-you-confirm) before setting a key.

- [Review a single execution](reviews.md#review-a-single-execution) and [check the market context at each step](reviews.md#step-by-step-trade-context).
- [Review account habits](reviews.md#review-account-habits) across the full portfolio through a cutoff date.

### Public source configuration

- Daily USD prices and volumes come from Yahoo Finance chart history. The benchmark uses the same completed session. A large mismatch can suppress the execution comparison. These public endpoints can change or be rate limited.
- The [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) supply filing acceptance times and available XBRL facts for the corresponding accession. Where available, issuer releases take priority. AlphaQuery can supply a historical EPS figure if a full report is unavailable. EPS alone cannot establish revenue, margins or guidance. Google News RSS is a fallback for older headlines. These are marked unverified and excluded from new model inputs. These sources do not guarantee coverage of every symbol or report.
- For a supported issuer, create an untracked UTF-8 file named `issuers.json` in the operator-controlled directory set by `YUKIVIEW_PRIVATE_DIR`. Its JSON object maps each uppercase symbol to the issuer's verified investor relations hostname without a scheme, port or path. A hostname string uses the Q4 feed. An object with keys `host` and `feed` can select a compatible feed. Choose `q4` for US Eastern Q4 releases, `dated-sitemap` for dated press release URLs in a sitemap, or `ir-archive` for an archive with timestamped release articles. Date-only releases are excluded on the trade date. Keep this file and the credential directory outside the checkout. The default installation contains no issuer list. Without the list, market data, EDGAR and headline lookups still work subject to provider availability. The next earnings date is only shown when a pre-trade announcement supplies it.

For native installations, `SEC_USER_AGENT` configures the SEC filing client and `ALPHAVANTAGE_API_KEY` enables the optional quote refresh in Performance. A historical lookup can still contact other providers. A valuation quote and a historical source serve different purposes.

### Credentials and ledger coaching

Use [key management](reviews.md#before-you-confirm) for all DeepSeek actions. The [earlier ledger analysis](reviews.md#full-ledger) has a separate scope and language behavior.

## DeepSeek regression

[Compare an eligible frozen suggestion](reviews.md#deepseek-regression). Inspecting stored comparisons is free. Confirming a new pair requests two billable completions.

## Local model

TraceDance can use a separate native evaluator for frozen local evidence. The inference adapter expects an authenticated OpenAI-compatible llama.cpp server on `127.0.0.1:18091` with the alias `yukiview-instruct` and JSON schema support. Its model metadata is set to Qwen3-4B-Instruct-2507 Q4_K_M.

On Windows the optional [launcher](../backend/app/runtime.py) expects `ai/llama/llama-server.exe` and `ai/Qwen3-4B-Instruct-2507-Q4_K_M.gguf` in an `ai` directory beside the checkout. Supply those files separately. Run `uv run python -m app.runtime` in `backend`. The launcher creates `private/llama.key` on first use. A manually managed server must share the same local key file and alias.

Set `AI_MODE=local` for the native API and worker, restart them, then open the regression panel in TraceDance. The standard Docker configuration has no local evaluator mounted. `AI_MODE` and `ALLOW_CLOUD` govern the original evidence worker. DeepSeek coaching has its own explicit credential and generation controls.
