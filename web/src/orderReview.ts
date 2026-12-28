import { money, type Schema } from "./api";
import { say as t } from "./language";

type Order = Schema["EventDetail"];
export type WindowStats = Schema["OrderWindow"];
type View = Schema["BriefView"];
const num = (n: unknown) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 });
const mins = (v: number) =>
  v < 60
    ? t(v + " 分钟", v + " min")
    : v < 1440
      ? t((v / 60).toFixed(1) + " 小时", (v / 60).toFixed(1) + " h")
      : t((v / 1440).toFixed(1) + " 天", (v / 1440).toFixed(1) + " days");

function marketContext(view: View | undefined) {
  const rows = view?.pack?.sources ?? [];
  const get = (kind: string) =>
    rows.find((x) => x.kind === kind)?.extract ?? "";
  const prev = get("market").match(/Prior session ([+-][\d.]+)%/);
  const fill = get("market").match(/Execution vs prior close ([+-][\d.]+)%/);
  const spy = get("benchmark").match(/Prior session ([+-][\d.]+)%/);
  if (!prev || !fill) return "";
  const a = Number(prev[1]),
    b = Number(fill[1]),
    net = a + b + (a * b) / 100;
  const broad =
    spy && Math.abs(a - Number(spy[1])) > 0.02
      ? a > Number(spy[1])
        ? t("，强于大盘", " and beat the market")
        : t("，弱于大盘", " and lagged the market")
      : "";
  const point =
    a < 0 && b < 0
      ? t(
          "成交时跌幅进一步扩大，低价本身不能证明跌势结束。",
          "The decline deepened at this fill. A lower price alone does not establish a bottom.",
        )
      : a > 0 && b < 0 && net > 0.02
        ? t(
            "成交价已回吐前一日的部分涨幅，不能把前一天的强势直接延续到这笔交易。",
            "The fill gave back some of that gain. The previous session’s strength had faded.",
          )
        : a < 0 && b > 0 && net < -0.02
          ? t(
              "这笔成交只收复了此前的部分跌幅，不能确认趋势反转。",
              "The fill recovered only part of the decline, leaving a reversal unconfirmed.",
            )
          : t(
              "这笔成交价比前收" +
                (b >= 0 ? "高" : "低") +
                Math.abs(b).toFixed(2) +
                "%，不能从一个成交点推断全天走势。",
              "The trade was " +
                Math.abs(b).toFixed(2) +
                "% " +
                (b >= 0 ? "above" : "below") +
                " the previous close. A fill does not describe the whole session.",
            );
  return (
    t(
      "前一交易日个股" +
        (a >= 0 ? "上涨" : "下跌") +
        Math.abs(a).toFixed(2) +
        "%" +
        broad +
        "。",
      "The stock " +
        (a >= 0 ? "rose " : "fell ") +
        Math.abs(a).toFixed(2) +
        "% in the prior session" +
        broad +
        ". ",
    ) + point
  );
}

const patterns: Record<string, string> = {
  start: t("从空仓买入", "New position"),
  reentry: t("清仓后当天重开", "Same-day re-entry"),
  add_lower: t("低于上一笔成交价加仓", "Adding at a lower price"),
  add_higher: t("高于上一笔成交价加仓", "Adding at a higher price"),
  add_flat: t("同价加仓", "Adding at the same price"),
  add: t("扩大仓位", "Increasing exposure"),
  restore: t("减仓后接回", "Rebuilding after a trim"),
  undo: t("撤回上次加仓", "Reversing the last add"),
  trim_lower: t("低于上笔价格减仓", "Trimming at a lower price"),
  trim_higher: t("高于上笔价格减仓", "Trimming at a higher price"),
  trim: t("部分退出", "Partial exit"),
  exit_after_lower: t("加仓后以更低价清仓", "Exit below the last add"),
  exit_after_add: t("加仓后清仓", "Exit after adding"),
  staged_exit: t("分段清仓", "Staged exit"),
  quick_exit: t("开仓不到 15 分钟清仓", "Exit within 15 minutes"),
  same_day_exit: t("当日往返", "Same-day round trip"),
  overnight_exit: t("跨日清仓", "Overnight exit"),
  close: t("全部退出", "Full exit"),
};
export function habit(w: WindowStats) {
  const pattern = w.pattern ?? "first";
  const n = w.comparable ?? 0,
    m = w.matches ?? 0;
  const adds = w.additions_seen ?? 0,
    lower = w.lower_adds ?? 0;
  const exits = w.exits_seen ?? 0,
    rapid = w.rapid_exits ?? 0;
  const entries = w.entries_seen ?? 0,
    again = w.reentries ?? 0;
  const related =
    pattern.includes("add") ||
    pattern === "undo" ||
    pattern === "exit_after_lower" ||
    Number(w.additions) > 0;
  let detail = t(
    "此前可比记录不足，只描述本次行为。",
    "Not enough comparable history to call this a habit.",
  );
  if (related && adds >= 2)
    detail = t(
      "此前能和上笔买入比较的 " +
        adds +
        " 次加仓中，" +
        lower +
        " 次买得更低。",
      "Of " +
        adds +
        " prior adds immediately following a purchase, " +
        lower +
        " were at a lower price.",
    );
  else if ((pattern === "reentry" || pattern === "start") && entries >= 2)
    detail = t(
      "此前 " + entries + " 次清仓后再开仓，" + again + " 次在同一天。",
      "Of " +
        entries +
        " previous re-entries, " +
        again +
        " were on the same day.",
    );
  else if (
    exits >= 2 &&
    ["same_day_exit", "quick_exit", "overnight_exit"].includes(pattern)
  )
    detail = t(
      "此前 " +
        exits +
        " 次直接从建仓到清仓，" +
        rapid +
        " 次用时不到 15 分钟。",
      "Of " +
        exits +
        " previous single-entry exits, " +
        rapid +
        " took less than 15 minutes.",
    );
  else if (n >= 2)
    detail = t(
      "此前 " + n + " 笔同类操作中，" + m + " 笔和这次的操作顺序相同。",
      "Of " +
        n +
        " earlier actions of this type, " +
        m +
        " followed the same pattern.",
    );
  else if (entries >= 2 && again > 0)
    detail = t(
      "同类操作还少。此前 " +
        entries +
        " 次清仓后重新买入，有 " +
        again +
        " 次在清仓当天。为了避免刚降完风险就接回，先明确重新入场需要什么新信号。",
      "Few direct matches. You reopened on the same day in " +
        again +
        " of " +
        entries +
        " previous re-entries. Decide what would justify restoring exposure before buying it back.",
    );
  else if (exits >= 2)
    detail = t(
      "同类操作还少。此前 " +
        exits +
        " 次从建仓直接到清仓，有 " +
        rapid +
        " 次持有不到 15 分钟。判断这笔的退出节奏时，要把短线和隔夜交易分开。",
      "Few direct matches. Of " +
        exits +
        " previous single-entry exits, " +
        rapid +
        " took less than 15 minutes. Compare short trades separately from overnight holdings.",
    );
  if (related && adds >= 3 && lower * 2 > adds) {
    detail +=
      pattern === "add_higher"
        ? t(
            "这次反而买得更高，不能再用摊低均价解释。",
            " This purchase went the other way. A higher entry needs its own rationale.",
          )
        : w.first_loss_share != null && w.first_loss_share > 50
          ? t(
              "低价追加出现过多次，但这笔亏损主要在首仓。只改最后一次加仓会漏掉大头。",
              " Lower adds recur, but the initial purchase contributed most of this loss. Changing just the final add would miss that.",
            )
          : t(
              "下次价格回落，先复核原来的买入理由，再决定是否增加投入。",
              " On the next decline, reassess the entry thesis before increasing exposure.",
            );
  } else if (pattern === "reentry" && again >= 2 && entries >= 2) {
    detail += t(
      "当天卖出又买回已重复发生。两次决定之间应有足以改变判断的新信息。",
      " This is a recurring same-day reversal. Identify the new evidence between the two decisions.",
    );
  }
  return {
    name: patterns[pattern] ?? t("历史对照", "Trading pattern"),
    detail,
  };
}

function directExit(
  w: WindowStats,
  fill: number,
  entry: number,
  shares: number,
  net: number,
  market: string,
): Schema["Assessment"] {
  const held =
    w.held_minutes === 0
      ? t("不到 1 分钟", "under a minute")
      : mins(w.held_minutes ?? 0);
  const move = fill - entry;
  const gross = Math.round(move * shares * 100) / 100;
  const gap = Math.round((gross - net) * 100) / 100;
  const quick = w.pattern === "quick_exit";
  const overnight = w.pattern === "overnight_exit";
  const sameDayReopens =
    (w.reentries ?? 0) >= 2 &&
    (w.entries_seen ?? 0) >= 3 &&
    (w.reentries ?? 0) * 2 >= (w.entries_seen ?? 0);
  const won = net > 0;
  const friction = !!w.statement && gap > 0;
  const reversal = friction && gross > 0 && net <= 0;
  const perShare = gap / shares;
  const speed = quick
    ? t(
        "这笔只持有 " + held + "，我会按一次短线交易评价。",
        "I would judge the " + held + " hold as a short trade. ",
      )
    : overnight
      ? t(
          "这笔跨日持有了 " + held + "，要把卖出和重新入场当成两次独立决定。",
          "The position spanned " +
            held +
            ". Judge the exit separately from any re-entry. ",
        )
      : t(
          "买卖都发生在同一天，交易结束后没有留下隔夜仓位。",
          "The round trip left no overnight exposure. ",
        );
  const verdict = reversal
    ? t(
        "卖价高于买价，实际却没赚到钱。优先改入场门槛，别靠推迟卖出来弥补差额。",
        "The higher sale price produced no net gain. Revisit the entry hurdle before delaying the exit.",
      )
    : quick
      ? won
        ? t(
            "我会保留这次快速兑现。" +
              held +
              " 抓到的价差不支持把这笔短线延长成隔夜持仓。",
            "I would keep the quick exit. A gain in " +
              held +
              " is too little evidence to justify holding overnight.",
          )
        : t(
            "我会保留这次快速退出，先复查进场信号能不能经受短时反向波动。",
            "I would keep the fast exit and review how quickly the entry signal failed.",
          )
      : overnight
        ? won
          ? t(
              "我会保留这次跨日止盈。" +
                (sameDayReopens
                  ? "我会把重点放在卖出当天的重新入场条件上。"
                  : "赚到这段涨幅，不意味着剩下的波动也值得承担。"),
              "I would keep the gain on this overnight trade. " +
                (sameDayReopens
                  ? "Set a separate trigger for a same-day return."
                  : "This gain alone does not justify another night of exposure."),
            )
          : t(
              "我会结束这笔跨日持仓，先看首仓承担的隔夜风险有没有超出原计划。",
              "I would close this overnight position and revisit the initial overnight risk budget.",
            )
        : won
          ? t(
              "我会保留这次日内兑现，不因这一笔盈利临时延长持有时间。",
              "I would keep the intraday exit and avoid extending the holding period just because the trade worked.",
            )
          : t(
              "我会保留当日退出，避免把一笔没走出来的日内交易拖成隔夜仓位。",
              "I would keep the same-day exit and avoid extending the losing trade overnight.",
            );
  const strength =
    won && move > 0
      ? t(
          "这轮没有追加。每股从 " +
            money(entry) +
            " 到 " +
            money(fill) +
            "，利润来自首仓的价格变化，没靠扩大仓位。",
          "There was no add. The move from " +
            money(entry) +
            " to " +
            money(fill) +
            " paid off without increasing the position.",
        )
      : t(
          "这轮没有追加，卖出全部 " +
            num(shares) +
            " 股后，没有继续放大原来的风险。",
          "Exiting all " +
            num(shares) +
            " shares without adding capped the exposure to this position.",
        );
  const mistake =
    friction && (quick || reversal || !won)
      ? t(
          "按实际收付算，比按成交价少了 " +
            money(gap) +
            "。" +
            (gross > 0
              ? "这相当于毛利润的 " + ((100 * gap) / gross).toFixed(1) + "%。"
              : "它进一步压低了净结果。") +
            "差额也可能含舍入。",
          "Statement adjustments reduced the result by " +
            money(gap) +
            (gross > 0
              ? ", or " +
                ((100 * gap) / gross).toFixed(1) +
                "% of the gross gain"
              : "") +
            ". This may include rounding.",
        )
      : sameDayReopens && !quick
        ? t(
            "此前 " +
              w.entries_seen +
              " 次清仓后重新开仓，有 " +
              w.reentries +
              " 次发生在同一天。刚退出就买回，很容易让原来的退出条件失去作用。",
            "In " +
              w.reentries +
              " of " +
              w.entries_seen +
              " earlier re-entries, you returned on the exit date. An immediate return can undo the protection of the sale.",
          )
        : quick
          ? t(
              "只能确认成交时的价差。两笔成交之间的波动未知，不能据此把 " +
                held +
                " 当作固定持仓时长。",
              "The fills do not show the price path. Do not turn " +
                held +
                " into a fixed holding period.",
            )
          : t(
              "只有买卖两个价格，无法确认中间承受的最大回撤，不能从结果判断首仓是否合适。",
              "Two fills do not capture the worst drawdown, so this outcome cannot validate the original size.",
            );
  const why =
    market ||
    speed +
      t(
        "入场到退出每股" +
          (move > 0 ? "上涨 " : move < 0 ? "下跌 " : "变动 ") +
          money(Math.abs(move)) +
          "。没有中间行情，无法判定卖点是否最佳。",
        "The realized price change was " +
          money(move) +
          " a share. The fills cannot establish an optimal exit.",
      );
  const alternative =
    friction && (quick || reversal)
      ? t(
          "回到入场时，我会先把这次每股约 " +
            money(perShare) +
            " 的收付差额计入门槛。同样规模下，目标价差连它都覆盖不了，我会跳过这笔。卖出不等回本。",
          "At entry, allow roughly " +
            money(perShare) +
            " per share for the observed gap at this size. Skip a similar setup when the target spread cannot cover that. Keep the exit independent of break-even.",
        )
      : overnight
        ? t(
            "我会在这次卖出后保持空仓。只有新的信息改变了原先的退出判断，才重新评估买入，不把刚才的卖价当成必须接回的价位。",
            "I would stay flat after the sale and wait for evidence that changes the exit decision. The sale price is not a buyback target.",
          )
        : t(
            "卖出后先结束这笔交易。当天再做同一只股票，我会要求新的入场信号，重新设定退出条件。",
            "I would finish this trade here. Require a new entry signal and a separate exit condition before trading it again today.",
          );
  const lesson =
    quick || reversal
      ? t(
          "下次做短线，先检查扣除预计成本后还有多少价差。没有余量就不做。",
          "Before the next short trade, subtract expected costs from the target move. Skip it if no margin remains.",
        )
      : overnight
        ? t(
            "隔夜前单独判断是否仍愿意持有，不能因还没达到目标就自动续持。",
            "Reassess the position before carrying it overnight. An unmet target alone is not a reason to hold.",
          )
        : t(
            "当日卖出后，不拿这笔的盈亏决定下一笔的规模。",
            "Do not use the outcome of this round trip to size the next trade.",
          );
  return { verdict, strength, mistake, why, alternative, lesson };
}

export function localReview(
  o: Order,
  view: View | undefined,
): Schema["Assessment"] | null {
  const w = view?.scene.window;
  if (!w || !w.complete) return null;
  const before = Number(o.before_quantity),
    after = Number(o.after_quantity),
    fill = Number(o.avg_price);
  const bought = Number(o.filled_quantity),
    last = Number(w.prior_price),
    cost = Number(w.cost);
  const pnl = w.realized != null ? Number(w.realized) : null;
  const when = w.elapsed_minutes != null ? mins(w.elapsed_minutes) : "";
  const holding = w.held_minutes != null ? mins(w.held_minutes) : "";
  const lastBuy = Number(w.recent_buy),
    added = Number(w.additions);
  const compare =
    last > 0
      ? t(
          "上笔成交 " + money(last) + "，本次 " + money(fill) + "。",
          "This fill was " +
            money(fill) +
            " versus " +
            money(last) +
            " on the last order. ",
        )
      : "";
  const tag = w.pattern;
  const start = before === 0;
  const market = marketContext(view);
  const recentEntry = w.entry_price != null ? Number(w.entry_price) : null;
  const openingLoss =
    recentEntry != null && w.opening_shares && w.first_loss_share != null
      ? money((recentEntry - fill) * Number(w.opening_shares))
      : null;
  const sensitivity = t(
    "这时股价每变动 1 美元，持仓价值就变动 " + money(after) + "。",
    "Each $1 move now changes position value by " + money(after) + ".",
  );
  let verdict = "",
    strength = "",
    mistake = "",
    why = "",
    alternative = "",
    lesson = "";
  if (start) {
    const again = tag === "reentry";
    verdict = again
      ? t(
          "刚清仓就重新入场，我会先确认上次退出的理由已经失效。",
          "I would require a change in the reason for exiting before reopening.",
        )
      : t(
          "这笔先按独立的首仓管理，暂不预设下一次加仓。",
          "Treat this as a standalone entry without committing to another buy.",
        );
    strength = again
      ? t(
          "上次已经清仓，重新开仓可以独立设定风险，不用把旧成本当作目标。",
          "Having closed the earlier position, you can start with a fresh risk limit.",
        )
      : t(
          "从空仓开始，首笔投入和之后主动增加的风险可以分开检验。",
          "Starting flat lets you evaluate this entry separately from later risk increases.",
        );
    mistake = again
      ? t(
          "两笔只隔了 " + when + "。价格变化无法说明原来的退出条件已消失。",
          "Only " +
            when +
            " elapsed. A different price alone does not invalidate the earlier exit.",
        )
      : t(
          "只有建仓记录，无法证实入场信号。最需要防的是买入后再用补仓替代退出条件。",
          "The fill does not establish an entry signal. Avoid substituting more purchases for an exit decision.",
        );
    why = market || (last > 0 ? compare : "") + sensitivity;
    alternative = again
      ? t(
          "没有新的入场依据，我会保持空仓。若上笔只是按计划减风险，先沿用原来的风险上限。",
          "I would stay flat without fresh evidence. If the last exit reduced risk, keep that risk limit.",
        )
      : t(
          "我会先按 " +
            num(bought) +
            " 股算一次可接受的波动。若普通波动已超过本次预算，先缩小首仓，再考虑入场。",
          "I would size the first " +
            num(bought) +
            " shares against the intended loss limit and reduce the entry if normal volatility exhausts it.",
        );
    lesson = again
      ? t(
          "同日重开前，必须能说出自上次卖出后改变的一件事。",
          "Before re-entering the same day, name one change since the exit.",
        )
      : t(
          "首笔成交前就写下看错的条件，触发后停止追加。",
          "Define what invalidates the idea before entering. Stop adding if it happens.",
        );
  } else if (after > before) {
    const lower = last > 0 && fill < last,
      restore = tag === "restore",
      increase = bought / before;
    verdict = restore
      ? t(
          "这笔把刚减掉的风险又接回来了，先检查减仓目的。",
          "This buy restored the exposure just removed. Revisit the trim.",
        )
      : lower
        ? t(
            "我会暂缓这次低价追加，先判断原仓还能承受多少下跌。",
            "I would pause this lower-priced add and reassess the risk already held.",
          )
        : t(
            "我会把这笔当成一笔新买入，单独判断是否值得扩大仓位。",
            "I would evaluate this add as a separate entry before increasing exposure.",
          );
    strength = lower
      ? t(
          "这次成交比上一笔低，每股投入更少。",
          "You paid less per share than on the previous order.",
        )
      : t(
          "分次建仓保留了观察后再投入的机会。",
          "Staging the purchase left room to reassess before committing more.",
        );
    mistake = t(
      "新增的 " +
        num(bought) +
        " 股让同样一次下跌的美元损失放大 " +
        (increase * 100).toFixed(1) +
        "%。" +
        (lower
          ? "成交价更便宜并没有降低总风险。"
          : "之前的涨跌不能替新增部分提供保护。"),
      "The same move now costs " +
        (increase * 100).toFixed(1) +
        "% more in dollars. " +
        (lower
          ? "A cheaper fill did not reduce total exposure."
          : "Earlier moves do not protect the new shares."),
    );
    const preAdd =
      Math.abs(fill - cost) > 0.005 && cost > 0
        ? fill < cost
          ? t(
              "追加前的均价约 " +
                money(cost) +
                "。按这笔成交价，原仓当时已浮亏约 " +
                money((cost - fill) * before) +
                "。补仓能拉低均价，不能抹掉这部分浮亏。",
              "Average cost before adding was about " +
                money(cost) +
                ". The existing position was down roughly " +
                money((cost - fill) * before) +
                " at this fill. A lower average does not erase the loss.",
            )
          : t(
              "原仓均价约 " +
                money(cost) +
                "。这笔买入高于原仓成本。新增部分能否赚钱，取决于这次的入场价。",
              "Average cost was about " +
                money(cost) +
                ". The new shares were bought above that basis and need their own entry rationale.",
            )
        : "";
    why = [preAdd, market].filter(Boolean).join(" ") || compare + sensitivity;
    alternative = restore
      ? t(
          "如果此前减仓是为了限制风险，我会保留减仓后的规模，等原风险解除再接回。",
          "If the trim was for risk control, I would wait for that risk to pass before restoring shares.",
        )
      : t(
          "我会先保留原来的 " +
            num(before) +
            " 股。只有新增依据成立，而且整仓触及退出条件仍在预算内，才追加。",
          "I would keep the previous " +
            num(before) +
            " shares until new evidence supports adding and the entire position fits the exit budget.",
        );
    lesson = t(
      "每次加仓前按加完后的总股数检查损失上限，超出就取消追加。",
      "Before adding, check the loss limit against the full proposed position. Skip the add if it exceeds the limit.",
    );
  } else if (after > 0) {
    const restored = tag === "undo";
    verdict = restored
      ? t(
          "我会保留这次减仓。它撤回了新增风险，原仓仍需单独判断。",
          "I would keep the trim. It reversed the added exposure and left the original position to manage.",
        )
      : t(
          "这笔降低了风险，但剩下的 " +
            num(after) +
            " 股才决定接下来能承受多少波动。",
          "The trim reduced risk. The remaining " +
            num(after) +
            " shares determine the exposure now.",
        );
    strength =
      restored && lastBuy > 0 && fill > lastBuy
        ? t(
            "加仓价 " +
              money(lastBuy) +
              "，这次卖在 " +
              money(fill) +
              "，股数回到加仓前的 " +
              num(after) +
              " 股。抓到了这段反弹，但它不足以支持扩大长期仓位。",
            "You added at " +
              money(lastBuy) +
              " and trimmed at " +
              money(fill) +
              ", restoring the previous " +
              num(after) +
              " shares. The rebound paid off but does not support a larger long-term position.",
          )
        : t(
            "卖出 " +
              num(bought) +
              " 股，使每美元波动造成的损益减少了 " +
              money(bought) +
              "。",
            "Selling " +
              num(bought) +
              " shares reduced exposure by " +
              money(bought) +
              " for each $1 move.",
          );
    mistake =
      restored && Number(w.earlier_buy) > lastBuy
        ? t(
            "上次加仓从 " +
              money(Number(w.earlier_buy)) +
              " 降到 " +
              money(lastBuy) +
              "。需要复查的是下跌时扩大仓位的依据。",
            "The add went from " +
              money(Number(w.earlier_buy)) +
              " down to " +
              money(lastBuy) +
              ". Reassess why the position grew into weakness.",
          )
        : t(
            "这次卖出的盈亏只属于卖掉的部分，不能用于判断剩余持仓安全。",
            "Realized P&L covers only the shares sold. It does not show whether the remaining exposure is safe.",
          );
    why = market || compare + sensitivity;
    alternative =
      restored && lastBuy > 0 && fill > lastBuy
        ? t(
            "我会卖出新增的 " +
              num(bought) +
              " 股，先回到 " +
              num(after) +
              " 股。只要原来的入场依据没有增强，就不把刚卖掉的部分买回来。",
            "I would sell the added " +
              num(bought) +
              " shares to return to " +
              num(after) +
              ". Keep that reduction in place unless the entry thesis strengthens.",
          )
        : t(
            "我会把这次卖出和继续持有分开处理。剩下的 " +
              num(after) +
              " 股只有在原判断仍成立且风险可承受时才保留。",
            "I would separate the sale from the decision to hold " +
              num(after) +
              " shares. Keep the remainder only while the original thesis and risk limit hold.",
          );
    lesson =
      restored && lastBuy > 0 && fill < lastBuy
        ? t(
            "买入后再撤回同样的股数，也要承担两次成交间的价差风险。追加前就定好判断失效时的退出条件。",
            "Undoing an add still leaves you exposed to the price change between fills. Decide when to reverse it before adding.",
          )
        : restored
          ? t(
              "加仓前先定新增仓位如何退出，触发条件后按计划撤回，不把临时加仓变成长期持仓。",
              "Define the exit for added shares before buying. Avoid turning a temporary add into a permanent position.",
            )
          : t(
              "减仓后用剩余股数重新检查风险，不靠已实现盈利抵消新的风险。",
              "After a trim, check risk on the remaining shares independently of realized gains.",
            );
  } else {
    if (
      recentEntry &&
      pnl != null &&
      w.held_minutes != null &&
      !added &&
      Number(w.opening_shares) === before &&
      ["quick_exit", "overnight_exit", "same_day_exit"].includes(tag ?? "")
    ) {
      return directExit(w, fill, recentEntry, before, pnl, market);
    }
    const loss = pnl != null && pnl < 0;
    const share = w.first_loss_share;
    const initial = share != null && share > 50;
    verdict = loss
      ? initial
        ? t(
            "这次清仓可以保留。首笔 " +
              num(w.opening_shares) +
              " 股承担了大部分亏损，优先检查开仓时的风险上限。",
            "I would revisit initial sizing before questioning the loss-taking exit.",
          )
        : added
          ? t(
              "我会优先检查追加仓位的时机，清仓本身已经结束了风险。",
              "I would examine the adds first. Closing removed the remaining exposure.",
            )
          : t(
              "我会把这次退出与入场分开评估，亏损不足以证明卖早了。",
              "Evaluate the entry and the exit separately. A loss does not establish an early exit.",
            )
      : pnl === 0
        ? t(
            "这笔卖出打平。先检查交易成本是否吃掉了价差。",
            "This sale broke even. Check whether costs absorbed the move.",
          )
        : tag === "staged_exit"
          ? t(
              "我会保留分批退出的做法，把最后这笔和前面的减仓分开评价。",
              "I would keep the staged exit and assess the final sale separately from the earlier trims.",
            )
          : added
            ? t(
                "我会保留这次清仓，但要把首笔和追加分开评价。清仓兑现不代表每笔追加都有必要。",
                "I would keep the exit and distinguish the original entry from the decision to add.",
              )
            : t(
                "这笔卖出结束了持仓。成本或前序记录有限，不能判定整轮回报。",
                "The position is closed. Limited basis or order history prevents a full attribution.",
              );
    strength = t(
      "持仓 " +
        holding +
        " 后卖出全部 " +
        num(before) +
        " 股，切断了这轮后续的价格风险。",
      "Exiting all " +
        num(before) +
        " shares after " +
        holding +
        " ended this position’s price exposure.",
    );
    mistake =
      share != null && openingLoss != null
        ? t(
            "按卖出价拆分，首笔 " +
              num(w.opening_shares) +
              " 股亏了 " +
              openingLoss +
              "，约占 " +
              share +
              "% 的价差亏损，其余来自追加。未计费用。",
            "At the exit price, the initial " +
              num(w.opening_shares) +
              " shares lost " +
              openingLoss +
              ", about " +
              share +
              "% of the gross loss before costs. The balance came from adds.",
          )
        : added
          ? t(
              "这轮追加了 " +
                added +
                " 次。整轮退出不能证明每一次追加都值得做。",
              "There were " +
                added +
                " adds. A completed exit alone cannot validate each of them.",
            )
          : t(
              "缺少事先约定的持有期限和退出信号，不能把这一次的结果当作固定卖点。",
              "Without a documented holding period and exit signal, this result cannot establish a recurring sell rule.",
            );
    why =
      market ||
      (cost > 0
        ? t(
            "清仓前每股成本约 " +
              money(cost) +
              "，卖出价 " +
              money(fill) +
              "。" +
              (tag === "quick_exit"
                ? "这轮持有不足 15 分钟，短时波动和成本都可能左右结果。"
                : "缺少当时行情，不能推断全天走势。"),
            "Average cost was " +
              money(cost) +
              " against an exit price of " +
              money(fill) +
              ". The wider session is unverified.",
          )
        : compare);
    alternative =
      loss && initial
        ? t(
            "我会先保留这次退出。回到首笔，先用能承受的总损失除以入场价和计划退出价之间的距离，算出首仓股数上限。原仓已用完预算时，后面的 " +
              added +
              " 次追加都取消。",
            "I would keep the exit. At entry, divide the total loss budget by the distance to the planned exit to cap the initial shares. Skip the " +
              added +
              " adds if the first entry uses the budget.",
          )
        : loss
          ? t(
              "我会按原来的退出信号处理。如果已经触发，就保留这次清仓，不为了回本重新加仓。",
              "I would honor the original exit trigger and avoid reopening just to recover the loss.",
            )
          : t(
              "如果入场依据已经失效，我会全部退出。若只是短期目标达成，我会按事先约定的比例兑现。",
              "I would close when the thesis fails and use the planned trim size when only a short-term target is met.",
            );
    lesson =
      loss && added
        ? t(
            "不要因为均价变低就放宽原先的退出条件。隔夜跳空还可能让实际损失超过计划。",
            "A lower average cost does not justify moving the exit. Overnight gaps can take losses beyond the plan.",
          )
        : t(
            "卖出前区分目标兑现和判断失效，前者按计划减仓，后者停止承担风险。",
            "Separate taking a target from thesis failure. Follow the planned trim for one and exit the other.",
          );
  }
  return { verdict, strength, mistake, why, alternative, lesson };
}
