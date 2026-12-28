import {
  BadgeAlert,
  ChartNoAxesCombined,
  Clock3,
  ScanLine,
} from "lucide-react";
import { type Schema, asDate, money, shares } from "./api";
import { language, say as t } from "./language";
import "./reviewContext.css";

type View = Schema["BriefView"];
type Step = Schema["Step"];
type Field = keyof Schema["Assessment"];
type Finding = Schema["Finding"];

const names = {
  start: t("首次买入", "Entry"),
  add: t("加仓", "Add"),
  trim: t("减仓", "Trim"),
  close: t("清仓", "Exit"),
};
const fields: [Field, string][] = [
  ["strength", t("这一步的价值", "What worked")],
  ["mistake", t("最值得改的决定", "Decision to reconsider")],
  ["why", t("当时的行情与公司信息", "Market and company context")],
  ["habit", t("习惯是否改变判断", "How the comparison affects the decision")],
  ["counter", t("最强反证", "Strongest counterargument")],
  ["alternative", t("当时的处理方案", "Alternative at the time")],
  ["reconsider", t("什么信号会改变判断", "When to change course")],
  ["lesson", t("下次怎么做", "Next decision")],
];
const refs: Record<string, string> = {
  entry: t("首买价", "initial entry"),
  last_buy: t("上次买价", "previous buy"),
  average: t("平均成本", "average cost"),
  prior_close: t("前收", "prior close"),
};

function seconds(n: number) {
  if (n < 120) return t(n + " 秒", n + " sec");
  if (n < 3600)
    return t(
      Math.floor(n / 60) + " 分 " + (n % 60) + " 秒",
      Math.floor(n / 60) + " min " + (n % 60) + " sec",
    );
  return t(
    Math.floor(n / 3600) + " 小时 " + Math.floor((n % 3600) / 60) + " 分",
    Math.floor(n / 3600) + " h " + Math.floor((n % 3600) / 60) + " min",
  );
}
function qty(n: string) {
  return shares(n.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));
}
function label(step: Step, seq: Step[]) {
  if (step.kind !== "add") return names[step.kind];
  const n = seq.filter(
    (s) => s.kind === "add" && s.ordinal <= step.ordinal,
  ).length;
  return t("第 " + n + " 次加仓", "Add " + n);
}
function remark(x: Finding, w: View["scene"]["window"]) {
  const ref = refs[x.observed ?? ""] ?? t("参考价", "reference");
  switch (x.code) {
    case "unverified_limit":
      return t(
        "第 " + x.verified + " 步没有证据表明超过当时的仓位上限。",
        "No evidence of exceeding the limit at step " + x.verified + ".",
      );
    case "step_market":
      return t(
        "第 " + x.verified + " 步的行情无法支持原文的方向判断。",
        "The available prices at step " +
          x.verified +
          " do not support the stated direction.",
      );
    case "sector_unknown":
      return t(
        "第 " + x.verified + " 步缺少同日行业数据。",
        "No aligned sector data for step " + x.verified + ".",
      );
    case "previous_unknown":
      return t(
        "第 " + x.verified + " 步缺少当时已收盘的大盘对照。",
        "No preceding benchmark session for step " + x.verified + ".",
      );
    case "wrong_decision":
      return t(
        "建议只改了更早的操作，没有说明所选第 " + x.verified + " 步该怎么做。",
        "The alternative changes an earlier trade without addressing the selected step " +
          x.verified +
          ".",
      );
    case "compound_missing":
      return t(
        "原文另有披露或走势条件。模型只记录了部分触发条件，不能单凭当前价格判断已满足。",
        "The plan also requires an event or price sequence. Its structured trigger is incomplete. Price alone cannot settle it.",
      );
    case "opening_unknown":
      return t(
        "这份资料没有当时的开盘价，不能用开盘价解释盈亏。",
        "No verified session open was supplied for this comparison.",
      );
    case "motive_claim":
      return t(
        "成交只能说明你做了什么。题材、情绪或唯一持仓理由不能从成交推断。",
        "Executions alone cannot establish your motive or sole reason for holding.",
      );
    case "coverage":
      return t(
        "缺少核实过的新闻，无法据此认定公司没有新消息。",
        "Missing verified coverage cannot establish that there was no news.",
      );
    case "control_scope":
      return t(
        "对照组只含恰好一次低价追加的轮次，不含其他交易。",
        "The control includes exactly one lower-priced add per round, excluding other trades.",
      );
    case "group_scope":
      return t(
        "合并可能的分批成交会改变低价追加次数，原答没有说明这种差异。",
        "Grouping possible split orders changes the count of lower adds. The reply skipped this distinction.",
      );
    case "driver_omitted":
      return t(
        "原答选择了另一笔，但没有对照贡献了 " +
          x.verified +
          " 毛" +
          (x.observed === "loss" ? "亏损" : "盈利") +
          "的主要买入组，优先顺序缺少依据。",
        "The selected step was outside the group contributing " +
          x.verified +
          " of gross " +
          (x.observed === "loss" ? "losses" : "gains") +
          ". The reply did not quantify that comparison.",
      );
    case "residual_missing":
      return t(
        "原答回到了先前的加仓。到了这次减仓时，还需要单独解释保留剩余仓位的依据。",
        "This revisits the earlier add. The choice to keep the residual position at the trim still needs a reason.",
      );
    case "sold_exposure":
      return t(
        "这部分仓位已经卖出。之后只能决定怎样处理剩余持仓，或是否重新买入。原答把后来的信号用在了已结束的决定上。",
        "The added exposure was already removed. A later signal could guide a new purchase or a change to the shares still held.",
      );
    case "flat_position":
      return t(
        "清仓后已经没有可卖的股票。后续只涉及保持空仓或重新建仓。",
        "The sale left no shares. Only remaining flat or a new entry is possible.",
      );
    case "invalid_move":
      return x.verified === "flat"
        ? t(
            "原答计划还要操作已经清空的仓位。",
            "The proposed action requires a position that has already been closed.",
          )
        : t(
            "原答的下一步假定已经空仓，实际仍有持仓。",
            "The next action assumes an empty position, but shares remain.",
          );
    case "range_unknown":
      return t(
        "没有当时的日内价格区间。仅凭成交价低于成本或前收，无法确定在日内高点或低点附近。",
        "The intraday range is missing. Cost and the prior close cannot locate the fill near a session high or low.",
      );
    case "source_age":
      return t(
        "这段把公司消息写成 " +
          x.observed +
          " 天前。输入中的公司消息距成交 " +
          x.verified +
          " 天，须与财报时间分开。",
        "The reply dates company news to " +
          x.observed +
          " days earlier. The news in the input was " +
          x.verified +
          " days old. Earnings have a separate date.",
      );
    case "focus_conflict":
      return t(
        "正文说最该复盘第 " +
          x.verified +
          " 步，但模型另标了第 " +
          x.observed +
          " 步。下方保留原话。",
        "The prose points to step " +
          x.verified +
          ", while the model marked step " +
          x.observed +
          ". Both are preserved.",
      );
    case "focus_unexplained":
      return t(
        "模型标记了第 " + x.observed + " 步，但无法从这段文字核实对应的决定。",
        "The model marked step " +
          x.observed +
          ", but the decision cannot be matched to the text.",
      );
    case "sequence_omitted":
      return t(
        "连续买入可能是同一计划的分批执行，也可能是临时增加风险。原答没有比较这两种解释。",
        "The answer did not compare staged execution of one plan with separate decisions to take on more risk.",
      );
    case "median":
      return x.verified
        ? t(
            "原答写成 " +
              x.observed +
              "，可核实的组内毛回报中位数为 " +
              x.verified +
              "。这是百分数，无需再乘 100。",
            "The reply says " +
              x.observed +
              ". The verified median gross return is " +
              x.verified +
              ". These are percentages already.",
          )
        : t("这组没有可用的中位数。", "The median cannot be verified.");
    case "opening":
      return x.verified
        ? t(
            "已核实的开盘方向与原答不符。",
            "The verified opening direction differs from this claim.",
          )
        : t(
            "当时提供给模型的资料没有开盘价。成交价与前收的差距不能证明高开或低开。",
            "The original input had no opening quote. A fill relative to the prior close cannot establish the opening gap.",
          );
    case "intraday":
      return t(
        "大盘数据只到前一交易日。成交时没有同步的指数报价，无法比较那一刻谁更强。",
        "Only the previous session has a benchmark. No simultaneous index quote supports a comparison at the fill.",
      );
    case "intent":
      return t(
        "成交记录没有写明下单计划。缺少记录不能证明这一步没有理由。",
        "The orders do not establish intent. A missing note cannot prove there was no rationale.",
      );
    case "account_omitted":
      return t(
        "原答没有使用全账户对照，单靠同股记录无法判断这是不是反复出现的行为。",
        "The reply missed the account comparison. One stock cannot establish a recurring account-wide pattern.",
      );
    case "habit_step":
      return t(
        "原答没有把历史习惯对应到这轮实际发生的步骤。可核对第 " +
          x.verified +
          " 步。",
        "The reply does not link a habit to a matching step. Check step " +
          x.verified +
          ".",
      );
    case "habit_sample":
      return t(
        "原答没有正确列出匹配轮数和对照轮数。输入中的样本数为 " +
          x.verified +
          "。",
        "The matching and comparison counts are missing or inconsistent. Supplied counts were " +
          x.verified +
          ".",
      );
    case "habit_intent":
      return t(
        "成交不能证实心理动机。这里需要把推测与已知事实分开。",
        "Fills cannot establish intent. Separate a possible explanation from observed behavior.",
      );
    case "habit_alternative":
      return t(
        "这段没有说明还有什么解释或反例，无法分辨计划内操作与惯性反应。",
        "Another explanation or counterexample is missing. A planned trade may look like a habitual response.",
      );
    case "habit_unseen":
      return t(
        "当时还没有出现这项行为，不能用后来的结果解释这一步。",
        "This behavior had not occurred yet. Later results cannot explain this step.",
      );
    case "no_control":
      return (
        (w?.comparison
          ? t(
              "同类 " +
                w.comparison.matches.count +
                " 轮，对照 " +
                w.comparison.others.count +
                " 轮。",
              "Matching rounds " +
                w.comparison.matches.count +
                ", comparison rounds " +
                w.comparison.others.count +
                ". ",
            )
          : "") +
        t(
          "缺少同类或对照组。过去的个例不足以支持或否定这次操作。",
          "One group is empty. A past example cannot establish which approach was better.",
        )
      );
    case "circular":
      return t(
        "这个条件描述的是操作完成后的结果，不能用它决定何时行动。",
        "This condition describes the result of acting. It cannot tell you when to act.",
      );
    case "condition_met": {
      const prices: Record<string, string | undefined | null> = {
        entry: w?.entry_price,
        last_buy:
          w?.sequence
            ?.slice(0, -1)
            .reverse()
            .find((s) => s.kind === "start" || s.kind === "add")?.fill ??
          w?.earlier_buy,
        average: w?.cost,
      };
      const price = prices[x.observed ?? ""];
      const shown = price ? " " + money(Number(price)) : "";
      const fill = w?.sequence?.at(-1)?.fill;
      const at = fill ? " " + money(Number(fill)) + " " : " ";
      return t(
        "本次成交价" +
          at +
          "已" +
          (x.verified === "above" ? "高于" : "低于") +
          ref +
          shown +
          "。这个价格条件当时已经满足，不能单独用来判断下一次机会。",
        "This fill" +
          at +
          "was already " +
          x.verified +
          " the " +
          ref +
          shown +
          ". That price level alone was not a new signal.",
      );
    }
    case "unverified_trigger":
      return t(
        "资料中没有可核对的参照，无法判定这个条件何时满足。",
        "The proposed trigger has no verifiable reference.",
      );
    case "unknown_step":
      return t(
        "原答指向了资料中没有的操作。",
        "The referenced step is missing.",
      );
    case "percentage":
      return t(
        "证据中没有支持 " + x.observed + " 的对应数值。",
        "No matching figure supports " + x.observed + ".",
      );
    case "benchmark":
      return t(
        "缺少同一交易时段的大盘对照。",
        "No benchmark for that session is available.",
      );
    case "event_risk":
      return t(
        "只有把仓位留到公告时，才会承担该次公告的跳空风险。短暂保留和持有至财报是两个选择。",
        "Exposure to an earnings gap requires holding through the release. A shorter hold could end before then.",
      );
    case "allocation":
      return t(
        "持股数回到原水平，只能确认撤回了新增敞口，无法指定卖出了哪一批股票。",
        "The share count was restored. The record cannot identify the particular lot sold.",
      );
    case "timing":
      return t(
        "原回答把交易之后才知道的结果当成了当时的依据。",
        "This reasoning uses information that came later.",
      );
    default:
      return t(
        "这项判断与资料不符。",
        "The evidence does not support this claim.",
      );
  }
}

function Steps({ items, seq }: { items: Step[]; seq: Step[] }) {
  const maximum = Math.max(
    ...items.map((x) => Math.abs(Number(x.gross_pnl))),
    0.00001,
  );
  return (
    <div className="rv-breakdown">
      {items.map((x) => (
        <div className="rv-contrib" key={x.ordinal}>
          <span>
            {label(x, seq)}{" "}
            <small>
              {t("原买 ", "Bought ")}
              {qty(x.quantity)} {t("股", "sh.")} · {money(Number(x.fill))}
            </small>
          </span>
          <span className="yr-meter" aria-hidden="true">
            <i
              style={{
                width: (100 * Math.abs(Number(x.gross_pnl))) / maximum + "%",
                background: x.side === "loss" ? "var(--red)" : "var(--green)",
              }}
            />
          </span>
          <strong
            className={
              x.side === "loss" ? "red" : x.side === "gain" ? "green" : ""
            }
          >
            {money(Number(x.gross_pnl))}
          </strong>
          <span>{x.share_of_side ?? "—"}</span>
        </div>
      ))}
    </div>
  );
}

function StepMap({ v }: { v: View }) {
  const seq = v.scene.window?.sequence ?? [];
  if (seq.length < 2) return null;
  const items = (
    <ol
      className="yr-steps"
      aria-label={t("本轮交易步骤", "Steps in this position")}
    >
      {seq.map((step, i) => (
        <li
          key={step.ordinal}
          aria-current={i === seq.length - 1 ? "step" : undefined}
        >
          <b>{step.ordinal}</b>
          <span>
            {step.new_session && <small>{t("跨日", "New day")} · </small>}
            {names[step.kind]} {qty(step.quantity)} {t("股", "sh.")}
          </span>
        </li>
      ))}
    </ol>
  );
  if (seq.length <= 5) return items;
  return (
    <details className="yr-history">
      <summary>
        {t("查看本轮的 ", "View all ")}
        {seq.length}
        {t(" 步操作", " steps through this trade")}
      </summary>
      {items}
    </details>
  );
}

export function PositionContext({ v }: { v: View }) {
  return (
    <>
      <StepMap v={v} />
      <PositionSummary v={v} />
    </>
  );
}

function PositionSummary({ v }: { v: View }) {
  const w = v.scene.window;
  const seq = w?.sequence ?? [];
  const last = seq.at(-1),
    frame = last?.frame;
  if (!w || !frame || !last) return null;
  const group = frame.compare.find((g) => g.last > g.first);
  const recent = seq.find((q) => q.ordinal === frame.latest_buy);
  const side =
    frame.leading_side === "gain" && group?.gain_share
      ? "gain"
      : group?.loss_share
        ? "loss"
        : group?.gain_share
          ? "gain"
          : null;
  const part = side === "gain" ? group?.gain_share : group?.loss_share;
  const later =
    group &&
    recent &&
    recent.ordinal > group.last &&
    recent.side === side &&
    recent.share_of_side
      ? recent
      : null;
  const count = group ? group.last - group.first + 1 : 0;
  const groupName = group
    ? t(
        "第 " + group.first + " 至 " + group.last + " 步",
        "Steps " + group.first + "–" + group.last,
      )
    : "";
  const after = w.quantity_after == null ? null : qty(w.quantity_after);
  const retained = frame.retained_of_pre_sale;
  if (last.kind === "trim" && after && retained)
    return (
      <div className="yr-key" data-context="trim">
        <small>{t("持仓核对", "Remaining exposure")}</small>
        <strong>
          {t(
            "减仓后还剩 " + after + " 股，保留了卖出前的 " + retained,
            after +
              " shares remain · " +
              retained +
              " of the pre-sale position",
          )}
        </strong>
        <span>
          {t(
            "本次卖出的盈亏只覆盖已卖出的部分。剩下的 " +
              after +
              " 股仍然承担价格波动。",
            "The realized return covers the sale only. The remaining " +
              after +
              " shares still move with the market.",
          )}
        </span>
      </div>
    );
  if (group && part && last.kind === "close")
    return (
      <div className="yr-key" data-context="sequence">
        <small>{t("合并看连续买入", "Consecutive purchases")}</small>
        <strong>
          {t(
            groupName +
              "合计占本次毛" +
              (side === "loss" ? "亏损" : "盈利") +
              "的 " +
              part +
              (later
                ? "，第 " + later.ordinal + " 步占 " + later.share_of_side
                : ""),
            groupName +
              " accounted for " +
              part +
              " of gross " +
              (side === "loss" ? "losses" : "gains") +
              (later
                ? ", step " + later.ordinal + " for " + later.share_of_side
                : ""),
          )}
        </strong>
        <span>
          {t(
            "这 " +
              count +
              " 笔买入的首尾成交相隔 " +
              seconds(group.first_to_last_seconds) +
              "，占这次卖出数量的 " +
              group.weight_at_sale +
              "。合并计算只用于比较影响，不代表一定属于同一笔计划。",
            "These " +
              count +
              " purchases began " +
              seconds(group.first_to_last_seconds) +
              " apart from first to last and account for " +
              group.weight_at_sale +
              " of the shares sold. Grouping does not establish intent.",
          )}
        </span>
      </div>
    );
  if (last.kind === "add")
    return (
      <div className="yr-key" data-context="add">
        <small>{t("新增风险", "Change in exposure")}</small>
        <strong>
          {t("相对首次建仓的股数", "Shares relative to the original entry")}　
          {frame.before_vs_entry} → {frame.after_vs_entry}
        </strong>
        <span>
          {t(
            "成本变化和新增持仓需要分开评价。这里不使用后续卖出的结果。",
            "The cost change and the increase in exposure are distinct. Later sales are excluded.",
          )}
        </span>
      </div>
    );
  return null;
}

export function DecisionEvidence({ view: v }: { view: View }) {
  const w = v.scene.window;
  const seq = w?.sequence ?? [];
  const last = seq.at(-1);
  if (!w || !last || seq.length < 2) return null;
  const buys = seq.filter((x) => x.gross_pnl != null);
  const twoSides =
    buys.some((x) => x.side === "gain") && buys.some((x) => x.side === "loss");
  const leading = buys.reduce<Step | undefined>(
    (best, x) =>
      !best || Math.abs(Number(x.gross_pnl)) > Math.abs(Number(best.gross_pnl))
        ? x
        : best,
    undefined,
  );
  const adjacent = seq
    .filter(
      (s, i) =>
        i > 0 &&
        s.kind === "add" &&
        ["start", "add"].includes(seq[i - 1].kind) &&
        s.gap_seconds != null &&
        !s.new_session,
    )
    .sort((a, b) => (a.gap_seconds ?? 0) - (b.gap_seconds ?? 0))[0];
  const focus = v.issue
    ? null
    : seq.find((x) => x.ordinal === v.memo?.focus_step);
  const showCosts = buys.length > 1;
  const rounding =
    last.sale_gross != null &&
    Math.round(100 * Number(last.sale_gross)) !==
      buys.reduce(
        (sum, row) => sum + Math.round(100 * Number(row.gross_pnl)),
        0,
      );
  const compared = buys.at(-1);
  const dominant =
    leading &&
    leading.share_of_side &&
    !twoSides &&
    compared &&
    compared !== leading &&
    compared.share_of_side &&
    compared.side === leading.side;
  const sign =
    leading?.side === "gain"
      ? t("毛盈利", "gross gains")
      : t("毛亏损", "gross losses");
  const mixed = seq.slice(0, -1).some((x) => x.kind === "trim");
  return (
    <section className="rv-evidence">
      <div className="rv-ev-head">
        <span>
          <ChartNoAxesCombined size={15} />
          {t("成交核算", "Execution evidence")}
        </span>
        {showCosts && last.sale_gross != null && (
          <span>
            {t("本次费用前合计", "Gross total")}{" "}
            <b>{money(Number(last.sale_gross))}</b>
          </span>
        )}
        {focus && (
          <b>
            {t("模型关注", "Model focus")} · {label(focus, seq)} ·{" "}
            {asDate(focus.at, true)} ET
          </b>
        )}
      </div>
      {showCosts && leading && (
        <>
          <h3>
            {dominant
              ? t(
                  label(leading, seq) +
                    "贡献了本次" +
                    sign +
                    "的 " +
                    leading.share_of_side +
                    "，" +
                    label(compared, seq) +
                    "占 " +
                    compared.share_of_side,
                  label(leading, seq) +
                    " accounted for " +
                    leading.share_of_side +
                    " of " +
                    sign +
                    ", " +
                    label(compared, seq) +
                    " for " +
                    compared.share_of_side,
                )
              : last.kind === "trim"
                ? t("这次减仓的毛盈亏来自哪里", "Gross P&L on this trim")
                : t("这次清仓的毛盈亏来自哪里", "Gross P&L on this exit")}
          </h3>
          <Steps
            items={
              buys.length <= 5
                ? buys
                : buys
                    .slice()
                    .sort(
                      (a, b) =>
                        Math.abs(Number(b.gross_pnl)) -
                        Math.abs(Number(a.gross_pnl)),
                    )
                    .slice(0, 4)
            }
            seq={seq}
          />
          {buys.length > 5 && (
            <details>
              <summary>
                {t("全部买入", "All purchases")} · {buys.length}
              </summary>
              <Steps items={buys} seq={seq} />
            </details>
          )}
          <small>
            {mixed || last.kind === "trim"
              ? t(
                  "按减仓前各次买入的剩余股数比例分摊，仅算这次卖出。",
                  "Allocated across remaining purchases before this sale. ",
                )
              : t(
                  "按各次买入价与本次卖出价计算。",
                  "Calculated at each purchase price and this exit. ",
                )}
            {rounding &&
              t(
                "分项各自取整到美分，合计按未舍入金额计算。",
                "Each line is rounded to cents. The total uses unrounded amounts. ",
              )}
            {twoSides
              ? t(
                  "盈利与亏损分别计算占比。",
                  "Gains and losses have separate denominators. ",
                )
              : t("占比按毛盈亏计算。", "Shares of gross P&L. ")}
            {t(
              "未计费用，贡献大小不代表决策对错。",
              "Before fees. Contribution alone does not grade the decision.",
            )}
          </small>
        </>
      )}
      {!showCosts && last.kind === "add" && (
        <p>
          {t(
            "这次加仓后，持股数相当于首笔的 ",
            "After this add, exposure relative to the entry was ",
          )}
          {last.exposure_after}
          {last.vs_last_buy &&
            t(
              "，买价较上次买入变化 " + last.vs_last_buy + "。",
              ", with a fill " + last.vs_last_buy + " versus the previous buy.",
            )}
        </p>
      )}
      {last.kind === "trim" && (
        <p>
          {t("本次卖出后仍持有 ", "After the trim, ")}
          {qty(w.quantity_after ?? "")}{" "}
          {t(
            "股。之后股价每变动 1 美元，剩余持仓市值会变动 ",
            "shares remain. A $1 move changes the position value by ",
          )}
          {money(Number(w.quantity_after))}
          {t(
            "。本次卖出的盈亏不能代表整轮结果。",
            ". Realized P&L on this trim is only part of the round.",
          )}
        </p>
      )}
      {adjacent && (
        <p className="rv-gap">
          <Clock3 size={15} />
          <span>
            {label(seq[adjacent.ordinal - 2], seq)}
            {t("与", " and ")}
            {label(adjacent, seq)}
            {t("间隔 ", " were ")}
            <b>{seconds(adjacent.gap_seconds!)}</b>
            {t(
              "。仅凭间隔，无法区分分批执行同一计划和临时增加风险。",
              " apart. Timing alone does not distinguish a split order from a new risk decision.",
            )}
          </span>
        </p>
      )}
      {!showCosts &&
        !adjacent &&
        last.kind === "close" &&
        last.gap_seconds != null && (
          <p>
            {t("距离上一笔操作 ", "Since the previous order ")}
            {seconds(last.gap_seconds)} ·{" "}
            {t("本轮剩余持仓为零。", "No exposure remains in this round.")}
          </p>
        )}
    </section>
  );
}

export function CheckedReply({
  view: v,
  habits,
}: {
  view: View;
  habits: React.ReactNode;
}) {
  const memo = v.memo;
  const sameLanguage = memo?.[language] ?? v.partial?.[language];
  const at = memo?.created ?? v.reply_at;
  const story = sameLanguage ?? v.partial?.[language === "en" ? "zh" : "en"];
  if (!story) return null;
  const notes = v.findings ?? [];
  const originalLanguage = sameLanguage
    ? language
    : language === "en"
      ? "zh"
      : "en";
  const applies = (x: Finding) =>
    !x.language || x.language === "both" || x.language === originalLanguage;
  const shortcuts = fields.filter(
    ([key]) => !!story[key] && notes.some((n) => n.field === key),
  );
  const noteBlock = (name: Field) =>
    notes
      .filter((x) => x.field === name)
      .map((n) => (
        <div
          key={[n.code, n.observed, n.verified, n.language].join("-")}
          className="rv-correction"
          data-check={n.code}
        >
          <BadgeAlert size={16} />
          <span>
            {!applies(n) && (
              <b>
                {n.language === "zh"
                  ? t("中文原文 · ", "Chinese version · ")
                  : t("英文原文 · ", "English version · ")}
              </b>
            )}
            {remark(n, v.scene.window)}
          </span>
        </div>
      ));
  // Lead with an actionable contradiction when one exists. The original
  // passage stays attached to its check and is rendered exactly once.
  const priority = [
    "sold_exposure",
    "flat_position",
    "invalid_move",
    "focus_conflict",
    "wrong_decision",
    "driver_omitted",
    "motive_claim",
    "group_scope",
    "opening_unknown",
    "coverage",
    "control_scope",
    "compound_missing",
    "residual_missing",
    "sequence_omitted",
    "condition_met",
    "unverified_trigger",
    "circular",
    "event_risk",
    "timing",
  ]
    .map(
      (code) =>
        notes.find(
          (x) =>
            x.code === code &&
            applies(x) &&
            shortcuts.some(([key]) => x.field === key),
        )?.field,
    )
    .find(Boolean);
  const renderField = ([key, title]: [Field, string]) =>
    story[key] && (
      <section tabIndex={-1} className="rv-section" key={key} data-field={key}>
        <h3>{title}</h3>
        <div>
          {noteBlock(key)}
          <blockquote lang={originalLanguage}>
            <small>
              {notes.some((x) => x.field === key && applies(x))
                ? t("待核查原句", "Disputed text")
                : t("模型原文", "Model output")}
            </small>
            {story[key]}
          </blockquote>
        </div>
      </section>
    );
  return (
    <div className="rv-checked mb-flagged" lang={language}>
      <div className="rv-audit-label">
        <ScanLine size={16} />{" "}
        {t("DeepSeek 原回答", "Original DeepSeek review")} ·{" "}
        {at && sameLanguage
          ? asDate(at, true) + " ET"
          : sameLanguage
            ? t("未通过完整性检查", "Incomplete review")
            : t(
                "仅英文原文可读",
                "Only the Chinese version could be read",
              )}{" "}
        <span role="status">
          {v.issue === "outdated"
            ? t("旧版 · 未重新生成", "Earlier version")
            : v.issue === "uncited"
              ? t("原答未附来源编号", "Missing source references")
              : t("原答有待核实", "Needs verification")}
        </span>
      </div>
      <div className="rv-opinion">
        <h3>{t("模型当时的判断", "The model’s verdict")}</h3>
        <blockquote lang={originalLanguage}>{story.verdict}</blockquote>
        {noteBlock("verdict")}
      </div>
      <PositionContext v={v} />
      {shortcuts.length > 0 && (
        <nav aria-label={t("核查重点", "Review checks")} className="yr-jump">
          <small>{t("需要核实", "Check")}</small>
          {shortcuts.map(([key, title]) => (
            <button
              type="button"
              className="textlink"
              key={key}
              onClick={(event) => {
                const target = event.currentTarget
                  .closest(".rv-checked")
                  ?.querySelector<HTMLElement>('[data-field="' + key + '"]');
                target?.focus({ preventScroll: true });
                target?.scrollIntoView({ block: "start" });
              }}
            >
              {title}
            </button>
          ))}
        </nav>
      )}
      {priority && (
        <div className="rv-sections">
          {fields.filter(([key]) => key === priority).map(renderField)}
        </div>
      )}
      {habits}
      <div className="rv-sections">
        {fields
          .filter(
            ([key]) =>
              key !== priority &&
              ["mistake", "alternative", "reconsider", "lesson"].includes(key),
          )
          .map(renderField)}
      </div>
      <div className="rv-sections">
        {fields
          .filter(
            ([key]) =>
              key !== priority &&
              !["mistake", "alternative", "reconsider", "lesson"].includes(key),
          )
          .map(renderField)}
      </div>
      <DecisionEvidence view={v} />
    </div>
  );
}
