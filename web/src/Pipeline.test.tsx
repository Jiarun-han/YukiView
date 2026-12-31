import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Pipeline } from "./Pipeline";
import type { Portfolio } from "./api";

const p = { id: "portfolio", data_version: 3 } as Portfolio;
const host = "/api/v1/portfolios/portfolio/pipeline";
const stamp = "2026-03-10T12:00:00Z";
const queued = {
  id: "new",
  status: "queued",
  version: 3,
  created_at: stamp,
  full: false,
  since: null,
};
function snapshot(status = "succeeded", version = 3) {
  const published = {
    ...queued,
    id: "previous",
    status: "succeeded",
    version,
    finished_at: stamp,
  };
  return {
    enabled: true,
    published,
    runs:
      status === "succeeded" ? [published] : [{ ...queued, status }, published],
    report: {
      net: "7.00",
      gross: "7.00",
      total: 1,
      cash: false,
      activity: [],
      positions: [],
      models: [],
      checksum: "abc",
      rebuilt: 1,
      days: [["2026-03-10", 1, 1, "7", "7", "0", "7"]],
      times: { extract: 1, stage: 1, dbt: 1, ledger: 1, snow: 1 },
      watermark: [stamp, "test"],
    },
  };
}

function reply(data: unknown, version = 3) {
  return new Response(
    JSON.stringify({
      data,
      meta: { portfolio_id: p.id, request_id: "r", data_version: version },
    }),
  );
}
const mount = () =>
  render(<Pipeline p={p} params={new URLSearchParams()} refresh={() => {}} />);
const clickRun = () =>
  fireEvent.click(screen.getByRole("button", { name: "Run pipeline" }));
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("uses the ledger version returned with the report even when the page loaded earlier", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(snapshot(), 4)));
  mount();
  expect(await screen.findByText(/Stale report/)).toBeVisible();
  expect(screen.queryByText(/Matched current ledger/)).toBeNull();
});

it("closes the submit gap, polls only the job ID and refreshes after completion", async () => {
  vi.useFakeTimers();
  const server = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot()))
    .mockResolvedValueOnce(reply(queued))
    .mockResolvedValueOnce(reply({ ...queued, status: "running" }))
    .mockResolvedValueOnce(reply({ ...queued, status: "succeeded" }))
    .mockResolvedValueOnce(reply(snapshot("succeeded", 4), 4));
  vi.stubGlobal("fetch", server);
  mount();
  await flush();
  clickRun();
  await flush();
  expect(document.querySelector(".pl-controls .primary")).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(/queued/i);
  await flush(1600);
  expect(server.mock.calls[2][0]).toBe(host + "/runs/new");
  expect(screen.getByRole("status")).toHaveTextContent(/running/i);
  await flush(1600);
  expect(server.mock.calls.map(([url]) => url)).toEqual([
    host,
    host,
    host + "/runs/new",
    host + "/runs/new",
    host,
  ]);
  expect(screen.getByText(/Matched current ledger/)).toHaveTextContent("v4");
  expect(screen.getByRole("button", { name: "Run pipeline" })).toBeEnabled();
});

it("retains the last good report through a lost status response and resumes without POST", async () => {
  vi.useFakeTimers();
  const server = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot("running")))
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(
      reply({ ...queued, status: "failed", error: "source_changed" }, 4),
    )
    .mockResolvedValueOnce(
      reply(
        {
          ...snapshot("failed"),
          runs: [{ ...queued, status: "failed", error: "source_changed" }],
        },
        4,
      ),
    );
  vi.stubGlobal("fetch", server);
  mount();
  await flush();
  await flush(1600);
  expect(document.querySelector(".pl-banner")).toHaveTextContent("$7.00");
  expect(screen.getByRole("alert")).toBeVisible();
  expect(document.querySelector(".pl-controls .primary")).toBeDisabled();
  await flush(3500);
  expect(screen.getByText(/Stale report/)).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(/Ledger changed/);
  expect(
    server.mock.calls.every(([, cfg]) => !cfg.method || cfg.method === "GET"),
  ).toBe(true);
});

it("does not render a chart for an empty historical series", async () => {
  const snap = snapshot();
  snap.report.days = [];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(snap)));
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(/no daily rows/i);
  expect(screen.getByRole("button", { name: "Run pipeline" })).toBeEnabled();
});

it("checks an uncertain submission without launching a second job", async () => {
  vi.useFakeTimers();
  const server = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot()))
    .mockRejectedValueOnce(new Error("lost acknowledgement"))
    .mockResolvedValueOnce(reply(snapshot("queued")))
    .mockResolvedValueOnce(reply({ ...queued, status: "succeeded" }))
    .mockResolvedValueOnce(reply(snapshot()))
    .mockResolvedValueOnce(reply({ ...queued, id: "next" }));
  vi.stubGlobal("fetch", server);
  mount();
  await flush();
  clickRun();
  await flush();
  expect(screen.getByRole("status")).toHaveTextContent(/queued/i);
  expect(
    server.mock.calls.filter(([, cfg]) => cfg.method === "POST"),
  ).toHaveLength(1);
  expect(screen.queryByText(/Active portfolio jobs\s*0/)).toBeNull();
  expect(screen.queryByText(/Save not confirmed/)).toBeNull();
  await flush(1600);
  clickRun();
  await flush();
  const keys = server.mock.calls
    .filter(([, cfg]) => cfg.method === "POST")
    .map(([, cfg]) => cfg.headers["Idempotency-Key"]);
  expect(new Set(keys).size).toBe(2);
});

it("preserves the retry key if the refreshed history does not confirm the launch", async () => {
  vi.useFakeTimers();
  const server = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot()))
    .mockRejectedValueOnce(new Error("lost acknowledgement"))
    .mockResolvedValueOnce(reply(snapshot()))
    .mockResolvedValueOnce(reply(queued));
  vi.stubGlobal("fetch", server);
  mount();
  await flush();
  clickRun();
  await flush();
  expect(screen.getByText(/Save not confirmed/)).toBeVisible();
  clickRun();
  await flush();
  const keys = server.mock.calls
    .filter(([, cfg]) => cfg.method === "POST")
    .map(([, cfg]) => cfg.headers["Idempotency-Key"]);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});

it("reconciles another tab's change on focus and stops polling after unmount", async () => {
  vi.useFakeTimers();
  const server = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot()))
    .mockResolvedValueOnce(reply(snapshot("running"), 4));
  vi.stubGlobal("fetch", server);
  const view = mount();
  await flush();
  expect(screen.getByText(/Matched current ledger/)).toBeVisible();
  fireEvent.focus(window);
  await flush();
  expect(screen.getByText(/Stale report/)).toHaveTextContent("Ledger v4");
  view.unmount();
  await flush(6000);
  expect(server).toHaveBeenCalledTimes(2);
});
