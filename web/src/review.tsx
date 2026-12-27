import { useEffect, useState, type FormEvent } from "react";
import {
  Sparkles,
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
import { tradeName } from "./positionView";
import { Highlights, Journal, TradeAnalysis } from "./TradeAnalysis";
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
          <h1>Opportunities</h1>
          <p>Review trading habits, events and your own checkpoints.</p>
        </div>
        <a className="primary" href={route(p.id, "theses")}>
          <Plus />
          Add research
        </a>
      </div>
      <div className="bar">
        <select
          aria-label="Review status"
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
          {q.data?.item_count || 0} items · {q.data?.card_count || 0}{" "}
          {q.data?.card_count === 1 ? "symbol" : "symbols"}
        </span>
        <button onClick={q.retry}>Refresh</button>
      </div>
      {!q.data ? (
        <Pending error={q.error} retry={q.retry} />
      ) : !q.data.items.length ? (
        <Empty>
          No {status} reviews. New releases and due notes appear here.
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
                Review trades <ArrowUpRight />
              </a>
            </div>
            {c.children.map((i) => (
              <div key={i.id} className="row">
                <Clock3 />
                <div className="grow">
                  <small>
                    {(
                      {
                        earnings: "Earnings release",
                        price: "Price change",
                        notice: "Filing",
                        habit: "Trading coach",
                      } as Record<string, string>
                    )[i.rule] ?? "Thesis due"}{" "}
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
                  Inspect
                </button>
              </div>
            ))}
          </section>
        ))
      )}
      {cursor && <button onClick={() => setCursor("")}>First page</button>}
      {q.data?.next_cursor && (
        <button onClick={() => setCursor(q.data?.next_cursor || "")}>
          Next
        </button>
      )}
      {detail && (
        <Panel title="Review item" close={() => show("")}>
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
                  View related trade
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
                    Review note
                    <input
                      value={reason}
                      onChange={(e) => explain(e.target.value)}
                      placeholder="Required to ignore"
                    />
                  </label>
                  <div className="bar">
                    <button
                      className="primary"
                      disabled={w.busy}
                      onClick={() => act("complete")}
                    >
                      Complete
                    </button>
                    <button
                      disabled={w.busy || !reason.trim()}
                      onClick={() => act("ignore")}
                    >
                      Ignore
                    </button>
                  </div>
                  <label>
                    Remind me at · local time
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
                    Snooze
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
          <h1>Investment notes</h1>
          <p>
            默认显示当前账户的有效笔记。事后记录会单独标明，可以返回对应的成交复盘。
          </p>
        </div>
      </div>
      <div className="bar">
        <input
          aria-label="Note symbol"
          placeholder="全部股票 · 按代码筛选"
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
            全部股票
          </button>
        )}
        <button aria-pressed={history} onClick={() => showHistory(!history)}>
          {history ? "只看有效笔记" : "包含旧版本和已关闭笔记"}
        </button>
        {!p.archived_at && (
          <>
            <button disabled={!valid || w.busy} onClick={() => set("evidence")}>
              <Paperclip />
              Add evidence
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
              New note
            </button>
          </>
        )}
      </div>
      {linked && (
        <p>
          本次新笔记将关联这笔 {clean} 成交。
          <a
            className="textlink"
            href={route(p.id, "review?decision=" + linked)}
          >
            返回复盘 →
          </a>
        </p>
      )}
      <ErrorNote error={w.error} />
      {clean && !valid ? (
        <Empty>股票代码应以字母开头，仅用字母、点和短横线。</Empty>
      ) : !notes.data ? (
        <Pending error={notes.error} retry={notes.retry} />
      ) : (
        !notes.data.items.length && (
          <Empty>
            {clean
              ? "没有匹配的笔记。"
              : "还没有有效笔记。输入股票代码来新建笔记，或从成交复盘中保存记录。"}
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
                {n.kind === "recollection" ? "事后记录" : "投资判断"}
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
                查看关联成交 →
              </a>
            )}
            {n.condition && <p>Review if · {n.condition}</p>}
            {n.review_at && <small>Due {asDate(n.review_at, true)} ET</small>}
            {latest && !n.closed_at && !p.archived_at && (
              <div className="bar">
                <button
                  onClick={() => {
                    set(n);
                    change(n.kind);
                  }}
                >
                  Revise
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
                  Close note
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
              ? "New evidence"
              : prev
                ? "Revise note"
                : "New note") +
            " · " +
            symbol
          }
          close={() => set(null)}
        >
          <form onSubmit={submit}>
            {editing === "evidence" ? (
              <>
                <label>
                  Event
                  <select name="kind">
                    <option value="earnings">Earnings</option>
                    <option value="notice">Notice</option>
                  </select>
                </label>
                <label>
                  Title
                  <input required name="label" />
                </label>
                <label>
                  Stable document key
                  <input required name="key" placeholder="quarterly-release" />
                </label>
                <label>
                  Source URL
                  <input required name="source" placeholder="https://…" />
                </label>
                <label>
                  Published · ISO date or time with offset
                  <input
                    name="published_at"
                    required
                    placeholder="2026-03-10T16:05:00-04:00"
                  />
                </label>
                <label>
                  Prior version ID · optional
                  <input name="prior" />
                </label>
              </>
            ) : (
              <>
                <label>
                  Record type
                  <select
                    value={kind}
                    disabled={!!prev}
                    onChange={(e) => change(e.target.value)}
                  >
                    <option value="thesis">Investment thesis</option>
                    <option value="recollection">Later recollection</option>
                  </select>
                </label>
                {kind === "thesis" && (
                  <>
                    <label>
                      Review condition
                      <input
                        name="condition"
                        defaultValue={prev?.condition || ""}
                        required
                      />
                    </label>
                    <label>
                      Review at · local time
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
              Text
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
              Save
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
export function Assistant({ p, params }: Screen) {
  const [symbol, setSymbol] = useState(params.get("symbol") || "");
  const [cursor, setCursor] = useState("");
  const did = params.get("decision");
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
  );
  const idx = useRead<Schema["ReviewIndex"]>(
    did ? "" : base(p.id) + "/review-index" + query({ symbol, day }),
    p.id,
    p.data_version,
  );
  if (did)
    return (
      <Inspect
        key={did + params.toString()}
        p={p}
        id={did}
        back={route(p.id, "review" + query({ day, symbol }))}
        initial={params.get("run") || ""}
        initialView={params.get("view") || "then"}
      />
    );
  return (
    <div className="research">
      <div className="heading">
        <div>
          <h1>AI review</h1>
          <p>从一笔成交出发，拆解盈亏、对照过去的交易，再记录当时的判断。</p>
        </div>
        <a className="primary" href={route(p.id, "coach")}>
          <Sparkles /> 复盘交易习惯 <ArrowUpRight />
        </a>
      </div>
      {!!idx.data?.recent?.length && (
        <Recent items={idx.data.recent} pid={p.id} day={day} symbol={symbol} />
      )}
      {idx.data && (
        <Highlights book={idx.data} pid={p.id} day={day} symbol={symbol} />
      )}
      {idx.error && (
        <div className="rv-progress">
          暂时未取到盈亏明细。
          <button className="textlink" onClick={idx.retry}>
            重新加载
          </button>
        </div>
      )}
      <section className="card block review-list">
        <div className="bar">
          <h2>{day || symbol ? "筛选的成交" : "全部成交"}</h2>
          {day && (
            <div className="review-date">
              <Clock3 />
              {asDate(day)} · ET{" "}
              <a
                className="textlink"
                href={route(p.id, "review" + query({ symbol }))}
              >
                All dates
              </a>
            </div>
          )}
          <input
            aria-label="Find order by symbol"
            placeholder="搜索股票代码"
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value.toUpperCase());
              setCursor("");
            }}
          />
        </div>
        {!list.data ? (
          <Pending error={list.error} retry={list.retry} />
        ) : !list.data.items.length ? (
          <Empty>No matching orders.</Empty>
        ) : (
          list.data.items.map((x) => (
            <div className="row review-order" key={x.id}>
              <SymbolTag symbol={x.symbol} />
              <div>
                <b className={x.side === "BUY" ? "green" : "red"}>{x.side}</b>{" "}
                {shares(x.filled_quantity)}{" "}
                <span>at {money(Number(x.avg_price))}</span>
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
                    本笔{idx.data.statement ? "净" : "毛"}盈亏{" "}
                    {money(Number(idx.data.realized[x.id]))}
                  </small>
                ) : (
                  <small>
                    {tradeName(x)} ·{" "}
                    {x.side === "BUY"
                      ? "买入不计盈亏"
                      : idx.data
                        ? "盈亏待核对"
                        : "正在核对盈亏"}
                  </small>
                )}
              </div>
              <div className="position-delta">
                <small>成交前后股数</small>
                {shares(x.before_quantity)} → {shares(x.after_quantity)}
              </div>
              <a
                className="button"
                aria-label="Review order"
                href={route(
                  p.id,
                  "review" + query({ decision: x.id, day, symbol }),
                )}
              >
                复盘这笔 <ArrowUpRight />
              </a>
            </div>
          ))
        )}
      </section>
      {cursor && <button onClick={() => setCursor("")}>First page</button>}
      {list.data?.next_cursor && (
        <button onClick={() => setCursor(list.data?.next_cursor || "")}>
          Next
        </button>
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
    <section className="rv-recent card" aria-label="最近复盘">
      <div className="rv-title">
        <h2>
          <Clock3 size={16} /> 最近复盘
        </h2>
        {items.length > 3 && (
          <button className="textlink" onClick={() => setMore(!more)}>
            {more ? "收起" : "展开最近 " + items.length + " 笔"}
          </button>
        )}
      </div>
      <div>
        {items.slice(0, more ? 6 : 3).map((x) => {
          const caption =
            x.status === "succeeded"
              ? x.mode === "local"
                ? "本地 AI"
                : "账本核算"
              : x.status === "failed"
                ? "未完成，查看原因"
                : "生成中";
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
                {x.symbol} · {x.side === "BUY" ? "买入" : "卖出"}
              </b>
              <ArrowUpRight size={14} />
              <small>
                {x.trade_date} · {x.view === "later" ? "事后回看" : "当时视角"}{" "}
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
  const [view, setView] = useState(initialView === "later" ? "later" : "then"),
    [override, setMode] = useState(""),
    [selected, select] = useState(initial),
    [rev, bump] = useState(0),
    [cursor, more] = useState("");
  const root = base(p.id),
    path = root + "/decisions/" + id;
  const order = useRead<Schema["EventDetail"]>(path, p.id);
  const packet = useRead<Schema["Packet"]>(
    path + "/evidence?view=" + view,
    p.id,
    rev,
  );
  const runs = useRead<Schema["Page_RunOut_"]>(
    path + "/review-runs?cursor=" + cursor,
    p.id,
    rev,
  );
  const current =
    runs.data?.items.find((x) => x.id === selected) ||
    runs.data?.items.find((x) => x.view === view);
  const run = useRead<Schema["RunOut"]>(
    selected ? root + "/review-runs/" + selected : "",
    p.id,
    rev,
  );
  const detail = useRead<Schema["AnalysisResult"]>(
    path + "/analysis?view=" + view,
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
    setMode("");
    setView(v);
    select("");
    count(0);
    more("");
  };
  const versionLabel = (record: Schema["RunOut"]) =>
    record.prompt_version === "review-v3-debrief"
      ? "交易分析"
      : record.prompt_version === "review-v2-ledger"
        ? "日常复盘"
        : record.prompt_version === "review-v1-no-examples"
          ? "C"
          : "A";
  const mode = override || (detail.data?.local_enabled ? "daily" : "fixed");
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
    <div className="research">
      <div className="heading">
        <div>
          <a className="textlink" href={back}>
            ← 返回成交列表
          </a>
          <h1>
            {o.symbol} <span> / </span> {tradeName(o)}复盘
          </h1>
          <p>
            {o.side} {o.filled_quantity}{" "}
            {Number(o.filled_quantity) === 1 ? "share" : "shares"} at $
            {o.avg_price} · {asDate(o.first_at || o.trade_date, !!o.first_at)}{" "}
            ET
          </p>
        </div>
        <a className="button" href={route(p.id, "history?decision=" + id)}>
          查看成交明细
        </a>
      </div>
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
                <span>{k === "then" ? "当时视角" : "事后回看"}</span>
                <span className="rv-en" lang="en">
                  {v}
                </span>
              </button>
            ))}
          </div>
          <select
            aria-label="Provider"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            disabled={working || w.busy || !detail.data}
          >
            {detail.data?.local_enabled && (
              <option value="daily">AI 复盘 · 本地 Qwen3</option>
            )}
            <option value="fixed">账本核算 · 不调用 AI</option>
            {detail.data?.local_enabled && (
              <optgroup label="仅用于测试证据引用">
                <option value="local">实验 A · 原始提示</option>
                <option value="local_c">实验 C · 无编号示例</option>
              </optgroup>
            )}
          </select>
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
              aria-label={
                working
                  ? "Reviewing…"
                  : r
                    ? "Generate again"
                    : "Generate review"
              }
              onClick={() =>
                w.send<Schema["Started"]>(
                  path + "/review-runs",
                  {
                    view,
                    mode: mode === "fixed" ? "fixed" : "local",
                    prompt:
                      mode === "daily"
                        ? "ledger"
                        : mode === "local_c"
                          ? "no_examples"
                          : "baseline",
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
              <Sparkles />
              {working || w.busy
                ? "正在复盘…"
                : mode === "fixed"
                  ? "生成账本复盘"
                  : mode === "daily"
                    ? r?.output?.focus
                      ? "重新生成 AI 复盘"
                      : "生成 AI 复盘"
                    : "运行实验"}
            </button>
          )}
        </div>
        <small>
          {view === "then"
            ? "盈亏算到这笔成交为止。模型选出值得回看的行为，金额和历史对照由账本计算。"
            : "后来的清仓结果和补写的笔记单独标明，不用它们解释当时的动机。"}
        </small>
        {detail.data && !detail.data.local_enabled && (
          <small>本地模型未启用。仍可查看交易盈亏和同类交易对照。</small>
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
              重新读取复盘
            </button>
            {selected && (
              <button onClick={() => changeView(view)}>返回最新复盘</button>
            )}
          </div>
        )}
        {selected && run.data && !r && (
          <div className="rv-recover" role="alert">
            这份复盘与当前成交或视角不匹配。
            <button onClick={() => changeView(view)}>查看当前成交</button>
          </div>
        )}
        {r?.status === "succeeded" &&
          !r.stale &&
          r.output?.focus &&
          analysis && (
            <div className="rv-complete" role="status">
              <CheckCircle2 size={16} />{" "}
              <span>
                AI 复盘已生成 · {asDate(r.finished_at || r.created_at, true)} ET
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
                查看分析 ↓
              </button>
            </div>
          )}
        {working && (
          <div className="rv-progress" role="status">
            {polls >= 45 ? (
              <>
                任务还没结束。
                <button
                  className="textlink"
                  onClick={() => {
                    count(0);
                    bump((v) => v + 1);
                  }}
                >
                  查看进度
                </button>
              </>
            ) : r.mode === "local" ? (
              "正在对照成交和历史记录，完成后会在这里显示模型解读。"
            ) : (
              "正在核对成交和笔记…"
            )}
          </div>
        )}
        {r?.stale && r.output && (
          <details className="rv-archive">
            <summary>笔记或账本有更新 · 查看之前的记录</summary>
            <p>
              这是 {asDate(r.created_at, true)} ET
              的历史版本。需要纳入新增笔记时，请切换到事后回看并重新生成。
            </p>
            {r.output.analysis && (
              <p>
                当时记录的本轮已实现盈亏{" "}
                {money(Number(r.output.analysis.cycle_realized))}，最高持股{" "}
                {shares(r.output.analysis.peak)} 股。
                {r.output.focus && r.output.analysis.angles[r.output.focus]}
              </p>
            )}
            <p>原始引用保留在下方的复盘依据中。</p>
          </details>
        )}
        {r?.status === "failed" && (
          <p className="alert" role="alert">
            {r.validation_status === "rejected"
              ? "模型的回答未通过证据核对，已隐藏。"
              : "上一次复盘没有完成。"}
            {analysis ? "下方仍可查看账本计算的结果。" : ""}可重新生成。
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
            这笔交易的完整成本或成交顺序还不能核实，暂不估算盈亏。可先查看成交明细和记录。
          </p>
        ) : detail.error ? null : (
          <Pending retry={detail.retry} />
        )}
        <Journal key={o.id} p={p} o={o} onSave={() => bump((v) => v + 1)} />
      </section>
      <div className="study">
        <div>
          <section className="card block order-analysis">
            <h2>
              <BookOpen /> 复盘依据与反馈
            </h2>
            {!r && <p>生成复盘后，可在这里检查引用和报告问题。</p>}
            {r && (
              <div className="answer">
                <details key={"checks-" + r.id} open={!analysis}>
                  <summary>查看引用、缺失资料与核对记录</summary>
                  <small>
                    {r.model_version}
                    {r.mode === "local" ? " · " + versionLabel(r) : ""} ·{" "}
                    {r.status} · ledger v{r.data_version} · order v
                    {r.decision_version}
                  </small>
                  {r.stale && (
                    <p className="alert">
                      Historical answer · records have changed.
                    </p>
                  )}
                  {working && <p>Reviewing the frozen evidence…</p>}
                  {r.status === "failed" && (
                    <p className="alert">
                      <AlertCircle /> Answer withheld ·{" "}
                      {r.error_code === "time"
                        ? "Missing or out-of-window document"
                        : pretty(r.error_code)}
                      . Check the source records or retry.
                    </p>
                  )}
                  {r.output && (
                    <>
                      <div className="passed">
                        <CheckCircle2 /> Evidence checks passed
                      </div>
                      {r.output.facts.some((f) =>
                        f.text.startsWith("Position immediately after"),
                      ) && (
                        <p>
                          成交后的股数看本笔订单。对账余额对应券商报表日期，两者可能不同。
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
                                "Verified facts",
                                "Your records",
                                "Evidence gaps",
                                "Follow-up",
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
                            <p>No supporting record.</p>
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
                    Trace · {r.trace.join(" → ")} → {r.validation_status}
                  </div>
                </details>
                {(r.feedback_count > 0 ||
                  r.validation_status === "rejected") && (
                  <a
                    className="textlink"
                    href={route(p.id, "evaluations?run=" + r.id)}
                  >
                    Open in TraceDance <ArrowUpRight />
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
                    查看上一版的问题与 TraceDance 回归结果 <ArrowUpRight />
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
              刷新状态
            </button>
          </section>
          <section className="card block">
            <h2>过往复盘</h2>
            {runs.data && !runs.data.items.length && (
              <p>这笔成交还没有保存的复盘。</p>
            )}
            {runs.data?.items.map((x) => (
              <button
                className="run"
                aria-pressed={x.id === r?.id}
                key={x.id}
                onClick={() => {
                  setMode("");
                  setView(x.view);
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
                  {x.mode === "fixed" ? "账本核算" : "本地模型"} ·{" "}
                  {x.mode === "local" && versionLabel(x) + " · "}
                  {x.view === "then" ? "当时视角" : "事后回看"}
                </b>{" "}
                {asDate(x.created_at, true)} ET ·{" "}
                {x.status === "succeeded"
                  ? "已完成"
                  : x.status === "failed"
                    ? "未完成"
                    : x.status === "queued"
                      ? "排队中"
                      : "生成中"}
              </button>
            ))}
            {cursor && <button onClick={() => more("")}>Latest</button>}
            {runs.data?.next_cursor && (
              <button onClick={() => more(runs.data?.next_cursor || "")}>
                Earlier
              </button>
            )}
          </section>
        </div>
        <div>
          <section className="card block execution">
            <div className="bar">
              <SymbolTag symbol={o.symbol} />
              <strong>
                {o.side} · {shares(o.filled_quantity)}{" "}
                {Number(o.filled_quantity) === 1 ? "share" : "shares"}
              </strong>
            </div>
            <div className="order-balance">
              <span>
                成交前<b>{shares(o.before_quantity)}</b>
              </span>
              <span aria-hidden="true">→</span>
              <span>
                成交后<b>{shares(o.after_quantity)}</b>
              </span>
            </div>
            {(o.sequence_uncertain || o.interleaved) && (
              <p>
                {o.interleaved
                  ? "Other orders also affected the balance."
                  : "Intraday order is uncertain."}
              </p>
            )}
            <dl>
              <dt>平均成交价</dt>
              <dd>{money(Number(o.avg_price))}</dd>
              <dt>成交笔数</dt>
              <dd>{o.fills.length}</dd>
              <dt>首次成交 · 美东</dt>
              <dd>{asDate(o.first_at || o.trade_date, !!o.first_at)}</dd>
            </dl>
          </section>
          <section className="card block">
            <h2>
              <BookOpen /> 相关资料与笔记
            </h2>
            <p>资料截止于 {asDate(e?.cutoff, true)} ET</p>
            {!e ? (
              <Pending error={packet.error} retry={packet.retry} />
            ) : (
              <>
                {[...e.public_evidence, ...e.later_evidence].map((a) => (
                  <div className="source" key={a.id}>
                    <small>
                      {e.later_evidence.includes(a) ? "Later" : "Before trade"}{" "}
                      · {asDate(a.published_at, a.precision === "second")}{" "}
                      {a.late ? "· Collected later" : ""}
                    </small>
                    <b>
                      {a.label} · v{a.version}
                    </b>
                    <p>{a.body}</p>
                    <details>
                      <summary>Source</summary>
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
                    <p>还没有与这笔成交相关的资料。</p>
                  )}
                {[...new Set(e.exclusions)].map((x) => (
                  <small key={x}>Excluded · {x}</small>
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
              补充资料或回忆 <ArrowUpRight />
            </a>
          </section>
        </div>
      </div>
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
        复盘有误？反馈问题 · Flag a problem · {run.feedback_count}
      </summary>
      {sent ? (
        <p>Feedback saved for local review.</p>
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
          <select aria-label="Problem" name="category">
            <option value="time">Future information</option>
            <option value="number">Incorrect number</option>
            <option value="attribution">Unsupported motive</option>
            <option value="other">Other</option>
          </select>
          <select name="citation" aria-label="Source">
            <option value="">Entire answer</option>
            {run.citations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input name="comment" placeholder="What went wrong?" />
          <button disabled={w.busy}>Submit feedback</button>
          <ErrorNote error={w.error} />
        </form>
      )}
    </details>
  );
}
