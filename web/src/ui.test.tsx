import { positionGroup } from "./positionView";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Badge } from "./ui";
import { request, shares, query, asDate, dayWindow, dayHistory } from "./api";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("portfolio boundaries", () => {
  it("uses the same exclusive end date for history and day reviews", () => {
    expect(dayWindow("2024-02-29")).toEqual({
      from: "2024-02-29",
      to: "2024-03-01",
    });
    expect(dayHistory("paper", "2025-12-31")).toContain(
      "from=2025-12-31&to=2026-01-01",
    );
    expect(dayWindow("2026-03-08").to).toBe("2026-03-09");
  });
  it("distinguishes a blocked candidate from an unchecked estimate", () => {
    const { rerender } = render(<Badge status="unverified" blocked />);
    expect(screen.getByText("Review required")).toBeTruthy();
    rerender(<Badge status="unverified" blocked={false} />);
    expect(screen.getByText("Unverified")).toBeTruthy();
  });
  it("rejects mixed responses", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            data: [],
            meta: { request_id: "x", portfolio_id: "paper" },
          }),
        ),
    );
    await expect(request("/api", "live")).rejects.toThrow(
      "Unexpected response",
    );
  });
  it("preserves fractional shares and zero", () => {
    expect(shares("1234.00000001")).toBe("1,234.00000001");
    expect(shares("0")).toBe("0");
    expect(shares(null)).toBe("—");
  });
  it("uses the New York date and encodes filters", () => {
    expect(asDate("2026-03-11T01:00:00Z")).toContain("Mar 10");
    expect(query({ symbol: "BRK.B", cursor: "" })).toBe("?symbol=BRK.B");
  });
});

it("never guesses whether a missing or unverified quantity is flat", () => {
  for (const qty of ["", undefined, null, "NaN"])
    expect(positionGroup(qty, true)).toBe("review");
  expect(positionGroup("0", false)).toBe("review");
  expect(positionGroup("0.00", true)).toBe("closed");
  expect(positionGroup("0.001", true)).toBe("current");
});

it("offers recovery for an unreadable service response", async () => {
  vi.stubGlobal(
    "fetch",
    async () => new Response("<html>Unavailable</html>", { status: 503 }),
  );
  await expect(request("/api")).rejects.toThrow("Check the service and retry");
  await expect(
    request("/api", undefined, { method: "POST", key: "test", body: {} }),
  ).rejects.toThrow("Save not confirmed");
});
