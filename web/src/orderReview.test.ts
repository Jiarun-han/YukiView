import { expect, it } from "vitest";
import { habit, pct, type WindowStats } from "./orderReview";
it("describes only observed behavior and maintains the sample scope", () => {
  const w = {
    pattern: "add_lower",
    additions_seen: 4,
    lower_adds: 2,
    comparison: {
      topic: "lower",
      matches: { count: 2, typical_pct: -1.9 },
      others: { count: 4, typical_pct: 2.1 },
    },
  } as WindowStats;
  expect(habit(w).detail).toContain("4 previous adds");
  expect(habit(w).detail).toContain("-1.90%");
  expect(habit(w).detail).toContain("+2.10%");
  expect(habit(w).detail).not.toMatch(/you should|I would/i);
  expect(pct(null)).toBe("—");
});
it("never infers an established habit from missing data", () => {
  expect(habit({ pattern: "start" } as WindowStats).detail).toMatch(
    /No comparable/,
  );
});
