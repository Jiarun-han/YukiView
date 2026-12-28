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

**AI review** lists 25 orders at a time. Filter by ticker or New York date, or use **Review** in **Trade history**. The first screen identifies the execution, shares before and after, and its report status. Opening an order, returning to the list and changing languages are free.

1. **Check the context.** The account comparison uses every verified round that closed before this position opened. The latest 24 same-stock orders provide secondary context. Each match points to an observed step. Historical entry amounts give an ordinal comparison only. Neither orders nor correlations establish intent. An explanation should include a plausible alternative and a pre-trade check.
2. **Get historical sources** queries public providers using the ticker and date range. Public disclosures must predate the first fill. Price and volume comparisons use completed sessions. The regular opening print can also enter the review when its timestamp is strictly earlier than the fill and the prices are comparable. The same day’s final close, range and volume stay out. The fill itself is an observation about execution, not a pre-trade quote. Headlines without verification stay out of the model input. A market or earnings source and an unambiguous position history are required. Missing categories remain visible.
3. **Preview model input** shows the proposed payload. It includes time between orders, relative exposure, price and cost comparisons, gross contribution shares on a sale, aggregate cross-stock comparisons and recent same-stock history, and numbered public excerpts. Each excerpt identifies the first step it can inform. Long rounds are condensed for the model. The preview gives the number of omitted steps. Names or dates in those excerpts may identify the issuer. The payload omits account and order identifiers, notes, share counts and absolute execution prices.
4. **Generate trade review** opens a confirmation. Confirming authorizes one billable DeepSeek Flash request for both languages with thinking disabled. The report gives a verdict, evaluates the current choice separately from earlier decisions, weighs market and personal evidence, considers the strongest objection, and describes what to do at the next trigger. Only an accepted report can seed a journal draft. Check the original sources before relying on model judgments.
5. The ledger view, historical simulations and TraceDance are separate, expandable tools. The legacy ledger comparison uses a different prompt and evaluation workflow.

**Read the decision first.** The review separates the action under consideration from the earlier decision that deserves the most scrutiny. The alternative describes what to do at that point and what new observation would change the choice. A price condition already met at execution cannot serve as new evidence by itself. A prior-session comparison says little about the index at the exact fill.

**Locate the decision.** The step numbers beside the verdict correspond to actual executions through the selected order. A New York date change or an intervening sale ends a sequence of purchases. Grouping adjacent buys measures their combined contribution without assuming they came from the same plan. Where the proposed intervention lies outside the leading group, the model must explain the difference. On a trim, also check the amount still exposed. After a close, the only possible next moves are staying flat or re-entering.

**Read the breakdown.** Each trim reduces the remaining weight of all earlier purchases proportionally, consistent with moving average accounting. The chart allocates only the selected sale. Percentages use separate totals for gross gains and gross losses, before fees. The amount contributed by an order does not establish intent or prove it was a mistake. There is no realized contribution chart for an entry or an add.

**Saved and failed requests.** Matching reports are reused. Evidence changes and older prompts are identified. The application preserves the earlier basis where available. It checks both languages, required contents, references and selected factual contradictions without rewriting the model's decision. A technical pass cannot verify every claim or the usefulness of the advice. A readable disputed answer appears as a labeled original with checks next to the affected passages. The checks use its original input. The next request preview is separate. A missing list of references is explicitly labeled. Readable original passages can still be inspected, but the app does not infer a citation from the source list. Fabricated references remain blocked. Identical metadata repeated in both language sections can be read locally. Conflicting metadata is never silently resolved. Missing, unsafe or unverifiable material is never filled in. Disputed reports stay out of accepted summaries and journal drafts. When available, **Recheck saved reply** only re-parses stored content. A timeout can follow a billable request. Check the saved status and usage first. A new paid attempt requires another confirmation.

### Review account habits

**Trading coach → Account habits** covers all orders before the cutoff across the portfolio. Pick a cutoff date and a behavior to compare complete flat-to-flat rounds with and without that behavior. A lower-priced add is compared only with other rounds that had adds. A short hold is compared with other intraday rounds. The metric is median gross return per round, calculated as sales proceeds less total purchases, divided by total purchases, before fees. Groups can overlap. An example opens the relevant order. The return beside it belongs to the whole round and is withheld from that earlier order's model input.

Lower adds are buys below the preceding buy. Comparing repeated lower adds with a single lower add separates two decisions. Split the full set of completed rounds by closing time, and separately exclude the reviewed stock. Each half needs at least three observations per group. The exclusion check also needs three per group across at least two other stocks in each. Consistency means that all three median differences have the same sign. This is a descriptive check only.

**Analyze habits** requests one concrete change or practice to retain, supporting and conflicting evidence, and an action before the next order. The model selects a topic from all eligible comparisons. Only anonymous group counts and relative outcomes leave the app. Confirmation covers both languages. A saved match is reused while its record is available. If no comparable group exists the button stays disabled or hidden. **Full ledger** explicitly opens the more expensive account calculation and historical scenarios. It does not generate a model response on its own.

### Step-by-step trade context

Open a trade and choose a step under **What was known then**. Prices use the last completed session before that step. The fill and the regular open are compared with the relevant previous close. SPY and an optional sector ETF must match the stock's session. A dash means unavailable. There is no synchronized intraday index feed. A missing publication does not establish that nothing happened.

**Add intent, exposure limit and sector context** optionally records the plan, purpose of a step, position weight after it and the intended limit. Save or discard before switching steps. These are retrospective, review-specific details. Both weight and limit are needed to check the budget. A sector quote requires an explicit source refresh. Selected categories and percentages appear in the model preview and are sent only on confirmation. Journal contents, quantities and cash amounts remain local.

A second calculation groups adjacent buys on the same day within five minutes and 0.5% of the first buy, using a share-weighted price. Original orders remain intact. Historical comparisons use rounds completed before entry. The coach uses its own selected cutoff. All matching behaviors are retained and can overlap.

For two or more lower adds vs exactly one, each pair uses the same stock, entry dates within 180 days and initial amounts within a factor of two. Both first lower adds must be on the entry day or both later, with declines within three percentage points. Matching does not reuse controls or select by outcome. The app shows a median paired gross return difference only with five or more pairs across at least two stocks. This sample floor cannot establish causation.

Old replies are checked against the exact input originally sent. Viewing, editing, switching languages and opening the coach do not request a model response.

### Public source configuration

- Daily USD prices and volumes come from Yahoo Finance chart history. The benchmark uses the same completed session. A large mismatch can suppress the execution comparison. These public endpoints can change or be rate limited.
- The [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) supply filing acceptance times and available XBRL facts for the corresponding accession. Where available, issuer releases take priority. AlphaQuery can supply a historical EPS figure if a full report is unavailable. EPS alone cannot establish revenue, margins or guidance. Google News RSS is a fallback for older headlines. These are marked unverified and excluded from new model inputs. These sources do not guarantee coverage of every symbol or report.
- For a supported issuer, create an untracked UTF-8 file named `issuers.json` in the operator-controlled directory set by `YUKIVIEW_PRIVATE_DIR`. Its JSON object maps each uppercase symbol to the issuer's verified investor relations hostname without a scheme, port or path. A hostname string uses the Q4 feed. An object with keys `host` and `feed` can select a compatible feed. Choose `q4` for US Eastern Q4 releases, `dated-sitemap` for dated press release URLs in a sitemap, or `ir-archive` for an archive with timestamped release articles. Date-only releases are excluded on the trade date. Keep this file and the credential directory outside the checkout. The default installation contains no issuer list. Without the list, market data, EDGAR and headline lookups still work subject to provider availability. The next earnings date is only shown when a pre-trade announcement supplies it.

### Credentials and ledger coaching

In **Trading coach**, use **Manage key** to replace or remove a saved key. The legacy comparison is available under **Full ledger** or the expandable ledger section of an order. Use **Set API key** on a trusted local machine. In the native Windows build, the service protects the key with current-user DPAPI outside the checkout. The default directory is the YukiView folder in local app data. A dedicated directory can be set with `YUKIVIEW_PRIVATE_DIR`. The Linux container keeps the key in process memory until restart. **Manage key** lets you replace it or remove it. Saving alone does not call the provider.

The following applies to the legacy ledger comparison. Inspect the metrics under the generation control. **Generate AI review** explicitly calls the official DeepSeek Chat Completions endpoint with `deepseek-flash`, [thinking disabled](https://api-docs.deepseek.com/guides/thinking_mode/) and [JSON output](https://api-docs.deepseek.com/guides/json_mode/). Check [usage pricing](https://api-docs.deepseek.com/quick_start/pricing/). The server limits the payload to calculated counts, categories, directions, ratios and normalized amounts. It excludes absolute money amounts, tickers, quantities held, account identifiers, dates, notes, original fills and local evidence-worker inputs. The provider still sees sensitive trading characteristics. Generation is optional. Loading a page, switching languages and reading a stored answer do not invoke a model.

The app checks language, structure and evidence keys, then screens excerpts against the selected comparison. The review shows an excerpt when available and uses local rules for the practical step. The archive retains the unfiltered answer, which may contain unsupported claims. These checks do not establish causality or the value of the advice. The stored response is scoped to the portfolio, ledger version, language, prompt version, view and calculated facts. Regenerating incurs another call. Changing the language requires a new request to get generated text in that language. The original notes and source evidence retain their language. A local review step can be copied into an editable hindsight draft. Only saving the note writes it to the journal.

## DeepSeek regression

1. Generate a legacy review in **Trading coach → Full ledger** or the expanded ledger comparison under **AI review**. Follow **Check this suggestion in TraceDance**. A local screen checks relevant citations and known conflicts, the rationale and its limits, timing, observations, comparison and a rejection criterion. Some scenarios add a check on the comparison design.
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

**Full ledger** uses the New York cutoff date for the whole report. Daily realized P&L can include partial sales. The habit analysis compares only completed positions, from zero shares back to zero. Reconciliation, statement amounts, missing executions and exclusions are summarized at the bottom of the report. A gap between price-based and statement P&L can include rounding and fees.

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
