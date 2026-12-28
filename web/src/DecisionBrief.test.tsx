import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { DecisionBrief } from "./DecisionBrief";
import type { Portfolio, Schema } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockFlow(mode: "ready" | "missing" | "saved" | "news" | "flagged") {
  const calls: string[] = [];
  const time = "2025-03-19T13:00:00Z";
  const assessment = {
    verdict: "Wait for the report",
    strength: "The sale reduced risk.",
    mistake: "The new exposure needs a reason.",
    why: "The announcement did not verify margins.",
    alternative: "Keep the existing position.",
    lesson: "Separate product launches from revenue.",
  };
  const memo = {
    zh: assessment,
    en: assessment,
    cited: [1],
    model: "test",
    created: time,
  };
  const pack = {
    checked: time,
    sources: [
      {
        title: "Source",
        extract: "Description",
        kind: mode === "news" ? "news" : "market",
        provider: "Example",
        published: time,
        url: "https://example.org",
      },
    ],
    flags: ["calendar", "earnings"],
  };
  const view = {
    configured: mode !== "missing",
    persistent: false,
    signature: "s",
    preview_json: "{}",
    scene: {
      kind: "add",
      cut: time,
      window:
        mode === "flagged"
          ? {
              pattern: "add_lower",
              complete: true,
              prior_price: "18",
              additions_seen: 3,
              lower_adds: 2,
              prior_count: 7,
            }
          : undefined,
    },
    pack: mode === "ready" ? null : pack,
    memo:
      mode === "saved"
        ? memo
        : mode === "flagged"
          ? { ...memo, cautions: ["add_direction"] }
          : null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit) => {
      const action = url.split("/").pop()!;
      calls.push(action);
      if (options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({
          signature: "s",
          consent: true,
        });
        expect(options.headers).toHaveProperty("Idempotency-Key");
      }
      const data =
        action === "sources"
          ? { ...view, pack }
          : action === "analyze"
            ? { ...view, pack, memo }
            : view;
      return new Response(
        JSON.stringify({
          data,
          meta: { request_id: "request", portfolio_id: "p" },
        }),
        { status: 200 },
      );
    }),
  );
  const draft = vi.fn();
  render(
    <DecisionBrief
      id="d"
      order={
        mode === "flagged"
          ? ({
              symbol: "TEST",
              before_quantity: "3",
              after_quantity: "5",
              filled_quantity: "2",
              avg_price: "14",
            } as Schema["EventDetail"])
          : undefined
      }
      p={{ id: "p", data_version: 1 } as Portfolio}
      draft={draft}
    />,
  );
  return { calls, draft, assessment };
}

it("gets public sources separately, then makes one explicit paid request for both languages", async () => {
  const { calls, assessment } = mockFlow("ready");
  const find = await screen.findByText(/Get historical sources/);
  expect(calls).toEqual(["brief"]);
  fireEvent.click(find);
  const generate = await screen.findByText(/One paid call/);
  expect(calls).toEqual(["brief", "sources"]);
  fireEvent.click(generate);
  fireEvent.click(generate);
  await screen.findByText(assessment.verdict);
  for (const section of Object.values(assessment))
    expect(screen.getByText(section)).toBeTruthy();
  expect(calls).toEqual(["brief", "sources", "analyze"]);
  expect(screen.queryByText(/One paid call/)).toBeNull();
});

it("a saved review, expanding evidence and making an editable draft are all read-only", async () => {
  const { calls, draft, assessment } = mockFlow("saved");
  await screen.findByText(assessment.verdict);
  expect(document.querySelector("details[open]")).toBeNull();
  fireEvent.click(screen.getByText(/Review sources/));
  fireEvent.click(screen.getByText(/Use in journal draft/));
  expect(draft).toHaveBeenCalledWith(Object.values(assessment).join("\n\n"));
  expect(calls).toEqual(["brief"]);
});

it("missing credentials never trigger generation", async () => {
  const { calls } = mockFlow("missing");
  fireEvent.click(await screen.findByText(/Set DeepSeek key/));
  await waitFor(() =>
    expect(screen.getByLabelText("DeepSeek API key")).toBeTruthy(),
  );
  expect(calls).toEqual(["brief"]);
});
it("a headline alone cannot enable a paid review", async () => {
  const { calls } = mockFlow("news");
  await screen.findByText(/Retry missing sources/);
  expect(screen.queryByText(/One paid call/)).toBeNull();
  expect(calls).toEqual(["brief"]);
});

it("withholds a contradicted memo from both the verdict and the journal draft", async () => {
  const { calls, draft, assessment } = mockFlow("flagged");
  await screen.findByText(/pause this lower-priced add/);
  expect(document.querySelector(".mb-habits")?.textContent).toContain(
    "2 were at a lower price",
  );
  expect(document.querySelector(".mb-flagged")?.hasAttribute("open")).toBe(
    false,
  );
  expect(document.querySelector(".mb-answer")?.textContent).not.toContain(
    assessment.verdict,
  );
  fireEvent.click(screen.getByText(/Use in journal draft/));
  expect(draft.mock.calls[0][0]).not.toContain(assessment.verdict);
  expect(calls).toEqual(["brief"]);
});

it("retains a bounded review without labelling an unverified sale a full exit", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ error: { code: "insufficient_evidence" } }),
        { status: 409 },
      ),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <DecisionBrief
      id="partial"
      p={{ id: "p", data_version: 1 } as Portfolio}
      draft={vi.fn()}
      order={
        {
          id: "partial",
          symbol: "TEST",
          side: "SELL",
          filled_quantity: "2",
          avg_price: "11",
          first_at: "2025-03-19T13:00:00Z",
          last_at: "2025-03-19T13:00:00Z",
          before_quantity: null,
          after_quantity: null,
        } as Schema["EventDetail"]
      }
    />,
  );
  await screen.findByText(/Sale proceeds alone/);
  expect(document.querySelector(".mb-habits")?.textContent).toContain(
    "No verified sequence",
  );
  expect(document.querySelector(".mb-why")?.textContent).toContain("$22.00");
  expect(document.querySelector(".mb-gain")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
