import {
  BadgeAlert,
  ChartNoAxesCombined,
  Clock3,
  ScanLine,
} from "lucide-react";
import { useState } from "react";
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
const groups: [string, Field[]][] = [
  [t("我的结论", "Verdict"), ["verdict"]],
  [
    t("做得好与可改之处", "What worked and what to change"),
    ["strength", "mistake"],
  ],
  [t("为什么", "Why"), ["why", "habit", "counter"]],
  [t("当时我会怎么做", "What I would have done"), ["alternative"]],
  [t("下次怎么判断", "Next time"), ["reconsider", "lesson"]],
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
    case "tradeoff_missing":
      return t(
        "缺少执行这一选择要承担的具体代价。",
        "The cost of choosing this action is missing.",
      );
    case "no_error_review":
      return t(
        "没有说明历史记录能否证明同一种错误反复发生。",
        "The reply does not assess whether the evidence supports a repeated error.",
      );
    case "internal_label":
      return t(
        "原答包含未解释的内部字段，不能当作交易分析。",
        "Internal field names were returned without an explanation.",
      );
    case "mixed_language":
      return t(
        "这部分中文回答不完整。",
        "This part was not fully translated into Chinese.",
      );
    case "size_as_gain":
      return t(
        "模型把相对首笔的持股比例当成了收益率。",
        "The model misread relative share count as a gain.",
      );
    case "sale_base":
      return t(
        "卖出比例的分母应是卖出前的股数，原答误用了首次买入股数。",
        "The sale fraction uses pre-sale shares. The reply used initial shares.",
      );
    case "holding_control":
      return t(
        "历史比较的是分批卖出与一次清仓，不能据此估计继续持有的结果。",
        "Staged sales were compared with single exits. That cannot estimate a continued hold.",
      );
    case "frequency_as_volatility":
      return t(
        "平仓次数不能说明这只股票的波动率。",
        "Exit frequency does not measure stock volatility.",
      );
    case "plan_assumed":
      return t(
        "没有当时的计划能证明你按计划执行，补记也无法证实这一点。",
        "No contemporaneous plan verifies this claim. Retrospective notes cannot establish it.",
      );
    case "move_conflict":
      return t(
        "文字建议继续减仓，模型填的下一步却是继续持有。",
        "The text calls for a reduction but the recorded action is to hold.",
      );
    case "opposite_action":
      return t(
        "反向对照改变的是成交价相对均价和上次买价的位置。统计的仍是同一个卖出动作。",
        "The comparison flips the price relative to cost and the last buy, keeping the sale action unchanged.",
      );
    case "unlinked":
      return t(
        "原答将两组独立统计串成了固定习惯，当时的依据不足以支持这条连续操作。",
        "Separate frequencies cannot establish this sequence as a habit.",
      );
    case "later_sale_base":
      return t(
        "历史比较的是后续卖出均价与加仓价，原答却解读成买回价格。",
        "The comparison uses later sale prices versus the add, not a buyback price.",
      );
    case "prior_frequency":
      return t(
        "原答没有解释此前的加仓习惯。相似情况下，同样操作的比例是 " +
          x.verified +
          "。",
        "The earlier add recurred in " +
          x.verified +
          " comparable situations but was not explained.",
      );
    case "error_assumed":
      return t(
        "重复一种操作不能单独证明在重复犯错。",
        "Repeating an action alone cannot establish a recurring mistake.",
      );
    case "stock_not_sector":
      return t(
        (x.observed ?? "") +
          " 是个股前一交易日的涨跌幅。当时没有可用的板块涨跌幅。",
        (x.observed ?? "") +
          " was the stock’s previous session change. No aligned sector return was available.",
      );
    case "invented_size":
      return t(
        "没有证据支持把 " +
          x.observed +
          " 作为目标比例。成交记录只能核对实际仓位。",
        "The evidence cannot establish a " +
          x.observed +
          " target. The order only verifies actual size.",
      );
    case "rival_only":
      return t(
        "只说了另一种处理的代价，没有说明具体如何执行建议。",
        "The cost of the rival action is given without explaining how to execute the proposed choice.",
      );
    case "wrong_return_base":
      return t(
        "相对首次买价是 " +
          x.observed +
          "，相对卖前均价是 " +
          x.verified +
          "。两者都不能直接当成整轮净回报。",
        "Versus first entry " +
          x.observed +
          ", versus pre-sale cost " +
          x.verified +
          ". Neither is the net return for the whole round.",
      );
    case "against_history":
      return t(
        "在 " +
          x.observed +
          " 对历史样本中，分批卖出减一次退出的整轮回报中位差为 " +
          x.verified +
          " 个百分点。原答没有解释本次为何值得例外。",
        "Across " +
          x.observed +
          " matched pairs the median whole-round gap for staged versus single exits was " +
          x.verified +
          " pp. The reply never explains the exception.",
      );
    case "path_counts":
      return t(
        "原答引用的次数与这一步、反向价格情境或此前追加的样本不匹配。",
        "A quoted count does not match this step, the opposite price state or the earlier add.",
      );
    case "opposite_missing":
      return t(
        "原答遗漏或错引了价格方向相反时的对照。真实比例为 " + x.verified + "。",
        "The opposite price comparison was missing or incorrect. Verified ratio " +
          x.verified +
          ".",
      );
    case "path_missing":
      return t(
        "原答没有准确引用同情境下的次数。已核实为 " + x.verified + "。",
        "Comparable actions were missing or miscounted. Verified count " +
          x.verified +
          ".",
      );
    case "intent_test":
      return t(
        "没有比较其他可能的动机，或没有说明什么事前证据可以区分它们。",
        "A rival motive or the prior evidence that could distinguish it is missing.",
      );
    case "weak_sample":
      return t(
        "相似案例太少，不能认定是稳定习惯。",
        "There are too few similar examples to establish a pattern.",
      );
    case "prior_omitted":
      return t(
        "没有区分前一次扩大仓位与本次卖出的原因。",
        "The earlier increase in exposure and this sale need separate explanations.",
      );
    case "rating_only":
      return t(
        "这里只给了评级，没有指出具体做对了什么。",
        "A rating alone does not explain what worked.",
      );
    case "no_next_action":
      return t(
        "只说了重新评估，缺少信号出现后应该采取的动作。",
        "The reply suggests reassessment without saying what to do when the signal appears.",
      );
    case "empty_field":
      return t(
        "本段没有可核对的原文。",
        "No verifiable text was returned here.",
      );
    case "source_scope":
      return t(
        "引用的资料在这一步无法核实，或只有大盘和标题。",
        "A citation was unavailable at this step or lacks stock or earnings evidence.",
      );
    case "retention_basis":
      return t(
        "留存比例和卖出前的实际持仓对不上。",
        "The retained fraction conflicts with the pre-sale holding.",
      );
    case "language_conflict":
      return t(
        "中英文选择或行动方向不一致。",
        "The action and the two versions disagree.",
      );
    case "missing_judgment":
      return t(
        "缺少取舍、反证或改变决定的条件。",
        "The trade-off, counterevidence or decision trigger is missing.",
      );
    case "unsupported_number":
      return t(
        "这项数字无法从当时的资料核实。",
        "The frozen evidence does not support this number.",
      );
    case "add_direction":
      return t(
        "追加后的平均成本变化与原文不符。",
        "The average cost changed differently.",
      );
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
      if (!x.verified)
        return t(
          "建议没有回答所选操作，请对照上方持仓变化。",
          "This recommendation misses the selected decision. Check the position change above.",
        );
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
        "这组比较的主题、样本数或计算口径与引用不一致。",
        "The comparison topic, sample or method does not match the cited evidence.",
      );
    case "repeat_control_scope":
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
      if (!x.verified)
        return t(
          "原答选择了较早的步骤，但没有解释为何比主要盈亏来源更值得检查。",
          "The answer does not explain why this earlier decision matters more than the main contributor.",
        );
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
      if (w?.quantity_after != null && Number(w.quantity_after) === 0)
        return t(
          "回答没有说明全部退出与暂留部分的取舍。",
          "The full exit was not weighed against retaining a portion.",
        );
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
      if (!x.verified)
        return t(
          "下一步行动与实际剩余持仓不符。",
          "The proposed next move conflicts with the remaining position.",
        );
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
      if (!x.verified)
        return t(
          "样本数量与本次比较不一致。",
          "The number of rounds does not match this comparison.",
        );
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
      if (!x.verified)
        return t(
          "这个条件当时已经满足。原答没有说明还需出现什么变化。",
          "This signal was already true at the time. A new change is missing.",
        );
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
  jump,
}: {
  view: View;
  jump: (target: "steps" | "history" | "original") => void;
}) {
  const [original, showOriginal] = useState(
    !v.old_version &&
      !v.findings?.some((f) =>
        ["internal_label", "mixed_language"].includes(f.code),
      ),
  );
  const memo = v.memo,
    other = language === "zh" ? "en" : "zh";
  const local = memo?.[language] ?? v.partial?.[language];
  const story = local ?? memo?.[other] ?? v.partial?.[other];
  if (!story) return null;
  const disputed = !!v.issue || !!memo?.cautions?.length || !local || !memo;
  const lang = local ? language : other;
  const notes = v.findings ?? [];
  const checked = disputed && v.checker === "decision-checks-9";
  const version =
    v.report_version?.replace(/^decision-(\d+)$/, "V$1") ?? "DeepSeek";
  const priority = [
    "unlinked",
    "prior_frequency",
    "opposite_action",
    "holding_control",
    "wrong_decision",
    "move_conflict",
    "error_assumed",
    "size_as_gain",
    "sale_base",
    "plan_assumed",
    "later_sale_base",
  ];
  const keyChecks = [...new Map(notes.map((n) => [n.code, n])).values()]
    .sort(
      (a, b) =>
        (priority.includes(a.code) ? priority.indexOf(a.code) : 100) -
        (priority.includes(b.code) ? priority.indexOf(b.code) : 100),
    )
    .slice(0, 3);
  const labels: Partial<Record<Field, string>> = {
    strength: t("做得好", "What worked"),
    mistake: t("可改进", "What to change"),
    habit: t("个人习惯", "Your patterns"),
    counter: t("反方依据", "Counterevidence"),
    reconsider: t("改变判断的条件", "When to reconsider"),
    lesson: t("下次下单前", "Before the next order"),
  };
  const earlier = (
    memo?.judgment?.earlier_review as { step: number } | undefined
  )?.step;
  return (
    <>
      {checked && (
        <section className="pf-diagnostic">
          <div>
            <strong>
              {version} ·{" "}
              {notes.length || v.issue !== "outdated"
                ? t("原答有疑点，暂不采纳", "Saved answer needs review")
                : t("旧版原答", "Saved earlier answer")}
            </strong>
            <button
              type="button"
              aria-expanded={original}
              onClick={() => showOriginal(!original)}
            >
              {original
                ? t("收起原答", "Close original")
                : t("查看原答与逐段核对", "Read original and checks")}
            </button>
          </div>
          {!original &&
            story.verdict &&
            !notes.some((n) => n.field === "verdict") && (
              <p className="pf-quote">
                {t("原答结论", "Saved verdict")} ·{" "}
                <q lang={lang}>{story.verdict}</q>
              </p>
            )}
          {keyChecks.length > 0 && (
            <ul>
              {keyChecks.map((n) => (
                <li key={n.code}>{remark(n, v.scene.window)}</li>
              ))}
            </ul>
          )}
          <small>
            {v.old_version
              ? t(
                  "V9 仅做了本机核对，还没有生成新的 AI 复盘。",
                  "V9 checks ran locally. No new AI answer has been generated.",
                )
              : v.changed
                ? t(
                    "这份原答使用的是更新前的资料。",
                    "This answer used earlier evidence.",
                  )
                : t(
                    "本机核对不会重新请求模型。",
                    "Local checks do not request another answer.",
                  )}
          </small>
        </section>
      )}
      {(!checked || original) && (
        <div
          className={
            "yv-story " + (disputed ? "rv-checked mb-flagged" : "mb-answer")
          }
        >
          <div className="yv-provenance">
            <ScanLine size={15} /> DeepSeek · {version} ·{" "}
            {memo?.created || v.reply_at
              ? asDate(memo?.created ?? v.reply_at, true) + " ET"
              : t("已存原文", "Saved reply")}
            {v.old_version && <span>{t("旧版原答", "Earlier version")}</span>}
            {v.changed && !v.old_version && (
              <span>
                {t(
                  "资料有变，原答沿用旧依据",
                  "Evidence changed · original inputs only",
                )}
              </span>
            )}
            {v.issue === "uncited" && (
              <span>{t("原答未附来源编号", "Missing source references")}</span>
            )}
            {!local && (
              <span>
                {t(
                  "缺少中文，显示英文原文",
                  "English unavailable · showing Chinese original",
                )}
              </span>
            )}
            {disputed && (memo || v.issue !== "sections") && (
              <span>{t("原答待核实", "Needs verification")}</span>
            )}
          </div>
          <div className="rv-sections">
            {groups.map(([label, keys], index) => (
              <section className={"yv-part yv-part-" + index} key={label}>
                <h3>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {label}
                </h3>
                <div>
                  {keys.map((field) => (
                    <div key={field} data-field={field} className="rv-section">
                      {labels[field] && (
                        <span className="bp-field">{labels[field]}</span>
                      )}
                      {field === "mistake" && earlier && (
                        <strong>
                          {t("回看第 ", "Earlier step ")}
                          {earlier}
                          {t(" 步", "")}
                        </strong>
                      )}
                      {story[field] ? (
                        <blockquote lang={lang}>{story[field]}</blockquote>
                      ) : (
                        <small>
                          {t(
                            "原答未提供这一项。",
                            "Missing from the original response.",
                          )}
                        </small>
                      )}
                      {notes
                        .filter(
                          (n) =>
                            n.field === field &&
                            n.code !== "empty_field" &&
                            (!n.language ||
                              n.language === "both" ||
                              n.language === lang ||
                              !notes.some(
                                (q) =>
                                  q.code === n.code &&
                                  q.field === field &&
                                  q.language === lang,
                              )),
                        )
                        .map((n, i) => (
                          <div
                            key={i}
                            data-check={n.code}
                            className="rv-correction"
                          >
                            <BadgeAlert size={16} />
                            <span>
                              {n.language &&
                              n.language !== "both" &&
                              n.language !== lang
                                ? n.language === "zh"
                                  ? t("中文原文 · ", "Chinese · ")
                                  : t("英文原文 · ", "English · ")
                                : ""}
                              {remark(n, v.scene.window)}
                            </span>
                          </div>
                        ))}
                    </div>
                  ))}
                  {index === 2 && (
                    <div className="yv-links">
                      <button
                        className="textlink"
                        onClick={() => jump(v.changed ? "original" : "steps")}
                      >
                        {v.changed
                          ? t("查看原依据", "Original evidence")
                          : t("查看逐步证据", "Inspect evidence")}{" "}
                        ↓
                      </button>
                      {v.scene.window?.account && (
                        <button
                          className="textlink"
                          onClick={() => jump("history")}
                        >
                          {t("查看个人习惯", "Check habits")} ↓
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
