import { useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Calculator,
  ChevronDown,
  CornerDownRight,
  ShieldCheck,
} from "lucide-react";
import { asDate, money, route, type Schema } from "./api";
import { say as t } from "./language";
import "./decision-review.css";

type Data = Schema["Insight"];
type Path = Schema["PathReview"];
type Trial = Schema["LimitTrial"];
const usd = (x: string | number) => money(+x);
const tone = (x: string | number) =>
  +x < 0 ? "dr-loss" : +x > 0 ? "dr-win" : "";
const go = (pid: string, id: string) =>
  route(pid, "review?decision=" + id + "&view=later");
const cost = (x: string | number) => Math.round(+x * 100);
const delta = (x: string | number) => (+x > 0 ? "+" + usd(x) : usd(x));
const cash = (x: number) => money(x === 0 ? 0 : x / 100);
function Summary({ data, pid }: { data: Data; pid: string }) {
  const { facts: f, breakdown: b } = data;
  const x = b.facts;
  const item = b.selected[0];
  if (!f.rounds) {
    if (!item) return null;
    if (+item.balance > 0) {
      const now = +x.marked_cycle,
        stress = +x.down_five;
      return (
        <div className="dr-focus">
          <div className="dr-caption">
            {item.symbol} · {asDate(item.at, true)} ET ·{" "}
            {t("这笔成交后仍有持仓", "Open after this fill")}
          </div>
          <h2>
            {f.cash_change
              ? t(
                  "卖回新增股数后，剩余仓位还能承受多少波动？",
                  "What would a pullback do to the remaining shares?",
                )
              : t("这笔成交后，还有多少风险？", "How much exposure remains?")}
          </h2>
          <p>
            {f.cash_change &&
              t(
                "卖回新增部分相对一直持有的现金差为 ",
                "Net cash versus holding ",
              ) +
                delta(f.cash_change) +
                t("。这和账单上本笔的 ", ". The booked ") +
                usd(f.sale_realized) +
                t(" 不能相加。", " on the sale is a separate measure. ")}
            {t("余下 ", "With ")}
            {+item.balance}
            {t(" 股按最后成交价 ", " shares at the last fill of ")}
            {usd(item.last_price)}
            {t(" 估算，整轮 ", " the full cycle is at ")}
            <b className={tone(now)}>{usd(now)}</b>
            {t(
              "。如果从这笔价格再跌 5%，整轮变为 ",
              ". Another 5% drop would put it at ",
            )}
            <b className={tone(stress)}>{usd(stress)}</b>
            {t("。", ". ")}
          </p>
          {f.later_closed && (
            <p>
              {t(
                "事后结果　这轮后来已清仓，实际盈亏 ",
                "Later outcome　The cycle subsequently closed at ",
              )}
              {usd(f.later_closed)}
              {t(
                "。下方仅按这笔成交时的持仓试算。",
                ". The scenario below uses only the shares at this fill.",
              )}
            </p>
          )}
          {now > 0 && stress < 0 && (
            <p>
              {t("按本笔价格计，余仓再跌约 ", "A decline of about ")}
              <b>
                {((100 * now) / (+item.last_price * +item.balance)).toFixed(2)}%
              </b>
              {t(
                " 就会抵消本轮全部盈利，包括已经落袋的部分。",
                " would erase this cycle’s gain, including realized P&L.",
              )}
            </p>
          )}
          <strong>
            {t(
              "把已落袋的结果和未平仓的风险分开。先用下方试算看整轮能否承受回撤，再复核原来的持仓理由。",
              "Keep realized results separate from open risk. Stress the entire cycle below before reassessing the original thesis.",
            )}
          </strong>
        </div>
      );
    }
    const feeFlip = Number(f.price_only) > 0 && +item.net <= 0;
    return (
      <div className="dr-focus">
        <div className="dr-caption">
          {item.symbol} · {t("整轮清仓", "Closed cycle")} ·{" "}
          {asDate(item.at, true)} ET
        </div>
        <h2>
          {item.purchases.length > 1
            ? Number(item.adds) < 0
              ? t("后续买入合计亏了 ", "Later buys lost ") +
                usd(Math.abs(+item.adds!))
              : t("后续买入为这一轮贡献了 ", "Later buys contributed ") +
                usd(item.adds!)
            : feeFlip
              ? t(
                  "成交价有赚，实际收付抵消了价差",
                  "A price gain disappeared after settlement",
                )
              : t("这一轮只有一次买入", "One entry in this cycle")}
        </h2>
        <p>
          {t("首笔贡献 ", "First purchase ")}
          {usd(item.purchases[0].contribution ?? "0")}
          {t("，整轮 ", " · Full cycle ")}
          <b className={tone(item.net)}>{usd(item.net)}</b>
          {t("。", ". ")}
          {x.add_loss_pct &&
            t("追加部分占本轮净亏的 ", "Later buys account for ") +
              x.add_loss_pct +
              t("%。", "% of the net loss. ")}
          {x.underwater_count &&
            t("后续 ", "Of ") +
              (item.purchases.length - 1) +
              t(" 笔买入里，有 ", " later buys, ") +
              x.underwater_count +
              t(
                " 笔发生在原持仓浮亏时。",
                " occurred below the remaining cost basis.",
              )}
          {item.purchases.length === 1 &&
            (feeFlip
              ? t(
                  "先把进出场实际收付差额计入计划，再看预期的价格变化够不够覆盖它。",
                  "Include the observed round-trip gap when checking whether a price move covers friction.",
                )
              : t(
                  "这轮没有后续买入，不能把结果归因于加仓。",
                  "There was no additional purchase to explain the outcome.",
                ))}
        </p>
      </div>
    );
  }
  if (!item || !x.tail_n)
    return (
      <div className="dr-focus">
        <h2>
          {t("已清仓记录里还没有亏损周期", "No losing closed cycles yet")}
        </h2>
      </div>
    );
  const left = +f.rounds - +x.tail_n;
  return (
    <div className="dr-focus">
      <div className="dr-caption">
        {t("亏损从哪里来", "Sources of losses")} · {f.rounds}{" "}
        {t("个已清仓周期", "closed cycles")} ·{" "}
        {f.basis === "statement"
          ? t("实际收付", "Statement basis")
          : t("按成交价，未扣费用", "Fill prices before costs")}
      </div>
      <h2>
        {t("亏损最大的 ", "The worst ")}
        {x.tail_n}
        {t(" 轮亏了 ", " cycles lost ")}
        <span className="dr-loss">{usd(Math.abs(+x.tail_loss))}</span>
        {left > 0 && t("，其余 ", ". The other ")}
        {left > 0 && left}
        {left > 0 && t(" 轮", " cycles ")}
        {left > 0 &&
          (+x.rest_net < 0 ? t("合计亏 ", "lost ") : t("合计赚 ", "gained "))}
        {left > 0 && usd(Math.abs(+x.rest_net))}
      </h2>
      <p>
        {x.tail_add_loss_pct
          ? t(
              "按每次卖出的比例拆开算，前面这 ",
              "Splitting each sale proportionally across purchases, in these ",
            ) +
            x.tail_n +
            t(" 轮里，首笔合计 ", " cycles the first purchases contributed ") +
            cash(cost(x.tail_loss) - cost(x.tail_adds)) +
            t("，后续买入合计 ", " and later purchases ") +
            usd(x.tail_adds) +
            t("，占净亏 ", " · ") +
            x.tail_add_loss_pct +
            t("%。", "% of their net loss. ")
          : t(
              "这些周期合计的后续买入贡献为 ",
              "Additional purchases in these cycles contributed ",
            ) +
            usd(x.tail_adds) +
            t(
              "。单看买入次数解释不了亏损。",
              ". Buy counts alone do not explain the losses.",
            )}
        {x.tail_three &&
          f.difference &&
          +x.tail_three < 0 &&
          -cost(f.difference) - cost(x.tail_three) > 0 &&
          t(
            "但在其余周期里，第三笔及之后的买入合计赚了 ",
            "In the other cycles, purchases from the third onward gained ",
          ) +
            cash(-cost(f.difference) - cost(x.tail_three)) +
            t(
              "。直接禁止第三笔会砍掉这部分盈利。",
              ". A blanket two-buy rule would have removed those gains.",
            )}
      </p>
      <div className="dr-major">
        <b>{item.symbol}</b>
        <span>
          {t("首笔 ", "First ")}
          {usd(item.purchases[0].contribution ?? "0")}
        </span>
        <span>
          {t("追加 ", "Adds ")}
          {usd(item.adds ?? "0")}
        </span>
        <a href={go(pid, item.decision)}>
          {t("打开这轮复盘", "Review cycle")}
          <ArrowUpRight />
        </a>
      </div>
    </div>
  );
}
function EntryList({ item, pid }: { item: Path; pid: string }) {
  return (
    <details className="dr-entries">
      <summary>
        <ChevronDown />
        {t("展开 ", "Inspect ")}
        {item.symbol} {item.purchases.length}
        {t(" 笔买入，逐笔核对", " purchases")}
      </summary>
      <p>
        {t(
          "浮动盈亏用本笔成交价给买入前的剩余股数估值。最终贡献按之后每次卖出的实际比例拆分，尾数可能有分差。",
          "The pre-buy mark values existing shares at this fill. Each entry receives a proportional share of subsequent exits. Rounding can affect cents.",
        )}
      </p>
      <div className="dr-scroll">
        <table>
          <thead>
            <tr>
              {[
                t("买入", "Buy"),
                t("日期 · 美东", "Date · ET"),
                t("买入前浮盈亏", "Open P&L before"),
                t("本次买入", "Spent"),
                t("买入后成本", "New basis"),
                t("最终贡献", "Contribution"),
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {item.purchases.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <a href={go(pid, r.decision)}>{asDate(r.at)} ↗</a>
                </td>
                <td className={tone(r.mark_before ?? 0)}>
                  {r.mark_before ? usd(r.mark_before) : "—"}
                </td>
                <td>{usd(r.spent)}</td>
                <td>{cash(cost(r.before) + cost(r.spent))}</td>
                <td className={tone(r.contribution ?? 0)}>
                  {r.contribution ? usd(r.contribution) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
function ThirdCheck({ b, pid }: { b: Data["breakdown"]; pid: string }) {
  const losing = b.thirds.find((g) => g.state === "loss");
  const gaining = b.thirds.find((g) => g.state === "gain");
  if (!b.thirds.length) return null;
  return (
    <section className="dr-third">
      <h3>
        {t(
          "第三笔之前是浮亏，后续买入就更差吗？",
          "Were later purchases worse when already underwater?",
        )}
      </h3>
      <p>
        {losing && gaining && +losing.net < 0 && +gaining.net < 0
          ? t(
              "两组的后续买入合计都亏了。只看当时的浮盈浮亏，无法避开两边的损失。",
              "Later buys lost money in both groups. The sign of unrealized P&L alone misses losses in either group.",
            )
          : t(
              "按第三笔的成交价给买入前的持仓估值，单看第三笔及之后的贡献。",
              "We value existing shares at the third fill price and isolate the contribution from that buy onward.",
            )}
      </p>
      <div className="dr-groups">
        {b.thirds.map((g) => (
          <div key={g.state}>
            <b>
              {g.state === "loss"
                ? t("原持仓浮亏", "Underwater")
                : g.state === "gain"
                  ? t("原持仓浮盈", "Above cost")
                  : t("持平", "Flat")}{" "}
              · {g.cycles}
              {t(" 轮", " cycles")}
            </b>
            <span>
              {t("第三笔起贡献 ", "From buy 3 ")}
              <b className={tone(g.net)}>{usd(g.net)}</b> · {g.negative}
              {t(" 轮亏损", " losses")}
            </span>
            {g.cycles > 1 && +g.worst < 0 && (
              <span>
                {t("去掉损失最大的一轮 ", "Excluding worst cycle ")}
                <a href={go(pid, g.decision)}>{g.symbol} ↗</a>
                {t("，剩余合计 ", ", total ")}
                {usd(g.without_worst)}
              </span>
            )}
          </div>
        ))}
      </div>
      <small>
        {t(
          "按第三笔成交价计算买入前剩余持仓的浮盈亏。各组投入和样本量不同，不能用总额判断哪组更危险。",
          "Groups use the remaining shares marked at the third fill, excluding earlier realized P&L. Sample sizes and spend differ. Totals alone do not rank risk.",
        )}
      </small>
    </section>
  );
}

function Guard({
  b,
  pid,
  trial,
  choose,
  portfolio,
}: {
  b: Data["breakdown"];
  pid: string;
  trial: Trial;
  choose: (i: number) => void;
  portfolio: boolean;
}) {
  const [idx, select] = useState(0);
  const c = b.selected[idx];
  const hit = trial.examples.find((e) => e.decision === c?.decision);
  const top = trial.examples[0],
    counter = trial.examples.at(-1);
  const x = trial.multiple;
  const step = hit && c?.purchases[hit.first_hit - 1];
  const aggregate = portfolio && trial.affected > 1;
  const concentrated =
    +trial.change > 0 && Number(trial.without_best) < +trial.change * 0.25;
  return (
    <section className="dr-limit">
      <div className="dr-row">
        <h3>
          <ShieldCheck />
          {t(
            "下次加仓前，先看这笔会不会突破预算",
            "Before adding, check the cost against your budget",
          )}
        </h3>
        <div
          className="dr-mult"
          aria-label={t("持仓成本上限试算", "Test a position cost cap")}
        >
          {b.trials.map((r, i) => (
            <button
              type="button"
              aria-pressed={x === r.multiple}
              key={i}
              onClick={() => choose(i)}
            >
              {r.multiple}×
            </button>
          ))}
        </div>
      </div>
      <p>
        {t(
          "开仓时写下这轮最多愿意占用的本金。加仓时只看剩余持仓成本加上新支出。超出预算就先按原计划核对风险，不因价格更低而临时抬高额度。",
          "Set a capital budget when opening a position. Compare the remaining basis plus the proposed spend with that budget. If it exceeds the plan, reassess risk before changing the limit. A lower price alone does not justify a larger budget.",
        )}
      </p>
      <small>
        {t("下面用首笔金额的 ", "Testing ")}
        {x}×
        {t(
          " 做历史试算。它是一个可切换的例子，不代表最佳仓位。",
          " the first purchase. This is an adjustable example, not an optimal size.",
        )}
      </small>
      {c && (
        <div className="dr-case">
          {b.selected.length > 1 && (
            <div className="dr-switch">
              {b.selected.map((y, i) => (
                <button
                  type="button"
                  key={y.decision}
                  aria-pressed={idx === i}
                  onClick={() => select(i)}
                >
                  {y.symbol}
                  <small>{usd(y.net)}</small>
                </button>
              ))}
            </div>
          )}
          <div className="dr-row">
            <b>
              {c.symbol} · {asDate(c.purchases[0].at)} → {asDate(c.at)}
            </b>
            {portfolio && (
              <a href={go(pid, c.decision)}>
                {t("看整轮", "Review")} <ArrowUpRight />
              </a>
            )}
          </div>
          <div className="dr-values">
            {[
              [t("首笔金额", "First buy"), c.purchases[0].spent],
              [t("最高持仓成本", "Peak basis"), c.peak],
              [t("实际盈亏", "Actual"), c.net],
              [t("试算结果", "With cap"), hit?.modeled ?? c.net],
            ].map(([label, n]) => (
              <div key={label}>
                <small>{label}</small>
                <b className={tone(Math.min(+n, 0))}>{usd(n)}</b>
              </div>
            ))}
          </div>
          {hit && step ? (
            <p>
              <b>
                {asDate(step.at)} · {t("第 ", "Buy ")}
                {hit.first_hit}
                {t(" 笔首次超出预算", " first exceeded the cap")}
              </b>
              {t("　当时持仓成本 ", " · Basis before ")}
              {usd(hit.before)}
              {step.mark_before &&
                t("，浮动盈亏 ", " · Open P&L ") + usd(step.mark_before)}
              {t("。这笔花了 ", ". You spent ")}
              {usd(hit.requested)}
              {t("，按试算上限 ", " with a cap of ")}
              {usd(hit.budget)}
              {t(" 只剩 ", " and just ")}
              {usd(hit.allowed)}
              {t(" 空间，超出 ", " left, leaving an excess of ")}
              {cash(cost(hit.requested) - cost(hit.allowed))}
              {t(
                "。按同一上限重算这一笔及后续所有成交，整轮盈亏变化 ",
                ". Replaying this and every subsequent fill with the cap changes the full cycle by ",
              )}
              <b className={tone(hit.change)}>{delta(hit.change)}</b>
              {t("。", ". ")}
            </p>
          ) : (
            <p>
              {t(
                "这一轮没有超过该上限。改变这个参数不会改变这轮结果。",
                "The cap never bound on this cycle. Its result is unchanged.",
              )}
            </p>
          )}
          {+c.peak_shares > +c.first_shares && (
            <p className="dr-sensitivity">
              {t(
                "从首笔到持股最多时，每股成本从 ",
                "From entry to peak share count, average cost moved from ",
              )}
              {usd(c.first_unit_cost)}
              {t(" 变为 ", " to ")}
              {usd(c.peak_unit_cost)}
              {t(
                "。股价每跌 $1，对应的账面损失从 ",
                ". The loss on a $1 price drop grew from ",
              )}
              <b>
                {usd(c.first_shares)}
                {t(" 增至 ", " to ")}
                {usd(c.peak_shares)}
              </b>
              {+c.peak_unit_cost < +c.first_unit_cost
                ? t(
                    "。均价降了，同样跌幅下要承担的美元损失却更大。",
                    ". A lower average cost came with more dollars at risk for the same $1 move.",
                  )
                : t(
                    "。加仓前，把这笔新增风险也算进计划。",
                    ". Include that extra exposure in the plan before adding.",
                  )}
            </p>
          )}
          <EntryList item={c} pid={pid} />
        </div>
      )}
      {portfolio && (
        <div className="dr-effect">
          <h3>
            {t("把这条规则放到所有已清仓交易里", "Across all closed cycles")}
          </h3>
          {trial.affected ? (
            <>
              <p>
                {trial.affected}
                {t(" 轮受影响，", " affected · ")}
                {trial.better}
                {t(" 轮更好 ", " improved ")}
                <b className="dr-win">{delta(trial.benefit)}</b>
                {t("，", " · ")}
                {trial.worse}
                {t(" 轮更差 ", " worse ")}
                <b className="dr-loss">{usd(trial.penalty)}</b>
                {t("，合计变化 ", " · Net change ")}
                <b>{delta(trial.change)}</b>
                {t("。", ". ")}
              </p>
              {aggregate && top && +top.change > 0 && (
                <p>
                  <b>
                    {t(
                      "去掉改善最大的一轮 ",
                      "Without the largest improvement, ",
                    )}
                    <a href={go(pid, top.decision)}>{top.symbol} ↗</a>
                    {t("，合计变化为 ", ", the change is ")}
                    {delta(trial.without_best)}
                    {t("。", ". ")}
                  </b>
                  {concentrated
                    ? t(
                        " 效果集中在个例。把上限用作超额提醒更合适，不能据此认定每轮照做都会更好。",
                        " One cycle dominates. Treat the cap as a review trigger, not a general performance claim.",
                      )
                    : ""}
                </p>
              )}
              {counter && +counter.change < 0 && (
                <p>
                  {t("反例　", "Counterexample　")}
                  <a href={go(pid, counter.decision)}>
                    {counter.symbol} · {asDate(counter.at)} ↗
                  </a>
                  　{t("实际 ", "Actual ")}
                  {usd(counter.original)}
                  {t("，试算 ", " · Modeled ")}
                  {usd(counter.modeled)}
                  {t("，结果反而少了 ", " · Worse by ")}
                  {usd(Math.abs(+counter.change))}
                  {t("。", ". ")}
                </p>
              )}
            </>
          ) : (
            <p>
              {t("没有一轮超过当前试算上限。", "No cycle exceeded this cap.")}
            </p>
          )}
        </div>
      )}
      <small>
        {t(
          "试算在首笔时确定上限，后续买入只保留额度内的部分。每次按原持仓卖出比例减仓，释放对应平均成本。金额按比例缩放，固定费用与实际成交可能有差异。",
          "The first fill sets the cap. Later fills use only the remaining budget. Each sale releases average cost in the original proportion. Fixed fees and live fills can differ.",
        )}
      </small>
    </section>
  );
}

export function LiveBudget({ item, x }: { item: Path; x: number }) {
  const [amount, enter] = useState(""),
    [bound, change] = useState(""),
    [risk, setRisk] = useState(""),
    [move, stress] = useState("5");
  const basis = cost(item.paid),
    limit =
      bound !== ""
        ? cost(bound)
        : Math.round(x * cost(item.purchases[0].spent));
  const gap = limit - basis;
  const valid = (v: string) =>
    /^\d{1,9}(\.\d{1,2})?$/.test(v) && Number.isFinite(+v);
  const ok =
    valid(amount) &&
    +amount > 0 &&
    (bound === "" || (valid(bound) && +bound > 0));
  const total = basis + cost(amount),
    excess = total - limit;
  const p = +move;
  const mark = Number(item.stress[p]);
  // Use the rounded ledger result plus the separately rounded incremental loss.
  const extra = ok ? Math.round((cost(amount) * p) / 100) : 0;
  const combined = cost(mark) - extra;
  const over = -combined - cost(risk);
  const canCompare = ok || !amount;
  return (
    <div className="dr-current">
      <div className="dr-row">
        <h3>
          <Calculator />
          {t("按这时的持仓试算", "Test the position at this fill")} ·{" "}
          {item.symbol}
        </h3>
        <small>
          {t("截至 ", "Through ")}
          {asDate(item.at, true)} ET · {+item.balance} {t("股", "shares")}
        </small>
      </div>
      <p>
        {t("剩余持仓成本 ", "Remaining basis ")}
        <b>{cash(basis)}</b>
        {t("。试算默认用首笔 ", ". Default budget uses ")}
        {usd(item.purchases[0].spent)} × {x}
        {t("，可直接改成你的计划金额。", " or enter your own plan.")}
      </p>
      <div className="dr-inputs">
        <label>
          {t("本轮成本上限 · USD", "Cost limit · USD")}
          <input
            type="number"
            step="0.01"
            min="0.01"
            value={bound}
            onChange={(e) => change(e.target.value)}
            placeholder={(
              Math.round(x * cost(item.purchases[0].spent)) / 100
            ).toFixed(2)}
          />
        </label>
        <label>
          {t("准备追加的金额 · USD", "Proposed spend · USD")}
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => enter(e.target.value)}
            placeholder={t("输入后立刻试算", "Enter an amount")}
          />
        </label>
        <div aria-live="polite" className="dr-check">
          {ok ? (
            <>
              <small>
                {t("试算持仓成本 ", "New basis ")}
                {cash(total)}
              </small>
              <b className={excess > 0 ? "dr-loss" : ""}>
                {excess > 0
                  ? t("超出计划 ", "Over budget ") + cash(excess)
                  : t("未超出，还剩 ", "Within plan · Remaining ") +
                    cash(-excess)}
              </b>
            </>
          ) : amount || (bound && (!valid(bound) || +bound <= 0)) ? (
            t(
              "请填写正数，最多两位小数。",
              "Enter positive amounts with up to two decimals.",
            )
          ) : (
            <>
              <small>{t("当前与上限的差额", "Budget comparison")}</small>
              <b>
                {gap < 0
                  ? t("已超额 ", "Over by ")
                  : t("未用额度 ", "Remaining ")}
                {cash(Math.abs(gap))}
              </b>
            </>
          )}
        </div>
      </div>
      {ok && excess > 0 && (
        <p className="dr-excess">
          <CornerDownRight />
          <span>
            {gap > 0
              ? t(
                  "按这个预算，本次还能容纳 ",
                  "The current budget has room for ",
                ) +
                cash(gap) +
                t("。", " more. ")
              : t("当前预算已用完。", "The current budget is exhausted. ")}
            {t(
              "先暂停超出额度的部分。若唯一变化是股价更低，沿用原预算。",
              "Pause the excess for review. Keep the original limit if only the price changed.",
            )}
          </span>
        </p>
      )}
      <div className="dr-shock">
        <div className="dr-row">
          <b>
            {t("不追加，股价再跌 ", "With no add, another ")}
            {p}%{t(" 会怎样？", " drop")}
          </b>
          <span>
            {t("整轮估算 ", "Estimated cycle ")}
            <b className={tone(mark)}>{usd(mark)}</b>
          </span>
        </div>
        <input
          aria-label={t("模拟跌幅", "Simulated decline")}
          type="range"
          min="0"
          max="30"
          step="1"
          value={move}
          onChange={(e) => stress(e.target.value)}
        />
        <small>
          {t("从最后成交价 ", "From the last fill of ")}
          {usd(item.last_price)} → {usd(+item.last_price * (1 - p / 100))}
          {t(
            "。含已卖部分的实现盈亏，不计未来费用。这里是历史价格，不是实时行情。",
            ". Includes realized P&L. Historical fill, excluding future costs.",
          )}
        </small>
        {ok && (
          <p aria-live="polite">
            {t("如果按同一价格再投入 ", "Adding ")}
            {cash(cost(amount))}
            {t("，同样跌 ", " at that price before the same ")}
            {p}%
            {t("，新增部分会再亏约 ", " decline would add a loss of about ")}
            <b className={tone(-extra)}>{cash(extra)}</b>
            {t("，整轮估算变为 ", ". Estimated cycle after adding ")}
            <b className={tone(combined)}>{cash(combined)}</b>
            {t(
              "（两部分分别取整到美分）。",
              " (each component rounded to cents).",
            )}
          </p>
        )}
        <div className="dr-tolerance">
          <label>
            {t("整轮最多能接受的亏损 · USD", "Maximum cycle loss · USD")}
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={t("选填，输入正数或 0", "Optional, zero or more")}
              value={risk}
              onChange={(e) => setRisk(e.target.value)}
            />
          </label>
          <div aria-live="polite">
            {!risk ? (
              t(
                "设好亏损上限，看看这次波动会不会超出你能承受的范围。",
                "Set a loss limit to check the impact of this move.",
              )
            ) : !valid(risk) || !canCompare ? (
              t(
                "请核对输入金额，最多两位小数。",
                "Check your inputs. Use up to two decimals.",
              )
            ) : (
              <>
                <b className={over > 0 ? "dr-loss" : ""}>
                  {ok
                    ? t("追加后", "With the add")
                    : t("不追加", "Without adding")}
                  {over > 0
                    ? t("，超出亏损上限 ", " · Loss limit exceeded by ") +
                      cash(over)
                    : t("，未超出亏损上限", " · Within the loss limit")}
                </b>
                {over > 0 && (
                  <p>
                    {-cost(mark) > cost(risk)
                      ? t(
                          "在这个跌幅下，现有仓位本身就超限了。先复核原持仓的风险预算。",
                          "Even without an add, the position breaches the limit in this scenario. Review the existing exposure first.",
                        )
                      : t(
                          "原持仓在限额内，新增部分让整轮超限。调低追加金额再试一次。",
                          "The existing position fits the limit. The add pushes it over. Test a smaller amount.",
                        )}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <small>
        {t(
          "所有输入仅用于当前页面的本机试算，不发送给模型，也不会下单。",
          "Inputs stay on this page. No orders or model requests.",
        )}
      </small>
    </div>
  );
}
function Position({ b, x }: { b: Data["breakdown"]; x: number }) {
  const [index, show] = useState(0);
  const item = b.open_positions[index];
  return item ? (
    <section className="dr-live">
      {b.open_positions.length > 1 && (
        <select
          aria-label={t("持仓", "Position")}
          value={index}
          onChange={(e) => show(+e.target.value)}
        >
          {b.open_positions.map((r, i) => (
            <option key={r.decision} value={i}>
              {r.symbol}
            </option>
          ))}
        </select>
      )}
      <LiveBudget item={item} x={x} key={item.decision} />
    </section>
  ) : null;
}
export function DecisionReview({
  data,
  pid,
  children,
}: {
  data: Data;
  pid: string;
  children: ReactNode;
}) {
  const b = data.breakdown;
  const [choice, choose] = useState(2);
  const trial = b.trials[choice];
  const [page, goTo] = useState("case");
  const hasPosition = b.open_positions.length > 0;
  const portfolio = !!data.facts.rounds;
  return (
    <div className="dr">
      <Summary data={data} pid={pid} />
      {children}
      {hasPosition && trial && (
        <div className="dr-tabs">
          <button aria-pressed={page === "case"} onClick={() => goTo("case")}>
            {t("用旧交易试一遍", "Test on past trades")}
          </button>
          <button
            aria-pressed={page === "current"}
            onClick={() => goTo("current")}
          >
            {t("用现有持仓算下一笔", "Check an open position")}
          </button>
        </div>
      )}
      {trial && page === "case" && (
        <Guard
          b={b}
          pid={pid}
          portfolio={portfolio}
          trial={trial}
          choose={choose}
        />
      )}
      {portfolio && page === "case" && <ThirdCheck b={b} pid={pid} />}
      {hasPosition && (!trial || page === "current") && (
        <Position b={b} x={trial?.multiple ?? 2} />
      )}
    </div>
  );
}
