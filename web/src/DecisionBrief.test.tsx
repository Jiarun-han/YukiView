import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { DecisionBrief } from "./DecisionBrief";
import type { Portfolio } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockFlow(mode: "ready" | "missing" | "saved" | "news") {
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
    scene: { kind: "add", cut: time },
    pack: mode === "ready" ? null : pack,
    memo: mode === "saved" ? memo : null,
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
