import { lazy, Suspense, useState, useRef } from "react";
import {
  Sparkles,
  ArrowUpRight,
  SlidersHorizontal,
  ShieldCheck,
  Lightbulb,
} from "lucide-react";
import {
  base,
  route,
  useRead,
  useWrite,
  request,
  money,
  asDate,
  type Portfolio,
  type Schema,
} from "./api";
import { say as t, language } from "./language";
import { ErrorNote, Pending } from "./ui";
import "./insights.css";
const DecisionReview = lazy(async () => ({
  default: (await import("./DecisionReview")).DecisionReview,
}));
type Facts = Record<string, string>;
type Data = Schema["Insight"];
const usd = (n: string) => money(Number(n));
const change = (v: string) => (Number(v) > 0 ? "+" + usd(v) : usd(v));
function PortfolioStory({ f, pid }: { f: Facts; pid: string }) {
  const better = Number(f.difference) > 0;
  const efficient = Number(f.capped_per_1k) > Number(f.actual_per_1k);
  const edge = Number(f.decisive_win_pct) < Number(f.break_even_pct);
  const hasTest = Number(f.replayed) > 0;
  const enough = Number(f.replayed) >= 15;
  const emphasis =
    !hasTest || !enough
      ? t(
          "先把每轮赚多少和亏多少分开看",
          "Start with the size of wins and losses",
        )
      : better && !efficient
        ? t(
            "少买几次能减少这批亏损，但每美元的表现反而更差",
            "Fewer buys cut these losses but earned less per dollar",
          )
        : better
          ? t(
              "限制后续买入，这批交易的总结果和每美元表现都值得复查",
              "Test whether smaller positions explain the improvement",
            )
          : t(
              "只保留前两笔买入，并没有改善这批交易的总结果",
              "Keeping only two buys did not improve the total",
            );
  return (
    <>
      <h2>{emphasis}</h2>
      {f.loss_multiple && (
        <p>
          {t(
            `每亏一轮平均亏 ${usd(String(-Number(f.avg_loss)))}，要用 ${f.loss_multiple} 轮平均盈利才能抵消。按这个盈亏幅度，排除持平轮次后，胜率要到约 ${f.break_even_pct}% 才能打平。实际为 ${f.decisive_win_pct}%${edge ? "，赢的次数不够抵消亏损。" : "。"}`,
            `An average loss of ${usd(String(-Number(f.avg_loss)))} consumes ${f.loss_multiple} average wins. With this payoff mix you need about ${f.break_even_pct}% wins to break even, excluding flat cycles. The actual rate was ${f.decisive_win_pct}%.`,
          )}
        </p>
      )}
      {f.gap && Number(f.gross) < 0 && Number(f.gap) > 0 && (
        <p>
          {t(
            `即使完全按成交价算，已清仓交易也亏了 ${usd(String(-Number(f.gross)))}。收付差额又减少了 ${usd(f.gap)}，仅靠降低费用无法补平。差额可能包含舍入。`,
            `Even at execution prices, closed trades lost ${usd(String(-Number(f.gross)))}. Statement differences reduced the result by another ${usd(f.gap)}. They can include rounding. Cutting fees alone would not have closed the gap.`,
          )}
        </p>
      )}
      {hasTest && (
        <>
          <div className="iv-comparison">
            <div>
              <small>
                {t(
                  "实际 · " + f.replayed + " 轮至少买入三次",
                  "Actual · " + f.replayed + " cycles with 3+ buys",
                )}
              </small>
              <strong>{usd(f.actual)}</strong>
              <span>
                {t("每千美元 ", "Per $1,000 ")}
                {usd(f.actual_per_1k)}
              </span>
            </div>
            <div>
              <small>
                {t(
                  "模拟 · 只保留前两笔买入",
                  "Replay · first two buy fills only",
                )}
              </small>
              <strong>{usd(f.capped)}</strong>
              <span>
                {t("每千美元 ", "Per $1,000 ")}
                {usd(f.capped_per_1k)}
              </span>
            </div>
            <div>
              <small>{t("模拟相对实际的变化", "Replay minus actual")}</small>
              <strong className={better ? "green" : "red"}>
                {change(f.difference)}
              </strong>
              <span>
                {t(
                  `${f.improved} 轮改善，${f.hurt} 轮变差`,
                  `${f.improved} improved, ${f.hurt} worsened`,
                )}
              </span>
            </div>
          </div>
          <p>
            {t(
              `少投入了 ${f.spend_reduction_pct}%。`,
              `Purchase outlay fell by ${f.spend_reduction_pct}%. `,
            )}
            {better && !efficient
              ? t(
                  "少亏和更会选时是两回事。这次缩小了亏损的金额，没有改善每一美元的回报。",
                  "The dollar improvement came with less exposure and weaker returns on each dollar. This is poor evidence of better timing.",
                )
              : t(
                  "金额和每千美元结果要一起看，减少投入也会错过盈利。",
                  "Compare the dollar result with the result per dollar. Less exposure can also cut gains.",
                )}
            {f.without_best &&
              t(
                `去掉改善最大的一轮，差额还剩 ${change(f.without_best)}。按清仓时间分，前半段 ${change(f.early_change)}，后半段 ${change(f.late_change)}。`,
                `Excluding the biggest improvement leaves ${change(f.without_best)}. Split by close time, the change was ${change(f.early_change)} in the first half and ${change(f.late_change)} in the second.`,
              )}
          </p>
          {f.same_spend && (
            <>
              <div className="iv-budget">
                <h3>
                  {t(
                    "少亏是因为没再买，还是因为投得少？",
                    "Fewer fills or less capital?",
                  )}
                </h3>
                <p>
                  {t(
                    `把每轮原有的全部买卖等比例缩小，让总买入额恰好等于该轮前两笔。保留所有买卖时机，模拟合计 ${usd(f.same_spend)}，相对实际 ${change(f.size_effect)}。在同样的买入预算下，只留前两笔相比等比例缩小又变化 ${change(f.mix_effect)}。`,
                    `Scale every trade in each cycle down to the outlay of its first two buys. Keeping the original timing yields ${usd(f.same_spend)}, a change of ${change(f.size_effect)}. Dropping later buys instead changes P&L by another ${change(f.mix_effect)} at the same outlay.`,
                  )}
                </p>
                {Number(f.mix_effect) < 0 && Number(f.size_effect) > 0 && (
                  <b>
                    {t(
                      "更值得先测的是总投入上限。直接取消后续买入，在相同投入下表现反而更差。",
                      "Test a spending limit first. Removing later buys did worse at equal outlay.",
                    )}
                  </b>
                )}
                {Number(f.negative_at_third) > 0 &&
                  Number(f.nonnegative_at_third) > 0 && (
                    <p>
                      {t(
                        `第三笔成交前，按那一刻的成交价估算，${f.negative_at_third} 轮已经亏损。同等投入下，只留前两笔在其中 ${f.better_below} 轮表现更好。其余 ${f.nonnegative_at_third} 轮当时未亏，其中 ${f.better_other} 轮只留前两笔更好。两组要分开跟踪。`,
                        `Marked at the third fill, ${f.negative_at_third} cycles were already down. At equal outlay, keeping only two buys did better in ${f.better_below} of them, versus ${f.better_other} of ${f.nonnegative_at_third} cycles that were flat or up. Track the two groups separately.`,
                      )}
                    </p>
                  )}
                <small>
                  {t(
                    "这是事后拆解，缩小比例用到了整轮成交。实际下单时不知道这个比例。总买入额相同也不代表风险或持有时间相同。",
                    "The scale uses the entire cycle, unknown at the time. Matching purchase outlay does not match risk or holding time.",
                  )}
                </small>
              </div>
            </>
          )}
          <div className="iv-cases">
            {["example", "counter"].map((k, i) =>
              i && f.example === f.counter ? null : (
                <a key={k} href={route(pid, "review?decision=" + f[k])}>
                  {i
                    ? t("最小改善或最大代价", "Least favorable")
                    : t("最有利的一轮", "Most favorable")}{" "}
                  · {f[k + "_name"]} {change(i ? f.min_benefit : f.max_benefit)}{" "}
                  <ArrowUpRight size={14} />
                </a>
              ),
            )}
          </div>
          {f.lower_three_plus && (
            <p>
              {t(
                `再看曾低于首买价加仓的交易。买入至少三笔的 ${f.lower_three_plus} 轮里，${f.lower_three_losses} 轮亏损，每千美元 ${usd(f.lower_three_per_1k)}。只买两笔的 ${f.lower_two} 轮为 ${usd(f.lower_two_per_1k)}。`,
                `Among cycles that added below entry, ${f.lower_three_losses} of ${f.lower_three_plus} with three or more buys lost money. They returned ${usd(f.lower_three_per_1k)} per $1,000 vs ${usd(f.lower_two_per_1k)} across ${f.lower_two} with two buys. `,
              )}
              {Number(f.shared_names) > 0 &&
                t(
                  `两组都有的 ${f.shared_names} 只股票中，${f.worse_names} 只在多买组表现更差。`,
                  `Of ${f.shared_names} names in both groups, ${f.worse_names} fared worse with more buys. `,
                )}
              {t(
                "这是两组不同交易，持有时间和行情也会影响结果。",
                "These were different trades. Holding periods and prices can confound the comparison.",
              )}
            </p>
          )}
          <details>
            <summary>{t("模拟是怎么算的", "How the replay works")}</summary>
            <p>
              {t(
                "只选已清仓的轮次。按成交笔数计，同一委托可能拆成多笔。跳过第三笔及以后买入，每次按原来的卖出比例、成交价重算，收付金额同比缩放。假定可以交易零股，未重算固定费用、税费、滑点和闲置资金收益。每千美元按累计买入额计算。模拟使用事后成交，不代表未来结果。",
                "Closed cycles only. Fills can split an order. Skip buys from the third fill, then sell the original fraction of the remaining shares at each actual sale. Proceeds scale proportionally. Fractional shares are assumed. Fixed fees, taxes, slippage and idle cash are not repriced. Per $1,000 uses purchase outlay. This hindsight replay cannot predict future results.",
              )}
            </p>
          </details>
        </>
      )}
      <Action>
        {hasTest
          ? t(
              "接下来 10 次出现第三笔买入时，另记一份只保留前两笔的模拟账。清仓后同时比总亏损、每千美元盈亏和错过的盈利。如果只改善总金额，就把它当作控制风险的办法，别当成择时优势。",
              "For the next 10 third buys, keep a paper version with just the first two. At close compare dollar losses, P&L per $1,000 and missed gains. If only dollars improve, treat this as exposure control, not a timing edge.",
            )
          : t(
              "下一轮开始时先记录可接受的最大亏损和判断失效的条件。清仓后对照实际亏损和原计划，先找到超出预算的轮次。",
              "For the next cycle, log a loss budget and invalidation condition at entry. Compare the close with that budget and flag overruns.",
            )}
      </Action>
    </>
  );
}
function Action({ children }: { children: string }) {
  return (
    <div className="iv-action">
      <Lightbulb size={18} />
      <div>
        <b>{t("下一步怎么验证", "What to test next")}</b>
        <p>{children}</p>
      </div>
    </div>
  );
}
function TradeStory({ f }: { f: Facts }) {
  const cash = f.basis === "statement";
  let headline: string, explanation: string, suggestion: string;
  if (f.cash_change) {
    headline = t(
      `同样留下 ${f.initial_qty} 股，这次加减仓让现金${Number(f.cash_change) >= 0 ? "多" : "少"}了 ${money(Math.abs(Number(f.cash_change)))}`,
      `Same ${f.initial_qty} shares left. Cash changed by ${change(f.cash_change)} vs holding.`,
    );
    explanation = t(
      `假设从头到尾只保留首笔。实际多买的 ${f.extra_qty} 股花了 ${usd(f.extra_cost)}，卖出等量股份收回 ${usd(f.exit_proceeds)}，这段额外资金回报 ${f.extra_pct}%。按平均成本，卖出累计实现 ${usd(f.cycle_realized)}，剩余股份的账面成本比原来变动 ${change(f.basis_change)}。两种口径不能相加，余仓盈亏还没有确定。`,
      `Against holding just the original shares, the extra ${f.extra_qty} shares cost ${usd(f.extra_cost)} and the same quantity sold for ${usd(f.exit_proceeds)}. That is ${f.extra_pct}% on the additional outlay. Average-cost accounting recognizes ${usd(f.cycle_realized)} and changes remaining basis by ${change(f.basis_change)}. Do not add these results. The remaining position is still open.`,
    );
    suggestion = t(
      "把底仓和临时加仓分开记录。下次加仓前写下退出条件，回到原股数时，单算这部分的现金差和占用时间。连续记录 10 次，把没能回到原仓位的情况也保留，避免只挑成功的往返。",
      "Track the core position separately. Before an add, log its exit condition. When shares return to the original level, measure incremental cash and time tied up. Across 10 attempts, keep unfinished ones too to avoid selecting only successful round trips.",
    );
  } else if (f.first_only) {
    headline = t(
      `如果只保留首笔，这一轮会从 ${usd(f.cycle_realized)} 变为 ${usd(f.first_only)}`,
      `First buy only: ${usd(f.first_only)} vs ${usd(f.cycle_realized)} actual`,
    );
    explanation =
      t(
        `最后一笔只实现了 ${usd(f.sale_realized)}，整轮的最高股数却是首笔的 ${f.peak_multiple} 倍。模拟保留首笔，按每次实际卖出比例退出，结果相差 ${change(f.first_change)}。`,
        `The final sale realized ${usd(f.sale_realized)}. Peak shares reached ${f.peak_multiple}× the first fill. Applying the same exit fractions to that first buy changes the result by ${change(f.first_change)}. `,
      ) +
      (f.first_two
        ? t(
            `如果保留前两笔，结果为 ${usd(f.first_two)}，比实际变化 ${change(f.two_change)}。`,
            `With two buys, the result would be ${usd(f.first_two)}, a change of ${change(f.two_change)}. `,
          )
        : "") +
      t(
        "卖出收付按比例缩放，假定可交易零股，实际费用可能不同。",
        "Sale proceeds scale with size. Fractional shares are assumed and actual fees could differ.",
      );
    suggestion =
      Number(f.first_change) > 0
        ? t(
            "先查仓位放大。复盘时把每一次加仓的新增风险列出来，再用同一批卖出时点做只留首笔的模拟。若差距集中在个别大亏，优先检查这些交易是否突破了自己写下的亏损预算。",
            "Audit sizing first. Record the added exposure at each buy and shadow the first fill alone at the same exits. If the gap clusters in a few large losses, check them against the loss budgets recorded at entry.",
          )
        : t(
            "这轮后续买入没有拖累总金额。把同样的退出比例用到之后 10 轮模拟中，再按每千美元买入额比较，检查改善是否只是来自投入更多。",
            "Later buys did not hurt this cycle in dollars. Replay the same exit fractions for 10 more cycles and compare P&L per $1,000 to check whether extra capital alone explains the improvement.",
          );
  } else if (f.state === "open") {
    headline = f.risk_increase_pct
      ? t(
          `这笔加仓让同样价格波动的影响放大了 ${f.risk_increase_pct}%`,
          `This add increased sensitivity to the same price move by ${f.risk_increase_pct}%`,
        )
      : t(
          `按这笔成交价，每波动 1% 约影响 ${usd(f.move_1pct)}`,
          `A 1% move at this fill affects the position by ${usd(f.move_1pct)}`,
        );
    explanation =
      (f.extra_move_1pct
        ? t(
            `以成交价为准，波动 1% 影响 ${usd(f.move_1pct)}，其中新增仓位贡献 ${usd(f.extra_move_1pct)}。`,
            `At this fill a 1% move changes value by ${usd(f.move_1pct)}, including ${usd(f.extra_move_1pct)} on added shares. `,
          )
        : "") +
      t(
        `计入已卖部分后，${Number(f.flat_per_share) > 0 ? `余仓每股净收回 ${usd(f.flat_per_share)} 左右，整轮才打平。` : "已经收回了本轮买入本金。"}这是成本测算，不是目标价。`,
        `Including prior sales, ${Number(f.flat_per_share) > 0 ? `net proceeds of about ${usd(f.flat_per_share)} per remaining share would break even for the cycle.` : "purchases are already covered."} This is an accounting threshold, not a price target.`,
      );
    suggestion = t(
      "在笔记中先写下这轮最多能承受多少美元波动，再用每 1% 的影响换算成幅度。下一次改变股数前重复计算，单独记录哪些变化超出了原计划。",
      "Log the dollar variation you planned to tolerate. Convert it to a percentage using the effect of a 1% move. Repeat before a size change and log any budget overruns.",
    );
  } else {
    const costs =
      cash && Number(f.price_only) > 0 && Number(f.cycle_realized) <= 0;
    headline = costs
      ? t(
          "方向赚了钱，收付差额吃掉了全部收益",
          "The price move paid off but the statement gap erased it",
        )
      : t(
          `只有一次买入，每千美元投入的结果为 ${usd(f.per_1k)}`,
          `One buy returned ${usd(f.per_1k)} per $1,000 spent`,
        );
    explanation =
      (cash
        ? t(
            `按成交价算 ${usd(f.price_only)}，按实际收付算 ${usd(f.cycle_realized)}，差额 ${usd(f.gap)} 可能包含费用和舍入。`,
            `Execution prices give ${usd(f.price_only)} vs ${usd(f.cycle_realized)} on the statement. The ${usd(f.gap)} gap can include fees and rounding. `,
          )
        : "") +
      t(
        "这轮没有后续买入，无法把结果归因于加仓，也没有盘中行情来判定是否卖早。",
        "There was no add to explain the result. Fills alone cannot tell whether an earlier or later exit was available.",
      );
    suggestion = costs
      ? t(
          "下次先在模拟记录中扣除这类往返的收付差额，再比较预期空间。记录 10 轮里有几轮从毛盈利翻成了净亏损。",
          "Deduct the typical statement gap in a paper journal first. Over 10 cycles, count how often a price gain becomes a net loss.",
        )
      : t(
          "把计划退出条件、实际退出触发点、原定亏损预算写在同一条笔记里。下一批单次买入交易按是否遵守计划分组，比较每千美元盈亏。",
          "Record the planned exit, actual trigger and loss budget together. For the next single-buy cycles, compare P&L per $1,000 between trades that followed and missed the plan.",
        );
  }
  return (
    <>
      <h2>{headline}</h2>
      <p>{explanation}</p>
      {f.same_size ? (
        <p>
          {t(
            `开仓前，${f.prior_lower_second} 轮第二笔买得更低，其中 ${f.same_size} 轮第一次卖出刚好回到首笔股数。这 ${f.same_size} 轮的临时加仓往返合计 ${usd(f.extra_total)}，但整轮合计 ${usd(f.final_total)}。有 ${f.extra_wins} 次加仓往返增加了现金，其中 ${f.reversed_to_loss} 次最终整轮仍亏。没减回原股数的轮次不在这个对照里。`,
            `Of ${f.prior_lower_second} prior cycles with a lower second buy, ${f.same_size} returned to the original share count on the first sale. Extra trades totaled ${usd(f.extra_total)}, full cycles ${usd(f.final_total)}. In ${f.reversed_to_loss} of ${f.extra_wins} cash-positive round trips the full cycle still lost money. Other exit patterns are excluded.`,
          )}
        </p>
      ) : (
        f.peers && (
          <p>
            {t(
              `开仓前有 ${f.peers} 轮${({ single: "单次买入", other_add: "未低于首买价的多次买入", lower: "低于首买价再买", repeated_lower: "低价再买且至少三笔买入" } as Facts)[f.peer_group]}，其中 ${f.peer_losses} 轮亏损。比较的是整轮结果，不能据此判断单次加仓的好坏。`,
              `Before entry, ${f.peer_losses} of ${f.peers} cycles with this buying pattern lost money. Those are whole-cycle results, not the effect of an individual add.`,
            )}
          </p>
        )
      )}
      {f.later_closed && (
        <p>
          {t(
            "事后结果，未用于当时判断。整轮最终实现 ",
            "Hindsight only. The cycle later closed at ",
          )}
          {usd(f.later_closed)}
        </p>
      )}
      <Action>{suggestion}</Action>
    </>
  );
}
type Target = { day?: string; decision?: string; view?: "then" | "later" };
export function Insights({
  p,
  target,
  setup = false,
  onDraft,
}: {
  p: Portfolio;
  target: Target;
  setup?: boolean;
  onDraft?: (text: string) => void;
}) {
  const url = base(p.id) + "/insights";
  const q = useRead<Data>(
    url + "?" + new URLSearchParams({ ...target, lang: language }),
    p.id,
    p.data_version,
  );
  if (!q.data) return <Pending retry={q.retry} error={q.error} />;
  if (q.data.facts.rounds === "0") return null;
  return (
    <Report
      key={q.data.signature}
      p={p}
      setup={setup}
      onDraft={onDraft}
      data={q.data}
      target={target}
      url={url}
    />
  );
}
function Report({
  p,
  data,
  target,
  url,
  setup,
  onDraft,
}: {
  p: Portfolio;
  data: Data;
  target: Target;
  url: string;
  setup: boolean;
  onDraft?: (text: string) => void;
}) {
  const f = { ...data.facts, ...data.comparison, ...data.breakdown.facts };
  const [confirmPaid, askPaid] = useState(false);
  const [configured, ready] = useState(data.configured),
    [settings, open] = useState(setup),
    [issue, setIssue] = useState(""),
    [changing, wait] = useState(false),
    [saved, set] = useState(data.saved);
  const input = useRef<HTMLInputElement>(null);
  const w = useWrite(p.id);
  const writing = w.busy || changing;
  const cloud = saved?.result;
  const reading = saved?.reading;
  const ref = data.breakdown.selected[0];
  const alert = data.breakdown.trials
    .find((r) => r.multiple === 2)
    ?.examples.find((e) => e.decision === ref?.decision);
  const takeaway =
    reading?.action === "budget"
      ? (alert
          ? t(
              "以首笔两倍试算，" +
                alert.symbol +
                " 第 " +
                alert.first_hit +
                " 笔买入前只剩 " +
                usd(alert.allowed) +
                " 额度，实际又花了 " +
                usd(alert.requested) +
                "。",
              "Under the 2× scenario, " +
                alert.symbol +
                " had " +
                usd(alert.allowed) +
                " left before buy " +
                alert.first_hit +
                " but the fill cost " +
                usd(alert.requested) +
                ". ",
            )
          : "") +
        t(
          "下次加仓前，用自己的本金上限减去剩余持仓成本。订单超过差额就先暂停核对，别因为均价变低就扩大预算。",
          "Before adding, subtract the remaining cost basis from your own limit. Pause for review when a proposed order exceeds that difference. A lower average cost alone does not justify a larger budget.",
        )
      : reading?.action === "drawdown"
        ? (ref && +ref.peak_shares > +ref.first_shares
            ? t(
                "这轮每跌 $1 要承受的损失从 " +
                  usd(ref.first_shares) +
                  " 扩大到 " +
                  usd(ref.peak_shares) +
                  "。",
                "In this cycle exposure to a $1 drop grew from " +
                  usd(ref.first_shares) +
                  " to " +
                  usd(ref.peak_shares) +
                  ". ",
              )
            : "") +
          t(
            "下次加仓前，按原计划能承受的跌幅，算一遍加仓后的总亏损。超出可承受金额就先暂停，别用更低的均价代替风险判断。",
            "Before adding, test the full position at the decline in your plan. Pause for review if the loss exceeds your tolerance. A lower average cost alone does not reduce exposure.",
          )
        : reading?.action === "separate"
          ? t(
              "先把临时往返的盈利剔除，再复核原持仓允许的亏损范围。不要把这笔已赚的差价算作新预算。",
              "Revisit the original loss budget independently of the cash gain. Keep the gain out of the new budget.",
            )
          : "";
  async function session(remove = false) {
    if (writing) return;
    wait(true);
    setIssue("");
    const key = remove ? null : input.current?.value.trim();
    if (input.current) input.current.value = "";
    try {
      const reply = await request<Schema["ProviderStatus"]>(
        url + "/session",
        p.id,
        { method: "POST", body: { key }, key: crypto.randomUUID() },
      );
      ready(reply.data.configured);
      open(false);
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const story = (
    <div className="iv-story">
      <div className="iv-kicker">
        <SlidersHorizontal size={15} />
        {target.day
          ? t("交易习惯 · 历史模拟", "Trading habits · historical replay")
          : t("这笔操作改变了什么", "What this trade changed")}
        <span>
          {f.basis === "statement"
            ? t("按实际收付", "Statement basis")
            : t("按成交价 · 未扣费用", "Fill prices · before costs")}
        </span>
      </div>
      {target.day ? <PortfolioStory f={f} pid={p.id} /> : <TradeStory f={f} />}
      {Number(f.excluded) > 0 && (
        <small>
          {t("未纳入的成交笔数 ", "Excluded executions ")}
          {f.excluded}
        </small>
      )}
    </div>
  );
  return (
    <section className="iv" data-testid="insights">
      <Suspense fallback={<Pending />}>
        <DecisionReview data={data} pid={p.id}>
          <div className="iv-deep">
            <div className="iv-head">
              <span className="iv-kicker">
                <Sparkles size={17} />
                {t("旧版账本对照", "Legacy ledger comparison")} · DeepSeek Flash
              </span>
              {!p.archived_at && (
                <div className="iv-buttons">
                  <button
                    className="textlink"
                    disabled={writing}
                    onClick={() => {
                      askPaid(false);
                      open(!settings);
                    }}
                  >
                    {settings
                      ? t("收起设置", "Hide settings")
                      : configured
                        ? t("管理密钥", "Manage key")
                        : t("设置密钥", "Set API key")}
                  </button>
                  <button
                    className="primary"
                    disabled={writing}
                    onClick={() => {
                      if (!configured) {
                        open(true);
                        return;
                      }
                      if (!confirmPaid) {
                        askPaid(true);
                        return;
                      }
                      askPaid(false);
                      w.send<Schema["Commentary"]>(
                        url + "/generate",
                        {
                          focus: { ...target, lang: language },
                          signature: data.signature,
                          consent: true,
                        },
                        (r) => {
                          if (r.signature === data.signature) {
                            set(r);
                            open(false);
                          }
                        },
                      );
                    }}
                  >
                    <Sparkles size={16} />
                    {w.busy
                      ? t("正在解读…", "Analyzing…")
                      : confirmPaid
                        ? t(
                            "确认调用 DeepSeek · 计费一次",
                            "Confirm one paid call",
                          )
                        : saved
                          ? t("重新生成解读", "Analyze again")
                          : t("生成 AI 复盘", "Generate AI review")}
                  </button>
                  {confirmPaid && (
                    <button onClick={() => askPaid(false)}>
                      {t("取消", "Cancel")}
                    </button>
                  )}
                </div>
              )}
            </div>
            {settings && !p.archived_at && (
              <form
                className="iv-settings"
                onSubmit={(e) => {
                  e.preventDefault();
                  void session();
                }}
                autoComplete="off"
              >
                <label>
                  {t(
                    "在本机输入 DeepSeek API 密钥",
                    "Enter your DeepSeek API key locally",
                  )}
                  <input
                    type="password"
                    ref={input}
                    autoFocus={setup}
                    placeholder="sk-…"
                    autoComplete="off"
                    disabled={writing}
                    required
                    minLength={16}
                    maxLength={256}
                  />
                </label>
                <div className="iv-buttons">
                  <button className="primary" disabled={writing}>
                    {data.persistent
                      ? t("加密保存", "Save encrypted")
                      : t("本次运行使用", "Use for this session")}
                  </button>
                  {configured && (
                    <button
                      type="button"
                      disabled={writing}
                      onClick={() => void session(true)}
                    >
                      {t("清除密钥", "Forget key")}
                    </button>
                  )}
                </div>
                <small>
                  {data.persistent
                    ? t(
                        "仅在本机用当前 Windows 账户加密保存，重启后自动读取。保存不扣费。",
                        "Encrypted for this Windows account. Restored at startup. Saving is free.",
                      )
                    : t(
                        "密钥只保留在本机服务的内存中，重启服务即清除。保存不扣费，不验证余额。",
                        "The local service keeps this key in memory until restart. Saving does not validate the balance or incur a charge.",
                      )}
                </small>
                <ErrorNote error={issue} />
              </form>
            )}
            <ErrorNote error={w.error} />
            <div aria-live="polite">
              {cloud && saved ? (
                <div className="iv-answer">
                  <small>
                    {t("DeepSeek 解读节选", "DeepSeek excerpt")} ·{" "}
                    {asDate(saved.created, true)} ET
                  </small>
                  {reading?.analysis ? (
                    <p className="dr-opinion">{reading.analysis}</p>
                  ) : (
                    <p>
                      {t(
                        "这次回答没有可核对的解释。下面只展示本机算出的结果。",
                        "No verifiable interpretation was found. The analysis below uses the local ledger.",
                      )}
                    </p>
                  )}
                  {takeaway && (
                    <div className="dr-advice">
                      <b>{t("下一笔怎么做", "Practical step")}</b>
                      <p>{takeaway}</p>
                    </div>
                  )}
                  {onDraft && !p.archived_at && takeaway && (
                    <button
                      className="iv-note"
                      type="button"
                      onClick={() =>
                        onDraft(
                          takeaway +
                            "\n" +
                            t(
                              "原计划的本金上限　\n哪些新事实会改变这项预算　",
                              "Original capital budget  \nWhat new evidence would justify a change  ",
                            ),
                        )
                      }
                    >
                      {t(
                        "把这条规则写入笔记草稿",
                        "Use this in a journal draft",
                      )}{" "}
                      →
                    </button>
                  )}
                  <details className="dr-source">
                    <summary>
                      {t(
                        "查看依据与原始回答存档",
                        "Evidence & original answer archive",
                      )}
                    </summary>
                    <p>
                      {t(
                        "解读仅展示能与本地指标核对的片段。具体操作步骤由本机按账本和风险规则整理。没有证据支持的交易指令不予采用。",
                        "Only selected excerpts appear here. Practical steps use local records and risk checks. Unsupported trading instructions are excluded.",
                      )}
                    </p>
                    <FactList
                      fields={cloud.evidence}
                      values={{ ...data.preview, ...f }}
                    />
                    <a
                      className="ce-inspect"
                      href={route(
                        p.id,
                        "evaluations?track=deepseek&stage=review" +
                          (saved.trace_id ? "&trace=" + saved.trace_id : ""),
                      )}
                    >
                      {t(
                        "打开原回答存档，可能包含已拦截的错误内容",
                        "Inspect the archived response, including rejected content",
                      )}{" "}
                      <ArrowUpRight />
                    </a>
                  </details>
                </div>
              ) : (
                <p>
                  {w.busy
                    ? t(
                        "正在核对亏损来源和相反证据…",
                        "Comparing outcomes, counterevidence and a test for next time.",
                      )
                    : configured
                      ? t(
                          "生成后将分析这组结果支持什么判断，以及哪些解释站不住脚。",
                          "Key set. The replay below is calculated locally. Generate to see the model interpretation here.",
                        )
                      : t(
                          "下方为本机模拟。填写密钥后，可让 DeepSeek 解释哪条判断最值得质疑，以及下次怎么验证。",
                          "The replay below runs locally. Set a key to ask DeepSeek which conclusion to challenge and how to test it.",
                        )}
                </p>
              )}
            </div>
            {!p.archived_at && (
              <details className="iv-privacy">
                <summary>
                  <ShieldCheck size={14} />
                  {t(
                    "生成或确认回归时发送脱敏指标，按用量计费。查看发送内容",
                    "Generation and confirmed replays send de-identified metrics. Usage charges apply. Preview data",
                  )}
                </summary>
                <p>
                  {t(
                    "不发送股票代码、日期、绝对金额、账户、成交明细或笔记。盈亏方向、比例、笔数和每千美元结果仍属于个人交易信息。",
                    "No symbols, dates, absolute amounts, account IDs, fills or notes are sent. Directions, ratios, counts and normalized returns are still personal trading information.",
                  )}
                </p>
                <FactList
                  fields={Object.keys(data.preview)}
                  values={data.preview}
                />
              </details>
            )}
          </div>
        </DecisionReview>
      </Suspense>
      <details className="dr-more">
        <summary>
          {t(
            "展开盈亏计算与其他历史对照",
            "P&L calculations and other comparisons",
          )}
        </summary>
        {story}
      </details>
    </section>
  );
}
const labels: Facts = {
  tail_n: "大额亏损轮数",
  tail_loss: "大额亏损合计",
  tail_with_adds: "其中有追加的轮数",
  rest_net: "其他轮次合计",
  tail_adds: "其中追加贡献",
  tail_three: "其中第三笔及以后贡献",
  tail_add_loss_pct: "其中追加占净亏 %",
  rest_loss_pct: "其他轮次占净亏 %",
  clip_n: "触及两倍预算的轮数",
  clip_help: "两倍上限改善轮数",
  clip_hurt: "两倍上限变差轮数",
  clip_net: "两倍上限盈亏变化",
  clip_rest: "排除最佳改善后的变化",
  retained_pct: "排除最佳后保留的改善 %",
  first_result: "首笔贡献",
  added_result: "追加贡献",
  later_result: "第三笔起贡献",
  add_loss_pct: "追加占净亏 %",
  underwater_count: "浮亏时追加次数",
  pre_add_mark: "最后一次追加前的浮盈亏",
  marked_cycle: "最后成交价估算整轮",
  down_five: "再跌 5% 的整轮试算",
  prior_lower_second: "第二笔更低",
  same_size: "首次减回首笔股数",
  extra_wins: "往返现金增加",
  reversed_to_loss: "往返增现但整轮亏损",
  extra_total: "增量资金合计",
  final_total: "对应整轮合计",
  basis: "计算依据",
  rounds: "完整轮次",
  wins: "盈利轮次",
  losses: "亏损轮次",
  loss_multiple: "平均亏损／平均盈利",
  break_even_pct: "打平胜率 %",
  decisive_win_pct: "不含持平胜率 %",
  flipped: "收付差额翻转轮次",
  lower_three_plus: "低价再买且至少三笔",
  lower_three_losses: "该组亏损轮次",
  lower_three_per_1k: "该组每千美元盈亏",
  lower_two: "低价再买且两笔",
  lower_two_per_1k: "两笔组每千美元盈亏",
  shared_names: "共有股票数",
  worse_names: "多买组较差股票数",
  overlap_overnight: "与跨日组重合轮次",
  lower_signal: "重复程度",
  replayed: "模拟轮次",
  improved: "模拟改善",
  hurt: "模拟变差",
  actual_per_1k: "实际每千美元盈亏",
  capped_per_1k: "模拟每千美元盈亏",
  spend_reduction_pct: "减少的买入额 %",
  scope: "视角",
  side: "方向",
  buys: "买入笔数",
  state: "持仓状态",
  peak_multiple: "峰值股数倍数",
  lower: "低于首买价再买",
  peer_group: "历史分组",
  peers: "历史轮次",
  peer_losses: "历史亏损轮次",
  extra_pct: "增量资金回报 %",
  risk_increase_pct: "价格敏感度增幅 %",
  per_1k: "每千美元盈亏",
  closed: "已清仓盈亏",
  gross: "毛盈亏",
  gap: "收付差额",
  actual: "实际",
  capped: "前两笔模拟",
  difference: "模拟改善金额",
  early_change: "前半段变化",
  late_change: "后半段变化",
  without_best: "去掉最优轮次后",
  first_only: "仅首笔模拟",
  first_change: "仅首笔差额",
  first_two: "前两笔模拟",
  two_change: "前两笔差额",
  cash_change: "现金差",
  basis_change: "成本变化",
  sale_realized: "本次卖出盈亏",
  cycle_realized: "整轮已实现",
  later_closed: "事后结果",
  peer_net: "历史盈亏",
  price_only: "成交价盈亏",
  best_explains_majority: "最佳一轮贡献过半",
};
function FactList({ fields, values }: { fields: string[]; values: Facts }) {
  const dict: Facts = {
    positive: "正",
    negative: "负",
    zero: "零",
    yes: "是",
    no: "否",
    open: "未清仓",
    closed: "已清仓",
    BUY: "买入",
    SELL: "卖出",
    at_fill: "当时",
    hindsight: "事后",
    gross: "成交价",
    statement: "报表",
    lower: "低价再买",
    repeated_lower: "低价再买且至少三笔",
    single: "一次买入",
    other_add: "其他加仓",
    mixed: "混合",
    recurring: "重复",
    concentrated: "集中",
    limited: "样本少",
  };
  return (
    <dl>
      {fields.map((k) => (
        <div key={k}>
          <dt>{t(labels[k] || k, k.replaceAll("_", " "))}</dt>
          <dd>
            {t(dict[values[k]] || values[k], values[k].replaceAll("_", " "))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
