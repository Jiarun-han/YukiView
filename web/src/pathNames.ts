import type { Schema } from "./api";
import { say as t } from "./language";
type Group = Schema["PathSummary"];
export const names: Record<Group["action"], string> = {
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
