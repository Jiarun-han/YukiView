import { lazy, Suspense, useRef } from "react";
import { displayCode } from "./language";
import { say as localize } from "./language";
import { Insights } from "./Insights";
import { say } from "./language";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Clock3,
  BookOpen,
  CheckCircle2,
  Paperclip,
  AlertCircle,
  Plus,
} from "lucide-react";
import {
  route,
  dayWindow,
  query,
  money,
  shares,
  base,
  asDate,
  pretty,
  useRead,
  useWrite,
  type Schema,
} from "./api";
import { SymbolTag, type Screen, ErrorNote, Empty, Pending, Panel } from "./ui";
import "./review.css";
import "./brief.css";
import { tradeName } from "./positionView";
import { Highlights, Journal, TradeAnalysis } from "./TradeAnalysis";
const DecisionBrief = lazy(() =>
  import("./DecisionBrief").then((m) => ({ default: m.DecisionBrief })),
);

export function Opportunities({ p, params }: Screen) {
  const [status, setStatus] = useState(params.get("status") || "pending"),
    [detail, show] = useState(params.get("item") || ""),
    [until, later] = useState(""),
    [reason, explain] = useState("");
  const [cursor, setCursor] = useState("");
  const root = base(p.id) + "/reviews";
  const q = useRead<Schema["Queue"]>(
    root + "?status=" + status + "&cursor=" + cursor,
    p.id,
  );
  const info = useRead<Schema["ReviewDetail"]>(
    detail ? root + "/" + detail : "",
    p.id,
  );
  const doc = useRead<Schema["Document"]>(
    info.data && ["earnings", "notice"].includes(info.data.rule)
      ? base(p.id) + "/evidence/" + info.data.source_id
      : "",
    p.id,
  );
  const w = useWrite(p.id);
  const act = (action: string) =>
    w.send(
      root + "/" + detail + "/actions",
      {
        action,
        version: info.data?.version,
        reason: reason || null,
        until:
          action === "snooze" && until ? new Date(until).toISOString() : null,
      },
      () => {
        show("");
        q.retry();
      },
    );
  return (
    <div className="research">
      <div className="heading">
        <div>
          <h1>{localize("待办与提醒", "Opportunities")}</h1>
          <p>
            {localize(
              "复查交易习惯、事件和自定义提醒。",
              "Review trading habits, events and your own checkpoints.",
            )}
          </p>
        </div>
        <a className="primary" href={route(p.id, "theses")}>
          <Plus />
          {localize("添加研究", "Add research")}
        </a>
      </div>
      <div className="bar">
        <select
          aria-label={localize("复核状态", "Review status")}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setCursor("");
          }}
        >
          {["pending", "snoozed", "completed", "ignored"].map((x) => (
            <option key={x} value={x}>
              {pretty(x)}
            </option>
          ))}
        </select>
        <span>
          {q.data?.item_count || 0}
          {localize(" 项 · ", " items · ")}
          {q.data?.card_count || 0}{" "}
          {q.data?.card_count === 1
            ? localize("个标的", "symbol")
            : localize("个标的", "symbols")}
        </span>
        <button onClick={q.retry}>{localize("刷新", "Refresh")}</button>
      </div>
      {!q.data ? (
        <Pending error={q.error} retry={q.retry} />
      ) : !q.data.items.length ? (
        <Empty>
          {localize("暂无 ", "No ")}
          {displayCode(status)}
          {localize(
            " 项复核。新公告和到期笔记将在这里出现。",
            " reviews. New releases and due notes appear here.",
          )}
        </Empty>
      ) : (
        q.data.items.map((c) => (
          <section className="card block" key={c.symbol}>
            <div className="bar">
              <h2>{c.symbol}</h2>
              <a
                className="textlink"
                href={route(p.id, "review?symbol=" + c.symbol)}
              >
                {localize("复盘交易 ", "Review trades ")}
                <ArrowUpRight />
              </a>
            </div>
            {c.children.map((i) => (
              <div key={i.id} className="row">
                <Clock3 />
                <div className="grow">
                  <small>
                    {(
                      {
                        earnings: localize("财报发布", "Earnings release"),
                        price: localize("价格变动", "Price change"),
                        notice: localize("公司公告", "Filing"),
                        habit: localize("交易教练", "Trading coach"),
                      } as Record<string, string>
                    )[i.rule] ?? localize("投资判断到期", "Thesis due")}{" "}
                    · {asDate(i.snoozed_until || i.event_at, true)}
                  </small>
                  {i.reason}
                </div>
                <button
                  onClick={() => {
                    show(i.id);
                    later("");
                    explain("");
                  }}
                >
                  {localize("查看", "Inspect")}
                </button>
              </div>
            ))}
          </section>
        ))
      )}
      {cursor && (
        <button onClick={() => setCursor("")}>
          {localize("首页", "First page")}
        </button>
      )}
      {q.data?.next_cursor && (
        <button onClick={() => setCursor(q.data?.next_cursor || "")}>
          {localize("下一页", "Next")}
        </button>
      )}
      {detail && (
        <Panel
          title={localize("复核事项", "Review item")}
          close={() => show("")}
        >
          {!info.data ? (
            <Pending error={info.error} />
          ) : (
            <>
              <h2>
                {info.data.symbol} · {info.data.reason}
              </h2>
              <p>{doc.data?.body}</p>
              {info.data.related_decisions[0] && (
                <a
                  className="textlink"
                  href={route(
                    p.id,
                    "review?decision=" + info.data.related_decisions[0],
                  )}
                >
                  {localize("查看相关成交", "View related trade")}
                </a>
              )}
              {info.data.actions.map((a, i) => (
                <p key={i}>
                  {String(a.action)} · {String(a.reason || "")}{" "}
                  {asDate(String(a.at), true)}
                </p>
              ))}
              {status === "pending" && !p.archived_at && (
                <>
                  <label>
                    {localize("复核笔记", "Review note")}
                    <input
                      value={reason}
                      onChange={(e) => explain(e.target.value)}
                      placeholder={localize("忽略时必填", "Required to ignore")}
                    />
                  </label>
                  <div className="bar">
                    <button
                      className="primary"
                      disabled={w.busy}
                      onClick={() => act("complete")}
                    >
                      {localize("完成", "Complete")}
                    </button>
                    <button
                      disabled={w.busy || !reason.trim()}
                      onClick={() => act("ignore")}
                    >
                      {localize("忽略", "Ignore")}
                    </button>
                  </div>
                  <label>
                    {localize(
                      "提醒时间 · 本地时间",
                      "Remind me at · local time",
                    )}
                    <input
                      type="datetime-local"
                      value={until}
                      onChange={(e) => later(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={!until || w.busy}
                    onClick={() => act("snooze")}
                  >
                    {localize("稍后提醒", "Snooze")}
                  </button>
                  <ErrorNote error={w.error} />
                </>
              )}
            </>
          )}
        </Panel>
      )}
    </div>
  );
}
export function Notebook({ p, params }: Screen) {
  const [symbol, pick] = useState(params.get("symbol") || "");
  const [editing, set] = useState<"new" | "evidence" | Schema["Thesis"] | null>(
    null,
  );
  const [kind, change] = useState("thesis");
  const root = base(p.id);
  const [history, showHistory] = useState(false);
  const clean = symbol.trim();
  const valid = /^[A-Z][A-Z.-]{0,15}$/.test(clean);
  const notes = useRead<Schema["Notes"]>(
    clean && !valid
      ? ""
      : root +
          "/theses" +
          query({ history: history ? "true" : "", symbol: clean }),
    p.id,
  );
  const target = params.get("decision");
  const linked = target && clean === params.get("symbol") ? target : null;
  const w = useWrite(p.id);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) || "").trim();
    const body = get("body"),
      review_at = get("review_at")
        ? new Date(get("review_at")).toISOString()
        : null,
      condition = get("condition") || null;
    const done = () => {
      set(null);
      notes.retry();
      if (editing === "evidence")
        location.hash = route(p.id, "review?symbol=" + symbol);
    };
    if (editing === "evidence") {
      const day = get("published_at").length === 10;
      w.send(
        root + "/evidence",
        {
          symbol,
          body,
          label: get("label"),
          kind: get("kind"),
          evidence_key: get("key"),
          source_ref: get("source"),
          published_at: get("published_at"),
          precision: day ? "day" : "second",
          supersedes_id: get("prior") || null,
        },
        done,
      );
    } else if (editing === "new")
      w.send(
        root + "/theses",
        {
          symbol,
          kind,
          body,
          condition,
          review_at,
          decision_id: linked,
        },
        done,
      );
    else if (editing)
      w.send(
        root + "/theses/" + editing.id + "/versions",
        {
          version: editing.version,
          action: "revise",
          body,
          review_at,
          condition,
        },
        done,
      );
  };
  const prev = typeof editing === "object" ? editing : null;
  return (
    <div className="research">
      <div className="heading">
        <div>
          <h1>{localize("投资笔记", "Investment notes")}</h1>
          <p>
            {localize(
              "默认显示当前账户的有效笔记。事后记录会单独标明，可以返回对应的成交复盘。",
              "Active notes for this account. Hindsight entries are marked and link back to the trade.",
            )}
          </p>
        </div>
      </div>
      <div className="bar">
        <input
          aria-label={localize("笔记标的", "Note symbol")}
          placeholder={localize(
            "全部股票 · 按代码筛选",
            "All stocks · Filter by symbol",
          )}
          maxLength={16}
          value={symbol}
          onChange={(e) => {
            pick(e.target.value.toUpperCase().trim());
            w.clearError();
          }}
        />
        {symbol && (
          <button
            className="textlink"
            onClick={() => {
              pick("");
              w.clearError();
            }}
          >
            {localize("全部股票", "All stocks")}
          </button>
        )}
        <button aria-pressed={history} onClick={() => showHistory(!history)}>
          {history
            ? localize("只看有效笔记", "Active notes only")
            : localize(
                "包含旧版本和已关闭笔记",
                "Include revisions and closed notes",
              )}
        </button>
        {!p.archived_at && (
          <>
            <button disabled={!valid || w.busy} onClick={() => set("evidence")}>
              <Paperclip />
              {localize("添加依据", "Add evidence")}
            </button>
            <button
              disabled={!valid || w.busy}
              className="primary"
              onClick={() => {
                change("thesis");
                set("new");
              }}
            >
              <Plus />
              {localize("新建笔记", "New note")}
            </button>
          </>
        )}
      </div>
      {linked && (
        <p>
          {localize("本次新笔记将关联这笔 ", "New note linked to  ")}
          {clean}
          {localize(" 成交。", "  trade.")}
          <a
            className="textlink"
            href={route(p.id, "review?decision=" + linked)}
          >
            {localize("返回复盘 →", "Return to review →")}
          </a>
        </p>
      )}
      <ErrorNote error={w.error} />
      {clean && !valid ? (
        <Empty>
          {localize(
            "股票代码应以字母开头，仅用字母、点和短横线。",
            "Start with a letter. Use letters, dots and hyphens only.",
          )}
        </Empty>
      ) : !notes.data ? (
        <Pending error={notes.error} retry={notes.retry} />
      ) : (
        !notes.data.items.length && (
          <Empty>
            {clean
              ? localize("没有匹配的笔记。", "No matching notes.")
              : localize(
                  "还没有有效笔记。输入股票代码来新建笔记，或从成交复盘中保存记录。",
                  "No active notes. Enter a ticker or save a note from a review.",
                )}
          </Empty>
        )
      )}
      {notes.data?.items.map((n, _idx, all) => {
        const latest = all.find((x) => x.note_key === n.note_key) === n;
        return (
          <section className="card block" key={n.id}>
            <div className="bar">
              <b>
                {n.symbol} ·{" "}
                {n.kind === "recollection"
                  ? localize("事后记录", "Hindsight")
                  : localize("投资判断", "Investment thesis")}
              </b>
              <small>
                v{n.version} · {asDate(n.recorded_at, true)}{" "}
                {n.closed_at ? "· Closed" : !latest ? "· Historical" : ""}
              </small>
            </div>
            <p style={{ whiteSpace: "pre-wrap" }}>{n.body}</p>
            {n.decision_id && (
              <a
                className="textlink"
                href={route(
                  p.id,
                  "review" +
                    query({
                      decision: n.decision_id,
                      symbol: n.symbol,
                      view: n.kind === "recollection" ? "later" : "then",
                    }),
                )}
              >
                {localize("查看关联成交 →", "View linked trade →")}
              </a>
            )}
            {n.condition && (
              <p>
                {localize("复核条件 · ", "Review if · ")}
                {n.condition}
              </p>
            )}
            {n.review_at && (
              <small>
                {localize("到期 ", "Due ")}
                {asDate(n.review_at, true)} ET
              </small>
            )}
            {latest && !n.closed_at && !p.archived_at && (
              <div className="bar">
                <button
                  onClick={() => {
                    set(n);
                    change(n.kind);
                  }}
                >
                  {localize("修订", "Revise")}
                </button>
                <button
                  onClick={() =>
                    w.send(
                      root + "/theses/" + n.id + "/versions",
                      { action: "close", version: n.version },
                      notes.retry,
                    )
                  }
                >
                  {localize("关闭笔记", "Close note")}
                </button>
              </div>
            )}
          </section>
        );
      })}
      {editing && (
        <Panel
          title={
            (editing === "evidence"
              ? localize("新建依据", "New evidence")
              : prev
                ? localize("修订笔记", "Revise note")
                : localize("新建笔记", "New note")) +
            " · " +
            symbol
          }
          close={() => set(null)}
        >
          <form onSubmit={submit}>
            {editing === "evidence" ? (
              <>
                <label>
                  {localize("事件", "Event")}
                  <select name="kind">
                    <option value="earnings">
                      {localize("财报", "Earnings")}
                    </option>
                    <option value="notice">{localize("公告", "Notice")}</option>
                  </select>
                </label>
                <label>
                  {localize("标题", "Title")}
                  <input required name="label" />
                </label>
                <label>
                  {localize("固定文档标识", "Stable document key")}
                  <input
                    required
                    name="key"
                    placeholder={localize("季度财报", "quarterly-release")}
                  />
                </label>
                <label>
                  {localize("来源网址", "Source URL")}
                  <input required name="source" placeholder="https://…" />
                </label>
                <label>
                  {localize(
                    "发布日 · ISO 日期或含时区的时间",
                    "Published · ISO date or time with offset",
                  )}
                  <input
                    name="published_at"
                    required
                    placeholder="2026-03-10T16:05:00-04:00"
                  />
                </label>
                <label>
                  {localize(
                    "前一版本编号（可选）",
                    "Prior version ID · optional",
                  )}
                  <input name="prior" />
                </label>
              </>
            ) : (
              <>
                <label>
                  {localize("记录类型", "Record type")}
                  <select
                    value={kind}
                    disabled={!!prev}
                    onChange={(e) => change(e.target.value)}
                  >
                    <option value="thesis">
                      {localize("投资判断", "Investment thesis")}
                    </option>
                    <option value="recollection">
                      {localize("事后补记", "Later recollection")}
                    </option>
                  </select>
                </label>
                {kind === "thesis" && (
                  <>
                    <label>
                      {localize("复核条件", "Review condition")}
                      <input
                        name="condition"
                        defaultValue={prev?.condition || ""}
                        required
                      />
                    </label>
                    <label>
                      {localize(
                        "复核时间 · 本地时间",
                        "Review at · local time",
                      )}
                      <input
                        type="datetime-local"
                        name="review_at"
                        defaultValue={
                          prev?.review_at ? localInput(prev.review_at) : ""
                        }
                      />
                    </label>
                  </>
                )}
              </>
            )}
            <label>
              {localize("正文", "Text")}
              <textarea
                required
                name="body"
                maxLength={4000}
                defaultValue={prev?.body}
                rows={5}
              />
            </label>
            <ErrorNote error={w.error} />
            <button className="primary" disabled={w.busy}>
              {localize("保存", "Save")}
            </button>
          </form>
        </Panel>
      )}
    </div>
  );
}
function localInput(s: string) {
  const d = new Date(s);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
// Keep the return point in this tab only, scoped to this ledger and filter.
let reviewReturn: { filter: string; id: string; offset: number } | undefined;
export function Assistant({ p, params }: Screen) {
  const [stats, setStats] = useState(false);

  const [symbol, setSymbol] = useState(params.get("symbol") || "");
  const cursor = params.get("cursor") || "";
  const did = params.get("decision");
  const fromCoach = params.get("from") === "coach";
  const date = params.get("day") || "";
  const day =
    /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
      ? date
      : "";
  const list = useRead<Schema["Page_Event_"]>(
    did
      ? ""
      : base(p.id) +
          "/decisions" +
          query({
            limit: "25",
            symbol,
            cursor,
            ...(day ? dayWindow(day) : {}),
          }),
    p.id,
    p.data_version,
  );
  const idx = useRead<Schema["ReviewIndex"]>(
    did || !stats ? "" : base(p.id) + "/review-index" + query({ symbol, day }),
    p.id,
    p.data_version,
  );
  const filter = JSON.stringify([p.id, p.data_version, day, symbol, cursor]);
  useEffect(() => {
    const saved = reviewReturn;
    if (did || !list.data || !saved || saved.filter !== filter) return;
    const row = document.querySelector(
      '[data-review-row="' + CSS.escape(saved.id) + '"]',
    );
    if (row) {
      window.scrollBy(0, row.getBoundingClientRect().top - saved.offset);
      reviewReturn = undefined;
    }
  }, [did, filter, list.data]);
  if (did)
    return (
      <Inspect
        key={[p.id, p.data_version, did, params.toString()].join("/")}
        p={p}
        id={did}
        back={
          fromCoach
            ? route(
                p.id,
                "coach" + query({ day, topic: params.get("topic") || "" }),
              )
            : route(p.id, "review" + query({ day, symbol, cursor }))
        }
        initial={params.get("run") || ""}
        initialView={params.get("view") || "then"}
      />
    );
  return (
    <div className="research">
      <div className="heading">
        <div>
          <h1>{localize("AI 复盘", "AI review")}</h1>
          <p>
            {localize(
              "点开成交查看个人习惯与已保存的 AI 判断。只有确认生成新报告才计费。",
              "Open any order to see your trading habits and saved AI report. Only confirmed generation is billed.",
            )}
          </p>
        </div>
        <a className="button" href={route(p.id, "coach")}>
          {localize("查看整体交易习惯", "All trading habits")}
          <ArrowUpRight size={16} />
        </a>
      </div>
      <section className="card block review-list">
        <div className="bar">
          <h2>
            {day || symbol
              ? localize("筛选的成交", "Filtered fills")
              : localize("全部成交", "All fills")}
          </h2>
          {day && (
            <div className="review-date">
              <Clock3 />
              {asDate(day)}
              {localize(" · 美东", " · ET")}{" "}
              <a
                className="textlink"
                href={route(p.id, "review" + query({ symbol }))}
              >
                {localize("全部日期", "All dates")}
              </a>
            </div>
          )}
          <input
            aria-label={localize("按标的查找委托", "Find order by symbol")}
            placeholder={localize("搜索股票代码", "Search ticker")}
            value={symbol}
            onChange={(e) => {
              const next = e.target.value.trim().toUpperCase();
              if (cursor) {
                location.hash = route(
                  p.id,
                  "review" + query({ symbol: next, day }),
                );
              } else {
                setSymbol(next);
                history.replaceState(
                  history.state,
                  "",
                  route(p.id, "review" + query({ symbol: next, day })),
                );
              }
            }}
          />
          <input
            aria-label={localize("选择成交日期", "Trade date")}
            type="date"
            value={day}
            onChange={(e) =>
              (location.hash = route(
                p.id,
                "review" + query({ symbol, day: e.target.value }),
              ))
            }
          />
          {(symbol || day) && (
            <button
              className="textlink"
              onClick={() => {
                setSymbol("");
                location.hash = route(p.id, "review");
              }}
            >
              {localize("清除筛选", "Clear filters")}
            </button>
          )}
        </div>
        {!list.data ? (
          <Pending error={list.error} retry={list.retry} />
        ) : !list.data.items.length ? (
          <Empty>
            {symbol || day || cursor ? (
              <>
                {localize("没有匹配的委托。", "No matching orders.")}{" "}
                <a href={route(p.id, "review")} onClick={() => setSymbol("")}>
                  {localize("查看全部委托", "Show all orders")}
                </a>
              </>
            ) : (
              <>
                {localize(
                  "这个组合还没有交易。",
                  "No trades in this portfolio yet.",
                )}{" "}
                <a href={route(p.id, "imports")}>
                  {localize("导入交易记录", "Import trades")} →
                </a>
              </>
            )}
          </Empty>
        ) : (
          list.data.items.map((x) => (
            <div
              className="row review-order review-pick-row"
              key={x.id}
              data-review-row={x.id}
            >
              <div className="review-symbol">
                <SymbolTag symbol={x.symbol} />
                <span className="rv-action">{tradeName(x)}</span>
              </div>
              <div className="execution-date">
                {asDate(x.first_at || x.trade_date, !!x.first_at)}
                {idx.data?.realized[x.id] != null ? (
                  <small
                    className={
                      Number(idx.data.realized[x.id]) < 0
                        ? "red"
                        : Number(idx.data.realized[x.id]) > 0
                          ? "green"
                          : ""
                    }
                  >
                    {idx.data.statement
                      ? localize("本笔净盈亏", "Net P&L")
                      : localize("本笔毛盈亏", "Gross P&L")}{" "}
                    {money(Number(idx.data.realized[x.id]))}
                  </small>
                ) : x.side !== "BUY" && idx.data ? (
                  <small>{localize("盈亏待核对", "P&L pending")}</small>
                ) : null}
              </div>
              <div className="review-execution">
                <b className={x.side === "BUY" ? "green" : "red"}>
                  {displayCode(x.side)}
                </b>{" "}
                {shares(x.filled_quantity)}
                {localize(
                  " 股",
                  Number(x.filled_quantity) === 1 ? " share" : " shares",
                )}{" "}
                <span>× {money(Number(x.avg_price))}</span>
              </div>
              <div className="position-delta">
                <small>{localize("持仓", "Position")}</small>
                {shares(x.before_quantity)} → {shares(x.after_quantity)}
              </div>
              <div
                className="review-record"
                data-state={x.review_record ?? "unavailable"}
              >
                {x.review_record === "saved"
                  ? localize("有历史原答", "Saved reply")
                  : x.review_record === "attempt"
                    ? localize("有请求记录", "Request on file")
                    : x.review_record === "none"
                      ? localize("暂无原答", "No reply")
                      : null}
              </div>
              <a
                className="button"
                aria-label={localize("复盘委托", "Review order")}
                onClick={(e) => {
                  const row = e.currentTarget.closest("[data-review-row]");
                  if (row)
                    reviewReturn = {
                      filter,
                      id: x.id,
                      offset: row.getBoundingClientRect().top,
                    };
                }}
                href={route(
                  p.id,
                  "review" + query({ decision: x.id, day, symbol, cursor }),
                )}
              >
                {localize("复盘", "Review")}
                <ArrowUpRight />
              </a>
            </div>
          ))
        )}
      </section>
      {cursor && (
        <a
          className="button"
          href={route(p.id, "review" + query({ symbol, day }))}
        >
          {localize("首页", "First page")}
        </a>
      )}
      {list.data?.next_cursor && (
        <a
          className="button"
          href={route(
            p.id,
            "review" + query({ symbol, day, cursor: list.data.next_cursor }),
          )}
        >
          {localize("下一页", "Next")}
        </a>
      )}
      <div className="mb-tools">
        <button
          className="textlink mb-show"
          aria-expanded={stats}
          onClick={() => setStats(!stats)}
        >
          {stats
            ? localize("收起统计与历史核对", "Hide account analysis")
            : localize("查看账户统计与历史核对", "Show account analysis")}
        </button>
      </div>
      {!!idx.data?.recent?.length && (
        <details>
          <summary>
            {say("历史证据核对记录", "Previous evidence checks")}
          </summary>
          <Recent
            items={idx.data.recent}
            pid={p.id}
            day={day}
            symbol={symbol}
          />
        </details>
      )}
      {idx.data && (
        <Highlights book={idx.data} pid={p.id} day={day} symbol={symbol} />
      )}
      {idx.error && (
        <div className="rv-progress">
          {localize("暂时未取到盈亏明细。", "P&L detail unavailable.")}
          <button className="textlink" onClick={idx.retry}>
            {localize("重新加载", "Reload")}
          </button>
        </div>
      )}
    </div>
  );
}
function Recent({
  items,
  pid,
  day,
  symbol,
}: {
  items: Schema["RecentReview"][];
  pid: string;
  day: string;
  symbol: string;
}) {
  const [more, setMore] = useState(false);
  return (
    <section
      className="rv-recent card"
      aria-label={localize("最近复盘", "Recent checks")}
    >
      <div className="rv-title">
        <h2>
          <Clock3 size={16} />
          {localize(" 最近复盘", " Recent checks")}
        </h2>
        {items.length > 3 && (
          <button className="textlink" onClick={() => setMore(!more)}>
            {more
              ? localize("收起", "Collapse")
              : localize("展开最近 ", "Show last  ") +
                items.length +
                localize(" 笔", "  fills")}
          </button>
        )}
      </div>
      <div>
        {items.slice(0, more ? 6 : 3).map((x) => {
          const caption =
            x.status === "succeeded"
              ? x.mode === "local"
                ? localize("本地 AI", "Local AI")
                : localize("账本核算", "Ledger check")
              : x.status === "failed"
                ? localize("未完成，查看原因", "Incomplete · View reason")
                : localize("生成中", "Running");
          return (
            <a
              key={x.run}
              href={route(
                pid,
                "review" +
                  query({
                    decision: x.decision,
                    run: x.run,
                    view: x.view,
                    symbol,
                    day,
                  }),
              )}
            >
              <b>
                {x.symbol} ·{" "}
                {x.side === "BUY"
                  ? localize("买入", "Buy ")
                  : localize("卖出", "Sell")}
              </b>
              <ArrowUpRight size={14} />
              <small>
                {x.trade_date} ·{" "}
                {x.view === "later"
                  ? localize("事后回看", "In hindsight")
                  : localize("当时视角", "At the trade")}{" "}
                · {caption}
              </small>
            </a>
          );
        })}
      </div>
    </section>
  );
}
function Inspect({
  p,
  back,
  id,
  initial,
  initialView,
}: {
  p: Screen["p"];
  id: string;
  initial: string;
  back: string;
  initialView: string;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);
  const [expanded, expand] = useState(Boolean(initial));
  const [compare, setCompare] = useState(false);
  const draftRef = useRef<((text: string) => void) | null>(null);
  const [view, setView] = useState<"then" | "later">(
      initialView === "later" ? "later" : "then",
    ),
    [selected, select] = useState(initial),
    [rev, bump] = useState(0),
    [cursor, more] = useState("");
  const root = base(p.id),
    path = root + "/decisions/" + id;
  const order = useRead<Schema["EventDetail"]>(path, p.id);
  const packet = useRead<Schema["Packet"]>(
    expanded ? path + "/evidence?view=" + view : "",
    p.id,
    rev,
  );
  const runs = useRead<Schema["Page_RunOut_"]>(
    expanded ? path + "/review-runs?cursor=" + cursor : "",
    p.id,
    rev,
  );
  const current =
    runs.data?.items.find((x) => x.id === selected) ||
    runs.data?.items.find((x) => x.view === view);
  const run = useRead<Schema["RunOut"]>(
    expanded && selected ? root + "/review-runs/" + selected : "",
    p.id,
    rev,
  );
  const detail = useRead<Schema["AnalysisResult"]>(
    expanded ? path + "/analysis?view=" + view : "",
    p.id,
    p.data_version,
  );
  const selectedRun = selected ? run.data : current;
  const r =
    selectedRun?.decision_id === id && selectedRun.view === view
      ? selectedRun
      : undefined;
  const saved = !r?.stale ? r?.output?.analysis : null;
  const analysis = saved?.sales ? saved : (detail.data?.analysis ?? saved);
  function remember(v: string, runId = "") {
    const q = new URLSearchParams(location.hash.split("?")[1]);
    q.set("decision", id);
    q.set("view", v);
    if (runId) q.set("run", runId);
    else q.delete("run");
    history.replaceState(history.state, "", route(p.id, "review?" + q));
  }
  const changeView = (v: string) => {
    remember(v);
    w.clearError();

    setView(v === "later" ? "later" : "then");
    select("");
    count(0);
    more("");
  };
  const versionLabel = (record: Schema["RunOut"]) =>
    record.prompt_version === "review-v3-debrief"
      ? localize("交易分析", "Trade analysis")
      : record.prompt_version === "review-v2-ledger"
        ? localize("日常复盘", "Daily review")
        : record.prompt_version === "review-v1-no-examples"
          ? "C"
          : "A";

  const problems = runs.data?.items.filter(
    (x) =>
      x.view === view &&
      x.id !== r?.id &&
      (x.validation_status === "rejected" || x.feedback_count > 0),
  );
  const source =
    problems?.find((x) => x.id === r?.parent_run_id) ||
    problems?.find((x) => r && x.created_at < r.created_at);
  const w = useWrite(p.id);
  const working = r?.status === "queued" || r?.status === "running";
  const [polls, count] = useState(0);
  useEffect(() => {
    if (!working || polls >= 45) return;
    const t = setTimeout(() => {
      bump((v) => v + 1);
      count((v) => v + 1);
    }, 2000);
    return () => clearTimeout(t);
  }, [working, polls]);
  const o = order.data,
    e = packet.data;
  if (!o) return <Pending error={order.error} retry={order.retry} />;
  return (
    <div className="research order-sheet">
      <div className="heading">
        <div>
          <a className="textlink" href={back}>
            {back.includes("/coach")
              ? localize("← 返回交易教练", "← Back to coach")
              : localize("← 全部复盘", "← Back to reviews")}
          </a>
          <h1>
            {o.symbol} <span> / </span> {tradeName(o)}
            {localize("复盘", " review")}
          </h1>
          <p>
            {displayCode(o.side)} {o.filled_quantity}{" "}
            {Number(o.filled_quantity) === 1
              ? localize("股", "share")
              : localize("股", "shares")}
            {localize(" 成交价 $", " at $")}
            {o.avg_price} · {asDate(o.first_at || o.trade_date, !!o.first_at)}{" "}
            ET
            {o.before_quantity != null && o.after_quantity != null && (
              <>
                {" "}
                <span className="hold-move">
                  {localize("持仓", "Position")} {shares(o.before_quantity)} →{" "}
                  {shares(o.after_quantity)} {localize("股", "shares")}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="mb-navigation">
          <a
            className="button"
            href={route(p.id, "review" + query({ symbol: o.symbol }))}
          >
            {localize("切换同一股票的交易", "Other trades in this stock")}
          </a>
          <a className="button" href={route(p.id, "history?decision=" + id)}>
            {localize("查看成交明细", "View fill details")}
          </a>
        </div>
      </div>
      <Suspense
        fallback={
          <div role="status">
            {localize("正在读取这笔复盘…", "Opening trade review…")}
          </div>
        }
      >
        <DecisionBrief
          key={id + p.data_version}
          p={p}
          id={id}
          order={o}
          draft={(value) => {
            draftRef.current?.(value);
          }}
        />
      </Suspense>
      {!p.archived_at && (
        <section className="card mb-journal">
          <Journal
            draftRef={draftRef}
            key={o.id}
            p={p}
            o={o}
            onSave={() => bump((v) => v + 1)}
          />
        </section>
      )}
      <details
        className="mb-legacy"
        open={expanded}
        onToggle={(e) => expand(e.currentTarget.open)}
      >
        <summary>
          {localize(
            "成交明细、历史模拟与 TraceDance",
            "Execution details, replays and TraceDance",
          )}
        </summary>
        <section className="card rv-shell">
          <div className="rv-controls">
            {" "}
            <div className="switcher">
              {[
                ["then", "At the trade"],
                ["later", "In hindsight"],
              ].map(([k, v]) => (
                <button
                  key={k}
                  aria-pressed={view === k}
                  onClick={() => changeView(k)}
                  disabled={w.busy}
                >
                  <span>
                    {say(
                      k === "then"
                        ? localize("当时视角", "At the trade")
                        : localize("事后回看", "In hindsight"),
                      v,
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <small>
            {view === "then"
              ? say(
                  "只使用截至这笔成交时的记录。",
                  "Only records through this fill are used.",
                )
              : say(
                  "后来的结果单列，不用于推断当时的动机。",
                  "Later outcomes are shown separately.",
                )}
          </small>
          {expanded && analysis && (
            <details
              className="mb-comparison"
              open={compare}
              onToggle={(e) => setCompare(e.currentTarget.open)}
            >
              <summary>
                {localize(
                  "按历史成交对照与评测（未使用市场资料）",
                  "Ledger comparison and evaluation without market sources",
                )}
              </summary>
              {compare && (
                <Insights
                  p={p}
                  target={{ decision: id, view }}
                  onDraft={(s) => draftRef.current?.(s)}
                />
              )}
            </details>
          )}
          <ErrorNote error={w.error} />
          {(run.error || runs.error || detail.error) && (
            <div className="rv-recover" role="alert">
              <div>{run.error || runs.error || detail.error}</div>
              <button
                onClick={() => {
                  run.retry();
                  runs.retry();
                  detail.retry();
                  count(0);
                }}
              >
                {localize("重新读取复盘", "Reload review")}
              </button>
              {selected && (
                <button onClick={() => changeView(view)}>
                  {localize("返回最新复盘", "Latest review")}
                </button>
              )}
            </div>
          )}
          {selected && run.data && !r && (
            <div className="rv-recover" role="alert">
              {localize(
                "这份复盘与当前成交或视角不匹配。",
                "This review belongs to a different trade or view.",
              )}
              <button onClick={() => changeView(view)}>
                {localize("查看当前成交", "Current trade")}
              </button>
            </div>
          )}
          {r?.status === "succeeded" &&
            !r.stale &&
            r.output?.focus &&
            analysis && (
              <div className="rv-complete" role="status">
                <CheckCircle2 size={16} />{" "}
                <span>
                  {localize("历史本地复盘 · ", "Past local analysis · ")}
                  {asDate(r.finished_at || r.created_at, true)} ET
                </span>
                <button
                  type="button"
                  className="textlink"
                  onClick={() =>
                    document
                      .getElementById("review-insight")
                      ?.scrollIntoView({ block: "center" })
                  }
                >
                  {localize("查看分析 ↓", "View analysis ↓")}
                </button>
              </div>
            )}
          {working && (
            <div className="rv-progress" role="status">
              {polls >= 45 ? (
                <>
                  {localize("任务还没结束。", "Still running.")}
                  <button
                    className="textlink"
                    onClick={() => {
                      count(0);
                      bump((v) => v + 1);
                    }}
                  >
                    {localize("查看进度", "View progress")}
                  </button>
                </>
              ) : r.mode === "local" ? (
                localize(
                  "正在对照成交和历史记录，完成后会在这里显示模型解读。",
                  "Comparing fills with history. Analysis will appear here.",
                )
              ) : (
                localize("正在核对成交和笔记…", "Checking trades and notes…")
              )}
            </div>
          )}
          {r?.stale && r.output && (
            <details className="rv-archive">
              <summary>
                {localize(
                  "笔记或账本有更新 · 查看之前的记录",
                  "Notes or ledger changed · Previous result",
                )}
              </summary>
              <p>
                {localize("这是 ", "Historical version from  ")}
                {asDate(r.created_at, true)}
                {localize(
                  " ET 的历史版本。需要纳入新增笔记时，请切换到事后回看并重新生成。",
                  "  ET. For new notes, switch to hindsight and regenerate.",
                )}
              </p>
              {r.output.analysis && (
                <p>
                  {localize(
                    "当时记录的本轮已实现盈亏",
                    "Realized in this cycle ",
                  )}{" "}
                  {money(Number(r.output.analysis.cycle_realized))}
                  {localize("，最高持股", ", peak holding ")}{" "}
                  {shares(r.output.analysis.peak)}
                  {localize(" 股。", "  shares.")}
                  {r.output.focus && r.output.analysis.angles[r.output.focus]}
                </p>
              )}
              <p>
                {localize(
                  "原始引用保留在下方的复盘依据中。",
                  "Original citations are kept below.",
                )}
              </p>
            </details>
          )}
          {r?.status === "failed" && (
            <p className="alert" role="alert">
              {r.validation_status === "rejected"
                ? localize(
                    "模型的回答未通过证据核对，已隐藏。",
                    "Reply hidden because the evidence check failed.",
                  )
                : localize(
                    "上一次复盘没有完成。",
                    "Previous check incomplete.",
                  )}
              {analysis
                ? localize(
                    "下方仍可查看账本计算的结果。",
                    "Calculated results are still available below.",
                  )
                : ""}
              {localize("可重新生成。", "You can retry.")}
            </p>
          )}
          {analysis ? (
            <TradeAnalysis
              p={p}
              o={o}
              d={analysis}
              run={r}
              later={view === "later"}
              reviewLater={() => changeView("later")}
            />
          ) : detail.data ? (
            <p className="rv-progress">
              {localize(
                "这笔交易的完整成本或成交顺序还不能核实，暂不估算盈亏。可先查看成交明细和记录。",
                "The cost or execution order is unverified. Check fills and notes before estimating P&L.",
              )}
            </p>
          ) : detail.error ? null : (
            <Pending retry={detail.retry} />
          )}
        </section>
        <div className="study">
          <div>
            <section className="card block order-analysis">
              <h2>
                <BookOpen />
                {localize(" 复盘依据与反馈", " Evidence and feedback")}
              </h2>
              {!p.archived_at && (
                <button
                  className="primary generate"
                  disabled={
                    working ||
                    w.busy ||
                    !detail.data ||
                    !runs.data ||
                    (!!selected && !r)
                  }
                  onClick={() =>
                    w.send<Schema["Started"]>(
                      path + "/review-runs",
                      {
                        view,
                        mode: "fixed",
                        prompt: "baseline",
                        parent_run_id: r?.id || null,
                      },
                      (x) => {
                        select(x.id);
                        remember(view, x.id);
                        more("");
                        count(0);
                        bump((v) => v + 1);
                      },
                    )
                  }
                >
                  {working || w.busy
                    ? say("核对中…", "Checking…")
                    : say("核对证据", "Check evidence")}
                </button>
              )}
              <p>
                {say(
                  "此处单独核对本机证据引用，可向 TraceDance 报告问题。",
                  "Check local evidence citations separately and flag issues for TraceDance.",
                )}
              </p>
              {r && (
                <div className="answer">
                  <details key={"checks-" + r.id} open={!analysis}>
                    <summary>
                      {localize(
                        "查看引用、缺失资料与核对记录",
                        "Sources, missing records and checks",
                      )}
                    </summary>
                    <small>
                      {r.model_version}
                      {r.mode === "local" ? " · " + versionLabel(r) : ""} ·{" "}
                      {displayCode(r.status)}
                      {localize(" · 账本版本", " · ledger v")}
                      {r.data_version}
                      {localize(" · 委托版本", " · order v")}
                      {r.decision_version}
                    </small>
                    {r.stale && (
                      <p className="alert">
                        {localize(
                          "历史回答 · 记录已更新。",
                          "Historical answer · records have changed.",
                        )}
                      </p>
                    )}
                    {working && (
                      <p>
                        {localize(
                          "正在核对已冻结的证据…",
                          "Reviewing the frozen evidence…",
                        )}
                      </p>
                    )}
                    {r.status === "failed" && (
                      <p className="alert">
                        <AlertCircle />
                        {localize(" 已隐藏回答 ·", " Answer withheld ·")}{" "}
                        {r.error_code === "time"
                          ? localize(
                              "文档缺失或不在有效时间内",
                              "Missing or out-of-window document",
                            )
                          : pretty(r.error_code)}
                        {localize(
                          "。请核对原始记录或重试。",
                          ". Check the source records or retry.",
                        )}
                      </p>
                    )}
                    {r.output && (
                      <>
                        <div className="passed">
                          <CheckCircle2 />
                          {localize(" 证据核对通过", " Evidence checks passed")}
                        </div>
                        {r.output.facts.some((f) =>
                          f.text.startsWith("Position immediately after"),
                        ) && (
                          <p>
                            {localize(
                              "成交后的股数看本笔订单。对账余额对应券商报表日期，两者可能不同。",
                              "Shares after the order can differ from the broker balance on the reconciliation date.",
                            )}
                          </p>
                        )}
                        {(
                          [
                            "facts",
                            "user_records",
                            "unknowns",
                            "questions",
                          ] as const
                        ).map((k, i) => (
                          <section key={k}>
                            <h3>
                              {
                                [
                                  localize("已核实的事实", "Verified facts"),
                                  localize("个人记录", "Your records"),
                                  localize("缺失的依据", "Evidence gaps"),
                                  localize("跟进", "Follow-up"),
                                ][i]
                              }
                            </h3>
                            {r.output?.[k].length ? (
                              r.output[k].map((c, j) => (
                                <p key={j}>
                                  {k === "facts" &&
                                  c.citation_ids.length === 1 &&
                                  r.citations.some(
                                    (v) =>
                                      v.id === c.citation_ids[0] &&
                                      ["quality", "trade"].includes(v.kind),
                                  )
                                    ? c.text.replace(
                                        /: 1 shares\.$/,
                                        ": 1 share.",
                                      )
                                    : c.text}{" "}
                                  {c.citation_ids.map((a) => {
                                    const ref = r.citations.find(
                                      (f) => f.id === a,
                                    );
                                    return (
                                      ref && (
                                        <button
                                          key={a}
                                          className="textlink cite"
                                          title={ref.excerpt}
                                          onClick={() => {
                                            const el = document.getElementById(
                                              "ref-" + a,
                                            );
                                            if (
                                              el instanceof HTMLDetailsElement
                                            ) {
                                              el.open = true;
                                              el.scrollIntoView({
                                                block: "center",
                                              });
                                            }
                                          }}
                                        >
                                          [{ref.label}]
                                        </button>
                                      )
                                    );
                                  })}
                                </p>
                              ))
                            ) : (
                              <p>
                                {localize(
                                  "没有相关记录。",
                                  "No supporting record.",
                                )}
                              </p>
                            )}
                          </section>
                        ))}
                        {r.citations.map((c) => (
                          <details key={c.id} id={"ref-" + c.id}>
                            <summary>
                              {c.label} · {c.source_ref}
                            </summary>
                            <p>{c.excerpt}</p>
                            <small>
                              {asDate(c.available_at, c.precision === "second")}{" "}
                              ET
                            </small>
                          </details>
                        ))}
                      </>
                    )}
                    <div className="trace">
                      {localize("执行记录 · ", "Trace · ")}
                      {r.trace.join(" → ")} → {r.validation_status}
                    </div>
                  </details>
                  {(r.feedback_count > 0 ||
                    r.validation_status === "rejected") && (
                    <a
                      className="textlink"
                      href={route(p.id, "evaluations?run=" + r.id)}
                    >
                      {localize("在 TraceDance 中打开 ", "Open in TraceDance ")}
                      <ArrowUpRight />
                    </a>
                  )}
                  {source && r.output && (
                    <a
                      className="textlink"
                      href={route(
                        p.id,
                        "evaluations?run=" + source.id + "&step=results",
                      )}
                    >
                      {localize(
                        "查看上一版的问题与 TraceDance 回归结果 ",
                        "View the prior issue and TraceDance result ",
                      )}
                      <ArrowUpRight />
                    </a>
                  )}
                  {r.output && !p.archived_at && (
                    <Feedback
                      key={r.id}
                      run={r}
                      refresh={() => bump((v) => v + 1)}
                    />
                  )}
                </div>
              )}
              <button
                className="textlink"
                onClick={() => {
                  bump((v) => v + 1);
                  count(0);
                }}
              >
                {localize("刷新状态", "Refresh status")}
              </button>
            </section>
            <section className="card block">
              <h2>{localize("过往复盘", "Past checks")}</h2>
              {runs.data && !runs.data.items.length && (
                <p>
                  {localize(
                    "这笔成交还没有保存的复盘。",
                    "No saved evidence check for this fill.",
                  )}
                </p>
              )}
              {runs.data?.items.map((x) => (
                <button
                  className="run"
                  aria-pressed={x.id === r?.id}
                  key={x.id}
                  onClick={() => {
                    setView(x.view === "later" ? "later" : "then");
                    w.clearError();
                    remember(x.view, x.id);
                    select(x.id);
                    document
                      .querySelector(".rv-shell")
                      ?.scrollIntoView({ block: "start" });
                    count(0);
                  }}
                >
                  <b>
                    {x.mode === "fixed"
                      ? localize("账本核算", "Ledger check")
                      : localize("本地模型", "Local model")}{" "}
                    · {x.mode === "local" && versionLabel(x) + " · "}
                    {x.view === "then"
                      ? localize("当时视角", "At the trade")
                      : localize("事后回看", "In hindsight")}
                  </b>{" "}
                  {asDate(x.created_at, true)}
                  {localize(" 美东 ·", " ET ·")}{" "}
                  {x.status === "succeeded"
                    ? localize("已完成", "Complete")
                    : x.status === "failed"
                      ? localize("未完成", "Incomplete")
                      : x.status === "queued"
                        ? localize("排队中", "Queued")
                        : localize("生成中", "Running")}
                </button>
              ))}
              {cursor && (
                <button onClick={() => more("")}>
                  {localize("最新", "Latest")}
                </button>
              )}
              {runs.data?.next_cursor && (
                <button onClick={() => more(runs.data?.next_cursor || "")}>
                  {localize("更早", "Earlier")}
                </button>
              )}
            </section>
          </div>
          <div>
            <section className="card block execution">
              <div className="bar">
                <SymbolTag symbol={o.symbol} />
                <strong>
                  {displayCode(o.side)} · {shares(o.filled_quantity)}{" "}
                  {Number(o.filled_quantity) === 1
                    ? localize("股", "share")
                    : localize("股", "shares")}
                </strong>
              </div>
              <div className="order-balance">
                <span>
                  {localize("成交前", "Before")}
                  <b>{shares(o.before_quantity)}</b>
                </span>
                <span aria-hidden="true">→</span>
                <span>
                  {localize("成交后", "After")}
                  <b>{shares(o.after_quantity)}</b>
                </span>
              </div>
              {(o.sequence_uncertain || o.interleaved) && (
                <p>
                  {o.interleaved
                    ? localize(
                        "其他委托也影响了余额。",
                        "Other orders also affected the balance.",
                      )
                    : localize(
                        "日内成交顺序不确定。",
                        "Intraday order is uncertain.",
                      )}
                </p>
              )}
              <dl>
                <dt>{localize("平均成交价", "Average fill")}</dt>
                <dd>{money(Number(o.avg_price))}</dd>
                <dt>{localize("成交笔数", "Fill count")}</dt>
                <dd>{o.fills.length}</dd>
                <dt>{localize("首次成交 · 美东", "First fill · ET")}</dt>
                <dd>{asDate(o.first_at || o.trade_date, !!o.first_at)}</dd>
              </dl>
            </section>
            <section className="card block">
              <h2>
                <BookOpen />
                {localize(" 相关资料与笔记", " Related sources and notes")}
              </h2>
              <p>
                {localize("资料截止于 ", "Through  ")}
                {asDate(e?.cutoff, true)} ET
              </p>
              {!e ? (
                <Pending error={packet.error} retry={packet.retry} />
              ) : (
                <>
                  {[...e.public_evidence, ...e.later_evidence].map((a) => (
                    <div className="source" key={a.id}>
                      <small>
                        {e.later_evidence.includes(a)
                          ? localize("之后", "Later")
                          : localize("交易前", "Before trade")}{" "}
                        · {asDate(a.published_at, a.precision === "second")}{" "}
                        {a.late
                          ? localize("· 事后收集", "· Collected later")
                          : ""}
                      </small>
                      <b>
                        {a.label} · v{a.version}
                      </b>
                      <p>{a.body}</p>
                      <details>
                        <summary>{localize("来源", "Source")}</summary>
                        {a.source_ref}
                        <small>{a.id}</small>
                      </details>
                    </div>
                  ))}
                  {e.user_records.map((n) => (
                    <div className="source" key={n.id}>
                      <small>
                        {pretty(n.kind)} · {asDate(n.recorded_at, true)}
                      </small>
                      <p>{n.body}</p>
                    </div>
                  ))}
                  {!e.user_records.length &&
                    !e.public_evidence.length &&
                    !e.later_evidence.length && (
                      <p>
                        {localize(
                          "还没有与这笔成交相关的资料。",
                          "No related records yet.",
                        )}
                      </p>
                    )}
                  {[...new Set(e.exclusions)].map((x) => (
                    <small key={x}>
                      {localize("已排除 · ", "Excluded · ")}
                      {x}
                    </small>
                  ))}
                </>
              )}
              <a
                className="textlink"
                href={route(
                  p.id,
                  "theses?symbol=" + o.symbol + "&decision=" + id,
                )}
              >
                {localize("补充资料或回忆 ", "Add a source or recollection ")}
                <ArrowUpRight />
              </a>
            </section>
          </div>
        </div>
      </details>
    </div>
  );
}
function Feedback({
  run,
  refresh,
}: {
  run: Schema["RunOut"];
  refresh: () => void;
}) {
  const w = useWrite(run.portfolio_id);
  const [sent, set] = useState(false);
  return (
    <details>
      <summary>
        {localize("反馈问题 · ", "Flag a problem · ")}
        {run.feedback_count}
      </summary>
      {sent ? (
        <p>
          {localize("反馈已在本机保存。", "Feedback saved for local review.")}
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            w.send(
              base(run.portfolio_id) + "/review-runs/" + run.id + "/feedback",
              {
                category: f.get("category"),
                citation_id: f.get("citation") || null,
                comment: f.get("comment") || null,
              },
              () => {
                set(true);
                refresh();
              },
            );
          }}
        >
          <select aria-label={localize("问题", "Problem")} name="category">
            <option value="time">
              {localize("未来信息", "Future information")}
            </option>
            <option value="number">
              {localize("数字不正确", "Incorrect number")}
            </option>
            <option value="attribution">
              {localize("动机无依据", "Unsupported motive")}
            </option>
            <option value="other">{localize("其他", "Other")}</option>
          </select>
          <select name="citation" aria-label={localize("来源", "Source")}>
            <option value="">{localize("整份回答", "Entire answer")}</option>
            {run.citations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            name="comment"
            placeholder={localize("哪里不对？", "What went wrong?")}
          />
          <button disabled={w.busy}>
            {localize("提交反馈", "Submit feedback")}
          </button>
          <ErrorNote error={w.error} />
        </form>
      )}
    </details>
  );
}
