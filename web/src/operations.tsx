import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  FileUp,
  Download,
  RefreshCw,
  Plus,
  ChevronRight,
  Check,
  ShieldCheck,
} from "lucide-react";
import {
  asDate,
  base,
  exportText,
  navigate,
  messages,
  pretty,
  query,
  route,
  shares,
  useRead,
  useWrite,
  type Portfolio,
  type Schema,
} from "./api";
import {
  Badge,
  Empty,
  ErrorNote,
  Next,
  Panel,
  Pending,
  SymbolTag,
  type Screen,
} from "./ui";

const formats = {
  fills:
    "ledger_id,fill_id,order_id,symbol,side,quantity,price_usd,executed_at",
  openings: "ledger_id,mode,symbol,opening_at,quantity",
  snapshots: "ledger_id,symbol,as_of,quantity,basis",
};
const revolutHeader =
  "Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate";
type Kind = keyof typeof formats;
function Counts({ b }: { b: Schema["BatchOut"] }) {
  return (
    <div className="counts">
      <span>
        <b>{b.added}</b> Added
      </span>
      <span>
        <b>{b.skipped}</b> Skipped
      </span>
      <span>
        <b>{b.quarantined}</b> Quarantined
      </span>
    </div>
  );
}

function Preview({
  p,
  bid,
  refresh,
  returnTo,
}: {
  p: Portfolio;
  bid: string;
  refresh: () => void;
  returnTo: string;
}) {
  const [openedAt] = useState(Date.now);
  const [timedOut, expire] = useState(false);
  const issue = new URLSearchParams(returnTo.split("?")[1]).get("issue") || "";
  const upload = route(p.id, "imports" + query({ issue }));
  const [cursor, page] = useState("");
  const [filter, set] = useState("");
  const { data, meta, error, retry } = useRead<Schema["Detail"]>(
    base(p.id) + "/imports/" + bid + query({ cursor, result: filter }),
    p.id,
  );
  const write = useWrite(p.id);
  const expires = data?.batch.expires_at;
  useEffect(() => {
    if (!expires || data?.batch.status === "confirmed") return;
    const delay = Date.parse(expires) - Date.now();
    const timer = setTimeout(() => expire(true), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [expires, data?.batch.status]);
  if (!data) return <Pending error={error} retry={retry} />;
  const b = data.batch,
    confirmed = b.status === "confirmed",
    expired = timedOut || Date.parse(b.expires_at) <= openedAt,
    stale = meta?.data_version !== b.base_data_version;
  return (
    <section className="card tablecard">
      <div className="bar">
        <h2>
          {confirmed ? "Import receipt" : "Preview"} · {pretty(b.kind)}{" "}
          {b.format?.startsWith("revolut_") && "· Revolut"}
        </h2>
        <a className="textlink" href={upload}>
          {confirmed ? "New import" : "Cancel"}
        </a>
      </div>
      <div className="inner">
        <p>
          {p.name} · {p.ledger_label} · Batch {b.id.slice(0, 8)} ·{" "}
          {confirmed
            ? "Confirmed " + asDate(b.confirmed_at, true)
            : "Expires " + asDate(b.expires_at, true)}{" "}
          ET
        </p>
        <Counts b={b} />
        {!confirmed && b.added === 0 && !b.quarantined && (
          <p className="note">
            没有可新增的记录。重复或不适用的行已跳过，可返回核对文件。
          </p>
        )}
        {b.format === "revolut_usd_v1" && (
          <p className="pf-warning">
            USD only · EUR rows are marked Excluded EUR. They are never
            converted or added to your USD ledger.
          </p>
        )}
        {b.format?.startsWith("revolut_") && (
          <p>
            Verify the shares, account and time for each trade before
            confirming. RV identifiers are local fingerprints. Cash movements
            and dividends are skipped. Check quarantined records before relying
            on any valuation.
          </p>
        )}
        {b.quarantined > 0 && (
          <p className="alert">
            Quarantined rows are excluded from the ledger. Verify them with the
            original source.
          </p>
        )}
        <div className="bar">
          <select
            aria-label="Filter preview"
            value={filter}
            onChange={(e) => {
              set(e.target.value);
              page("");
            }}
          >
            <option value="">All rows</option>
            {["added", "skipped", "quarantined"].map((v) => (
              <option key={v} value={v}>
                {pretty(v)}
              </option>
            ))}
          </select>
          {confirmed ? (
            <div className="tools">
              <a className="textlink" href={route(p.id)}>
                View positions
              </a>
              <a href={returnTo} className="primary">
                {returnTo.includes("issue=") ? "Back to issue" : "Check data"}
                <ArrowRight />
              </a>
            </div>
          ) : (
            !p.archived_at &&
            (stale ||
            expired ||
            write.error === messages.stale_preview ||
            write.error === messages.preview_expired ? (
              <span className="red">
                Preview{" "}
                {expired || write.error === messages.preview_expired
                  ? "expired"
                  : "outdated"}
                .{" "}
                <a className="textlink" href={upload}>
                  重新选择文件并预览 →
                </a>
              </span>
            ) : (
              <button
                className="primary"
                disabled={write.busy}
                onClick={() =>
                  write.send(
                    base(p.id) + "/imports/" + bid + "/confirm",
                    {
                      version: b.version,
                      base_data_version: b.base_data_version,
                    },
                    () => {
                      refresh();
                      retry();
                    },
                  )
                }
              >
                <Check />
                Confirm import
              </button>
            ))
          )}
        </div>
        <ErrorNote error={write.error} />
        {write.error && <button onClick={retry}>Refresh batch</button>}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                "Line",
                "Result",
                "Symbol",
                "Fill / Order",
                "Quantity",
                "Side / Price",
                "Time",
                "Reason",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.items.map((r) => {
              const n = r.normalized;
              return (
                <tr key={r.line}>
                  <td>{r.line}</td>
                  <td>
                    <span className={"pill " + r.result}>
                      {pretty(r.result)}
                    </span>
                  </td>
                  <td>{n.symbol || "—"}</td>
                  <td>
                    {b.format?.startsWith("revolut_")
                      ? n.fill_id?.slice(0, 12) || "—"
                      : n.fill_id || "—"}{" "}
                    / {n.order_id || "—"}
                  </td>
                  <td>{n.quantity || "—"}</td>
                  <td>
                    {n.side || n.basis} {n.price_usd}
                  </td>
                  <td>
                    {n.executed_at || n.trade_date || n.opening_at || n.as_of}
                  </td>
                  <td>{pretty(r.reason)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Next cursor={cursor} next={data.next_cursor} onChange={page} />
    </section>
  );
}

export function Imports({ p, params, refresh }: Screen) {
  const bid = params.get("batch"),
    from = params.get("issue") || "";
  const [kind, setKind] = useState<Kind>("fills");
  const [provider, setProvider] = useState(
    p.broker.toLowerCase().includes("revolut") ? "revolut_v1" : "canonical_v1",
  );
  const revolut = kind === "fills" && provider.startsWith("revolut_");
  const template = revolut ? revolutHeader : formats[kind];
  const [file, setFile] = useState<File | null>(null);
  const [cursor, setCursor] = useState("");
  const [confirmed, check] = useState(false);
  const { data, error, retry } = useRead<Schema["Page_BatchOut_"]>(
    base(p.id) + "/imports" + query({ cursor }),
    p.id,
  );
  const write = useWrite(p.id);
  const show = (batch: string) =>
    navigate(route(p.id, "imports" + query({ batch, issue: from })));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!file || !confirmed || write.busy) return;
    const body = new FormData(e.currentTarget);
    body.set("file", file);
    body.set("format", revolut ? provider : "canonical_v1");
    if (revolut) body.set("source_timezone", "UTC");
    body.set("scope_confirmed", "true");
    write.send<Schema["BatchOut"]>(
      base(p.id) + "/imports/preview",
      body,
      (b) => {
        setFile(null);
        check(false);
        show(b.id);
        retry();
      },
    );
  };
  return (
    <>
      <div className="heading">
        <div>
          <h1>Imports</h1>
          <p>
            {p.name} · Ledger {p.ledger_label} · {p.mode}
          </p>
        </div>
      </div>
      {bid ? (
        <Preview
          key={bid}
          p={p}
          bid={bid}
          refresh={() => {
            refresh();
            retry();
          }}
          returnTo={route(p.id, "quality" + query({ issue: from }))}
        />
      ) : (
        !p.archived_at && (
          <form className="card upload" onSubmit={submit}>
            <div className="bar">
              <h2>Import trades</h2>
              <button
                type="button"
                className="link"
                onClick={() =>
                  exportText(
                    (revolut ? "revolut" : kind) + ".csv",
                    template + "\n",
                  )
                }
              >
                <Download />
                CSV template
              </button>
            </div>
            <div className="fields">
              <label>
                File type
                <select
                  name="kind"
                  disabled={write.busy}
                  value={kind}
                  onChange={(e) => {
                    write.clearError();
                    setKind(e.target.value as Kind);
                    setFile(null);
                    check(false);
                  }}
                >
                  <option value="fills">Trade executions</option>
                  <option value="openings">Opening balances</option>
                  <option value="snapshots">Broker snapshots</option>
                </select>
              </label>
              <label>
                {kind === "fills" ? "Statement format" : "Source time zone"}
                {kind === "fills" ? (
                  <select
                    disabled={write.busy}
                    aria-label="Statement format"
                    value={provider}
                    onChange={(e) => {
                      write.clearError();
                      setProvider(e.target.value);
                      setFile(null);
                      check(false);
                    }}
                  >
                    <option value="canonical_v1">Standard CSV</option>
                    <option value="revolut_v1">Revolut · Stocks CSV</option>
                    <option value="revolut_usd_v1">
                      Revolut · USD only (skip EUR rows)
                    </option>
                  </select>
                ) : (
                  <select name="source_timezone" disabled={write.busy}>
                    <option>America/New_York</option>
                    <option>UTC</option>
                    <option>Europe/Stockholm</option>
                    <option>Europe/Helsinki</option>
                    <option>Asia/Shanghai</option>
                  </select>
                )}
              </label>
            </div>
            <label
              className="drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (write.busy) return;
                write.clearError();
                setFile(e.dataTransfer.files[0] || null);
                check(false);
              }}
            >
              <FileUp />
              {file ? file.name : "Choose a CSV or drop it here"}
              <small>UTF-8 · 5 MiB maximum · 10,000 rows</small>
              <input
                type="file"
                disabled={write.busy}
                aria-label="Choose CSV"
                accept=".csv,text/csv"
                onChange={(e) => {
                  write.clearError();
                  setFile(e.target.files?.[0] || null);
                  e.target.value = "";
                  check(false);
                }}
              />
            </label>
            {kind === "fills" && !revolut && (
              <label>
                Source time zone
                <select name="source_timezone" disabled={write.busy}>
                  <option>America/New_York</option>
                  <option>UTC</option>
                  <option>Europe/Stockholm</option>
                  <option>Europe/Helsinki</option>
                  <option>Asia/Shanghai</option>
                </select>
              </label>
            )}
            <code style={{ overflowWrap: "anywhere", whiteSpace: "normal" }}>
              {template}
            </code>
            {revolut ? (
              <div className="rv-instructions">
                <b>Revolut · Invest → Documents → Stocks</b>
                <p>
                  Use an English transaction CSV from one account. Remove
                  personal details. First add opening shares in Data quality,
                  then import trades and add a broker snapshot. Only USD buys
                  and sells enter the ledger.
                </p>
                <p>
                  These statements have no execution IDs. Trades match by ticker
                  and UTC timestamp. Verify overlaps and use a separate
                  portfolio for each source.
                </p>
              </div>
            ) : (
              <p>
                Use timestamps with an explicit UTC offset. Enter the ledger
                alias exactly as shown above.
              </p>
            )}
            <label className="inline">
              <input
                type="checkbox"
                disabled={write.busy}
                checked={confirmed}
                onChange={(e) => check(e.target.checked)}
              />
              {provider === "revolut_usd_v1" && revolut
                ? "I confirm the USD trades belong to this portfolio. Skip all EUR rows for "
                : "I confirm this file contains USD-denominated US common stocks for "}
              {p.ledger_label}.{" "}
              {revolut &&
                "I checked that each trade has a unique ticker and timestamp and this is the correct account."}
            </label>
            <ErrorNote error={write.error} />
            <div className="end">
              <button
                className="primary"
                disabled={!file || !confirmed || write.busy}
              >
                {write.busy ? "正在核对文件…" : "Preview import"}
                <ArrowRight />
              </button>
            </div>
          </form>
        )
      )}
      <section className="card tablecard">
        <div className="bar">
          <h2>Import history</h2>
          <button onClick={retry} className="icon" aria-label="Refresh history">
            <RefreshCw />
          </button>
        </div>
        {!data ? (
          <Pending error={error} retry={retry} />
        ) : data.items.length ? (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Type</th>
                    <th>Created (ET)</th>
                    <th>Status</th>
                    <th>Rows</th>
                    <th>Quarantined</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <button className="link" onClick={() => show(b.id)}>
                          {b.id.slice(0, 8)}
                        </button>
                      </td>
                      <td>{pretty(b.kind)}</td>
                      <td>{asDate(b.created_at, true)}</td>
                      <td>{pretty(b.status)}</td>
                      <td>{b.row_count}</td>
                      <td>{b.quarantined}</td>
                      <td>
                        <button
                          className="icon"
                          aria-label={"Open batch " + b.id}
                          onClick={() => show(b.id)}
                        >
                          <ChevronRight />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Next
              cursor={cursor}
              next={data.next_cursor}
              onChange={setCursor}
            />
          </>
        ) : (
          <Empty>No imports yet.</Empty>
        )}
      </section>
    </>
  );
}

function Manual({
  p,
  kind,
  close,
  version,
  symbol,
  done,
}: {
  p: Portfolio;
  kind: string;
  close: () => void;
  version: number;
  symbol: string;
  done: () => void;
}) {
  const { busy, send, error } = useWrite(p.id);
  const opening = kind === "openings";
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    send(
      base(p.id) + "/" + kind,
      {
        ...values,
        base_data_version: version,
        ...(opening ? {} : { basis: "trade_date" }),
      },
      done,
    );
  };
  return (
    <Panel close={close} title={opening ? "Add opening" : "Add snapshot"}>
      <p>
        {p.name} · {p.ledger_label} · Trade date basis
      </p>
      <form onSubmit={save}>
        <label>
          Symbol
          <input
            required
            name="symbol"
            defaultValue={symbol}
            placeholder="AAPL"
          />
        </label>
        <label>
          Shares
          <input required name="quantity" inputMode="decimal" placeholder="0" />
        </label>
        <label>
          {opening ? "Opening timestamp" : "Snapshot timestamp"}
          <input
            required
            name={opening ? "opening_at" : "as_of"}
            placeholder="2026-03-10T16:00:00-04:00"
          />
        </label>
        <p>
          Include seconds and UTC offset or Z. Use one independent reading per
          time. Conflicts are isolated.
        </p>
        <ErrorNote error={error} />
        <button disabled={busy} className="primary">
          Save {opening ? "opening" : "snapshot"}
        </button>
      </form>
    </Panel>
  );
}

function IssuePanel({
  p,
  id,
  close,
  done,
}: {
  p: Portfolio;
  id: string;
  close: () => void;
  done: () => void;
}) {
  const {
    data: i,
    meta,
    error,
    retry,
  } = useRead<Schema["IssueDetail"]>(base(p.id) + "/quality/" + id, p.id);
  const write = useWrite(p.id);
  const [message, setMessage] = useState("");
  function act(ack: boolean) {
    if (!i) return;
    write.send<Schema["Result"]>(
      base(p.id) + "/quality/" + id + (ack ? "/acknowledge" : "/recheck"),
      {
        version: i.version,
        ...(ack ? {} : { base_data_version: meta?.data_version }),
      },
      (result) => {
        setMessage(
          ack
            ? "Marked as read. Verification is still required."
            : result.issue.resolved_at
              ? "Recheck passed. Issue resolved."
              : "Still blocked. Check the original data.",
        );
        done();
        retry();
      },
    );
  }
  return (
    <Panel title="Issue details" close={close}>
      {!i ? (
        <Pending error={error} retry={retry} />
      ) : (
        <>
          <div className="bar">
            <SymbolTag symbol={i.symbol || "Ledger"} />
            <Badge status={i.quality_status} blocked={i.blocked} />
          </div>
          <h3>{pretty(i.code)}</h3>
          <p>
            {i.resolved_at
              ? "Resolved " + asDate(i.resolved_at, true)
              : i.remediation}
          </p>
          {i.code === "missing_opening" && !i.resolved_at && !p.archived_at && (
            <a
              className="textlink"
              href={route(
                p.id,
                "quality?add=openings&symbol=" + (i.symbol || ""),
              )}
            >
              Add opening <ArrowRight />
            </a>
          )}
          {i.latest_verified && (
            <p>
              Last verified · {shares(i.latest_verified.quantity)} shares on{" "}
              {asDate(i.latest_verified.as_of, true)}
            </p>
          )}
          {message && (
            <p role="status" className="note">
              {message}
            </p>
          )}
          <ErrorNote error={write.error} />
          {!p.archived_at && !i.resolved_at && (
            <div className="tools">
              {!i.acknowledged_at && (
                <button disabled={write.busy} onClick={() => act(true)}>
                  Mark as read
                </button>
              )}
              <a className="button" href={route(p.id, "imports?issue=" + id)}>
                Import correction
              </a>
              <button
                disabled={write.busy}
                className="primary"
                onClick={() => act(false)}
              >
                <RefreshCw />
                Recheck
              </button>
            </div>
          )}
          <h3>Check history</h3>
          {i.checks.length === 0 && <p>No comparable snapshot.</p>}
          {i.checks.map((c, index) => (
            <div key={index} className="box">
              <div className="bar">
                <b>Version {String(c.data_version)}</b>
                <Badge
                  status={String(c.quality_status)}
                  blocked={Boolean(c.blocked)}
                />
              </div>
              <p>{asDate(String(c.as_of), true)} ET</p>
              <dl>
                {[
                  "reconstructed_quantity",
                  "broker_quantity",
                  "difference",
                ].map((k) => (
                  <div key={k}>
                    <dt>{pretty(k)}</dt>
                    <dd>{String(c[k] ?? "—")}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          {i.attempts.length > 0 && (
            <>
              <h3>Rechecks</h3>
              {i.attempts.map((a, j) => (
                <p key={j}>
                  {asDate(String(a.at), true)} ET ·{" "}
                  {a.resolved ? "Resolved" : "Still blocked"}
                </p>
              ))}
            </>
          )}
          <h3>
            Source rows {i.source_rows.length === 100 ? "· latest 100" : ""}
          </h3>
          {i.source_rows.map((r, j) => {
            const n = r.normalized as Record<string, string>;
            return (
              <a
                key={j}
                className="row"
                href={route(p.id, "imports?batch=" + r.batch_id)}
              >
                <span className="grow">
                  {pretty(String(r.kind))} {n.fill_id} · line {String(r.line)}
                  <small>
                    {n.side} {n.quantity} {n.symbol}
                  </small>
                </span>
                <ChevronRight />
              </a>
            );
          })}
        </>
      )}
    </Panel>
  );
}

export function Quality({ p, params, refresh }: Screen) {
  const issue = params.get("issue"),
    kind = params.get("add"),
    symbol = params.get("symbol") || "";
  const [all, setAll] = useState(false);
  const [cursor, page] = useState("");
  const list = useRead<Schema["IssueList"]>(
    base(p.id) +
      "/quality" +
      query({ symbol, open_only: String(!all), cursor }),
    p.id,
  );
  const pos = useRead<Schema["Overview"]>(base(p.id) + "/summary", p.id);
  const link = (extra: Record<string, string>) =>
    route(p.id, "quality" + query({ symbol, ...extra }));
  const close = () => navigate(link({}));
  const done = () => {
    refresh();
    pos.retry();
    list.retry();
  };
  return (
    <>
      <div className="heading">
        <div>
          <h1>Data quality</h1>
          <p>
            Last confirmed import · {asDate(pos.data?.last_success_at, true)} ET
          </p>
        </div>
        {!p.archived_at && (
          <div className="tools">
            <a className="button" href={link({ add: "openings" })}>
              Add opening
            </a>
            <a className="primary" href={link({ add: "snapshots" })}>
              <Plus />
              Add snapshot
            </a>
          </div>
        )}
      </div>
      {symbol && (
        <a href={route(p.id, "quality")} className="textlink">
          Clear {symbol} filter
        </a>
      )}
      <section className="card list">
        <div className="bar">
          <h2>
            Issues{" "}
            <span className="number">{list.data?.counts.open || 0} open</span>
          </h2>
          <label className="inline">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                page("");
                setAll(e.target.checked);
              }}
            />
            Include resolved
          </label>
        </div>
        {!list.data ? (
          <Pending error={list.error} retry={list.retry} />
        ) : list.data.items.length ? (
          <>
            {list.data.items.map((i) => (
              <a key={i.id} href={link({ issue: i.id })} className="row">
                <SymbolTag symbol={i.symbol || "Ledger"} />
                <div className="grow">
                  <b>{pretty(i.code)}</b>
                  <small>
                    {i.resolved_at
                      ? "Resolved"
                      : i.acknowledged_at
                        ? "Read · still open"
                        : "Open"}{" "}
                    · {asDate(i.opened_at)}
                  </small>
                </div>
                {i.difference != null && (
                  <b>
                    {Number(i.difference) > 0 ? "+" : ""}
                    {i.difference} shares
                  </b>
                )}
                <Badge status={i.quality_status} blocked={i.blocked} />
                <ChevronRight />
              </a>
            ))}
            <Next
              cursor={cursor}
              next={list.data.next_cursor}
              onChange={page}
            />
          </>
        ) : (
          <Empty>
            <ShieldCheck /> No issues in this view. Unverified balances still
            need a broker snapshot.
          </Empty>
        )}
      </section>
      <section className="card tablecard">
        <div className="bar">
          <h2>Balance reconciliation</h2>
          <span className="hint">Broker minus reconstructed</span>
        </div>
        {!pos.data ? (
          <Pending error={pos.error} retry={pos.retry} />
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>As of (ET)</th>
                  <th>Reconstructed</th>
                  <th>Broker</th>
                  <th>Difference</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pos.data.positions
                  .filter((r) => !symbol || symbol === r.symbol)
                  .map((r) => (
                    <tr key={r.symbol}>
                      <td>
                        <SymbolTag symbol={r.symbol} />
                      </td>
                      <td>{asDate(r.as_of, true)}</td>
                      <td>{shares(r.reconstructed_quantity)}</td>
                      <td>{shares(r.broker_quantity)}</td>
                      <td>
                        {r.difference == null
                          ? "Not comparable"
                          : (Number(r.difference) > 0 ? "+" : "") +
                            r.difference}
                      </td>
                      <td>
                        {r.issue_ids.length ? (
                          <a href={link({ issue: r.issue_ids[0] })}>
                            <Badge
                              status={r.quality_status}
                              blocked={r.blocked}
                            />
                          </a>
                        ) : (
                          <Badge status={r.quality_status} />
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {issue && (
        <IssuePanel key={issue} p={p} id={issue} close={close} done={done} />
      )}
      {kind && ["openings", "snapshots"].includes(kind) && pos.data && (
        <Manual
          p={p}
          kind={kind}
          version={pos.data.portfolio.data_version}
          symbol={symbol}
          close={close}
          done={() => {
            done();
            close();
          }}
        />
      )}
    </>
  );
}
