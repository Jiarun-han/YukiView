import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, fireEvent, screen } from "@testing-library/react";
import { AccountHabits } from "./AccountHabits";
import type { Portfolio, Schema } from "./api";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const portfolio = { id: "P" } as Portfolio;
const g = { count: 20, losses: 14, wins: 6, symbols: 8, typical_pct: -1.8 };
const other = { count: 10, losses: 4, wins: 6, symbols: 4, typical_pct: 0.6 };
const comparison = { topic: "lower", matches: g, others: other } as const;
const s: Schema["HabitSignal"] = {
  comparison,
  comparison_id: "g",
  paired_id: "p",
  grouped_id: "b",
  selected_side: "matches",
  occurrences: 1,
  step: 2,
  consistency: "lower",
  outside: comparison,
  rebound_before: 12.34,
  rebound_after: 6.17,
  size_change: 100,
  example_loss: {
    decision: "loss",
    symbol: "EXA",
    change: -3,
    at: "2025-03-19T13:50:00Z",
  },
};
const profile: Schema["AccountHabits"] = {
  rule: "pre-entry-2",
  profile_id: "one",
  orders: 212,
  closed: 72,
  symbols: 18,
  before: "2026-03-19T13:50:00Z",
  smaller_openings: 35,
  recurring: [{ topic: "lower", count: 20, symbols: 8 }],
  signals: [
    s,
    {
      ...s,
      comparison: { ...comparison, topic: "trim" },
      step: 3,
      rebound_before: null,
    },
  ],
};
it("renders global history, separates the previous reply and switches decisions without generating", () => {
  const call = vi.fn();
  vi.stubGlobal("fetch", call);
  render(<AccountHabits p={portfolio} profile={profile} legacy />);
  expect(screen.getByText(/212 orders/)).toBeTruthy();
  expect(screen.getByText(/exceeded 35 of 72/)).toBeTruthy();
  expect(screen.getByText(/saved AI reply/)).toBeTruthy();
  expect(screen.getByText(/12.34%/)).toBeTruthy();
  expect(screen.getByText(/EXA/).closest("a")?.getAttribute("href")).toContain(
    "decision=loss",
  );
  fireEvent.click(screen.getByRole("button", { name: "Staged exits" }));
  expect(screen.getByText(/Step 3/)).toBeTruthy();
  expect(screen.queryByText(/12.34%/)).toBeNull();
  expect(call).not.toHaveBeenCalled();
});
it("does not turn a future action into a habit at entry", () => {
  render(<AccountHabits p={portfolio} profile={{ ...profile, signals: [] }} />);
  expect(screen.getByText(/No supported pattern/)).toBeTruthy();
  expect(screen.queryByText(/12.34%/)).toBeNull();
});

it("keeps a first lower add distinct from later, repeated adds in the history", () => {
  render(
    <AccountHabits
      p={portfolio}
      profile={{
        ...profile,
        lower_path: { outcomes: comparison, times_here: 1, additions: 42 },
      }}
    />,
  );
  expect(screen.getByText(/Lower-priced adds so far.*1/)).toBeTruthy();
  expect(
    screen.getByText(
      /Of 42 earlier rounds with adds, 30 had a lower add and 20 repeated it/,
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Staged exits" }));
  expect(screen.queryByText(/Lower-priced adds so far/)).toBeNull();
});
