import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProfileLens, TradeLens } from "./ProfileLens";
import { CheckedReply } from "./ReviewContext";
import type { Schema } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const x = {
  topic: "lower",
  count: 6,
  eligible: 10,
  stocks: 4,
  losses: 1,
  grouped_count: 5,
  grouped_eligible: 8,
  recent: 3,
  recent_eligible: 5,
  previous: 3,
  previous_eligible: 5,
  comparable: false,
  recurrent: true,
} as const;
const profile: Schema["HabitProfile"] = {
  version: "profile-9",
  key: "test",
  orders: 70,
  closed: 21,
  stocks: 9,
  trends: [x],
};
it("distinguishes all history, selected trade and the earlier add", () => {
  const change = vi.fn();
  const { unmount } = render(
    <ProfileLens profile={profile} busy={false} select={change} />,
  );
  expect(
    screen.getByText(/Grouping potential split fills/).textContent,
  ).toContain("5 / 8");
  fireEvent.click(screen.getByRole("button"));
  expect(change).toHaveBeenCalledWith("lower");
  unmount();
  const account = {
    baseline: profile,
    path: {
      action: "exit",
      context: ["sale"],
      same: 4,
      step: 3,
      situations: 5,
      repeat: true,
      stocks: 3,
      losses: 2,
      prior: {
        action: "add_lower",
        same: 5,
        situations: 7,
        repeat: true,
        step: 2,
        stocks: 4,
        losses: 1,
        measured: 3,
        above: 2,
        below: 1,
      },
      linked: { eligible: 0, count: 0, losses: 0, stocks: 0, recurrent: false },
    },
  } as Schema["AccountHabits"];
  render(<TradeLens pid="local" account={account} more={change} />);
  expect(screen.getByText(/No earlier round matches/)).toBeTruthy();
  expect(screen.getByText(/6 \/ 10/)).toBeTruthy();
  expect(screen.getByText("4 / 5")).toBeTruthy();
  expect(screen.getByText("5 / 7")).toBeTruthy();
  expect(screen.getByText(/higher in 2 and lower in 1/)).toBeTruthy();
});
it("never labels an earlier answer as newly generated, even when its metadata failed", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const v = {
    checker: "decision-checks-9",
    issue: "sections",
    old_version: true,
    report_version: "decision-8",
    scene: {},
    partial: { en: { verdict: "Unverified conclusion", habit: "path.same" } },
    findings: [{ code: "prior_frequency", field: "habit", verified: "6/9" }],
  } as unknown as Schema["BriefView"];
  render(<CheckedReply view={v} jump={vi.fn()} />);
  expect(screen.getByText(/V8 · Saved answer/)).toBeTruthy();
  expect(screen.getByText(/6\/9 comparable situations/)).toBeTruthy();
  expect(screen.queryByText("path.same")).toBeNull();
  expect(screen.queryByText("Unverified conclusion")).toBeNull();
  fireEvent.click(screen.getByText(/Read original and checks/));
  expect(screen.getByText("path.same")).toBeTruthy();
  expect(screen.getByText("Unverified conclusion")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
