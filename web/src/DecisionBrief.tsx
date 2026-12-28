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
  Check,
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

function Assessment({
  text,
  extra,
}: {
  text: Schema["Assessment"];
  extra: React.ReactNode;
}) {
  return (
    <div className="mb-answer">
      <div className="mb-conclusion">
        <h3>{t("我的结论", "My verdict")}</h3>
        <h2>{text.verdict}</h2>
      </div>
      <div className="mb-sides">
        <div>
          <h3>{t("做对了什么", "What worked")}</h3>
          <p>{text.strength}</p>
        </div>
        <div>
          <h3>{t("最值得改的一步", "What to reconsider")}</h3>
          <p>{text.mistake}</p>
        </div>
      </div>
      <div className="mb-action">
        <h3>{t("我当时会怎么处理", "What I would have done")}</h3>
        <p>{text.alternative}</p>
        {text.reconsider && (
          <div className="mb-change">
            <h3>{t("什么信号会改变判断", "When to change course")}</h3>
            <p>{text.reconsider}</p>
          </div>
        )}
      </div>
      {extra}
      <div className="mb-why">
        <h3>{t("当时的市场与公司信息", "Market and company context")}</h3>
        <p>{text.why}</p>
        <h3>
          {t("哪一步可能受习惯影响", "How your history affects this decision")}
        </h3>
        <p>{text.habit}</p>
        <h3>{t("为什么没有选另一种做法", "The strongest counterargument")}</h3>
        <p>{text.counter}</p>
      </div>
      <div className="mb-rule">
        <h3>{t("下次遇到这种情况", "Next time")}</h3>
        <p>{text.lesson}</p>
      </div>
    </div>
  );
}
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
        return (
          <section key={i}>
            <div className="mb-meta">
              <Icon size={15} />
              {labels[s.kind]} · {s.provider} ·{" "}
              {asDate(s.published, !s.published.includes("T23:59:59"))} ET{" "}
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
export function DecisionBrief({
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
  const read = useRead<View>(url, p.id, p.data_version);
  const [current, update] = useState<View | null>(null),
    [settings, open] = useState(false),
    [changed, ready] = useState<boolean | null>(null);
  const contextRef = useRef<HTMLDivElement>(null),
    replyRef = useRef<HTMLDivElement>(null);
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
  const blocked = !!order && !win?.complete;
  const canRun =
    !blocked &&
    !!pack?.sources?.some((s) => s.kind === "earnings" || s.kind === "market");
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
  const header = older
    ? t("已有旧版报告", "Earlier report available")
    : problem
      ? t("这笔 AI 报告未通过核查", "AI review needs attention")
      : blocked
        ? t("交易背景不足", "Incomplete history")
        : pack
          ? t(
              "资料已就绪，尚未生成 AI 复盘",
              "Sources checked · No AI review yet",
            )
          : t("这笔交易还没有 AI 复盘", "No AI review for this trade yet");
  const localContext = (
    <div ref={contextRef} className="dp-context">
      {scene.trace && (
        <DecisionPath
          feedback={savedContext}
          dirty={pathDirty}
          edit={(flag) => {
            editPath(flag);
            showSaved("");
          }}
          view={v}
          trace={scene.trace}
          save={saveSettings}
          busy={w.busy || changing}
          locked={!!p.archived_at}
          cancel={() => setConfirm(false)}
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
    if (!v || busy) return;
    showSaved("");
    setConfirm(false);
    setIssue("");
    void w.send<View>(
      url + "/" + path,
      {
        signature: v.signature,
        consent: true,
        ...(retry ? { retry_paid: true } : {}),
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
      open(false);
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="card mb-review" aria-busy={busy}>
      <div className="mb-cap">
        <div className="mb-meta">
          <Sparkles size={16} />
          {text ? "DeepSeek Flash" : t("单笔 AI 复盘", "Trade review")} ·{" "}
          {labels[scene.kind]}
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
      {checked && scene.trace && (
        <div className="dp-jump">
          <span>
            {t("已保存原答 · 未重新生成", "Saved reply · No new generation")}
          </span>
          <button
            type="button"
            className="textlink"
            onClick={() => replyRef.current?.scrollIntoView({ block: "start" })}
          >
            {t("跳到模型原文与核查", "Go to reply and checks")} ↓
          </button>
        </div>
      )}
      {!text && localContext}
      {text ? (
        <>
          <Assessment
            text={text}
            extra={
              <>
                <PositionContext v={v} />
                {habits}
                <DecisionEvidence view={v} />
              </>
            }
          />
          <div className="mb-cap">
            <small>
              <Check size={14} />
              {t(
                "已保存 · 中英文切换免费",
                "Saved · Free to switch language",
              )}{" "}
              · {asDate(memo?.created, true)} ET
            </small>
            {!p.archived_at && (
              <button
                className="textlink"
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
          </div>
        </>
      ) : (
        <>
          {(!checked ||
            (!memo && problem !== "uncited") ||
            problem === "conflict" ||
            blocked ||
            w.busy) && (
            <div
              className={
                "mb-state" + (problem && !older ? " needs-attention" : "")
              }
              role={problem && !older ? "alert" : "status"}
            >
              <h2>
                {busy && w.busy
                  ? t("正在处理这笔交易…", "Processing this trade…")
                  : header}
              </h2>
              {problem && <p>{replyProblems[problem]}</p>}
              {warnings.map((code) => (
                <p key={code}>
                  {code === "add_direction"
                    ? t(
                        "模型误判了加仓方向。前后两次买价为 ",
                        "The add direction conflicts with these two buys: ",
                      ) +
                      (win?.earlier_buy && win.recent_buy
                        ? money(Number(win.earlier_buy)) +
                          " → " +
                          money(Number(win.recent_buy))
                        : "—")
                    : code === "unknown_risk_budget"
                      ? t(
                          "回答断言应该留底仓，但没有风险预算和持仓计划支持。",
                          "The recommendation to retain shares lacks a documented risk budget or holding plan.",
                        )
                      : t(
                          "模型把没有记录的动机当成了事实。",
                          "The answer assumed a motive the trades cannot establish.",
                        )}
                </p>
              ))}
              {blocked ? (
                <p>
                  {t(
                    "仓位起点或成交顺序尚未核实。为避免错误归因，已暂停付费生成。",
                    "The opening balance or sequence is incomplete. Paid generation is disabled.",
                  )}
                </p>
              ) : (
                !problem && (
                  <p>
                    {pack
                      ? t(
                          "已核对可用资料。确认生成后，DeepSeek 会结合下单前的证据和历史行为评价这次操作。",
                          "DeepSeek can now assess this trade against the available evidence and your prior behavior.",
                        )
                      : t(
                          "先免费查询当时的行情、财报和公告。只有确认生成时才调用 DeepSeek。",
                          "Look up earlier market data, filings and news first. DeepSeek runs only on confirmation.",
                        )}
                  </p>
                )
              )}
            </div>
          )}
          {checked ? (
            <div className="dp-reply" ref={replyRef}>
              {scene.trace && (
                <button
                  type="button"
                  className="textlink"
                  onClick={() =>
                    contextRef.current?.scrollIntoView({ block: "start" })
                  }
                >
                  {t("回到当时行情与个人习惯", "Back to context and habits")} ↑
                </button>
              )}
              <CheckedReply view={v} habits={habits} />
            </div>
          ) : (
            <>
              <PositionContext v={v} />
              {habits}
              <DecisionEvidence view={v} />
            </>
          )}
          {pack && (
            <div className="mb-found">
              {Object.entries(icons).map(([k, Icon]) => {
                const source = pack.sources?.find((x) => x.kind === k);
                const status = !source
                  ? t("缺少", "Missing")
                  : source.provider.startsWith("Google News")
                    ? t("仅标题", "Headline only")
                    : source.provider.startsWith("AlphaQuery")
                      ? t("仅 EPS", "EPS only")
                      : "";
                return (
                  <span key={k} className={status ? "missing" : ""}>
                    <Icon size={15} />
                    {labels[k]} {status || "✓"}
                  </span>
                );
              })}
            </div>
          )}
          {pack && !canRun && !blocked && (
            <p>
              {t(
                "需要至少一项可核实的行情或业绩资料。仅有新闻标题时不能生成。",
                "Verified market or earnings data is required. Headlines alone are insufficient.",
              )}
            </p>
          )}
          {!p.archived_at && !blocked && (
            <div className="mb-actions">
              {!pack ? (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => run("sources")}
                >
                  {t("获取当时资料 · 免费", "Get historical sources · Free")}
                </button>
              ) : (
                <>
                  {v.can_recheck && (
                    <button disabled={busy} onClick={() => run("analyze")}>
                      {t("本机复查原回答 · 免费", "Recheck saved reply · Free")}
                    </button>
                  )}
                  {canRun && !configured && (
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => open(true)}
                    >
                      {t("设置 DeepSeek 密钥", "Set DeepSeek key")}
                    </button>
                  )}
                  {canRun &&
                    configured &&
                    !settings &&
                    (!confirm ? (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => setConfirm(true)}
                      >
                        <Sparkles size={16} />
                        {problem
                          ? t("查看重新生成选项", "Review regeneration options")
                          : t("生成本笔 AI 复盘", "Generate trade review")}
                      </button>
                    ) : (
                      <div className="mb-checkout">
                        <strong>
                          {problem
                            ? t(
                                "上一次调用可能已扣费。再次生成将单独计费。",
                                "The earlier request may have been billed. This is a new paid request.",
                              )
                            : t(
                                "只生成这一笔，中英文共用一次请求。",
                                "One request covers both languages for this trade.",
                              )}
                        </strong>
                        <p>
                          {t(
                            "发送交易间隔、相对仓位与盈亏贡献占比、开仓前全账户分组统计、近期同股统计和当时的公开资料摘要。如有补充，也会发送交易意图选项、计划、百分比和行业参考。摘要可能识别公司。不发送账户、笔记、成交价或股数。思考模式已关闭。",
                            "Sends order intervals, relative exposure, contribution shares, pre-entry account comparisons, recent same-stock statistics and public excerpts that may identify the issuer. Includes any supplied intent, style, percentages and sector selection. No account ID, journal, fill prices or share counts. Thinking off.",
                          )}
                        </p>
                        <div className="mb-actions">
                          <button
                            className="primary"
                            disabled={busy}
                            onClick={() => run("analyze", !!problem)}
                          >
                            {problem
                              ? t(
                                  "确认重新生成 · 另计一次",
                                  "Confirm another paid request",
                                )
                              : t(
                                  "确认生成中英文复盘 · 计费一次",
                                  "Confirm · One paid call",
                                )}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => setConfirm(false)}
                          >
                            {t("取消", "Cancel")}
                          </button>
                        </div>
                      </div>
                    ))}
                  {!confirm &&
                    (!!pack.flags?.length || scene.trace?.needs_bars) && (
                      <button disabled={busy} onClick={() => run("sources")}>
                        {t("补查资料 · 免费", "Retry missing sources · Free")}
                      </button>
                    )}
                  {!confirm && configured && (
                    <button
                      className="textlink"
                      disabled={busy}
                      onClick={() => open(!settings)}
                    >
                      {t("管理密钥", "Manage key")}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {issue && !settings && (
            <p className="mb-muted" role="status">
              {issue}
            </p>
          )}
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
          <p className="mb-muted">
            {pack
              ? t(
                  "资料缺失会限制分析范围。这里只评估过去的决策，不提供实时交易信号。",
                  "Missing evidence limits this historical assessment. No live trading signals.",
                )
              : t(
                  "查询公开来源仅需股票代码和日期范围。",
                  "Public lookups use the ticker and date range.",
                )}
          </p>
        </>
      )}
      {text && (
        <>
          {localContext}
          {scene.trace?.needs_bars && !p.archived_at && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run("sources")}
            >
              {t("补查历史行情 · 免费", "Fetch missing daily prices · Free")}
            </button>
          )}
          <ErrorNote error={w.error} />
          {issue && <p role="status">{issue}</p>}
        </>
      )}
      {pack && <Sources view={v} />}
      {checked && v.previous_preview_json && (
        <details className="mb-payload mb-original">
          <summary>
            {t("查看当时发送给模型的资料", "View the original model input")}
          </summary>
          <pre>{v.previous_preview_json}</pre>
        </details>
      )}
      {v.preview_json && (
        <details className="mb-payload">
          <summary>
            {text
              ? t("模型输入与用量", "Model input and usage")
              : checked
                ? t(
                    "查看新版拟发送资料与上次用量",
                    "Next request preview and previous usage",
                  )
                : t("预览模型输入", "Preview model input")}
          </summary>
          {!!v.attempts && (
            <p>
              {t(
                "这笔已保存的模型请求次数",
                "Recorded requests for this order",
              )}{" "}
              · {v.attempts}
            </p>
          )}
          {(memo || v.reply_at) && (
            <p>
              {memo?.model ?? "DeepSeek"} ·{" "}
              {memo?.input_tokens ?? v.reply_input ?? "—"} /{" "}
              {memo?.output_tokens ?? v.reply_output ?? "—"}{" "}
              {t("输入 / 输出 tokens", "input / output tokens")}
            </p>
          )}
          <pre>{v.preview_json}</pre>
        </details>
      )}
    </section>
  );
}
