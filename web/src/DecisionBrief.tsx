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
  shares,
  money,
  useRead,
  useWrite,
  request,
  type Portfolio,
  type Schema,
} from "./api";
import { say as t, language } from "./language";
import { Pending, ErrorNote } from "./ui";
import "./brief.css";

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
}: {
  text: Schema["Assessment"];
  reconciled?: boolean;
  event?: string | null;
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
          <h3>{t("哪里做错了", "What went wrong")}</h3>
          <p>{text.mistake}</p>
        </div>
      </div>
      <div className="mb-why">
        <h3>{t("当时的市场怎么看", "Reading the market at the time")}</h3>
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
export function LatestReviews({
  p,
  rows,
}: {
  p: Portfolio;
  rows: Schema["MemoLink"][];
}) {
  const [first, ...rest] = rows;
  const link = (r: Schema["MemoLink"]) =>
    route(p.id, "review?decision=" + r.decision);
  if (!first) return null;
  return (
    <section className="card mb-review memo-latest">
      <div className="mb-cap">
        <div className="mb-meta">
          <Sparkles size={16} /> {first.symbol} · {labels[first.kind]}{" "}
          {shares(first.shares)}{" "}
          {t("股", Number(first.shares) === 1 ? "share" : "shares")} ·{" "}
          {money(Number(first.price))} · {asDate(first.at, true)} ET
        </div>
        <small>
          {t("最近复盘 · DeepSeek Flash", "Latest review · DeepSeek Flash")}
        </small>
      </div>
      <Assessment text={first[language]} reconciled={first.price_reconciled} />
      <a className="textlink" href={link(first)}>
        {t("查看判断依据与完整复盘", "Trade and sources")}{" "}
        <ChevronRight size={16} />
      </a>
      {rest.length > 0 && (
        <details className="mb-payload">
          <summary>{t("更早的复盘", "Earlier reviews")}</summary>
          {rest.map((r) => (
            <a key={r.decision} href={link(r)}>
              <small>
                {r.symbol}　·　{asDate(r.at, true)} ET
              </small>
              <b>{r[language].verdict}</b>
              <ChevronRight size={16} />
            </a>
          ))}
        </details>
      )}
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
              {labels[s.kind]} · {s.provider} · {asDate(s.published, true)} ET{" "}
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
export function DecisionBrief({
  p,
  id,
  draft,
}: {
  p: Portfolio;
  id: string;
  draft: (value: string) => void;
}) {
  const url = base(p.id) + "/decisions/" + id + "/brief";
  const read = useRead<View>(url, p.id, p.data_version);
  const [current, update] = useState<View | null>(null),
    [settings, open] = useState(false),
    [changed, ready] = useState<boolean | null>(null);
  const [changing, wait] = useState(false),
    [issue, setIssue] = useState("");
  const key = useRef<HTMLInputElement>(null);
  const w = useWrite(p.id);
  const v = current ?? read.data;
  if (!v)
    return read.error ? (
      <section className="card mb-review">
        <h2>
          {t("这笔成交暂时无法生成复盘", "Review unavailable for this trade")}
        </h2>
        <ReviewError error={read.error} />
        <p className="mb-muted">
          {t(
            "请核对成交时间、先后顺序和持仓是否完整。仍可查看下方成交明细和记录笔记。",
            "Check the execution time, sequence and position history. Details and journal remain available below.",
          )}
        </p>
        <button className="textlink" onClick={read.retry}>
          {t("重新读取", "Retry")}
        </button>
      </section>
    ) : (
      <Pending retry={read.retry} />
    );
  const { memo, pack, scene } = v;
  const text = memo?.[language];
  const configured = changed ?? v.configured;
  const busy = w.busy || changing;
  const canRun = pack?.sources?.some(
    (s) => s.kind === "earnings" || s.kind === "market",
  );
  function run(path: "sources" | "analyze") {
    if (!v || busy) return;
    void w.send<View>(
      url + "/" + path,
      { signature: v.signature, consent: true },
      (r) => {
        update(r);
        open(false);
        ready(null);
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
          {memo ? "DeepSeek Flash" : t("单笔复盘", "Trade review")} ·{" "}
          {labels[scene.kind]}
        </div>
        <small>
          {t("判断时点 ", "As of ")}
          {asDate(scene.cut, true)} ET
        </small>
      </div>
      {text && memo ? (
        <>
          <Assessment
            text={text}
            reconciled={memo.price_reconciled}
            event={pack?.sources?.find((s) => s.kind === "calendar")?.event}
          />
          <div className="mb-cap">
            <small>
              <Check size={14} />
              {t(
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
      ) : (
        <>
          <h2>
            {pack
              ? t("这笔交易值得做吗？", "Was this decision justified?")
              : t("回到下单那一刻", "Return to the moment of execution")}
          </h2>
          <p className="mb-intro">
            {pack
              ? t(
                  "结合已有的公开资料，判断这笔操作哪里做得好、哪里有问题，当时怎么处理更合适。",
                  "Review what worked, what went wrong, the market context and a specific alternative.",
                )
              : t(
                  "先核对当时已知的行情、财报和新闻。只复盘这一笔，不使用事后的涨跌给决定打分。",
                  "Check what was public at the time. This review evaluates one decision without using later returns.",
                )}
          </p>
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
                    className={(pack.flags ?? []).includes(k) ? "missing" : ""}
                  >
                    <Icon size={15} />
                    {labels[k]}
                    {(pack.flags ?? []).includes(k)
                      ? t(" · 缺少", " · Missing")
                      : " ✓"}
                  </span>
                ))}
            </div>
          )}
        </>
      )}
      {pack && (pack.flags ?? []).length > 0 && (
        <p className="mb-muted">
          {t("资料不全，以下方面无法核实。", "Not verified for this review. ")}
          {(pack.flags ?? []).map((k) => labels[k]).join(" / ")}
        </p>
      )}
      {!p.archived_at && !memo && (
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
          {pack && canRun && (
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
          {pack && (pack.flags ?? []).length > 0 && (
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
      {!memo && (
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
