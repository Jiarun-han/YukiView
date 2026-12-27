import { useEffect, useRef, useState } from "react";
import type { components } from "../../contracts/api";
export type Schema = components["schemas"];
export type Portfolio = Schema["PortfolioOut"];
export type Summary = Schema["Overview"];
export type Position = Schema["Position"];
export type Envelope<T> = { data: T; meta: Schema["Meta"] };
export const ROOT = "/api/v1/portfolios";
export const route = (id: string, page = "overview") =>
  "#/p/" + id + "/" + page;
// The history API uses a half-open interval of New York calendar dates.
export function dayWindow(day: string) {
  const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
  return { from: day, to: next };
}
export function dayHistory(id: string, day: string, symbol?: string) {
  return route(id, "history" + query({ ...dayWindow(day), symbol }));
}
export const base = (id: string) => ROOT + "/" + id;
export const navigate = (hash: string) => {
  location.hash = hash;
};
export const asDate = (date: string | null | undefined, withTime = false) => {
  if (!date) return "—";
  const onlyDay = date.length === 10;
  return new Date(onlyDay ? date + "T12:00:00Z" : date).toLocaleString(
    "en-US",
    {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
      year: "numeric",
      ...(withTime && !onlyDay
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : {}),
    },
  );
};
export const shares = (n?: string | null) => {
  if (n == null) return "—";
  const [whole, fraction] = n.split(".");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    (fraction ? "." + fraction : "")
  );
};
export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });
export const pretty = (s?: string | null) =>
  s?.replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase()) || "—";
export const messages: Record<string, string> = {
  revolut_header:
    "Expected the eight English Revolut stock statement columns shown above. Check the report type.",
  mixed_fill_sources:
    "This ledger already uses another trade format. Use a separate portfolio to avoid double counting.",
  quote_disabled: "No provider key configured. Enter a manual quote.",
  quote_unavailable:
    "Cannot verify the quote. Your saved prices are unchanged.",
  quota_or_key:
    "Check the provider key or daily quota. Saved prices are unchanged.",
  mark_changed: "Prices changed in another window. Refresh and retry.",
  older_quote: "A newer quote is already on file.",
  invalid_quote_day: "Use a price date no later than today in New York.",
  invalid_price: "Enter a positive USD amount with up to eight decimal places.",
  already_running: "本题集正在评测，请刷新查看进度。",
  duplicate_category: "同一次复盘已有这个类别的候选，请查看原记录。",
  already_reviewed: "已有审核结论，请刷新。",
  trace_not_eligible: "轨迹不完整或校验未复现此问题，无法冻结。",
  judgement_changed: "已有新的人工判定，刷新后再试。",
  snapshot_changed: "冻结内容或配置发生变化，请检查题集版本。",
  ledger_mismatch:
    "This CSV belongs to another ledger. Check the ledger ID and portfolio mode.",
  invalid_header:
    "These columns do not match the selected template. Download the template and check the header.",
  stale_preview: "The ledger changed. Refresh and preview the file again.",
  preview_expired: "This preview expired. Upload the file again.",
  version_conflict: "This record changed. Refresh before trying again.",
  ledger_bound:
    "This broker and ledger code are already linked to a portfolio.",
  not_found: "Not found. Return to Portfolios to choose another account.",
  missing_opening: "Add a starting balance before the first trade.",
  in_progress: "A request is in progress. Refresh before retrying.",
  file_too_large: "File exceeds the 5 MiB limit.",
};
// A lost response can follow a successful write. Reuse its idempotency key.
class Interrupted extends Error {}
type Body = FormData | Record<string, unknown>;
export async function request<T>(
  url: string,
  expected?: string,
  opts?: { body: Body; method: string; key: string },
  signal?: AbortSignal,
): Promise<Envelope<T>> {
  const timeout = AbortSignal.timeout(opts ? 90000 : 30000);
  const config: RequestInit = {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: "no-store",
  };
  if (opts) {
    const b = opts.body;
    config.method = opts.method;
    config.headers = {
      "Idempotency-Key": opts.key,
      ...(b instanceof FormData ? {} : { "Content-Type": "application/json" }),
    };
    config.body = b instanceof FormData ? b : JSON.stringify(b);
  }
  let r: Response;
  let result;
  try {
    r = await fetch(url, config);
    result = await r.json();
  } catch {
    const reason = timeout.aborted
      ? "请求超时。"
      : "Connection interrupted · 暂时无法连接本地服务。";
    throw new Interrupted(
      reason +
        (opts
          ? "未收到保存确认。可重试同一操作，或先查看最新记录。"
          : "请检查服务后重试。"),
    );
  }
  if (r.status >= 500 && !result?.error?.code)
    throw new Interrupted("服务暂时不可用，请稍后重试。");
  if (!r.ok) {
    const e = result?.error;
    throw new Error(
      (messages[e?.code] || pretty(e?.message || "Request failed")) +
        (e?.fields?.length
          ? " · " +
            e.fields
              .map((x: Schema["ErrorField"]) => x.path + " " + pretty(x.reason))
              .join(", ")
          : ""),
    );
  }
  if (
    !result?.meta?.request_id ||
    result.data == null ||
    (expected && result.meta.portfolio_id !== expected)
  )
    throw new Interrupted(
      "Unexpected response. 未能确认账户或请求结果，请重新加载。",
    );
  return result;
}
export function useRead<T>(url: string, owner?: string, revision = 0) {
  const [state, set] = useState<{
    url: string;
    owner?: string;
    data?: T;
    meta?: Schema["Meta"];
    error?: string;
  }>({ url: "" });
  const [seq, reload] = useState(0);
  useEffect(() => {
    if (!url) return;
    const c = new AbortController();

    request<T>(url, owner, undefined, c.signal)
      .then((result) => {
        if (!c.signal.aborted) set({ url, owner, ...result });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ url, owner, error: e.message });
      });
    return () => c.abort();
  }, [url, owner, seq, revision]);
  return {
    ...(url === state.url && owner === state.owner ? state : {}),
    retry: () => reload((v) => v + 1),
  };
}
export function useWrite(owner?: string) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    alive = useRef(true);
  const retry = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function send<T>(
    url: string,
    body: Body,
    done: (result: T) => void,
    method = "POST",
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const signature = JSON.stringify([
      method,
      url,
      body instanceof FormData
        ? Array.from(body.entries()).map(([k, v]) => [
            k,
            v instanceof File ? [v.name, v.size, v.lastModified] : v,
          ])
        : body,
    ]);
    const key =
      retry.current?.signature === signature
        ? retry.current.key
        : crypto.randomUUID();
    try {
      const r = await request<T>(url, owner, { method, body, key });
      retry.current = null;
      if (alive.current) done(r.data);
    } catch (e) {
      if (e instanceof Interrupted) retry.current = { signature, key };
      if (alive.current)
        setError(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { send, busy, error, clearError: () => setError("") };
}
export const query = (params: Record<string, string | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return q.size ? "?" + q.toString() : "";
};
export function exportText(name: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
