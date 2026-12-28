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

## DeepSeek review

### Review a single execution

**AI review** starts with a searchable list of 25 orders per page. Select a row here or choose **Review** in **Trade history**. The report stays tied to the selected order. Filtering, opening a trade, following a previous match and switching languages do not make a model request.

**Ledger review** is calculated locally. It describes the decision, trade-offs, available context, an alternative and a rule to try next time. The habit comparison uses at most 24 earlier orders for this ticker, including any earlier steps in this position. It reads one extra neighboring order to classify the oldest action. Sparse comparisons are identified. The counts describe behavior and do not establish its cause or future performance.

Position cost uses the current round through the selected order, with up to 100 preceding orders. If all of the required statement amounts are available, the sale uses those amounts and a moving-average basis. The initial share of a loss is a separate, pre-cost breakdown available only for a full exit with no prior sale in the round and no profitable entry lots. Missing opening balances, ambiguous sequences and incomplete histories limit the review.

**Optional public context and DeepSeek** are available under the decision. Account statistics, simulations and evaluation tools stay collapsed until requested.

1. Choose **Get historical sources**. The server retrieves public context only for this decision. The providers may see the symbol, IP address and date range. No broker file goes to a source. The lookup is free and does not call DeepSeek.
2. Inspect the sources and the input preview. **Generate both languages** makes one billable DeepSeek Flash request with thinking disabled. This sends relative changes in shares, a summary of the immediately preceding actions and limited public excerpts. Names or dates in articles may identify the issuer. The request excludes portfolio identifiers, journal text, execution prices and share counts. Opening the page, changing language or drafting a journal entry does not run generation again.
3. Review the conclusion against the cited evidence. A local calculation compares the previous completed session with SPY and the execution with the prior close. It replaces price commentary when needed. The business assessment and proposed action are model judgments and can be wrong. Changes in company disclosures or a split can affect historical series. The app does not fetch later returns to grade a trade.

If a reply fails format or citation checks, the page keeps the local review and explains the specific failure. When safe, a bounded copy of the rejected text is kept locally for **Recheck saved reply**. This does not contact the provider. A paid retry requires an explicit confirmation. A reply that contradicts the recorded add direction, assumes a personal risk limit or imputes intent can be withheld from the main review and journal draft. Expand its warning for details. These targeted checks cannot certify every claim.

The local database holds the evidence snapshot and both languages, keyed to the selected decision and its relevant history. Requests for an already reviewed snapshot reuse it. **Retry missing sources** is available before generation. A headline by itself is insufficient to enable generation. If a provider fails, any remaining gaps are identified. The optional **Execution details, replays and TraceDance** section contains the older ledger comparison and its own evaluation flow. Market-aware reports are separate from those regression cases.

### Public source configuration

- Daily USD prices and volumes come from Yahoo Finance chart history. The benchmark uses the same completed session. A large mismatch can suppress the execution comparison. These public endpoints can change or be rate limited.
- The [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) supply filing acceptance times and available XBRL facts for the corresponding accession. Where available, issuer releases take priority. AlphaQuery can supply a historical EPS figure if a full report is unavailable. EPS alone cannot establish revenue, margins or guidance. Google News RSS is a fallback for older headlines. These are marked unverified and excluded from new model inputs. These sources do not guarantee coverage of every symbol or report.
- For a supported issuer, create an untracked UTF-8 file named `issuers.json` in the operator-controlled directory set by `YUKIVIEW_PRIVATE_DIR`. Its JSON object maps each uppercase symbol to the issuer's verified investor relations hostname without a scheme, port or path. A hostname string uses the Q4 feed. An object with keys `host` and `feed` can select a compatible feed. Choose `q4` for US Eastern Q4 releases, `dated-sitemap` for dated press release URLs in a sitemap, or `ir-archive` for an archive with timestamped release articles. Date-only releases are excluded on the trade date. Keep this file and the credential directory outside the checkout. The default installation contains no issuer list. Without the list, market data, EDGAR and headline lookups still work subject to provider availability. The next earnings date is only shown when a pre-trade announcement supplies it.

### Credentials and ledger coaching

Choose **Trading coach** for the selected date, or expand the ledger comparison under a single order. Use **Set API key** on a trusted local machine. In the native Windows build, the service protects the key with current-user DPAPI outside the checkout. The default directory is the YukiView folder in local app data. A dedicated directory can be set with `YUKIVIEW_PRIVATE_DIR`. The Linux container keeps the key in process memory until restart. **Manage key** lets you replace it or remove it. Saving alone does not call the provider.

The following applies to ledger coaching. Inspect the metrics under the generation control. **Generate AI review** explicitly calls the official DeepSeek Chat Completions endpoint with `deepseek-flash`, [thinking disabled](https://api-docs.deepseek.com/guides/thinking_mode/) and [JSON output](https://api-docs.deepseek.com/guides/json_mode/). Check [usage pricing](https://api-docs.deepseek.com/quick_start/pricing/). The server limits the payload to calculated counts, categories, directions, ratios and normalized amounts. It excludes absolute money amounts, tickers, quantities held, account identifiers, dates, notes, original fills and local evidence-worker inputs. The provider still sees sensitive trading characteristics. Generation is optional. Loading a page, switching languages and reading a stored answer do not invoke a model.

The app checks language, structure and evidence keys, then screens excerpts against the selected comparison. The review shows an excerpt when available and uses local rules for the practical step. The archive retains the unfiltered answer, which may contain unsupported claims. These checks do not establish causality or the value of the advice. The stored response is scoped to the portfolio, ledger version, language, prompt version, view and calculated facts. Regenerating incurs another call. Changing the language requires a new request to get generated text in that language. The original notes and source evidence retain their language. A local review step can be copied into an editable hindsight draft. Only saving the note writes it to the journal.

## DeepSeek regression

1. Generate a review in **Trading coach** or the expanded ledger comparison under **AI review**. Follow **Check this suggestion in TraceDance**. A local screen checks relevant citations and known conflicts, the rationale and its limits, timing, observations, comparison and a rejection criterion. Some scenarios add a check on the comparison design.
2. Open **Benchmark**. A conflict, incomplete check, recognized inverted criterion or negative rating on an original answer freezes a case. Identical reviewed metrics in the same language, model and rubric share a case within a ledger. Restore older records using **Verify legacy**. Only supported versions with matching request hashes, data versions, derived facts and available citations qualify. Reconstructed snapshots use the current disclosure filter. Original prompts were not archived.
3. Inspect the outbound metrics. **Regression** shows stored comparisons free of charge. **Run this case → Confirm 2 calls** requests two new non-thinking completions on the same frozen metrics. A uses the current review prompt. B asks for more explicit controls and disproof criteria. Both are billable. No retries run in the background. Replays never become new source cases. Model errors are displayed separately.
4. Read the proposed experiment and its counterexample. The direction audit runs separately on saved text and recognizes a limited set of explicit comparisons. It can miss paraphrases or misread negation. An unknown result requires judgment. Your rating is independent of the screen and cannot rewrite the original grades. No prompt is promoted automatically.
5. The optional local check compares ledger results only when the source data version and approved metrics still match. The equal-outlay replay scales each completed cycle to its first two purchases. It uses future transactions and cannot simulate a prospective trading strategy. Cash comparisons require separate evidence of intent. This targeted regression set measures known failure modes. Assess improvements on fresh examples before making broader claims.

## Local model

TraceDance can use a separate native evaluator for frozen local evidence. The inference adapter expects an authenticated OpenAI-compatible llama.cpp server on `127.0.0.1:18091` with the alias `yukiview-instruct` and JSON schema support. Its model metadata is set to Qwen3-4B-Instruct-2507 Q4_K_M.

On Windows the optional [launcher](../backend/app/runtime.py) expects `ai/llama/llama-server.exe` and `ai/Qwen3-4B-Instruct-2507-Q4_K_M.gguf` in an `ai` directory beside the checkout. Supply those files separately. Run `uv run python -m app.runtime` in `backend`. The launcher creates `private/llama.key` on first use. A manually managed server must share the same local key file and alias.

Set `AI_MODE=local` for the native API and worker, restart them, then open the regression panel in TraceDance. The standard Docker configuration has no local evaluator mounted. `AI_MODE` and `ALLOW_CLOUD` govern the original evidence worker. DeepSeek coaching has its own explicit credential and generation controls.

Optional external data requests use the server settings `SEC_USER_AGENT` for SEC filings and `ALPHAVANTAGE_API_KEY` for quotes. Leave them unset to avoid these lookups. A requested lookup can reveal the requested instrument or issuer to the provider.

## Interpreting a review

**Trading coach** uses the New York cutoff date for the whole report. Daily realized P&L can include partial sales. The habit analysis compares only completed positions, from zero shares back to zero. Reconciliation, statement amounts, missing executions and exclusions are summarized at the bottom of the report. A gap between price-based and statement P&L can include rounding and fees.

### Review a proposed add

1. Compare the worst five closed cycles with the rest. Each sale credits earlier purchases in proportion to the shares still held. Inspect the pre-buy mark at the observed execution price and the final contribution allocated to each buy. Open cycles have no final attribution.
2. Select a multiple of the first purchase. Each subsequent buy uses at most the unspent cost budget. A sale releases average cost in the original proportion. The replay holds prices and exit proportions fixed, allows fractional sizes and scales cash flows including costs. Compare gains with missed winners and remove the largest improvement to check for concentration. Changes are summed in cents per cycle. The limit is a scenario, not an optimal policy.
3. For an open position enter your own limit and proposed spend. Move the decline slider to see the cycle result at the historical fill price after a shock, including realized proceeds. Incremental loss assumes the same entry price with no future fees. Enter an optional loss tolerance to see whether the existing shares or the additional spend put the cycle beyond it. The two components are rounded separately to cents. Inputs stay on this page and do not place orders or request a model.

| Group | Comparison |
| --- | --- |
| Overnight holding with a later purchase below the first fill price | Other overnight holdings |
| At least three buy fills, including a purchase below the first fill price | Exactly two buy fills with the same lower-price condition |
| Intraday holding under 15 minutes | Other intraday holdings |
| Same-day reopening of the same symbol after a losing cycle | Reopening after a flat or profitable cycle |

The normalized measure is total P&L per $1,000 of cumulative purchases. Groups can overlap, and a single order may produce multiple fills. The recurrence flag requires at least 15 cycles on each side, negative total P&L, worse normalized P&L than the comparison group and losses on at least five distinct exit dates. The group also has to stay negative after excluding its three largest losses, after excluding its worst symbol, and in both halves ordered by exit time. These checks surface historical associations. Market conditions, holding period and position size can still influence the outcome.

The sizing replay covers closed cycles with at least three buy fills. Keep only the first two purchases, then sell the same fraction of remaining shares at each actual sale. Compare that with scaling the entire cycle so its purchase outlay equals that of the first two buys. This second calculation uses later fills and is a retrospective decomposition. It assumes fractional shares, proportional proceeds and no repricing of fixed costs, taxes or market impact. Normalization uses cumulative purchase outlay. Equal outlay does not equate holding time or risk. The third-fill comparison marks earlier shares at that fill price and includes earlier sale proceeds.

When a trim restores the initial quantity, compare the extra outlay with subsequent cash proceeds. Moving-average realized P&L allocates part of the difference to remaining basis. Adding the two measures would double-count the effect. The historical comparison requires a lower second purchase and a first sale back to the original quantity, which selects only one type of exit.

**Check evidence** runs the local evidence workflow. Use the DeepSeek reviews tab for the [coaching benchmark](#deepseek-regression) and the Evidence A/B/C tab for the original workflow.

**TraceDance** records failed checks and submitted feedback as review candidates. Inspect the order time, review view and frozen sources before approval. Repeated inputs are marked. Approval reconstructs the tool calls and verifies their hash. Regression reuses this evidence without refetching later records. The next local replay runs A/B/C when every original prompt includes the example identifiers exactly once. Historical A/B rounds retain their original two results. Reviews generated with C already omit the example and remain eligible for two-way replay. A passing structured check covers only the tested fields. Manual feedback can still require adjudication. Keep the approved count and the number of distinct orders in view before drawing conclusions.
