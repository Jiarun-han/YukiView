import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { RecentCoach } from "./RecentCoach";
import type { Portfolio } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderCoach(mode: "empty" | "fresh" | "cached" | "interrupted") {
  const calls: string[] = [];
  const at = "2025-03-20T13:00:00Z";
  const note = {
    decision: "A different signal matters",
    evidence: "This comparison has few examples.",
    exception: "The other group also had a losing round.",
    action: "Compare the entry thesis before reopening.",
  };
  const answer = {
    signature: "preview",
    attempt: "current",
    report: { topic: "reopen", en: note, zh: note },
  };
  const data = {
    dispatch: {
      confirmation_id: "ticket",
      actions: [mode === "interrupted" ? "regenerate" : "generate"],
    },
    through: at,
    signature: "preview",
    orders: mode === "empty" ? 0 : 5,
    examples: [
      {
        at,
        symbol: "UNIT",
        tags: ["reopen"],
        change: 1.2,
        decision: "close",
        triggers: { reopen: { at, decision: "start" } },
      },
    ],
    groups: [
      {
        topic: "reopen",
        matches: { count: 1, losses: 0, typical_pct: 1.2 },
        others: { count: 1, losses: 1, typical_pct: -2 },
      },
    ],
    configured: true,
    eligible: mode !== "empty",
    preview_json: "{}",
    report:
      mode === "cached"
        ? answer
        : mode === "interrupted"
          ? { attempt: "old", issue: "uncertain" }
          : null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit) => {
      calls.push(url);
      const post = options.method === "POST";
      if (post)
        expect(JSON.parse(String(options.body))).toEqual({
          signature: "preview",
          consent: true,
          intent: mode === "interrupted" ? "regenerate" : "generate",
          confirmation_id: "ticket",
          ...(mode === "interrupted" ? { previous_attempt: "old" } : {}),
        });
      return new Response(
        JSON.stringify({
          data: post ? answer : data,
          meta: { request_id: "request", portfolio_id: "p" },
        }),
        { status: 200 },
      );
    }),
  );
  render(
    <RecentCoach
      p={{ id: "p", data_version: 1 } as Portfolio}
      params={new URLSearchParams()}
      refresh={vi.fn()}
    />,
  );
  return { calls, note };
}

it("shows only the recent comparison, links to its trigger, requires confirmation, and keeps a single request", async () => {
  const { calls, note } = renderCoach("fresh");
  const button = await screen.findByText("Analyze habits");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/coach\/focus$/);
  expect(
    document.querySelector(".cf-examples a")?.getAttribute("href"),
  ).toContain("decision=start");
  expect(screen.queryByText(note.decision)).toBeNull();
  fireEvent.click(button);
  fireEvent.click(screen.getByText("Cancel"));
  expect(calls).toHaveLength(1);
  fireEvent.click(screen.getByText("Analyze habits"));
  const confirm = screen.getByText("Confirm one paid call");
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText(note.decision);
  for (const message of Object.values(note))
    expect(screen.getByText(message)).toBeTruthy();
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatch(/coach\/focus\/analyze$/);
});

it("loads a saved coach answer without requesting a new one", async () => {
  const { calls, note } = renderCoach("cached");
  await screen.findByText(note.action);
  expect(screen.queryByText("Analyze habits")).toBeNull();
  expect(calls).toHaveLength(1);
});
it("requires a fresh confirmation bound to a specific interrupted attempt", async () => {
  const { calls, note } = renderCoach("interrupted");
  await screen.findByText(/Interrupted request/);
  fireEvent.click(screen.getByText("Analyze habits"));
  expect(calls).toHaveLength(1);
  fireEvent.click(screen.getByText("Confirm another paid request"));
  await screen.findByText(note.evidence);
  expect(calls).toHaveLength(2);
});
it("never displays a paid action for an empty account", async () => {
  const { calls } = renderCoach("empty");
  await screen.findByText("No trading history yet");
  expect(screen.queryByText("Analyze habits")).toBeNull();
  expect(calls).toHaveLength(1);
});
