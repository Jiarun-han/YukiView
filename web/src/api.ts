import { say as localize } from "./language";
import { say, language, displayCode } from "./language";
import { useCallback, useEffect, useRef, useState } from "react";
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
    language === "zh" ? "zh-CN" : "en-US",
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
  s && language === "zh" && displayCode(s) !== s
    ? displayCode(s)
    : s?.replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase()) || "—";
export const messages: Record<string, string> = {
  pipeline_in_progress: say(
    "已有不同范围或版本的任务在运行。请等它结束后再提交这次请求。",
    "Another build is active with a different scope or ledger version. Wait for it to finish before submitting this run.",
  ),
  future_date: say(
    "补跑起始日不能晚于纽约今天。",
    "Backfill cannot start after today in New York.",
  ),
  conflicting_modes: say("只能选择一种构建模式。", "Select one build mode."),
  analytics_missing: say(
    "本机数仓环境未就绪。",
    "The local warehouse is unavailable.",
  ),
  credential_storage: say(
    "无法更新 Windows 加密存储，请检查目录权限。",
    "Cannot update Windows credential storage. Check directory access.",
  ),
  deepseek_key: say(
    "密钥格式不正确或未通过认证，请在密钥设置中替换。",
    "Invalid or unauthorized API key. Replace it in settings.",
  ),
  deepseek_missing: say(
    "本机服务已重启或密钥已清除，请重新设置密钥。",
    "The service restarted or the key was cleared. Set it again.",
  ),
  deepseek_denied: say(
    "DeepSeek 拒绝访问，请检查账户权限。",
    "DeepSeek denied access. Check account permissions.",
  ),
  deepseek_balance: say(
    "DeepSeek 账户余额不足，本机模拟仍可使用。",
    "Insufficient DeepSeek balance. Local replay is still available.",
  ),
  deepseek_busy: say(
    "DeepSeek 请求频率受限，请稍后重试。",
    "DeepSeek rate limit reached. Try later.",
  ),
  deepseek_unavailable: say(
    "DeepSeek 暂时无法连接，未获得新解读。请稍后再试。",
    "DeepSeek unavailable. No new analysis received. Try later.",
  ),
  deepseek_invalid: say(
    "模型回复为空、语言不符或未通过引用检查。未显示新解读，可重新生成。",
    "The reply was empty or failed language or reference checks. No new analysis was shown. Try again.",
  ),
  brief_changed: say(
    "这笔交易或资料已经更新。请刷新后核对，不会自动扣费。",
    "This trade or its sources changed. Refresh and review before generating again.",
  ),
  sources_unavailable: say(
    "未找到成交前可核实的资料，模型没有运行。稍后可免费重试。",
    "No sources were available before the trade. No model call was made. Retry for free.",
  ),
  invalid_time: say(
    "成交时间不完整或先后顺序异常，请核对原始流水。",
    "Check missing or invalid execution times in the statement.",
  ),
  unknown_opening: say(
    "缺少期初持仓，请补齐开仓时的流水。",
    "Import the records showing the opening balance.",
  ),
  quantity_gap: say(
    "相邻委托股数无法衔接，请核对遗漏成交。",
    "Reconcile the share counts between orders.",
  ),
  insufficient_evidence: say(
    "交易依据不足，暂时无法解读。",
    "Not enough verified evidence to analyze.",
  ),
  revolut_header: localize(
    "需要上面列出的八列英文 Revolut 股票报表，请核对导出类型。",
    "Expected the eight English Revolut stock statement columns shown above. Check the report type.",
  ),
  mixed_fill_sources: localize(
    "这本账已使用其他交易格式。请新建组合，避免重复计算。",
    "This ledger already uses another trade format. Use a separate portfolio to avoid double counting.",
  ),
  quote_disabled: localize(
    "未配置报价密钥，可手动输入价格。",
    "No provider key configured. Enter a manual quote.",
  ),
  quote_unavailable: localize(
    "无法核实报价，已保存价格不变。",
    "Cannot verify the quote. Your saved prices are unchanged.",
  ),
  quota_or_key: localize(
    "请检查报价密钥或每日限额，已保存价格不变。",
    "Check the provider key or daily quota. Saved prices are unchanged.",
  ),
  mark_changed: localize(
    "价格在其他窗口被修改，请刷新重试。",
    "Prices changed in another window. Refresh and retry.",
  ),
  older_quote: localize(
    "已有更新的报价。",
    "A newer quote is already on file.",
  ),
  invalid_quote_day: localize(
    "报价日期不能晚于纽约今天。",
    "Use a price date no later than today in New York.",
  ),
  invalid_price: localize(
    "请输入正的美元金额，最多八位小数。",
    "Enter a positive USD amount with up to eight decimal places.",
  ),
  already_running: localize(
    "本题集正在评测，请刷新查看进度。",
    "An evaluation is running. Refresh to see progress.",
  ),
  duplicate_category: localize(
    "同一次复盘已有这个类别的候选，请查看原记录。",
    "This review already has a candidate in that category.",
  ),
  already_reviewed: localize(
    "已有审核结论，请刷新。",
    "Already reviewed. Refresh to see the result.",
  ),
  trace_not_eligible: localize(
    "轨迹不完整或校验未复现此问题，无法冻结。",
    "The trace is incomplete or the check did not reproduce the issue.",
  ),
  judgement_changed: localize(
    "已有新的人工判定，刷新后再试。",
    "A reviewer updated the result. Refresh to continue.",
  ),
  snapshot_changed: localize(
    "冻结内容或配置发生变化，请检查题集版本。",
    "The frozen content or settings changed. Check the suite version.",
  ),
  ledger_mismatch: localize(
    "此文件属于其他账本，请检查账本编号和组合模式。",
    "This CSV belongs to another ledger. Check the ledger ID and portfolio mode.",
  ),
  invalid_header: localize(
    "表头与所选模板不一致，请下载模板核对。",
    "These columns do not match the selected template. Download the template and check the header.",
  ),
  stale_preview: localize(
    "账本已更新，请刷新后重新预览。",
    "The ledger changed. Refresh and preview the file again.",
  ),
  preview_expired: localize(
    "预览已过期，请重新上传。",
    "This preview expired. Upload the file again.",
  ),
  version_conflict: localize(
    "记录已更新，请刷新后重试。",
    "This record changed. Refresh before trying again.",
  ),
  ledger_bound: localize(
    "该券商和账本代码已关联其他组合。",
    "This broker and ledger code are already linked to a portfolio.",
  ),
  not_found: localize(
    "未找到记录，请返回组合管理选择其他账户。",
    "Not found. Return to Portfolios to choose another account.",
  ),
  missing_opening: localize(
    "请先添加首笔交易前的期初余额。",
    "Add a starting balance before the first trade.",
  ),
  ai_rate_limit: localize(
    "一分钟内最多生成 6 次，双版本评测占 2 次。本次未发送，请稍后手动确认。",
    "Limit of 6 model calls per minute. Paired evaluations count twice. Nothing was sent. Try again later.",
  ),
  ai_attempt_recorded: localize(
    "这次请求已登记，结果可能尚未返回。请先查看已保存的复盘，避免重复计费。",
    "This attempt is recorded. Check saved results before authorizing another charge.",
  ),
  in_progress: localize(
    "请求处理中，请刷新后重试。",
    "A request is in progress. Refresh before retrying.",
  ),
  file_too_large: localize("文件超过 5 MiB。", "File exceeds the 5 MiB limit."),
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
      ? localize("请求超时。", "Request timed out. ")
      : localize("暂时无法连接本地服务。", "Connection interrupted. ");
    throw new Interrupted(
      reason +
        (opts
          ? localize(
              "未收到保存确认。可重试同一操作，或先查看最新记录。",
              "Save not confirmed. Retry the same action or check the latest record.",
            )
          : localize("请检查服务后重试。", "Check the service and retry.")),
    );
  }
  if (r.status >= 500 && !result?.error?.code)
    throw new Interrupted(
      localize(
        "服务暂时不可用，请稍后重试。",
        "Service temporarily unavailable. Please try again.",
      ),
    );
  if (!r.ok) {
    const e = result?.error;
    if (
      !opts &&
      r.status === 404 &&
      e?.code === "invalid_request" &&
      /\/(?:trade-briefs|brief)$/.test(url)
    ) {
      throw new Error(
        localize("复盘服务需要更新。", "The review service needs an update."),
      );
    }
    throw new Error(
      (messages[e?.code] ||
        pretty(e?.message || localize("请求失败", "Request failed"))) +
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
      localize(
        "未能确认账户或请求结果，请重新加载。",
        "Unexpected response. Reload to verify the account and result.",
      ),
    );
  return result;
}
export function useRead<T>(
  url: string,
  owner?: string,
  revision = 0,
  strictRevision = false,
) {
  const [state, set] = useState<{
    url: string;
    owner?: string;
    revision?: number;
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
        if (!c.signal.aborted) set({ url, owner, revision, ...result });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ url, owner, revision, error: e.message });
      });
    return () => c.abort();
  }, [url, owner, seq, revision]);
  return {
    ...(url === state.url &&
    owner === state.owner &&
    (!strictRevision || revision === state.revision)
      ? state
      : {}),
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
        setError(
          e instanceof Error
            ? e.message
            : localize("操作失败，请重试。", "Operation failed. Please retry."),
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  // A read may confirm work even when its POST response was lost. Keep the
  // retry key until the caller has seen the matching operation in its history.
  const confirmInterrupted = useCallback(() => {
    if (!retry.current) return;
    retry.current = null;
    setError("");
  }, []);
  return {
    send,
    busy,
    error,
    clearError: () => setError(""),
    confirmInterrupted,
  };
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
