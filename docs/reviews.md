# Reviewing a trade in YukiView

[Home](../README.md) · [Setup and imports](setup.md) · [Account habits](#review-account-habits) · [TraceDance](#review-and-regression) · [Implementation](architecture/README.md#single-order-review)

## Before you confirm

| Action | What leaves the machine | New DeepSeek requests |
| --- | --- | --- |
| Open an order, change language, edit context or recheck saved text | No model input | 0 |
| Get historical sources | Symbol, date range and any requested benchmark or issuer lookup go to public providers | 0 |
| Confirm a trade review | Relative exposure, order intervals, price and cost comparisons, sale contribution shares, earlier behavior, public excerpts and any selected plan or percentages | 1 for both languages |
| Confirm an account-habit analysis | Group sizes and relative outcomes across eligible comparisons | 1 for both languages |
| Confirm an earlier ledger suggestion | Restricted metrics for the selected comparison | 1 for the selected language |
| View stored regression results | No model input | 0 |
| Confirm a new DeepSeek regression pair | A frozen set of eligible ledger metrics, once per prompt | 2 |

YukiView requests `deepseek-flash` with thinking disabled. Check [provider pricing](https://api-docs.deepseek.com/quick_start/pricing/) before you confirm. The order review omits account and order identifiers, journal text, share counts and absolute execution prices. Public excerpts can identify a company. Relative figures can reveal personal trading characteristics.

Use **Manage key** to save, replace or remove a key. Saving alone does not call DeepSeek. The native Windows service uses current-user DPAPI in local app data or the configured `YUKIVIEW_PRIVATE_DIR`. The Linux container holds the key in process memory until restart. Keep the workspace private. [Security and reporting](../SECURITY.md)

## Review a single execution

1. Open **AI review** or choose **Review** in **Trade history**. Filter by ticker and New York date. Match the side and shares before and after the order. The list identifies saved reports.
2. Open **What was known then**. Select a step. Compare the order with the previous position, the price history and dated disclosures. Check for any gaps in evidence.
3. Optionally add intent, plan, position weight after the step, intended limit and sector context. Save or discard before switching steps. These are retrospective details for this review. A budget check needs both weight and limit.
4. Select **Get historical sources** when needed. A sector quote requires an explicit refresh. An unambiguous position history and a usable market or earnings source are required. Headlines alone are insufficient.
5. Inspect the proposed model input. Long rounds may omit steps. Check the count and the first step to which each source applies. **Generate trade review** opens a confirmation. Confirm only if you want a new paid response.

**Two different limits.** The same-stock comparison covers up to 24 earlier orders with one extra neighbor for context. Reconstructing the current position may query up to 100 earlier orders in the same round, plus the selected order. A missing flat start, ambiguous sequence or inconsistent share count blocks generation. A complete round with more than 12 steps may be summarized for the model. Check the preview for omissions.

### Read the decision first

A useful answer distinguishes the selected action, the earlier decision most worth revisiting and the next possible move. Check the verdict, what worked, the mistake, market context, personal pattern, strongest objection, proposed alternative, conditions for changing course and lesson.

| Selected action | A question the answer should resolve |
| --- | --- |
| Entry | What supported acting then, and what was the cost of waiting? |
| Add | How did the purchase change the position and its average cost? A purchase can raise, maintain or lower the average. |
| Trim | Why sell this portion and keep the remainder? |
| Exit | Why close completely? What would justify re-entry from a flat position? |

When there is no clear mistake, the review should explain what was worth keeping. When sizing evidence is missing, it should say which decision remains uncertain. A model can explain an earlier loss correctly and still fail to address your selected sale. Check that the proposed action was possible at the time. A condition already met at execution cannot by itself justify a later change.

### Step-by-step trade context

**Market and company.** Each step uses the last completed session. SPY and an optional sector ETF must match the stock's session. A comparable regular opening print can be included if strictly earlier than the fill. The session's final close, range and volume stay out of an intraday decision. There is no synchronized intraday index feed. The fill is an execution observation.

Disclosures must be public before the relevant step. Date-only releases from the trade date and unverified headlines stay out of new model inputs. Missing coverage cannot establish that no event occurred. See [source configuration](setup.md#public-source-configuration).

**Personal history.** The comparison uses complete, consistently ordered rounds closed before the current position opened. A separate broker snapshot verifies holdings. Up to 24 earlier orders in the same stock supply additional context. The app preserves the original orders and also groups adjacent same-day purchases within five minutes and 0.5% of the first buy, using a share-weighted price. An intervening sale ends the sequence. A changed label leaves multiple plausible explanations.

**Contribution.** Each trim reduces all earlier purchases' remaining weights proportionally. The breakdown allocates the selected sale only. Percentages use separate totals for gross gains and losses before fees. A large contribution alone cannot establish intent or a mistake.

### Saved and disputed answers

Matching reports can be reused. An older input or report version is labeled. Read the report and expand **Model input and usage** when available. For a readable disputed report, use **Go to reply and checks** if shown. Where the original snapshot is available, compare **View the original model input** with the next request preview. Changing a setting does not rewrite a prior reply.

The app checks both languages, required fields, references and selected contradictions. Readable disputed passages appear alongside the checks. Conflicting metadata and unsupported references are flagged. Missing passages stay missing. Disputed reports stay out of accepted summaries and journal drafts. A passing check cannot establish that the advice was useful.

**Recheck saved reply** appears only for an issue with retained response text, unchanged input and no parsed report or readable excerpt. It reprocesses stored content locally. A warning on a readable report does not imply this button will appear. After a timeout, use **Check saved status** if available or reopen that order and check usage. The provider may already have charged for the attempt. A new paid request needs separate confirmation. There is no automatic paid retry.

**Recent reports** considers the eight most recent rows with a report creation time. It returns up to three matching reports without issues. An earlier, disputed or partial answer may be absent from this summary. Open the original order to inspect the available record.

## Review account habits

**Trading coach → Account habits** uses the whole portfolio through the selected cutoff. Only rounds that started and ended flat have a final outcome. The metric is median gross return per round, calculated as sales proceeds less total purchases, divided by total purchases before fees. Groups can overlap. A linked example opens a specific order. Its eventual round return is withheld from that earlier order's model input.

Compare lower-priced adds with other rounds that had adds. Compare repeated lower adds with exactly one lower add. A lower add means buying below the preceding buy. Compare brief intraday holds with other intraday rounds. **Same-day re-entry** compares buying back the same stock on the day of a full exit with other eligible entries, regardless of earlier profit or loss. The separate **Full ledger** comparison below looks only at same-day re-entries and splits them by the previous outcome.

**Analyze habits** asks the model to select a focus from eligible comparisons, explain contrary evidence and propose one practice to change or retain. Both groups must have completed observations. Selecting an example or changing the date does not generate an answer.

<details>
<summary>How the order review checks the reliability of a habit</summary>

The historical check splits completed rounds by closing time and separately excludes the reviewed stock. Each half needs at least three observations per group. The exclusion check needs three observations per group across at least two other stocks in each. Consistency requires all three median differences to have the same sign.

For repeated lower adds versus one, matching uses the same stock, entry dates within 180 days and initial amounts within a factor of two. Both first lower adds must be on entry day or both later, with declines within three percentage points. Controls are used once. Outcome does not select pairs. The app reports the paired median difference only with at least five pairs across at least two stocks. These controls cannot establish a causal effect.

</details>

## Full ledger

Open **Full ledger** explicitly to inspect the broader calculations and historical scenarios. A daily realized result includes partial sales. Closed-round statistics need a full exit. The normalized measure here is P&L per $1,000 of cumulative purchases. The account-habit view above uses a different metric.

<details>
<summary>Interpreting the comparison groups and sizing replay</summary>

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

</details>

An earlier ledger suggestion is available in this view or the expanded ledger section of an order. Its model input is limited to calculated counts, categories, directions, ratios and normalized amounts. It omits original fills, dates, symbols, quantities, absolute cash values, identifiers and notes. The older view combines a checked excerpt with a local practical step. The archive retains the unfiltered answer. Changing language is free. Generating this older suggestion in a second language is a separate request.

## Review and regression

TraceDance has two existing workflows. **Current single-order reviews and account-habit analyses are outside automatic benchmark intake.** A visible warning on a new report does not mean a case was frozen.

### Evidence A/B/C

**Check evidence** runs the original evidence workflow. Scan failed checks and submitted feedback for candidates. Inspect the order time, review view and sources before approval. Approval reconstructs tool calls and verifies their hash. Regression reuses frozen evidence without fetching later data.

A/B/C is available when every original prompt includes the example identifiers exactly once. Historical pairs keep their original results. Reviews generated with C already omit the example and remain eligible for two-way replay. Record human judgments separately. [Optional native evaluator](setup.md#local-model)

### DeepSeek regression

1. Open **Check this suggestion in TraceDance** on an earlier ledger suggestion. The screen checks relevant citations, contradictions, rationale, limits, timing, observations and comparison design.
2. In **Benchmark**, inspect the eligible frozen metrics. A conflict, incomplete check, recognized inverted criterion or negative rating can freeze a case. Matching metrics, language, model and rubric share a case within a ledger.
3. Use **Verify legacy** only for supported older records. Request hashes, data versions, derived facts and citations must match. Reconstructed snapshots use the current disclosure filter. Older original prompts are unavailable.
4. **Regression** shows stored comparisons without a charge. **Run this case → Confirm 2 calls** requests two new responses on the same metrics. A uses the current ledger prompt. B asks for more explicit controls and disproof criteria. Errors are recorded separately. Replays never become source cases.
5. Judge the proposed experiment and its counterexample. Automated checks can miss paraphrases or misread negation. A human rating does not rewrite earlier grades. No prompt is promoted automatically. Check fresh cases before generalizing from known failures.
