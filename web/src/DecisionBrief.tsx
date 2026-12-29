import "./decision7.css";
import { TradeLens } from "./ProfileLens";
import { BehaviorPath } from "./BehaviorPath";
import { DecisionPath } from "./DecisionPath";
import { AccountHabits } from "./AccountHabits";
import {
  CheckedReply,
  DecisionEvidence,
  PositionContext,
} from "./ReviewContext";
import { habit, type WindowStats } from "./orderReview";
import { useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronRight,
  FileText,
  Newspaper,
  Sparkles,
} from "lucide-react";
import {
  base,
  route,
  asDate,
  money,
  useRead,
  useWrite,
  request,
  type Portfolio,
  type Schema,
} from "./api";
import { say as t, language } from "./language";
import { Pending, ErrorNote } from "./ui";

type View = Schema["BriefView"];

// When rolling out the desktop build, an existing process may serve new
// assets while it still exposes the previous API. No redirects or cross-origin fetches.
export function ReviewError({ error }: { error: string }) {
  const preview = import.meta.env.VITE_REVIEW_PREVIEW_PORT;
  if (
    location.hostname === "127.0.0.1" &&
    location.port === "8000" &&
    preview &&
    /^\d{4,5}$/.test(preview) &&
    error === t("复盘服务需要更新。", "The review service needs an update.")
  ) {
    return (
      <div className="mb-actions">
        {t(
          "旧工作台仍在运行。已保存的复盘可以在新版查看。",
          "This window uses the previous service. View saved reviews in the new workspace.",
        )}
        <a
          className="primary"
          href={"http://127.0.0.1:" + preview + "/" + location.hash}
          referrerPolicy="no-referrer"
        >
          {t("打开新版复盘", "Open updated review")}
        </a>
      </div>
    );
  }
  return <ErrorNote error={error} />;
}
const replyProblems: Record<string, string> = {
  uncited: t(
    "原答没有标注来源编号，正文可读，但不能作为已核实的建议。",
    "The reply has no source IDs. Its text is available for inspection only.",
  ),
  plan: t(
    "回答缺少可核对的决策步骤或改变判断的条件。",
    "A decision step or observable condition is missing.",
  ),
  quality: t(
    "原文已保留。下方逐项标出与证据冲突的地方，未将它作为已通过的建议。",
    "The original review is preserved. Conflicts are marked below. This is not an approved recommendation.",
  ),
  history: t(
    "个人习惯对照不完整或缺少反证。",
    "The personal comparison or counterevidence is incomplete.",
  ),
  conflict: t(
    "这份回答与已有证据不符，不能作为本笔建议。",
    "The saved answer conflicts with available evidence.",
  ),
  outdated: t(
    "原报告使用较早的证据或模型版本。可以直接查看，不会自动重新生成。",
    "The earlier report used a different evidence or model version. It is still available without a new call.",
  ),
  vague: t(
    "回答没有给出可执行的做法或适用条件。",
    "The answer lacks a concrete response or trigger.",
  ),
  direction: t(
    "回答误判了加仓的价格方向。",
    "The answer misread the change in buy prices.",
  ),
  market: t(
    "回答写反了个股与大盘的强弱或成交与前收的方向。",
    "The market comparison or the fill direction was reversed.",
  ),
  calendar: t(
    "回答给出了当时无法核实的财报日期。",
    "The report used an unverified earnings date.",
  ),
  exposure: t(
    "回答把减仓写成了清仓，漏掉了剩余风险。",
    "The report mistook a partial sale for a full exit.",
  ),
  hindsight: t("回答使用了事后信息。", "The answer relied on hindsight."),
  uncertain: t(
    "请求中断，无法确认是否已扣费。请先核对保存状态和用量。系统不会自动重试。",
    "Delivery and billing are uncertain. Check saved status and usage first. No automatic retry.",
  ),
  empty: t("模型没有返回正文。", "The model returned an empty answer."),
  truncated: t(
    "模型的回答超出长度限制，未完整返回。",
    "The model hit its output limit before finishing.",
  ),
  interrupted: t(
    "模型停止生成，未返回完整复盘。",
    "Generation stopped before the review was complete.",
  ),
  malformed: t(
    "回答格式不完整，无法分出各项判断。",
    "The reply could not be separated into sections.",
  ),
  sections: t(
    "回答缺少必要的复盘内容或包含不安全的文字。",
    "A required section was missing or contained unsafe text.",
  ),
  citations: t(
    "模型没有给出有效的资料引用，或引用与这笔交易的资料不符。",
    "The model omitted required sources or cited unavailable material.",
  ),
  disagree: t(
    "中英文对同一操作给出了相反的结论。",
    "The two languages recommend opposite actions.",
  ),
  language: t(
    "回答的中英文版本不完整。",
    "One language version was missing or mixed.",
  ),
  duplicate: t(
    "模型重复使用同一句话，没有给出独立判断。",
    "The model repeated the same text across sections.",
  ),
  price: t(
    "回答把未经核对的价格比较写进了建议。",
    "The recommendation included an unverified price comparison.",
  ),
  unsafe: t(
    "回答存在敏感内容，已拦截且未保存。",
    "Sensitive content was discarded.",
  ),
};
const labels: Record<string, string> = {
  benchmark: t("大盘对照", "US benchmark"),
  market: t("价格与成交量", "Price & volume"),
  earnings: t("已发布财报", "Financial results"),
  calendar: t("预告日程", "Earnings date"),
  news: t("公司动态", "Company news"),
  start: t("建仓", "Entry"),
  add: t("加仓", "Add"),
  trim: t("减仓", "Trim"),
  close: t("清仓", "Exit"),
};
const icons = {
  benchmark: ChartNoAxesCombined,
  market: ChartNoAxesCombined,
  earnings: FileText,
  calendar: CalendarClock,
  news: Newspaper,
};

function Habits({
  p,
  symbol,
  w,
}: {
  p: Portfolio;
  symbol: string;
  w: WindowStats;
}) {
  const pattern = habit(w);
  return (
    <section className="mb-habits">
      <div>
        <small>
          {t("你的交易习惯", "Your trading habits")} · {symbol}
        </small>
        <h3>{pattern.name}</h3>
        <p>{pattern.detail}</p>
        <small>
          {(w.prior_count ?? 0) > 0
            ? t(
                "按这笔之前最近 " +
                  w.prior_count +
                  " 笔同标的成交对照，含本轮此前操作。",
                "Compared with the preceding " +
                  w.prior_count +
                  " orders for this ticker, including earlier steps of this position.",
              )
            : t(
                "这之前没有可比较的同标的成交。",
                "No earlier trades in this stock.",
              )}
        </small>
      </div>
      <div className="mb-links">
        {w.previous_match && (
          <a href={route(p.id, "review?decision=" + w.previous_match)}>
            {t("上次同类操作", "Previous match")} ·{" "}
            {asDate(w.previous_match_at)} <ArrowUpRight size={14} />
          </a>
        )}
        {w.previous && w.previous !== w.previous_match && (
          <a href={route(p.id, "review?decision=" + w.previous)}>
            {t("上一笔 ", "Previous ")}
            {symbol}
            <ChevronRight size={15} />
          </a>
        )}
        <a href={route(p.id, "coach")}>
          {t("全账户习惯", "Account habits")} <ArrowUpRight size={14} />
        </a>
      </div>
    </section>
  );
}

function evidenceLabel(s: string) {
  const labels: Record<string, string> = {
    unverified: t("未核实", "Unverified"),
    conflict: t("口径冲突", "Conflicting data"),
    stale: t("过期", "Stale"),
    not_yet_public: t("当时尚未公开", "Not available at this step"),
  };
  return labels[s] ?? s;
}
const blocks: Record<string, string> = {
  history_limit: t(
    "本轮超过 100 笔前序委托。可核对成交，当前无法完整还原整轮。",
    "Over 100 earlier orders. Inspect fills until the full round can be reconstructed.",
  ),
  unknown_opening: t(
    "未找到开仓起点，请补齐更早的流水。",
    "Import the earlier statement showing the entry.",
  ),
  overlap: t(
    "多笔成交时间重叠，请核对委托分组与成交顺序。",
    "Overlapping executions. Check order grouping and times.",
  ),
  quantity_gap: t(
    "相邻持股数量断开，请核对是否遗漏成交。",
    "Check for missing fills between these share counts.",
  ),
  invalid_time: t(
    "时间无效，请先核对原始流水和时区。",
    "Check statement times and time zones.",
  ),
  stock_or_earnings: t(
    "至少需要已核实的个股行情或财报。仅有大盘、标题或预告无法复盘。",
    "A verified stock return or financial report is required. Headlines alone are insufficient.",
  ),
  over_budget: t(
    "保留关键证据后仍超过本次预算，已停止发送。",
    "Required evidence exceeds the budget. Nothing will be sent.",
  ),
  estimate_unavailable: t(
    "无法核实用量上限，已停止发送。",
    "Usage cannot be bounded. Sending is disabled.",
  ),
};
function Sources({ view }: { view: View }) {
  if (!view.pack) return null;
  const cited = view.issue ? [] : view.memo?.cited;
  return (
    <details className="mb-sources">
      <summary>
        <BookOpen size={16} />
        {t("查看判断依据", "Review sources")} ·{" "}
        {(view.pack.sources ?? []).length}
        <ChevronRight size={16} />
      </summary>
      <p>
        {t(
          "仅使用此前已结束交易日的行情、可核实的当日开盘及当时已公开的资料。不会使用当日收盘。公开历史页面可能事后修订。",
          "Only earlier completed sessions, a verified opening print before the trade if available, and earlier disclosures. Never the same-day close. Historical pages can be revised.",
        )}
      </p>
      {(view.pack.sources ?? []).map((s, i) => {
        const Icon = icons[s.kind];
        const state =
          view.scene.trace?.steps.at(-1)?.evidence_state?.[String(i + 1)];
        return (
          <section key={i}>
            <div className="mb-meta">
              <Icon size={15} />#{i + 1} {labels[s.kind]} · {s.provider}
              {state && state !== "usable" && (
                <strong>{evidenceLabel(state)}</strong>
              )}{" "}
              · {asDate(s.published, !s.published.includes("T23:59:59"))} ET{" "}
              {s.provider.startsWith("Google News") && (
                <strong>{t("仅标题 · 未核实", "Unverified headline")}</strong>
              )}
              {cited?.includes(i + 1) && <span>{t("已引用", "Cited")}</span>}
            </div>
            {s.kind === "market" &&
              s.opening_gap &&
              s.opening_at &&
              Date.parse(s.opening_at) < Date.parse(view.scene.cut) && (
                <p>
                  {t("当日开盘相对前收", "Opening gap vs prior close")}{" "}
                  {s.opening_gap} · {asDate(s.opening_at, true)} ET
                </p>
              )}
            <a
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {s.title} <ArrowUpRight size={14} />
            </a>
            <p lang="en">{s.extract}</p>
          </section>
        );
      })}
    </details>
  );
}
export function DecisionBrief(props: Parameters<typeof ReviewOrder>[0]) {
  return (
    <ReviewOrder
      key={[props.p.id, props.p.data_version, props.id].join("/")}
      {...props}
    />
  );
}
function ReviewOrder({
  p,
  id,
  order,
  draft,
}: {
  p: Portfolio;
  id: string;
  order?: Schema["EventDetail"];
  draft: (value: string) => void;
}) {
  const url = base(p.id) + "/decisions/" + id + "/brief";
  const read = useRead<View>(url, p.id, p.data_version, true);
  const [current, update] = useState<View | null>(null),
    [settings, open] = useState(false),
    [changed, ready] = useState<boolean | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLElement>(null);
  function jump(key: "steps" | "history" | "original") {
    const block = root.current?.querySelector<HTMLDetailsElement>(
      '[data-drawer="' + key + '"]',
    );
    if (!block) return;
    if (document.activeElement instanceof HTMLElement)
      origin.current = document.activeElement;
    block.open = true;
    block.querySelector("summary")?.focus({ preventScroll: true });
    block.scrollIntoView({ block: "start" });
  }
  function back() {
    if (origin.current?.isConnected) origin.current.focus();
    else root.current?.focus();
  }
  const [pathDirty, editPath] = useState(false);
  const [savedContext, showSaved] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [changing, wait] = useState(false),
    [issue, setIssue] = useState("");
  const key = useRef<HTMLInputElement>(null);
  const w = useWrite(p.id);
  const v = current ?? read.data;
  if (!v)
    return read.error ? (
      <section className="card mb-review">
        <h2>{t("这笔 AI 复盘暂不可用", "AI review unavailable")}</h2>
        {order &&
        (order.before_quantity == null ||
          order.after_quantity == null ||
          order.interleaved ||
          order.sequence_uncertain ||
          !order.first_at) ? (
          <>
            <p>
              {t(
                "成交顺序或期初仓位尚未核实。无法确定这笔操作的完整背景。",
                "Missing opening balance or uncertain fill sequence. The trade context is incomplete.",
              )}
            </p>
            <section className="mb-habits">
              {t(
                "个人习惯 · 暂无可靠对照",
                "Trading habits · No verified sequence",
              )}
            </section>
          </>
        ) : (
          <ReviewError error={read.error} />
        )}
        <button className="textlink" onClick={read.retry}>
          {t("重新读取 · 免费", "Reload · Free")}
        </button>
      </section>
    ) : (
      <Pending retry={read.retry} />
    );
  const { memo, pack, scene } = v;
  const win = scene.window;
  const warnings = memo?.cautions ?? [];
  const problem = v.issue || (warnings.length ? "conflict" : "");
  const text = !problem ? memo?.[language] : undefined;
  const configured = changed ?? v.configured;
  const busy = w.busy || changing || pathDirty;
  const serverBusy = v.dispatch?.status === "processing";
  const blocked = !!win?.blocked_reason || (!!order && !win?.complete);
  const dispatch = v.dispatch;
  const paid = dispatch?.actions?.find(
    (a) => a === "generate" || a === "regenerate",
  );
  const retryPaid = paid === "regenerate";
  const reason = dispatch?.blocked ?? win?.blocked_reason;
  const processing = dispatch?.status === "processing";
  function expired() {
    if (!dispatch?.expires_at || Date.parse(dispatch.expires_at) > Date.now())
      return false;
    setConfirm(false);
    update(null);
    read.retry();
    setIssue(
      t(
        "预览已到期，已重新读取。请核对后再确认。",
        "Preview expired. Check the refreshed details before confirming.",
      ),
    );
    return true;
  }
  const oldServer =
    dispatch?.version === "decision-8" || dispatch?.version === "decision-7";
  const canRun =
    !oldServer && !blocked && !!paid && !!dispatch?.confirmation_id && !w.error;
  const older = problem === "outdated";
  const checked = (!!memo || !!v.partial?.zh || !!v.partial?.en) && !!problem;
  const habits =
    win && order ? (
      win.account ? (
        <details className="ah-same">
          <summary>
            {t(
              "补充对照 · 近期同股操作",
              "Additional context · Recent orders in this stock",
            )}{" "}
            · {order.symbol}
          </summary>
          <Habits p={p} symbol={order.symbol} w={win} />
        </details>
      ) : (
        <Habits p={p} symbol={order.symbol} w={win} />
      )
    ) : null;
  const identity = win?.sequence?.at(-1);
  const header = older
    ? t("已有旧版报告", "Earlier report available")
    : problem
      ? t("这笔 AI 报告未通过核查", "AI review needs attention")
      : blocked
        ? t("交易背景不足", "Incomplete history")
        : pack
          ? reason === "stock_or_earnings"
            ? t(
                "资料不足，尚未生成 AI 复盘",
                "Insufficient evidence · No AI review yet",
              )
            : t(
                "资料已就绪，尚未生成 AI 复盘",
                "Sources checked · No AI review yet",
              )
          : t("这笔交易还没有 AI 复盘", "No AI review for this trade yet");
  const localContext = (
    <div className="dp-context">
      {scene.trace && (
        <DecisionPath
          feedback={savedContext}
          dirty={pathDirty}
          edit={(flag) => {
            setConfirm(false);
            editPath(flag);
            showSaved("");
          }}
          view={v}
          trace={scene.trace}
          save={saveSettings}
          busy={w.busy || changing || serverBusy}
          locked={!!p.archived_at}
          cancel={() => setConfirm(false)}
        />
      )}
    </div>
  );
  function saveSettings(settings: Schema["ReviewSettings"]) {
    if (!v || w.busy || changing) return;
    setConfirm(false);
    setIssue("");
    void w.send<View>(
      url + "/settings",
      { signature: v.signature, settings },
      (r) => {
        update(r);
        setConfirm(false);
        editPath(false);
        showSaved(
          t("已保存在本机。没有调用模型。", "Saved locally. No model call."),
        );
      },
    );
  }
  function run(path: "sources" | "analyze", retry = false) {
    if (
      !v ||
      busy ||
      (path === "analyze" && (retry ? !canRun || !confirm : !v.can_recheck))
    )
      return;
    showSaved("");
    setConfirm(false);
    setIssue("");
    void w.send<View>(
      url + "/" + path,
      {
        signature: v.signature,
        consent: true,
        ...(path === "analyze"
          ? {
              intent: retry ? paid : "read_saved",
              ...(dispatch?.attempt
                ? { previous_attempt: dispatch.attempt }
                : {}),
              ...(retry ? { confirmation_id: dispatch.confirmation_id } : {}),
            }
          : {}),
      },
      (r) => {
        update(r);
        setConfirm(false);
        open(false);
        ready(null);
        setIssue(
          path === "analyze" && v.issue && r.issue && !retry
            ? t(
                "已在本机重新检查，原回答仍未通过。没有发起付费请求。",
                "Still incomplete after local validation. No paid request was made.",
              )
            : "",
        );
      },
    );
  }
  async function setKey(remove = false) {
    const value = remove ? null : key.current?.value.trim();
    if (key.current) key.current.value = "";
    wait(true);
    setIssue("");
    try {
      const reply = await request<Schema["ProviderStatus"]>(
        base(p.id) + "/insights/session",
        p.id,
        { method: "POST", body: { key: value }, key: crypto.randomUUID() },
      );
      ready(reply.data.configured);
      update(null);
      setConfirm(false);
      read.retry();
      open(false);
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section
      className="card mb-review yv-review"
      aria-busy={busy}
      ref={root}
      tabIndex={-1}
    >
      {oldServer && (
        <div role="status" className="yv-info">
          {t(
            "这个服务仍在运行旧版复盘。请用 YukiView 启动器打开新版。这里可以查看原答，不会发起新版生成。",
            "This service still runs an earlier review version. Use the YukiView launcher for the new version. Saved replies remain available here.",
          )}
        </div>
      )}
      <div className="mb-cap">
        <div className="mb-meta">
          <Sparkles size={16} />
          {text ? "DeepSeek Flash" : t("单笔 AI 复盘", "Trade review")}
          {!!win?.sequence?.length && (
            <span>
              {t("第 ", "Step ")}
              {win.sequence.length}
              {t(" 步", "")}
            </span>
          )}
        </div>
        {win?.realized != null && (
          <div className="mb-gain">
            {t("本次卖出盈亏", "Realized P&L")}{" "}
            <b
              className={
                Number(win.realized) < 0
                  ? "red"
                  : Number(win.realized) > 0
                    ? "green"
                    : ""
              }
            >
              {money(Number(win.realized))}
            </b>{" "}
            ·{" "}
            {win.statement
              ? t("实际收付", "Net cash")
              : t("费用前", "Before costs")}
          </div>
        )}
      </div>
      {identity?.frame?.retained_of_pre_sale && scene.kind !== "close" && (
        <div className="yv-id">
          <span>
            {t("卖出后保留原持仓的 ", "Position retained ")}
            {identity.frame.retained_of_pre_sale}
          </span>
        </div>
      )}
      {(processing || dispatch?.status === "unknown") && (
        <div role="status" className="yv-info">
          {processing
            ? t(
                "本次请求正在处理，稍后可查结果。",
                "Request in progress. Check again shortly.",
              )
            : t(
                "上次请求可能已计费，结果未知。不会自动重发。",
                "The previous call might have been billed. No automatic resend.",
              )}
          <button
            className="textlink"
            onClick={() => {
              setConfirm(false);
              update(null);
              read.retry();
            }}
          >
            {t("查询状态 · 免费", "Check status · Free")}
          </button>
        </div>
      )}
      <div className="yv-reading" data-check={checked ? "verify" : undefined}>
        <div className="yv-column">
          {!text &&
            !(checked && v.checker === "decision-checks-9") &&
            (!checked ||
              (!memo && problem !== "uncited") ||
              problem === "conflict") && (
              <div className="mb-state" role="status">
                <h2>{header}</h2>
                {problem ? (
                  <p>
                    {checked && problem === "sections"
                      ? t(
                          "原答的操作选项或样本格式没有通过校验。以下为保存的模型原文，疑点标在相应段落旁。",
                          "The action or sample fields failed validation. Saved text follows with checks alongside each section.",
                        )
                      : (replyProblems[problem] ??
                        t(
                          "原答暂未通过检查。",
                          "The original answer requires review.",
                        ))}
                  </p>
                ) : (
                  !pack &&
                  !blocked && (
                    <p>
                      {t(
                        "先免费查询当时已公开的资料，核对后再决定是否生成。",
                        "Check historical evidence for free before deciding whether to generate.",
                      )}
                    </p>
                  )
                )}
              </div>
            )}
          {warnings.length > 0 && (
            <p className="yv-info">
              {t(
                "原答对操作方向、仓位限制或交易动机的描述缺少依据。",
                "The direction, position limit or motive requires verification.",
              )}
            </p>
          )}
          {(checked || text) && (
            <CheckedReply key={v.signature} view={v} jump={jump} />
          )}
          {text && !p.archived_at && (
            <button
              className="textlink yv-draft"
              onClick={() =>
                draft(
                  [
                    text.verdict,
                    text.strength,
                    text.mistake,
                    text.why,
                    text.habit,
                    text.counter,
                    text.alternative,
                    text.reconsider,
                    text.lesson,
                  ]
                    .filter(Boolean)
                    .join("\n\n"),
                )
              }
            >
              {t("放进复盘笔记草稿", "Use in journal draft")} →
            </button>
          )}
          {reason &&
            blocks[reason] &&
            (!!pack || blocked || reason !== "stock_or_earnings") && (
              <p className="yv-info">{blocks[reason]}</p>
            )}
          {!p.archived_at && !processing && (
            <div className="yv-tools">
              {!blocked &&
                !confirm &&
                (!pack ||
                  !!pack.flags?.length ||
                  scene.trace?.needs_bars ||
                  reason === "stock_or_earnings") && (
                  <div className="yv-query">
                    <button
                      className={pack ? "" : "primary"}
                      disabled={busy}
                      onClick={() => run("sources")}
                    >
                      {pack
                        ? t("补查资料 · 免费", "Retry missing sources · Free")
                        : t(
                            "获取当时资料 · 免费",
                            "Get historical sources · Free",
                          )}
                    </button>
                    <small>
                      {scene.symbol} · {t("查至 ", "Through ")}
                      {asDate(scene.cut)} · {t("行情回查 ", "Price history ")}
                      {v.chart_days ?? 49}
                      {t(
                        " 天，公告按年度查询。",
                        " days. Annual disclosure archives.",
                      )}
                    </small>
                  </div>
                )}
              <div className="mb-actions">
                {v.can_recheck && !confirm && (
                  <button disabled={busy} onClick={() => run("analyze")}>
                    {t("本机复查原回答 · 免费", "Recheck saved reply · Free")}
                  </button>
                )}
                {!configured && pack && !settings && !blocked && (
                  <button onClick={() => open(true)} disabled={busy}>
                    {t("设置 DeepSeek 密钥", "Set DeepSeek key")}
                  </button>
                )}
                {!settings && canRun && configured && !confirm && (
                  <button
                    className={text ? "textlink" : "primary"}
                    disabled={busy}
                    onClick={() => {
                      if (!expired()) setConfirm(true);
                    }}
                  >
                    <Sparkles size={16} />{" "}
                    {retryPaid
                      ? t("查看重新生成选项", "Review regeneration options")
                      : t("生成本笔 AI 复盘", "Generate trade review")}
                  </button>
                )}
                {!confirm && configured && (
                  <button
                    className="textlink"
                    disabled={busy}
                    onClick={() => open(!settings)}
                  >
                    {settings
                      ? t("收起设置", "Hide settings")
                      : t("管理密钥", "Manage key")}
                  </button>
                )}
              </div>
              {confirm && canRun && (
                <section className="mb-checkout">
                  <strong>
                    {retryPaid
                      ? t(
                          "上一次调用可能已扣费。再次生成将单独计费。",
                          "The earlier request may have been billed. This is a new paid request.",
                        )
                      : t(
                          "仅此委托，中英文一次生成。",
                          "One request covers both languages for this order.",
                        )}
                  </strong>
                  <p>
                    DeepSeek Flash · {dispatch.version} ·{" "}
                    {t("思考模式关闭", "Thinking off")}
                  </p>
                  <p>
                    {t("输入保守估算 ", "Conservative input estimate ")}
                    {dispatch.input_estimate} / {dispatch.input_limit} ·{" "}
                    {t("输出上限 ", "Max output ")}
                    {dispatch.output_limit} tokens
                  </p>
                  <p>
                    {t(
                      "发送相对持股、执行比例、开仓前对照、已选回忆和公开资料摘要。摘要可能识别公司。不发送账户、笔记正文、股数或成交价。",
                      "Shares relative to entry, comparisons, selected recollections and public excerpts that may identify the issuer. No account IDs, journal, quantities or fill prices.",
                    )}
                  </p>
                  <details>
                    <summary>
                      {t("核对本次完整请求", "Inspect this request")}
                    </summary>
                    <pre>
                      {dispatch.system_prompt}
                      {"\n"}
                      {v.preview_json}
                    </pre>
                  </details>
                  <div className="mb-actions">
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => {
                        if (!expired()) run("analyze", true);
                      }}
                    >
                      {retryPaid
                        ? t(
                            "确认重新生成 · 另计一次",
                            "Confirm another paid request",
                          )
                        : t(
                            "确认生成中英文复盘 · 计费一次",
                            "Confirm · One paid call",
                          )}
                    </button>
                    <button onClick={() => setConfirm(false)}>
                      {t("取消", "Cancel")}
                    </button>
                  </div>
                </section>
              )}
              {w.busy && (
                <p role="status">
                  {t("正在处理当前委托…", "Processing this order…")}
                </p>
              )}
              {issue && !settings && <p role="status">{issue}</p>}
              {settings && (
                <form
                  className="mb-settings"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void setKey();
                  }}
                >
                  <input
                    type="password"
                    autoComplete="off"
                    ref={key}
                    aria-label="DeepSeek API key"
                    placeholder="DeepSeek API key"
                    required
                  />
                  <button disabled={busy}>
                    {v.persistent
                      ? t("本机加密保存", "Save encrypted")
                      : t("本次使用", "Use this session")}
                  </button>
                  {configured && (
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => void setKey(true)}
                    >
                      {t("清除", "Forget")}
                    </button>
                  )}
                  <ErrorNote error={issue} />
                </form>
              )}
              <ErrorNote error={w.error} />
              {w.error && (
                <button
                  className="textlink"
                  onClick={() => {
                    update(null);
                    setConfirm(false);
                    w.clearError();
                    read.retry();
                  }}
                >
                  {t("重查保存状态 · 免费", "Check saved status · Free")}
                </button>
              )}
            </div>
          )}
        </div>
        {win?.account?.baseline && (
          <TradeLens
            account={win.account}
            pid={p.id}
            more={() => jump("history")}
          />
        )}
      </div>
      <div className="yv-drawers">
        <details className="yv-drawer" data-drawer="steps">
          <summary>
            {t("逐步证据与交易意图", "Evidence and intent by step")} ·{" "}
            {win?.sequence?.length ?? 0}
          </summary>
          {v.changed && (
            <p className="yv-info">
              {t(
                "以下为当前资料。旧报告的依据请看原始输入。",
                "Current evidence only. See original input for the earlier report.",
              )}
            </p>
          )}
          {localContext}
          {pack && <Sources view={v} />}
          <button className="textlink" onClick={back}>
            {t("返回报告", "Back to review")} ↑
          </button>
        </details>
        <details className="yv-drawer" data-drawer="history">
          <summary>
            {t("个人习惯与反例", "Habits and counterexamples")}
            {win?.account && (
              <>
                {" "}
                · {win.account.closed}
                {t(" 轮开仓前历史", " prior rounds")}
              </>
            )}
          </summary>
          {win?.account?.path && (
            <BehaviorPath
              key={win.account.path.key}
              path={win.account.path}
              pid={p.id}
              closed={win.account.closed}
              old={!!(v.old_version || v.changed)}
            />
          )}
          {win?.account && (
            <AccountHabits
              key={v.signature}
              p={p}
              profile={win.account}
              legacy={checked && !v.used_account_history}
            />
          )}
          {habits}
          {!win?.account && !habits && (
            <p>
              {t("暂无可靠的开仓前对照。", "No reliable pre-entry comparison.")}
            </p>
          )}
          <button className="textlink" onClick={back}>
            {t("返回报告", "Back to review")} ↑
          </button>
        </details>
        {win?.complete && (
          <details className="yv-drawer">
            <summary>
              {t("成交明细与盈亏核对", "Fills and realized results")}
            </summary>
            <PositionContext v={v} />
            <DecisionEvidence view={v} />
          </details>
        )}
        {(v.previous_preview_json ||
          v.raw ||
          v.history?.length ||
          v.preview_json) && (
          <details
            className="yv-drawer mb-payload mb-original"
            data-drawer="original"
          >
            <summary>
              {v.previous_preview_json
                ? t("查看当时发送给模型的资料", "View the original model input")
                : t(
                    "原始输入与双语回答",
                    "Original request and bilingual reply",
                  )}
            </summary>
            <pre>
              {v.previous_preview_json ??
                (!v.changed ? v.preview_json : null) ??
                t("未保存当时输入", "Original input unavailable")}
            </pre>
            {v.raw && <pre>{v.raw}</pre>}
            {v.history?.map((q, i) => (
              <details key={q.attempt ?? i}>
                <summary>
                  {q.version} · {asDate(q.at, true)} ET
                </summary>
                <pre>{q.preview_json}</pre>
                <pre>{q.raw}</pre>
                <p>
                  {q.input_tokens ?? "—"} / {q.output_tokens ?? "—"} tokens
                </p>
              </details>
            ))}
            <button className="textlink" onClick={back}>
              {t("返回报告", "Back to review")} ↑
            </button>
          </details>
        )}
        <details className="yv-drawer mb-payload">
          <summary>{t("模型用量与评测", "Usage and evaluation")}</summary>
          <p>
            {v.report_version ?? dispatch?.version} ·{" "}
            {t("已保存请求 ", "Recorded requests ")}
            {v.attempts ?? 0} · {memo?.input_tokens ?? v.reply_input ?? "—"} /{" "}
            {memo?.output_tokens ?? v.reply_output ?? "—"}{" "}
            {t("输入 / 输出 tokens", "input / output tokens")}
          </p>
          <p>
            {t("核查版本", "Review checks")} · {v.checker} ·{" "}
            {v.findings?.length ?? 0}
            {t(" 处待核实", " flagged")}
          </p>
          <fieldset disabled>
            <legend>
              {t("反馈预览 · 只读", "Feedback preview · Read only")}
            </legend>
            {[
              t("有帮助", "Helpful"),
              t("没有回答这笔", "Wrong trade"),
              t("证据错误", "Incorrect evidence"),
              t("建议无法执行", "Infeasible action"),
              t("其他", "Other"),
            ].map((label) => (
              <button key={label}>{label}</button>
            ))}
          </fieldset>
          <small>
            {t(
              "本页不会写入 TraceDance 或自动调用模型。",
              "This view does not add TraceDance cases or send model requests.",
            )}
          </small>
        </details>
      </div>
    </section>
  );
}
