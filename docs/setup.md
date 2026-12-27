# Local setup

[Home](../README.md) · [Architecture](architecture/README.md)

## Docker

Start Docker with Linux containers and the Compose plugin. Run `python start.py` from the repository root. The launcher uses the Python standard library. On systems with a `python3` command, use `python3 start.py`.

| Command | Effect |
| --- | --- |
| `python start.py check` | Create local credentials if missing and validate the Compose configuration. |
| `python start.py` | Build the images, start PostgreSQL, migrate, start the services and wait for readiness. |
| `python start.py logs` | Inspect recent service logs locally. Do not post unredacted logs. |
| `python start.py down` | Stop services and retain the named volume. |

The browser connects to [the workspace](http://127.0.0.1:8080) and [readiness probe](http://127.0.0.1:8080/ready). If the port is occupied, stop the conflicting service before starting. Keep `private/workspace.env` alongside the volume. Replacing the file does not reset an initialized database's passwords.

## Import your records

Use **New portfolio** to create an empty ledger. A ledger code is an alias, never a brokerage account number. Select the matching mode and source. Export UTF-8 comma-separated files. These are headers only.

| Import | Header |
| --- | --- |
| Opening positions | `ledger_id,mode,symbol,opening_at,quantity` |
| Standard executions | `ledger_id,fill_id,order_id,symbol,side,quantity,price_usd,executed_at` |
| Revolut Stocks | `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate` |
| Broker snapshot | `ledger_id,symbol,as_of,quantity,basis` |

Use a single account and one execution format per ledger. The Revolut adapter targets the eight-column English Stocks export. Review currency, transaction type and quarantine reasons in the preview. The app does not import arbitrary bank statements.

Record a verified opening quantity for each symbol before the first trade, including zero when independently known. Supply the cost basis for an existing position. Use timezone-aware timestamps and a trade-date closing snapshot. Inspect **Data quality** before running **Data pipeline**. Resolve missing or conflicting rows rather than guessing their values.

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

## Local model

The default provider uses deterministic rules. For generative review use the native setup. The inference adapter expects an authenticated OpenAI-compatible llama.cpp server on `127.0.0.1:18091` with the alias `yukiview-instruct` and JSON schema support. Its model metadata is set to Qwen3-4B-Instruct-2507 Q4_K_M.

On Windows the optional [launcher](../backend/app/runtime.py) expects `ai/llama/llama-server.exe` and `ai/Qwen3-4B-Instruct-2507-Q4_K_M.gguf` in an `ai` directory beside the checkout. Supply those files separately. Run `uv run python -m app.runtime` in `backend`. The launcher creates `private/llama.key` on first use. A manually managed server must share the same local key file and alias.

Set `AI_MODE=local` for the native API and worker, restart them, and choose the local provider in **AI review**. Check the original evidence before accepting a candidate. The standard Docker configuration has no model or key mounted. Remote model calls are disabled.

Optional external data requests use the server settings `SEC_USER_AGENT` for SEC filings and `ALPHAVANTAGE_API_KEY` for quotes. Leave them unset to avoid these lookups. A requested lookup can reveal the requested instrument or issuer to the provider.

## Interpreting a review

**Trading coach** uses the New York cutoff date for the whole report. Daily realized P&L can include partial sales. The habit analysis compares only completed positions, from zero shares back to zero. Reconciliation, statement amounts, missing executions and exclusions are summarized at the bottom of the report. A gap between price-based and statement P&L can include rounding and fees.

| Group | Comparison |
| --- | --- |
| Overnight holding with a later purchase below the first fill price | Other overnight holdings |
| At least three buy fills, including a purchase below the first fill price | Exactly two buy fills with the same lower-price condition |
| Intraday holding under 15 minutes | Other intraday holdings |
| Same-day reopening of the same symbol after a losing cycle | Reopening after a flat or profitable cycle |

The normalized measure is total P&L per $1,000 of cumulative purchases. Groups can overlap, and a single order may produce multiple fills. The recurrence flag requires at least 15 cycles on each side, negative total P&L, worse normalized P&L than the comparison group and losses on at least five distinct exit dates. The group also has to stay negative after excluding its three largest losses, after excluding its worst symbol, and in both halves ordered by exit time. These checks surface historical associations. Market conditions, holding period and position size can still influence the outcome.

The optional local model picks a group, a robustness check and a dimension for comparing examples, then asks a review question. The ledger provides both examples and every displayed amount. The highest and lowest outcomes illustrate the range. They can have the same sign. The single-order review shows the position after execution separately from the broker snapshot balance.

For everyday order review with a local model, choose **日常复盘**. The ledger fixes the reconciled quantity, including verified zero balances. Unverified or blocked positions require an unknown balance. The model selects among eligible source IDs and a small set of neutral follow-up questions derived from the order type. Raw A and C experiments leave those fields open for diagnosing model failures. A daily check and a raw prompt score measure different things.

**TraceDance** records failed checks and submitted feedback as review candidates. Inspect the order time, review view and frozen sources before approval. Repeated inputs are marked. Approval reconstructs the tool calls and verifies their hash. Regression reuses this evidence without refetching later records. The next local replay runs A/B/C when every original prompt includes the example identifiers exactly once. Historical A/B rounds retain their original two results. Reviews generated with C already omit the example and remain eligible for two-way replay. A passing structured check covers only the tested fields. Manual feedback can still require adjudication. Keep the approved count and the number of distinct orders in view before drawing conclusions.
