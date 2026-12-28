import { expect, it } from "vitest";
import {
  habit as describeHabit,
  localReview,
  type WindowStats,
} from "./orderReview";
import type { Schema } from "./api";

const habit = (sample: Partial<WindowStats>) =>
  describeHabit(sample as WindowStats);
function review(
  before: number,
  after: number,
  price: number,
  w: Partial<WindowStats>,
) {
  const o = {
    before_quantity: String(before),
    after_quantity: String(after),
    avg_price: String(price),
    filled_quantity: String(Math.abs(before - after)),
  } as Schema["EventDetail"];
  return localReview(o, {
    scene: { window: { complete: true, ...w } },
  } as Schema["BriefView"]);
}
it("does not mistake the first order for a recurrent habit", () => {
  expect(habit({ pattern: "start", prior_count: 0 }).detail).toMatch(
    /not enough/i,
  );
  expect(review(0, 4, 50, { pattern: "start" })?.verdict).toMatch(/standalone/);
  expect(
    review(0, 4, 50, { pattern: "reentry", elapsed_minutes: 6 })?.mistake,
  ).toContain("6 min");
  expect(review(1, 0, 50, { complete: false })).toBeNull();
});
it("links a trim to earlier re-entries without inflating the number of comparable trims", () => {
  const w = {
    pattern: "undo",
    comparable: 0,
    entries_seen: 8,
    reentries: 2,
    earlier_buy: "45",
    recent_buy: "35",
  };
  expect(habit(w).detail).toContain("2 of 8 previous re-entries");
  const r = review(8, 5, 39, w);
  expect(r?.verdict).toContain("keep the trim");
  expect(r?.strength).toContain("$35.00");
  expect(r?.mistake).toContain("$45.00");
  expect(review(8, 5, 31, w)?.lesson).toContain("Undoing");
});
it("distinguishes a lower add, a reversal and an ordinary increase", () => {
  expect(
    review(4, 5, 9, { pattern: "add_lower", prior_price: "11" })?.verdict,
  ).toContain("lower-priced");
  expect(
    review(4, 5, 11, { pattern: "restore", prior_price: "10" })?.verdict,
  ).toContain("restored");
  expect(
    review(4, 5, 11, { pattern: "add_higher", prior_price: "10" })?.verdict,
  ).toContain("separate entry");
});
it("keeps price attribution separate from a net loss and avoids inventing it on staged exits", () => {
  const w = {
    pattern: "exit_after_lower",
    realized: "-21",
    first_loss_share: 80,
    opening_shares: "4",
    entry_price: "19",
    additions: 1,
    held_minutes: 71,
    additions_seen: 5,
    lower_adds: 3,
  };
  const loss = review(6, 0, 15, w);
  expect(habit(w).detail).toContain("3 were at a lower price");
  expect(loss?.mistake).toContain("$16.00");
  expect(loss?.mistake).toContain("80% of the gross loss");
  expect(
    review(6, 0, 15, { ...w, first_loss_share: null })?.mistake,
  ).not.toContain("$16.00");
  expect(
    review(6, 0, 25, {
      pattern: "staged_exit",
      realized: "8",
      held_minutes: 120,
    })?.verdict,
  ).not.toContain("loss-taking");
});

it("distinguishes a lower fill from a lower cost basis when adding", () => {
  const below = review(8, 10, 12, {
    pattern: "add_lower",
    prior_price: "15",
    cost: "14.25",
  });
  expect(below?.why).toContain("$18.00");
  const above = review(8, 10, 12, {
    pattern: "add_lower",
    prior_price: "15",
    cost: "10",
  });
  expect(above?.why).toContain("above that basis");
});

it("uses the actual round-trip gap for a quick exit and a separate re-entry rule for an overnight exit", () => {
  const round = {
    opening_shares: "10",
    entry_price: "19",
    realized: "8",
    statement: true,
    held_minutes: 9,
    pattern: "quick_exit",
  };
  const fast = review(10, 0, 20, round);
  expect(fast?.alternative).toContain("$0.20");
  expect(fast?.mistake).toContain("20.0%");
  const longer = review(10, 0, 20, {
    ...round,
    held_minutes: 2200,
    pattern: "overnight_exit",
    reentries: 5,
    entries_seen: 8,
  });
  expect(longer?.verdict).not.toEqual(fast?.verdict);
  expect(longer?.mistake).toContain("5 of 8");
  expect(review(10, 0, 20, { ...round, realized: "-1" })?.verdict).toContain(
    "no net gain",
  );
  expect(review(10, 0, 18, { ...round, realized: "-11" })?.verdict).toContain(
    "fast exit",
  );
});
