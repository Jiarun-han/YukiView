import type { Schema } from "./api";
import { say as t } from "./language";

export type WindowStats = Schema["OrderWindow"];
const patterns: Record<string, string> = {
  start: t("从空仓买入", "New position"),
  reentry: t("清仓后当天重开", "Same-day re-entry"),
  add_lower: t("低于上一笔成交价加仓", "Adding at a lower price"),
  add_higher: t("高于上一笔成交价加仓", "Adding at a higher price"),
  add_flat: t("同价加仓", "Adding at the same price"),
  add: t("扩大仓位", "Increasing exposure"),
  restore: t("减仓后接回", "Rebuilding after a trim"),
  undo: t(
    "减仓后股数回到上次加仓前",
    "Back to the share count before the last add",
  ),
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
type Comparison = NonNullable<WindowStats["comparison"]>;
export const topics: Record<Comparison["topic"], [string, string]> = {
  repeat_lower: [
    t("多次低价加仓", "Repeated lower adds"),
    t("仅一次低价加仓", "One lower add"),
  ],
  later_lower: [
    t("跨日低价加仓", "Lower add after entry day"),
    t("低价加仓只在首日", "Lower adds only on entry day"),
  ],
  lower: [
    t("低价加仓", "Lower-priced adds"),
    t("其他有加仓的交易", "Other rounds with adds"),
  ],
  quick: [
    t("持有不足 15 分钟", "Under 15 min"),
    t("其他日内交易", "Other intraday rounds"),
  ],
  reopen: [
    t("清仓当天买回", "Same-day re-entry"),
    t("其他开仓", "Other entries"),
  ],
  overnight: [
    t("隔夜持有", "Held overnight"),
    t("日内完成", "Intraday rounds"),
  ],
  trim: [t("分批卖出", "Staged exits"), t("一次清仓", "Single exits")],
  add: [t("多次买入", "Multiple entries"), t("只买一次", "Single entries")],
};
export const pct = (x?: number | null) =>
  x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(2) + "%";
export function habit(w: WindowStats) {
  const key = w.pattern ?? "";
  const name =
    (key === "restore" || key === "add") &&
    w.recent_buy &&
    w.earlier_buy &&
    Number(w.recent_buy) < Number(w.earlier_buy)
      ? key === "restore"
        ? t(
            "低于上次买价接回，股数恢复至减仓前",
            "Restored the position below the last buy price",
          )
        : t("本次加仓低于上次买价", "Added below the last buy price")
      : (patterns[key] ?? t("同股记录", "Trading history"));
  const c = w.comparison;
  const a = w.additions_seen ?? 0,
    l = w.lower_adds ?? 0,
    r = w.reentries ?? 0,
    n = w.entries_seen ?? 0;
  const x = w.exits_seen ?? 0,
    q = w.rapid_exits ?? 0;
  let detail = t(
    "此前没有足够的同类操作可供比较。",
    "No comparable earlier actions in this window.",
  );
  if (
    a &&
    (key.includes("add") ||
      key === "exit_after_lower" ||
      key === "undo" ||
      w.additions)
  )
    detail = t(
      "此前 " + a + " 次连续买入中的加仓，有 " + l + " 次价格低于上一笔买入。",
      "Of " +
        a +
        " previous adds directly after a buy, " +
        l +
        " were at a lower price.",
    );
  else if (x && ["quick_exit", "same_day_exit"].includes(key))
    detail = t(
      "此前 " + x + " 次从开仓直接到清仓，有 " + q + " 次用时不到 15 分钟。",
      q + " of " + x + " earlier single-entry rounds lasted under 15 minutes.",
    );
  else if (n && (key === "start" || key === "reentry"))
    detail = t(
      "此前 " + n + " 次清仓后重新开仓，有 " + r + " 次在同一天。",
      r + " of " + n + " previous re-entries happened on the day of exit.",
    );
  else if (w.comparable)
    detail = t(
      "此前 " + w.comparable + " 次同类操作，有 " + w.matches + " 次顺序相同。",
      w.matches +
        " of " +
        w.comparable +
        " previous actions had the same sequence.",
    );
  if (
    c &&
    (c.matches.count || c.others.count) &&
    (!c.matches.count || !c.others.count)
  ) {
    const [label, control] = topics[c.topic];
    const missing = c.matches.count ? control : label;
    detail += t(
      " 此前 " +
        w.prior_closed +
        " 轮完整交易中，没有“" +
        missing +
        "”的例子，无法比较两种做法。",
      " Among " +
        w.prior_closed +
        " prior closed rounds there are no examples of " +
        missing.toLowerCase() +
        ", so a comparison is unavailable.",
    );
  }
  if (c?.matches.count && c.others.count) {
    const [label, control] = topics[c.topic];
    detail += t(
      " 此前已结束的交易中，" +
        label +
        "和" +
        control +
        "的毛回报中位数分别为 " +
        pct(c.matches.typical_pct) +
        " 和 " +
        pct(c.others.typical_pct) +
        "（" +
        c.matches.count +
        " 轮 / " +
        c.others.count +
        " 轮）。",
      " Median gross returns for " +
        label.toLowerCase() +
        " and " +
        control.toLowerCase() +
        " were " +
        pct(c.matches.typical_pct) +
        " and " +
        pct(c.others.typical_pct) +
        " across " +
        c.matches.count +
        " and " +
        c.others.count +
        " completed rounds.",
    );
  }
  if (
    c?.matches.count &&
    c.others.count &&
    Math.min(c.matches.count, c.others.count) < 3
  )
    detail += t(
      " 至少一组不足 3 轮，样本很少。",
      " At least one group has fewer than three rounds.",
    );
  return { name, detail };
}
