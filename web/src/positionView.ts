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
  o: Pick<Schema["EventDetail"], "before_quantity" | "after_quantity" | "side">,
) {
  if (o.side === "BUY")
    return o.before_quantity == null
      ? "买入"
      : Number(o.before_quantity) === 0
        ? "开仓"
        : "加仓";
  return o.after_quantity == null
    ? "卖出"
    : Number(o.after_quantity) === 0
      ? "清仓"
      : "减仓";
}
