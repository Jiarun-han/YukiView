import { say as localize } from "./language";
import { useState } from "react";
import type { Schema } from "./api";

export type Shelf = "current" | "closed" | "review";
export function positionGroup(
  shares: string | null | undefined,
  verified: boolean,
): Shelf {
  if (
    !verified ||
    shares == null ||
    shares.trim() === "" ||
    !Number.isFinite(Number(shares))
  )
    return "review";
  return Number(shares) === 0 ? "closed" : "current";
}
export function usePositionGroup(keys: Shelf[]) {
  const [chosen, set] = useState<Shelf | null>(null);
  const counts = { current: 0, closed: 0, review: 0 };
  for (const k of keys) counts[k]++;
  const active =
    chosen ??
    (counts.current === 0 && counts.closed === 0 && counts.review
      ? "review"
      : "current");
  return { active, set, counts };
}
export function tradeName(
  o: Pick<
    Schema["EventDetail"],
    "before_quantity" | "after_quantity" | "side"
  > &
    Partial<Pick<Schema["EventDetail"], "sequence_uncertain" | "interleaved">>,
) {
  if (o.sequence_uncertain || o.interleaved)
    return localize("顺序待核对", "Check sequence");
  if (o.side === "BUY")
    return o.before_quantity == null
      ? localize("买入", "Buy")
      : Number(o.before_quantity) === 0
        ? localize("开仓", "Entry")
        : localize("加仓", "Additional buy");
  return o.after_quantity == null
    ? localize("卖出", "Sell")
    : Number(o.after_quantity) === 0
      ? localize("清仓", "Full exit")
      : localize("减仓", "Partial sale");
}
