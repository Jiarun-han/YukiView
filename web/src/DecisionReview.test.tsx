import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { LiveBudget } from "./DecisionReview";
import type { Schema } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mountBudget() {
  const at = "2024-01-02T15:00:00Z";
  const item: Schema["PathReview"] = {
    at,
    decision: "a",
    paid: "100.00",
    first_shares: "10",
    peak_shares: "10",
    peak: "100.00",
    first_unit_cost: "10",
    peak_unit_cost: "10",
    balance: "10",
    last_price: "10",
    net: "0.00",
    symbol: "A",
    stress: Array.from({ length: 31 }, (_, i) => String(-i)),
    beyond_two: null,
    adds: null,
    purchases: [
      {
        at,
        decision: "a",
        price: "10",
        spent: "100.00",
        before: "0",
        contribution: null,
        mark_before: null,
      },
    ],
  };
  render(<LiveBudget item={item} x={2} />);
}
const input = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("distinguishes a one-cent overrun from exactly using the cost budget", () => {
  mountBudget();
  input(/Cost limit/, "120");
  input(/Proposed spend/, "20");
  expect(screen.getByText(/Within plan/).textContent).toContain(
    "Remaining $0.00",
  );
  input(/Proposed spend/, "20.01");
  expect(screen.getByText(/Over budget/).textContent).toContain("$0.01");
  input(/Proposed spend/, "0.005");
  expect(screen.getByText(/Enter positive/)).toBeTruthy();
});

it("checks loss tolerance separately from cash needed, without sending a request", () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  mountBudget();
  input(/Maximum cycle loss/, "6");
  expect(screen.getByText(/Without adding/).textContent).toContain(
    "Within the loss limit",
  );
  input(/Proposed spend/, "40");
  expect(screen.getByText(/Within plan/)).toBeTruthy();
  expect(screen.getByText(/Loss limit exceeded/).textContent).toContain(
    "$1.00",
  );
  expect(screen.getByText(/The existing position fits/)).toBeTruthy();
  input(/Simulated decline/, "10");
  expect(screen.getByText(/Even without an add/)).toBeTruthy();
  input(/Simulated decline/, "0");
  expect(screen.getByText(/With the add/).textContent).toContain(
    "Within the loss limit",
  );
  expect(send).not.toHaveBeenCalled();
});
