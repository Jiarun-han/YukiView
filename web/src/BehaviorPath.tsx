import type { Schema } from "./api";
import { asDate, route } from "./api";
import { say as t } from "./language";

type Evidence = Schema["PathEvidence"];
type Group = Schema["PathSummary"];

const names: Record<Group["action"], string> = {
  entry: t("普通开仓", "Opening without a same-day re-entry"),
  reopen: t("清仓当天买回", "Re-entering the same day"),
  possible_split: t(
    "短时间内按近似价格再买",
    "Closely spaced buys near the same price",
  ),
  add_lower: t("低于上笔买价追加", "Adding below the last buy"),
  add_other: t("按上次买价或更高价追加", "Adding at or above the last buy"),
  restore: t("减回首次买入的股数", "Returning to the initial share count"),
  trim: t("部分卖出，未回到首笔股数", "Trimming to a different size"),
  exit: t("全部退出", "Exiting in full"),
};
const signals: Record<string, string> = {
  entry: t("开仓前同股退出情况可核实", "Known exit history"),
  day: t("建仓当天", "Opening day"),
  later_day: t("建仓日之后", "After opening day"),
  sale: t("卖出", "Sale"),
  add: t("追加", "Add"),
  after_lower: t("此前低价加过仓", "Earlier lower add"),
  no_lower: t("此前没有低价追加", "No earlier lower add"),
  after_sale: t("已经卖过一部分", "Previous trim"),
  no_sale: t("此前尚未卖出", "No earlier sale"),
  expanded: t("持股多于首笔", "Above initial size"),
  not_expanded: t("持股不高于首笔", "At or below initial size"),
  below_cost: t("低于均价", "Below cost"),
  above_cost: t("高于均价", "Above cost"),
  at_cost: t("等于均价", "At cost"),
  below_buy: t("低于末次买价", "Below last buy"),
  above_buy: t("高于末次买价", "Above last buy"),
  at_buy: t("等于末次买价", "At last buy"),
};

function situation(x: Group) {
  return x.context.map((v) => signals[v] ?? v).join(" · ");
}
function counts(x: Group) {
  return x.situations
    ? t(
        "过去 " +
          x.situations +
          " 轮相似交易中，" +
          x.same +
          " 轮也这样做" +
          (x.same ? "，涉及 " + x.stocks + " 只股票" : "") +
          "。",
        "In " +
          x.situations +
          " comparable rounds, you did this in " +
          x.same +
          (x.same ? " across " + x.stocks + " stocks" : "") +
          ".",
      )
    : t(
        "开仓前没有找到相同情境。",
        "No comparable round had closed before entry.",
      );
}

function direction(x: Group) {
  if (!x.opposite_n || !x.situations) return null;
  const negative = x.context.includes("below_cost");
  const above = negative
    ? [x.opposite_same, x.opposite_n]
    : [x.same, x.situations];
  const below = negative
    ? [x.same, x.situations]
    : [x.opposite_same, x.opposite_n];
  const tilt = above[0] * below[1] - below[0] * above[1];
  const restores = x.action === "restore";
  const evidence =
    Math.min(above[1], below[1]) < 3
      ? t(
          "其中一组样本太少，不能判断倾向。",
          "One group is too small to compare.",
        )
      : restores && tilt <= 0
        ? t(
            "这组记录不支持把回到原仓位简单解释为获利了结。",
            "The history weakens a simple profit-taking explanation for the reset.",
          )
        : x.action === "exit" && tilt >= 0
          ? t(
              "这组记录不支持一浮亏就更容易清仓的解释。",
              "This history does not suggest a stronger tendency to exit in a loss.",
            )
          : t(
              "两组差异只能提示要核对当时的计划，无法证明动机。",
              "The difference warrants checking the plan. It does not establish motive.",
            );
  return (
    <div className="bp-directions">
      <div className="bp-outcomes">
        <span aria-current={negative ? undefined : "true"}>
          {t("高于均价和末次买价", "Above cost and last buy")}{" "}
          <strong>
            {above[0]} / {above[1]}
          </strong>
        </span>
        <span aria-current={negative ? "true" : undefined}>
          {t("低于均价和末次买价", "Below cost and last buy")}{" "}
          <strong>
            {below[0]} / {below[1]}
          </strong>
        </span>
      </div>
      <div>{evidence}</div>
    </div>
  );
}

function scope(x: Group) {
  if (x.action === "exit")
    return x.context.includes("below_cost")
      ? t(
          "卖出前已经浮亏。以前的亏损无法证明清仓太早，先核对买入或追加前是否已有退出条件。",
          "The loss existed before the sale. Check the exit conditions at the last add or entry before judging the exit.",
        )
      : t(
          "清仓后的持有结果不可见，无法从整轮盈亏推断离场是否过早。",
          "There is no observed holding return after a full exit. The round result cannot rank exit timing.",
        );
  if (x.action === "restore")
    return t(
      "股数正好回到首次买入时的水平。要区分撤回临时加仓与习惯性止盈，先核对加仓前是否定过恢复原仓位的条件。",
      "The share count returned to the starting level. A size reset and routine profit-taking both fit. Check whether the reset condition was set before the add.",
    );
  if (x.action === "possible_split")
    return t(
      "时间和价格都很接近。核对是否同一笔计划拆开成交，不能直接把它计为一次新的风险决定。",
      "Nearby fills may belong to one plan. Check the original order before treating this as a fresh risk decision.",
    );
  if (x.action === "add_lower")
    return x.sensitive
      ? t(
          "合并可能的拆单后，之前低价追加的次数会变。先核对原计划，再判断是否又一次扩大了风险。",
          "Grouping possible split orders changes the prior pattern. Check the intended size before calling this another risk increase.",
        )
      : t(
          "低于上一笔买价不一定低于持仓均价。核对当时是否已有追加条件和总投入上限，再区分计划内分批与临时补仓。",
          "A lower buy need not be below cost. Check the trigger and total risk limit recorded before adding to distinguish a planned tranche from a new bet.",
        );
  if (x.action === "trim")
    return t(
      "区分主动收回风险和提前兑现，要看卖出前是否有目标仓位，以及剩余持仓何时应全部退出。",
      "Distinguish a risk reduction from profit-taking by checking the target exposure and the exit plan for the remainder.",
    );
  if (x.action === "reopen")
    return t(
      "核对上次清仓到买回之间出现的新证据。若依据没有变化，优先检查两次相反操作是否都符合原计划。",
      "Check what changed between the exit and re-entry. If no new evidence was available, compare both decisions with the original plan.",
    );
  return t(
    "成交不能证明动机。对照当时的入场条件和投入上限，再判断这次是否偏离计划。",
    "Compare the entry trigger and size limit with the plan. Fills alone cannot establish intent.",
  );
}

function risk(x: Group) {
  if (!x.repeat || x.measured < 3 || x.action === "possible_split") return null;
  const mixed = x.above > 0 && x.below > 0;
  return (
    <p className="bp-risk">
      <b>{t("有没有反复吃亏", "What went against you")}</b>{" "}
      {t(
        "第 " +
          x.step +
          " 步的同类操作中，" +
          x.measured +
          " 轮之后没有再买。其中 " +
          x.below +
          " 轮的后续卖出均价更低，" +
          x.above +
          " 轮更高。",
        "Of " +
          x.measured +
          " similar rounds for step " +
          x.step +
          " with no further purchases, subsequent sales averaged below that fill in " +
          x.below +
          " and above it in " +
          x.above +
          ". ",
      )}
      {mixed
        ? t(
            "两种结果都发生过，不能只凭输赢次数认定失误。",
            "Both outcomes occurred. Counts alone cannot establish a mistake.",
          )
        : t(
            "这项对照不包含后来继续加仓的轮次，不能证明因果。",
            "This excludes rounds with further buys and cannot establish causation.",
          )}
    </p>
  );
}

function details(x: Group, pid: string) {
  return (
    <div className="bp-evidence" key={x.step}>
      <b>
        {t("第 ", "Step ")}
        {x.step}
        {t(" 步 · ", " · ")}
        {names[x.action]}
      </b>
      <small>{situation(x)}</small>
      <p>
        {counts(x)}
        {x.same > 0 &&
          t(
            "其中 " +
              x.losses +
              " 轮最终毛亏损。这是整轮结果，不能归到这一步。",
            x.losses +
              " of those rounds closed at a gross loss. This covers the full round, not just this step.",
          )}
      </p>
      {x.measured > 0 && (
        <>
          <p>
            {t(
              "同样操作后没有再买的 " +
                x.measured +
                " 轮里，后续卖出均价低于本次操作价的有 " +
                x.below +
                " 轮，高于的有 " +
                x.above +
                " 轮。仅比较各轮内的成交价，不计费用。",
              "In " +
                x.measured +
                " rounds without a later buy, the volume-weighted price of subsequent sales was lower in " +
                x.below +
                " and higher in " +
                x.above +
                ". Compared within each round before fees.",
            )}
          </p>
          <div>
            {[x.supporting, x.against].map(
              (q) =>
                q && (
                  <a
                    key={q.decision}
                    href={route(pid, "review?decision=" + q.decision)}
                  >
                    {q.symbol} · {asDate(q.at)} · {q.change_pct > 0 ? "+" : ""}
                    {q.change_pct.toFixed(2)}% ↗
                  </a>
                ),
            )}
          </div>
        </>
      )}
      {x.sensitive && (
        <small>
          {t(
            "附近买入可能是拆单，分批口径会影响解释。",
            "Possible split orders can change the interpretation.",
          )}
        </small>
      )}
    </div>
  );
}

export function BehaviorPath({
  path: x,
  pid,
  closed,
  old,
}: {
  path: Evidence;
  pid: string;
  closed: number;
  old: boolean;
}) {
  const prior = x.prior;
  return (
    <section
      className="bp"
      aria-label={t("个人行为对照", "Personal behavior comparison")}
    >
      <div className="bp-meta">
        {t("本机历史核对", "Local history")} · {t("开仓前 ", "")}
        {closed}
        {t(" 轮", " completed rounds before entry")}
        {old && <span>{t("旧答生成后补充", "Added after this reply")}</span>}
      </div>
      <div className="bp-title">
        {names[x.action]}
        {x.repeat
          ? t("，过去也多次出现", " has recurred")
          : t("，尚不足以认定是习惯", " · too little evidence for a habit")}
      </div>
      <p>
        {x.opposite_n && x.situations
          ? t(
              "相同卖出情境下，过去 " +
                x.situations +
                " 轮里有 " +
                x.same +
                " 轮做了相同选择。",
              "You made this choice in " +
                x.same +
                " of " +
                x.situations +
                " similar sale situations. ",
            )
          : counts(x)}
        {scope(x)}
      </p>
      {direction(x)}
      {prior && (
        <p className="bp-prior">
          <b>{t("分开看此前的加仓", "Earlier add, assessed separately")}</b>{" "}
          {names[prior.action]}
          {t("。", ". ")}
          {counts(prior)}
          {prior.action === "possible_split"
            ? scope(prior)
            : prior.repeat && !x.repeat
              ? t(
                  "有重复证据的是此前的买入行为，不能直接推到这次卖出。",
                  "The earlier buy recurs. That evidence does not extend to this sale.",
                )
              : prior.sensitive
                ? scope(prior)
                : t(
                    "核对追加前的退出条件，能帮助区分按计划减风险和临时改变判断。",
                    "Check the planned exit before adding to distinguish a risk limit from a change of mind.",
                  )}
        </p>
      )}
      {risk(x) ?? (prior && risk(prior))}
      <details>
        <summary>
          {t("怎样匹配 · 结果与反例", "Matching rules and exceptions")}
        </summary>
        <p>
          {t(
            "按成交时的情况匹配，每轮只计一次。同向与反向对照取先出现的一次，分子是做出相同选择的轮数。至少 3 轮、跨 2 只股票才标记为多次出现。相近拆单按合并口径核对此前低价追加。",
            "Use the first eligible event on either side per round. The numerator counts the same action. Recurrence requires 3 rounds across 2 stocks. Nearby fills are grouped when identifying earlier lower adds.",
          )}
        </p>
        {details(x, pid)}
        {prior && details(prior, pid)}
      </details>
    </section>
  );
}
