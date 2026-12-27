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
  const notes = useRead<Schema["Notes"]>(
    symbol
      ? root + "/theses?history=true&symbol=" + encodeURIComponent(symbol)
      : "",
    p.id,
  );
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
          decision_id: params.get("decision"),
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
          <p>Keep your thesis separate from what you remember later.</p>
        </div>
      </div>
      <div className="bar">
        <input
          aria-label="Note symbol"
          placeholder="Symbol"
          maxLength={16}
          value={symbol}
          onChange={(e) => pick(e.target.value.toUpperCase())}
        />
        {!p.archived_at && (
          <>
            <button disabled={!symbol} onClick={() => set("evidence")}>
              <Paperclip />
              Add evidence
            </button>
            <button
              disabled={!symbol}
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
      <ErrorNote error={w.error || notes.error || ""} />
      {!notes.data?.items.length && (
        <Empty>Choose a symbol and add your first note.</Empty>
      )}
      {notes.data?.items.map((n, _idx, all) => {
        const latest = all.find((x) => x.note_key === n.note_key) === n;
        return (
          <section className="card block" key={n.id}>
            <div className="bar">
              <b>
                {n.symbol} · {pretty(n.kind)}
              </b>
              <small>
                v{n.version} · {asDate(n.recorded_at, true)}{" "}
                {n.closed_at ? "· Closed" : !latest ? "· Historical" : ""}
              </small>
            </div>
            <p>{n.body}</p>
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
          <p>
            Choose an order to check what was known at the time of the trade.
          </p>
        </div>
        <a className="primary" href={route(p.id, "coach")}>
          <Sparkles /> 复盘交易习惯 <ArrowUpRight />
        </a>
      </div>
      <section className="review-guide">
        <div>
          <Clock3 />
          <div>
            <b>At the trade</b>
            <span>Check the evidence available before your first fill.</span>
          </div>
        </div>
        <div>
          <BookOpen />
          <div>
            <b>In hindsight</b>
            <span>Compare later disclosures with your original notes.</span>
          </div>
        </div>
        <a href={route(p.id, "evaluations")}>
          <Sparkles />
          <div>
            <b>
              TraceDance <ArrowUpRight />
            </b>
            <span>Turn a flagged review into a regression test.</span>
          </div>
        </a>
      </section>
      <section className="card block review-list">
        <div className="bar">
          <h2>Orders</h2>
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
            placeholder="Search symbol"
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
                <small>{x.order_id || "Single execution"}</small>
              </div>
              <div className="position-delta">
                <small>Position</small>
                {shares(x.before_quantity)} → {shares(x.after_quantity)}
              </div>
              <a
                className="button"
                href={route(
                  p.id,
                  "review" + query({ decision: x.id, day, symbol }),
                )}
              >
                Review order <ArrowUpRight />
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
  const r = selected ? run.data : current;
  const versionLabel = (record: Schema["RunOut"]) =>
    record.prompt_version === "review-v2-ledger"
      ? "日常复盘"
      : record.prompt_version === "review-v1-no-examples"
        ? "C"
        : "A";
  const mode =
    override ||
    (r?.mode === "local"
      ? r.status === "failed" || r.prompt_version === "review-v2-ledger"
        ? "daily"
        : r.prompt_version === "review-v1-no-examples"
          ? "local_c"
          : "local"
      : r?.mode === "fixed"
        ? "fixed"
        : "fixed");
  const source = runs.data?.items.find(
    (x) =>
      x.id === r?.parent_run_id &&
      (x.validation_status === "rejected" || x.feedback_count > 0),
  );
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
            ← Back to orders
          </a>
          <h1>
            {o.symbol} <span> / </span> Order review
          </h1>
          <p>
            {o.side} {o.filled_quantity}{" "}
            {Number(o.filled_quantity) === 1 ? "share" : "shares"} at $
            {o.avg_price} · {asDate(o.first_at || o.trade_date, !!o.first_at)}{" "}
            ET · Revision {o.version}
          </p>
        </div>
        <a className="button" href={route(p.id, "history?decision=" + id)}>
          View executions
        </a>
      </div>
      <div className="study">
        <div>
          <section className="card block order-analysis">
            <div className="bar">
              <h2>
                <Sparkles /> AI review
              </h2>
              <select
                aria-label="Provider"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="daily">日常复盘 · 账本 + Qwen3</option>
                <option value="local">实验 A · 原始提示</option>
                <option value="local_c">实验 C · 无编号示例</option>
                <option value="fixed">Rule-based</option>
              </select>
            </div>
            {mode === "daily" && (
              <p>
                股数由账本核对，模型从可用资料和备选问题中选择。A 和 C
                用于测试原始回答。
              </p>
            )}
            <div className="switcher">
              {[
                ["then", "At the trade"],
                ["later", "In hindsight"],
              ].map(([k, v]) => (
                <button
                  key={k}
                  aria-pressed={view === k}
                  onClick={() => {
                    setMode("");
                    setView(k);
                    select("");
                    count(0);
                    more("");
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
            <p>
              {view === "then"
                ? "Only information published before the first execution can explain the context."
                : "Includes later releases and recollections, kept separate from original intent."}
            </p>
            {!p.archived_at && (
              <button
                className="primary generate"
                disabled={working || w.busy}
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
                      more("");
                      count(0);
                      bump((v) => v + 1);
                    },
                  )
                }
              >
                <Sparkles />
                {working
                  ? "Reviewing…"
                  : r
                    ? "Generate again"
                    : "Generate review"}
              </button>
            )}
            <ErrorNote error={w.error || run.error || runs.error || ""} />
            {r && (
              <div className="answer">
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
                                ? c.text.replace(/: 1 shares\.$/, ": 1 share.")
                                : c.text}{" "}
                              {c.citation_ids.map((a) => {
                                const ref = r.citations.find((f) => f.id === a);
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
                                        if (el instanceof HTMLDetailsElement) {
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
                          {asDate(c.available_at, c.precision === "second")} ET
                        </small>
                      </details>
                    ))}
                  </>
                )}
                <div className="trace">
                  Trace · {r.trace.join(" → ")} → {r.validation_status}
                </div>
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
              Refresh status
            </button>
          </section>
          <section className="card block">
            <h2>Review history</h2>
            {runs.data?.items.map((x) => (
              <button
                className="run"
                key={x.id}
                onClick={() => {
                  setMode("");
                  setView(x.view);
                  select(x.id);
                  count(0);
                }}
              >
                <b>
                  {x.mode === "fixed" ? "Rules" : "Local"} ·{" "}
                  {x.mode === "local" && versionLabel(x) + " · "}
                  {x.view === "then" ? "At trade" : "Hindsight"}
                </b>{" "}
                {asDate(x.created_at, true)} · {x.status}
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
                Position before<b>{shares(o.before_quantity)}</b>
              </span>
              <span aria-hidden="true">→</span>
              <span>
                Position after<b>{shares(o.after_quantity)}</b>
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
              <dt>Average price</dt>
              <dd>{money(Number(o.avg_price))}</dd>
              <dt>Executions</dt>
              <dd>{o.fills.length}</dd>
              <dt>First fill · ET</dt>
              <dd>{asDate(o.first_at || o.trade_date, !!o.first_at)}</dd>
            </dl>
          </section>
          <section className="card block">
            <h2>
              <BookOpen /> Research file
            </h2>
            <p>Reconstructed · {asDate(e?.cutoff, true)} ET</p>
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
                  !e.later_evidence.length && <p>No research linked yet.</p>}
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
              Add research or recollection <ArrowUpRight />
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
      <summary>Flag a problem · {run.feedback_count}</summary>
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
