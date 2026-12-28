import { habit, localReview, type WindowStats } from "./orderReview";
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

function plainTerms(value: string) {
  // Explain the first occurrence without rewriting an observed number.
  return value
    .replace(/核销率(?![（(])/, "核销率（放贷机构把贷款记为损失的比例）")
    .replace(
      /\bcharge-off rate\b(?!\s*\()/i,
      "$& (share of loans written off as losses)",
    );
}

function Assessment({
  text,
  reconciled,
  event,
  local = false,
  extra,
}: {
  text: Schema["Assessment"];
  reconciled?: boolean;
  event?: string | null;
  local?: boolean;
  extra?: React.ReactNode;
}) {
  return (
    <div className="mb-answer">
      <div className="mb-conclusion">
        <h3>{t("我的结论", "My verdict")}</h3>
        <h2>{text.verdict}</h2>
      </div>
      {extra}
      <div className="mb-sides">
        <div>
          <h3>{t("做对了什么", "What worked")}</h3>
          <p>{text.strength}</p>
        </div>
        <div>
          <h3>
            {local
              ? t("最需要改进的地方", "What to improve")
              : t("哪里做错了", "What went wrong")}
          </h3>
          <p>{text.mistake}</p>
        </div>
      </div>
      <div className="mb-why">
        <h3>
          {local
            ? t("当时能看出什么", "What the evidence showed")
            : t("当时的市场怎么看", "Reading the market at the time")}
        </h3>
        <p>{plainTerms(text.why)}</p>
        {reconciled && (
          <small className="mb-corrected">
            <Check size={14} />
            {t(
              "价格比较已按历史行情重新核算，替换了模型原文。",
              "The price comparison was recalculated from historical data and replaces the model’s wording.",
            )}
          </small>
        )}
      </div>
      <div className="mb-action">
        <h3>{t("我会怎么处理", "What I would have done")}</h3>
        <p>{text.alternative}</p>
        {event && (
          <small>
            {t(
              "下单时已预告的财报日 · ",
              "Earnings date announced before this trade · ",
            )}
            {asDate(event)}
          </small>
        )}
      </div>
      <div className="mb-rule">
        <h3>{t("下次避免的错误", "Mistake to avoid next time")}</h3>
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
          {t("全部交易习惯", "All habits")} <ArrowUpRight size={14} />
        </a>
      </div>
    </section>
  );
}

function Sources({ view }: { view: View }) {
  if (!view.pack) return null;
  const cited = view.memo?.cited;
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
          "只取成交前已经结束的交易日和当时已发布的资料。公开历史页面可能事后修订。来源摘录保留原文。",
          "Only earlier completed sessions and sources published before the fill. Historical pages may have been revised. Excerpts keep their original language.",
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
function LimitedReview({
  order,
  p,
  win,
}: {
  order: Schema["EventDetail"];
  p: Portfolio;
  win?: WindowStats | null;
}) {
  const buy = order.side === "BUY";
  const qty = Number(order.filled_quantity);
  const gross = qty * Number(order.avg_price);
  const uncertain =
    order.sequence_uncertain ||
    order.interleaved ||
    !order.first_at ||
    !order.last_at;
  const changeKnown =
    order.before_quantity != null && order.after_quantity != null && !uncertain;
  return (
    <div className="mb-answer">
      <div className="mb-conclusion">
        <h3>
          {t(
            "本地复盘 · 仅限已核实的成交",
            "Ledger review · Verified execution only",
          )}
        </h3>
        <h2>
          {buy
            ? t(
                "先确认这笔买入后实际承担了多少风险，再考虑下一笔。",
                "Reconcile the exposure from this purchase before adding more.",
              )
            : t(
                "能确认卖出了多少，不能凭卖出金额判断这轮是否盈利。",
                "Sale proceeds alone cannot establish if the position was profitable.",
              )}
        </h2>
      </div>
      {win?.prior_count ? (
        <Habits p={p} symbol={order.symbol} w={win} />
      ) : (
        <section className="mb-habits">
          <div>
            <small>
              {t("你的交易习惯", "Your trading habits")} · {order.symbol}
            </small>
            <p>
              {t(
                "缺少连续、可核对的记录，暂不判断是否反复发生。",
                "No verified sequence to establish a recurring pattern.",
              )}
            </p>
          </div>
          <div className="mb-links">
            <a
              href={route(
                p.id,
                "review?symbol=" + encodeURIComponent(order.symbol),
              )}
            >
              {t("查看同一股票的交易", "Other trades in this stock")}{" "}
              <ArrowUpRight size={14} />
            </a>
          </div>
        </section>
      )}
      <div className="mb-why">
        <h3>{t("能核实的部分", "What is known")}</h3>
        <p>
          {t(
            "按成交均价计算，这笔" +
              (buy ? "买入" : "卖出") +
              "的金额为 " +
              money(gross) +
              "，未扣费用。",
            "Gross " +
              (buy ? "purchase value" : "proceeds") +
              " at execution were " +
              money(gross) +
              " before costs.",
          )}
          {changeKnown &&
            t(
              "持仓从 " +
                order.before_quantity +
                " 股变为 " +
                order.after_quantity +
                " 股。",
              " The position changed from " +
                order.before_quantity +
                " to " +
                order.after_quantity +
                " shares.",
            )}
        </p>
      </div>
      <div className="mb-action">
        <h3>{t("先处理什么", "Next step")}</h3>
        <p>
          {uncertain
            ? t(
                "先核对委托编号和成交时间。成交先后不清时，不能断定是先卖后买还是先买后卖。",
                "Check order IDs and execution times. The trade sequence is unclear.",
              )
            : t(
                "核对本轮开始前的持仓和成本，补齐漏掉的买卖记录。此前不推算盈亏，也不把这笔当成一轮完整交易。",
                "Verify opening shares, cost and missing fills before attributing P&L or drawing conclusions about the whole position.",
              )}
        </p>
        <a
          className="textlink"
          href={route(p.id, "history?decision=" + order.id)}
        >
          {t("核对成交明细", "Check fill details")} →
        </a>
      </div>
    </div>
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
  const [confirm, setConfirm] = useState(false);
  const [changing, wait] = useState(false),
    [issue, setIssue] = useState("");
  const key = useRef<HTMLInputElement>(null);
  const w = useWrite(p.id);
  const v = current ?? read.data;
  if (!v)
    return read.error ? (
      <section className="card mb-review">
        {order &&
        (order.before_quantity == null ||
          order.after_quantity == null ||
          order.sequence_uncertain ||
          order.interleaved ||
          !order.first_at ||
          !order.last_at) ? (
          <LimitedReview order={order} p={p} />
        ) : (
          <>
            <h2>
              {t("这笔复盘暂时无法读取", "This review could not be loaded")}
            </h2>
            <ReviewError error={read.error} />
          </>
        )}
        <button className="textlink" onClick={read.retry}>
          {t("重新读取", "Retry")}
        </button>
      </section>
    ) : (
      <Pending retry={read.retry} />
    );
  const { memo, pack, scene } = v;
  const win = scene.window;
  const warnings = memo?.cautions ?? [];
  const audited = warnings.length > 0;
  const local = order ? localReview(order, v) : null;
  const usingLocal = !!local && (!memo || audited);
  const text = usingLocal ? local : audited ? null : memo?.[language];
  const unavailable = !!order && !text;
  const configured = changed ?? v.configured;
  const busy = w.busy || changing;
  const canRun = pack?.sources?.some(
    (s) => s.kind === "earnings" || s.kind === "market",
  );
  const onlyHeadlines =
    !!pack?.sources?.some((s) => s.kind === "news") &&
    !pack.sources.some(
      (s) => s.kind === "news" && !s.provider.startsWith("Google News"),
    );
  const hasEPS = pack?.sources?.some((s) =>
    s.provider.startsWith("AlphaQuery"),
  );
  function run(path: "sources" | "analyze", retry = false) {
    if (!v || busy) return;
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
          v.issue && r.issue && !retry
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
    <section className="card mb-review">
      <div className="mb-cap">
        <div className="mb-meta">
          <Sparkles size={17} />
          {usingLocal
            ? t("本地复盘", "Ledger review")
            : memo
              ? "DeepSeek Flash"
              : t("单笔复盘", "Trade review")}{" "}
          · {labels[scene.kind]}
        </div>
        <small>
          {t("判断时点 ", "As of ")}
          {asDate(scene.cut, true)} ET
        </small>
      </div>
      {win?.realized != null && (
        <div className="mb-gain">
          {t("本次卖出", "This sale")}{" "}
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
            ? t("按实际收付", "After statement adjustments")
            : t("按成交价，未计费用", "Price only, before costs")}
        </div>
      )}
      {unavailable && order && <LimitedReview order={order} p={p} win={win} />}
      {text && (
        <>
          <Assessment
            text={text}
            local={usingLocal}
            extra={
              win && order ? (
                <Habits p={p} symbol={order.symbol} w={win} />
              ) : null
            }
            reconciled={!usingLocal && memo?.price_reconciled}
            event={pack?.sources?.find((s) => s.kind === "calendar")?.event}
          />
          <div className="mb-cap">
            <small>
              <Check size={14} />
              {usingLocal
                ? t(
                    "依据成交记录计算 · 不调用模型",
                    "Calculated locally · No model request",
                  )
                : t(
                    "已保存 · 重看和切换语言免费",
                    "Saved · No charge to reopen or switch languages",
                  )}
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
                      text.alternative,
                      text.lesson,
                    ].join("\n\n"),
                  )
                }
              >
                {t("放进复盘笔记草稿", "Use in journal draft")} →
              </button>
            )}
          </div>
        </>
      )}
      {audited && memo && (
        <details className="mb-flagged">
          <summary>
            {t(
              "DeepSeek 回答存在问题，已从主复盘移除 · 查看原因",
              "DeepSeek answer withheld · View reasons",
            )}
          </summary>
          {warnings.map((code) => (
            <p key={code}>
              {code === "add_direction"
                ? t(
                    "模型对加仓方向的解释与实际买价不符。",
                    "The model’s description of the add conflicts with execution prices.",
                  )
                : code === "unknown_risk_budget"
                  ? t(
                      "缺少风险预算和持仓计划，无法认定保留底仓更合适。",
                      "Without a risk budget or holding plan, keeping the initial position cannot be justified.",
                    )
                  : t(
                      "成交记录不能证明交易动机。",
                      "The trades do not establish intent.",
                    )}
            </p>
          ))}
          <details>
            <summary>
              {memo.price_reconciled
                ? t(
                    "查看模型判断（价格已重新核算，仅供核对）",
                    "Read the flagged assessment with recalculated prices",
                  )
                : t("查看模型回答，仅供核对", "Read the flagged assessment")}
            </summary>
            <blockquote>
              {Object.values(memo[language]).join("\n\n")}
            </blockquote>
          </details>
        </details>
      )}
      {!memo && (
        <details className="mb-enrich" open={!!v.issue || !!pack}>
          <summary>
            {t(
              "补充行情、财报和 DeepSeek 解读",
              "Add historical context and a DeepSeek review",
            )}
          </summary>
          <>
            {v.issue && (
              <div role="alert" className="mb-rejected">
                <h3>
                  {t("这次复盘没有通过检查", "Review could not be verified")}
                </h3>
                <p>
                  {replyProblems[v.issue] ??
                    t(
                      "未收到完整复盘。",
                      "An incomplete answer was received.",
                    )}{" "}
                  {t(
                    "之前的请求可能已经计费，页面不会自动重试。",
                    "The earlier request may have been billed. No automatic retry.",
                  )}
                </p>
                {issue && <p role="status">{issue}</p>}
              </div>
            )}
            {!v.issue && (
              <p className="mb-intro">
                {pack
                  ? t(
                      "资料已就绪，可以预览发送内容。仅生成解读时计费。",
                      "Sources are ready to preview. Only generation is billed.",
                    )
                  : t(
                      "可免费查找下单前已公开的资料。",
                      "Look up public sources available before this trade for free.",
                    )}
              </p>
            )}
            {pack && (
              <div className="mb-found">
                {Object.entries(icons)
                  .filter(
                    ([k]) =>
                      pack.flags?.includes(k) ||
                      pack.sources?.some((s) => s.kind === k),
                  )
                  .map(([k, Icon]) => (
                    <span
                      key={k}
                      className={
                        (pack.flags ?? []).includes(k) ||
                        (k === "news" && onlyHeadlines) ||
                        (k === "earnings" && hasEPS)
                          ? "missing"
                          : ""
                      }
                    >
                      <Icon size={15} />
                      {labels[k]}
                      {k === "news" && onlyHeadlines
                        ? t(" · 仅媒体标题", " · Headlines only")
                        : k === "earnings" && hasEPS
                          ? t(" · 仅每股收益", " · EPS only")
                          : (pack.flags ?? []).includes(k)
                            ? t(" · 未核实", " · Unverified")
                            : " ✓"}
                    </span>
                  ))}
              </div>
            )}
          </>
          {pack && (pack.flags ?? []).length > 0 && (
            <p className="mb-muted">
              {(pack.flags ?? [])
                .map((k) =>
                  k === "calendar"
                    ? t(
                        "成交前没有查到已公布的下次财报日期，不推测日期。",
                        "No next earnings date was verified before this trade.",
                      )
                    : t("没有核实的", "No verified source for ") +
                      labels[k] +
                      t("。", "."),
                )
                .join(" ")}
            </p>
          )}
          {onlyHeadlines && (
            <p className="mb-muted">
              {t(
                "只有媒体标题，未作为公司公告提供给模型。",
                "Headlines alone were excluded from the model input.",
              )}
            </p>
          )}
          {hasEPS && (
            <p className="mb-muted">
              {t(
                "仅查到第三方历史每股收益，未核实营收、利润率和指引。",
                "Only third-party historical EPS was available. Revenue, margins and guidance are unverified.",
              )}
            </p>
          )}
          {!p.archived_at && (
            <div className="mb-actions">
              {!pack && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => run("sources")}
                >
                  {w.busy
                    ? t("正在查找公开资料…", "Gathering sources…")
                    : t("获取当时资料 · 免费", "Get historical sources · Free")}
                </button>
              )}
              {v.issue && v.can_recheck && (
                <button disabled={busy} onClick={() => run("analyze")}>
                  {t("本机复查原回答 · 免费", "Recheck saved reply · Free")}
                </button>
              )}
              {v.issue && canRun && !confirm && (
                <button
                  disabled={busy}
                  onClick={() => (configured ? setConfirm(true) : open(true))}
                >
                  {configured
                    ? t("重新生成 · 需另付费", "Generate again · Paid")
                    : t("设置密钥", "Set key")}
                </button>
              )}
              {v.issue && confirm && (
                <>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => run("analyze", true)}
                  >
                    {t("确认再计费一次", "Confirm another paid request")}
                  </button>
                  <button disabled={busy} onClick={() => setConfirm(false)}>
                    {t("取消", "Cancel")}
                  </button>
                </>
              )}
              {!v.issue && pack && canRun && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => (configured ? run("analyze") : open(true))}
                >
                  <Sparkles size={16} />
                  {w.busy
                    ? t("处理中…", "Working…")
                    : configured
                      ? t(
                          "生成中英文复盘 · 计费一次",
                          "Generate both languages · One paid call",
                        )
                      : t("设置 DeepSeek 密钥", "Set DeepSeek key")}
                </button>
              )}
              {!v.issue && pack && (pack.flags ?? []).length > 0 && (
                <button disabled={busy} onClick={() => run("sources")}>
                  {t("补查资料 · 免费", "Retry missing sources · Free")}
                </button>
              )}
              {pack && configured && (
                <button
                  className="textlink"
                  disabled={busy}
                  onClick={() => open(!settings)}
                >
                  {t("管理密钥", "Manage key")}
                </button>
              )}
            </div>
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
          {
            <p className="mb-muted">
              {!pack
                ? t(
                    "查询向公开来源发送代码和日期范围，不上传账户或交易文件。不调用模型。",
                    "The lookup sends a ticker and date range to public sources. No account data, trade files or model call.",
                  )
                : t(
                    "生成时发送公开摘要和相对仓位变化。摘要可能透露公司名称，不含账户、笔记、成交价或股数。思考模式已关闭。",
                    "Public excerpts may identify the issuer. Generation also sends relative changes, excluding account, journal, fill price and quantity. Thinking is off.",
                  )}
            </p>
          }
        </details>
      )}
      {memo && onlyHeadlines && (
        <small className="mb-muted">
          {t(
            "未核实的媒体标题没有参与判断。",
            "Unverified headlines were excluded.",
          )}
        </small>
      )}
      <Sources view={v} />
      {pack && (
        <details className="mb-payload">
          <summary>
            {memo
              ? t("模型输入与用量", "Model input and usage")
              : t("预览模型输入", "Preview model input")}
          </summary>
          {memo && (
            <p>
              {asDate(memo.created, true)} ET · {memo.model} ·{" "}
              {memo.input_tokens ?? "—"} / {memo.output_tokens ?? "—"}{" "}
              {t("输入 / 输出 tokens", "input / output tokens")}
            </p>
          )}
          <pre>{v.preview_json}</pre>
        </details>
      )}
      {memo && (
        <small className="mb-muted">
          {t(
            "这是对历史操作的看法，不是实时交易信号。",
            "A retrospective assessment of this decision, not a live signal.",
          )}
        </small>
      )}
    </section>
  );
}
