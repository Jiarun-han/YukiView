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
