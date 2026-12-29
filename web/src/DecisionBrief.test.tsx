import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { DecisionBrief } from "./DecisionBrief";
import { BehaviorPath } from "./BehaviorPath";
import type { Portfolio, Schema } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockFlow(
  mode:
    | "ready"
    | "missing"
    | "saved"
    | "news"
    | "flagged"
    | "checked"
    | "partial"
    | "uncited"
    | "readback",
) {
  const calls: string[] = [];
  const time = "2025-03-19T13:00:00Z";
  const assessment = {
    verdict: "Wait for the report",
    strength: "The sale reduced risk.",
    mistake: "The new exposure needs a reason.",
    why: "The announcement did not verify margins.",
    habit: "There are no comparable earlier orders.",
    counter: "The rebound did not establish customer demand.",
    alternative: "Keep the existing position.",
    reconsider: "Reconsider the exit after a signed order appears in a filing.",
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
    dispatch: {
      confirmation_id: "ticket",
      actions:
        mode === "news" || mode === "missing"
          ? []
          : [mode === "flagged" ? "regenerate" : "generate"],
      blocked: mode === "news" ? "stock_or_earnings" : null,
    },
    ...(mode === "checked" || mode === "partial"
      ? {
          issue: mode === "checked" ? "quality" : "language",
          partial: mode === "partial" ? { en: assessment } : {},
          previous_preview_json: '{"old":true}',
          findings: [
            {
              field: "habit",
              code: "median",
              verified: "+1.25%",
              observed: "125%",
            },
          ],
        }
      : {}),
    ...(mode === "readback"
      ? {
          issue: "sections",
          old_version: true,
          changed: true,
          partial: {
            en: { ...assessment, strength: "Medium" },
            zh: { ...assessment, strength: "一般" },
          },
          findings: [
            { code: "rating_only", field: "strength", language: "both" },
            { code: "intent_test", field: "habit", language: "both" },
          ],
          previous_preview_json: '{"earlier":true}',
        }
      : {}),
    ...(mode === "uncited"
      ? {
          issue: "uncited",
          reply_at: time,
          reply_input: 101,
          reply_output: 51,
          partial: { en: assessment, zh: assessment },
          previous_preview_json: '{"actual":true}',
          findings: [
            { code: "sold_exposure", field: "reconsider", language: "both" },
            {
              code: "residual_missing",
              field: "alternative",
              language: "both",
            },
          ],
        }
      : {}),
    configured: mode !== "missing",
    persistent: false,
    signature: "s",
    preview_json: "{}",
    scene: {
      kind: mode === "uncited" ? "trim" : mode === "checked" ? "close" : "add",
      cut: time,
      window:
        mode === "uncited"
          ? {
              complete: true,
              quantity_after: "6",
              sequence: [
                {
                  ordinal: 1,
                  kind: "start",
                  quantity: "6",
                  at: time,
                  fill: "6",
                },
                { ordinal: 2, kind: "add", quantity: "2", at: time, fill: "5" },
                {
                  ordinal: 3,
                  kind: "trim",
                  quantity: "2",
                  at: time,
                  fill: "8",
                  frame: {
                    retained_of_pre_sale: "75.00%",
                    compare: [],
                    latest_buy: 2,
                  },
                },
              ],
            }
          : mode === "checked"
            ? {
                complete: true,
                pattern: "exit_after_add",
                quantity_after: "0",
                sequence: [
                  {
                    ordinal: 1,
                    kind: "start",
                    at: time,
                    fill: "15",
                    quantity: "2",
                    side: "loss",
                    gross_pnl: "-8",
                    share_of_side: "80.00%",
                  },
                  {
                    ordinal: 2,
                    kind: "add",
                    at: time,
                    fill: "13",
                    quantity: "1",
                    gap_seconds: 52,
                    side: "loss",
                    gross_pnl: "-2",
                    share_of_side: "20.00%",
                  },
                  {
                    ordinal: 3,
                    kind: "close",
                    frame: {
                      leading_side: "loss",
                      compare: [
                        {
                          first: 1,
                          last: 2,
                          loss_share: "100.00%",
                          first_to_last_seconds: 52,
                          weight_at_sale: "100.00%",
                        },
                      ],
                      latest_buy: 2,
                    },
                    sale_gross: "-9.99",
                    at: time,
                    fill: "11",
                    quantity: "3",
                    gap_seconds: 78,
                  },
                ],
              }
            : mode === "flagged"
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
      mode === "saved" || mode === "checked"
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
          ...(action === "analyze"
            ? { intent: "generate", confirmation_id: "ticket" }
            : {}),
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
  expect(document.querySelector(".mb-answer")).toBeNull();
  fireEvent.click(await screen.findByText(/Generate trade review/));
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
  await screen.findByText(/AI review needs attention/);
  expect(document.querySelector(".mb-habits")?.textContent).toContain(
    "2 were at a lower price",
  );
  expect(document.querySelector(".mb-answer")).toBeNull();
  expect(screen.queryByText(/Use in journal draft/)).toBeNull();
  expect(document.querySelector(".mb-flagged")?.textContent).toContain(
    assessment.verdict,
  );
  expect(draft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Review regeneration options"));
  fireEvent.click(screen.getByText("Cancel"));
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
  await screen.findByText(/Missing opening balance/);
  expect(document.querySelector(".mb-habits")?.textContent).toContain(
    "No verified sequence",
  );
  expect(document.querySelector(".mb-answer")).toBeNull();
  expect(document.querySelector(".mb-gain")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the original and inline evidence together without promoting the failed result", async () => {
  const { calls, draft, assessment } = mockFlow("checked");
  await screen.findByText(assessment.verdict);
  expect(screen.getByText(/verified median/).textContent).toContain("+1.25%");
  expect(document.querySelector(".rv-sections")?.textContent).toContain(
    assessment.alternative,
  );
  expect(document.querySelector(".rv-gap")?.textContent).toContain("52 sec");
  expect(document.querySelector(".yr-key")?.textContent).toContain(
    "100.00% of gross losses",
  );
  expect(document.querySelectorAll(".yr-meter i")).toHaveLength(2);
  expect(document.querySelector(".rv-evidence")?.textContent).toContain(
    "The total uses unrounded amounts.",
  );
  expect(
    document.querySelectorAll<HTMLElement>(".yr-meter i")[1].style.width,
  ).toBe("25%");
  fireEvent.click(screen.getByText(/View the original model input/));
  expect(document.querySelector(".mb-original pre")?.textContent).toContain(
    "old",
  );
  expect(screen.queryByText(/Use in journal draft/)).toBeNull();
  expect(draft).not.toHaveBeenCalled();
  expect(calls).toEqual(["brief"]);
});

it("keeps an independently readable version of an incomplete report as a diagnostic only", async () => {
  const { calls, assessment } = mockFlow("partial");
  await screen.findByText(assessment.verdict);
  expect(screen.getByText(/One language version was missing/)).toBeTruthy();
  expect(document.querySelector(".mb-answer")).toBeNull();
  expect(screen.queryByText(/Use in journal draft/)).toBeNull();
  expect(calls).toEqual(["brief"]);
});

it("shows readable uncited text once, including context, without approval or a paid fallback", async () => {
  const { calls, draft, assessment } = mockFlow("uncited");
  await screen.findByText(assessment.verdict);
  expect(screen.getByText("Missing source references")).toBeTruthy();
  expect(document.querySelector(".yr-key")?.textContent).toContain(
    "6 shares remain",
  );
  expect(document.querySelector(".yr-key")?.textContent).toContain("75.00%");
  expect(document.querySelectorAll(".yr-steps li")).toHaveLength(3);
  expect(
    document.querySelector(".yr-steps [aria-current]")?.textContent,
  ).toContain("Trim");
  expect(document.querySelectorAll(".rv-checked blockquote")).toHaveLength(9);
  expect(
    document.querySelector(".rv-section")?.getAttribute("data-field"),
  ).toBe("verdict");
  expect(document.querySelectorAll(".yv-part")).toHaveLength(5);
  expect(document.querySelector(".mb-state")).toBeNull();
  expect(document.querySelector(".mb-answer")).toBeNull();
  expect(screen.queryByText(/Use in journal draft/)).toBeNull();
  expect(
    document.querySelector(".mb-payload:not(.mb-original)")?.textContent,
  ).toContain("101 / 51");
  expect(draft).not.toHaveBeenCalled();
  expect(calls).toEqual(["brief"]);
});

it("edits a prior step locally, prevents a stale run, and keeps steps separate", async () => {
  const calls: string[] = [];
  const time = "2025-03-19T13:00:00Z";
  const steps = [
    { step: 1, role: "entry", opening_relative: "100%" },
    { step: 2, role: "possible_split", opening_relative: "125%" },
  ];
  const sequence = [
    { quantity: "4", fill: "23", ordinal: 1, kind: "start", at: time },
    { quantity: "1", fill: "23", ordinal: 2, kind: "add", at: time },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit) => {
      const endpoint = url.split("/").pop()!;
      calls.push(endpoint);
      const body =
        options.method === "POST" ? JSON.parse(String(options.body)) : null;
      if (body)
        expect(body).toEqual({
          signature: "first",
          settings: {
            style: "swing",
            sector: null,
            entries: [
              { step: 2, intent: "split", weight_pct: 9, limit_pct: 8 },
            ],
          },
        });
      const trace = {
        settings: body?.settings ?? { style: "unknown", entries: [] },
        steps,
      };
      const data = {
        scene: {
          kind: "add",
          cut: time,
          trace,
          window: { complete: true, sequence },
        },
        signature: body ? "second" : "first",
        configured: true,
      };
      return new Response(
        JSON.stringify({
          data,
          meta: { request_id: "request", portfolio_id: "p" },
        }),
        { status: 200 },
      );
    }),
  );
  render(
    <DecisionBrief
      id="d"
      p={{ id: "p", data_version: 1 } as Portfolio}
      draft={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByText(/Add intent, exposure/));
  const toggle = screen.getByRole("button", {
    name: /Step 1/,
  }) as HTMLButtonElement;
  fireEvent.change(screen.getByLabelText("Style"), {
    target: { value: "swing" },
  });
  expect(toggle.disabled).toBe(true);
  expect(
    (screen.getByText(/Get historical sources/) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByText("Discard edits"));
  expect(toggle.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText("Style"), {
    target: { value: "swing" },
  });
  fireEvent.change(screen.getByLabelText(/Step 2 intent/), {
    target: { value: "split" },
  });
  fireEvent.change(screen.getByLabelText(/After fill/), {
    target: { value: "9" },
  });
  fireEvent.change(screen.getByLabelText(/Planned limit/), {
    target: { value: "8" },
  });
  fireEvent.click(screen.getByText(/Save locally/));
  await screen.findByText(/Saved locally/);
  fireEvent.click(toggle);
  expect(screen.queryByText("Part of a planned entry")).toBeNull();
  expect(calls).toEqual(["brief", "settings"]);
});

it("preserves short saved fields with targeted checks without creating a verified draft", async () => {
  const { calls, draft } = mockFlow("readback");
  await screen.findByText("Medium");
  expect(
    document.querySelector(
      '[data-field="strength"] [data-check="rating_only"]',
    ),
  ).toBeTruthy();
  expect(
    document.querySelector('[data-field="habit"] [data-check="intent_test"]'),
  ).toBeTruthy();
  expect(document.querySelectorAll(".yv-story blockquote")).toHaveLength(9);
  expect(screen.queryByText(/Use in journal draft/)).toBeNull();
  expect(draft).not.toHaveBeenCalled();
  expect(calls).toEqual(["brief"]);
});

it("keeps historical triggers, prior add and the reverse price condition separate", () => {
  const g: Schema["PathEvidence"] = {
    key: "old",
    step: 3,
    action: "restore",
    context: ["sale", "above_cost", "above_buy"],
    same: 1,
    situations: 7,
    opposite_same: 6,
    opposite_n: 9,
    stocks: 1,
    repeat: false,
    losses: 1,
    measured: 1,
    below: 1,
    above: 0,
    sensitive: false,
    against: {
      symbol: "OTHER",
      decision: "ref",
      change_pct: -1.6,
      at: "2024-07-12T12:00:00Z",
    },
  };
  const el = render(
    <BehaviorPath
      path={{
        ...g,
        prior: {
          ...g,
          step: 2,
          action: "add_lower",
          same: 5,
          situations: 8,
          stocks: 3,
          repeat: true,
          against: null,
        },
      }}
      pid="portfolio"
      closed={60}
      old
    />,
  );
  expect(screen.getByText("1 / 7")).toBeTruthy();
  expect(screen.getByText("6 / 9")).toBeTruthy();
  expect(screen.getByText(/weakens a simple profit-taking/)).toBeTruthy();
  expect(screen.getByText(/Earlier add, assessed separately/)).toBeTruthy();
  fireEvent.click(screen.getByText(/Matching rules/));
  expect(screen.getByRole("link").getAttribute("href")).toBe(
    "#/p/portfolio/review?decision=ref",
  );
  el.rerender(
    <BehaviorPath
      path={{
        ...g,
        action: "exit",
        context: ["sale", "below_cost", "below_buy"],
        opposite_n: 0,
        opposite_same: 0,
        against: null,
      }}
      pid="portfolio"
      closed={60}
      old={false}
    />,
  );
  expect(screen.queryByText("6 / 9")).toBeNull();
  expect(screen.queryByText(/Earlier add, assessed separately/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
