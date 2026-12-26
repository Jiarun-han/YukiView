import { useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  ArrowDownRight,
  History,
  ChevronRight,
  RefreshCw,
  ShieldCheck,
  Info,
  ChartNoAxesCombined,
} from "lucide-react";
import {
  base,
  route,
  asDate,
  pretty,
  shares,
  useRead,
  useWrite,
  type Schema,
} from "./api";
import { Panel, Pending, ErrorNote, type Screen } from "./ui";
import "./performance.css";

type Holding = Schema["Holding"];
type Mark = Schema["MarkOut"];
const labels: Record<string, string> = {
  missing_quote: "Add a quote",
  missing_opening_cost: "Add opening cost",
  quote_out_of_range: "Quote predates the position or is in the future",
  no_comparable_snapshot: "Add a matching broker snapshot",
  pending_recheck: "Run a data quality recheck",
  quantity_mismatch: "Reconcile share count",
  missing_opening: "Add opening shares",
  ambiguous_sequence: "Check trade sequence",
  quarantined_rows: "Resolve quarantined rows",
};
function dollars(raw?: string | null) {
  if (raw == null) return "—";
  const [whole, fraction = ""] = shares(raw).split(".");
  return (
    (whole.startsWith("-") ? "−$" + whole.slice(1) : "$" + whole) +
    "." +
    fraction.padEnd(2, "0")
  );
}
const tone = (v?: string | null) =>
  !Number(v) ? "" : Number(v) > 0 ? "pf-up" : "pf-down";
const source = (m: Mark) =>
  m.source === "alpha_vantage" ? "Alpha Vantage" : "Manual";
function PriceEditor({
  p,
  row,
  today,
  available,
  done,
  close,
}: {
  p: Screen["p"];
  row: Holding;
  today: string;
  available: boolean;
  done: () => void;
  close: () => void;
}) {
  const url = base(p.id) + "/performance";
  const history = useRead<Schema["MarkHistory"]>(
    url + "/marks?symbol=" + encodeURIComponent(row.symbol),
    p.id,
  );
  const w = useWrite(p.id);
  const [mode, setMode] = useState(
    row.problems.includes("missing_opening_cost") ? "opening_cost" : "quote",
  );
  const cost = mode === "opening_cost",
    m = cost ? row.cost : row.quote;
  const identity = { symbol: row.symbol, previous: m?.id || null };
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    w.send(
      url + "/marks",
      {
        ...identity,
        kind: mode,
        price: form.get("price"),
        as_of: cost ? null : form.get("day"),
      },
      done,
    );
  };
  return (
    <Panel close={close} title={row.symbol + " · Valuation inputs"}>
      <p>
        {p.name} · {shares(row.quantity)} shares · {asDate(row.latest_day)} ET
      </p>
      {!p.archived_at && (
        <>
          <form key={mode} onSubmit={save}>
            <label>
              Input type
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="quote">Market price</option>
                {!!Number(row.opening_quantity) && (
                  <option value="opening_cost">Opening cost per share</option>
                )}
              </select>
            </label>
            {cost ? (
              <p>
                Original unit cost of {shares(row.opening_quantity)} opening
                shares at {asDate(row.opening_day)}. Enter your documented cost
                before later trades.
              </p>
            ) : (
              <label>
                Quote date (New York)
                <input
                  name="day"
                  type="date"
                  required
                  max={today}
                  defaultValue={m?.as_of || today}
                />
              </label>
            )}
            <label>
              {cost ? "Opening cost per share (USD)" : "Price per share (USD)"}
              <input
                name="price"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                pattern="[0-9]{1,16}([.][0-9]{1,8})?"
                required
                defaultValue={m?.price}
              />
            </label>
            <button className="primary" disabled={w.busy}>
              {cost ? "Save opening cost" : "Save quote"}
            </button>
          </form>
          {!cost && (
            <div className="pf-provider">
              <b>End-of-day quote</b>
              {available ? (
                <>
                  <p>
                    Send only {row.symbol} to Alpha Vantage. One request uses
                    your provider quota. A valid response updates this
                    portfolio.
                  </p>
                  <button
                    disabled={w.busy}
                    onClick={() => w.send(url + "/refresh", identity, done)}
                  >
                    <RefreshCw />
                    Refresh from Alpha Vantage
                  </button>
                </>
              ) : (
                <p>
                  Manual quotes work offline. To enable provider refresh, set
                  ALPHAVANTAGE_API_KEY on the server and restart Yukiview.
                </p>
              )}
            </div>
          )}
          <ErrorNote error={w.error} />
        </>
      )}
      <h3>Input history</h3>
      {history.data ? (
        history.data.items.length ? (
          history.data.items.map((x) => (
            <div key={x.id} className="pf-ledger">
              <div>
                <b>
                  {x.kind === "quote" ? "Price" : "Opening cost"} ·{" "}
                  {dollars(x.price)}
                </b>
                <small>
                  {asDate(x.as_of)} · {source(x)} · v{x.revision}
                </small>
              </div>
            </div>
          ))
        ) : (
          <p>No saved inputs yet.</p>
        )
      ) : (
        <Pending error={history.error} retry={history.retry} />
      )}
    </Panel>
  );
}

export function Performance({ p }: Screen) {
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [id, edit] = useState(""),
    [rev, reload] = useState(0),
    [message, notify] = useState("");
  const q = useRead<Schema["Performance"]>(
    base(p.id) + "/performance",
    p.id,
    rev,
  );
  if (!q.data) return <Pending error={q.error} retry={q.retry} />;
  const d = q.data,
    t = d.totals,
    active = d.items.find((r) => r.symbol === id);
  const complete = d.items.filter((r) => r.total != null).length,
    stale = d.items.filter((r) => r.stale && Number(r.quantity) > 0).length;
  const dates = [
    ...new Set(
      d.items
        .filter((r) => r.quote && Number(r.quantity) > 0)
        .map((r) => r.quote!.as_of),
    ),
  ].sort();
  const sorted = d.items
    .filter((r) => !onlyOpen || Number(r.quantity) !== 0)
    .sort(
      (a, b) =>
        Number(!!Number(b.quantity)) - Number(!!Number(a.quantity)) ||
        Math.abs(Number(b.realized)) - Math.abs(Number(a.realized)),
    );
  const max = Math.max(
    1,
    ...d.items.map((r) => Math.abs(Number(r.total) || 0)),
  );
  return (
    <div className="pf">
      <div className="heading">
        <div>
          <h1>Performance</h1>
          <p>Gross trading P&amp;L · USD · Moving average cost</p>
        </div>
        <div className="tools">
          <button
            onClick={() => {
              notify("");
              q.retry();
            }}
            aria-label="Reload performance"
          >
            <RefreshCw />
          </button>
          <a className="primary" href={route(p.id, "coach")}>
            Trading coach
          </a>
          {!p.archived_at && (
            <a href={route(p.id, "history")} className="button">
              <History />
              View trades
            </a>
          )}
        </div>
      </div>
      {message && (
        <div className="pf-success" role="status">
          {message}
        </div>
      )}
      {d.unresolved_rows > 0 && (
        <div className="pf-warning">
          <Info />
          {d.unresolved_rows} unresolved import issues. Portfolio totals are
          withheld.{" "}
          <a className="textlink" href={route(p.id, "quality")}>
            Review issues
          </a>
        </div>
      )}
      {!d.items.length ? (
        <div className="card pf-empty">
          <ChartNoAxesCombined />
          <h2>Start with your opening shares</h2>
          <p>
            Add an opening position for each stock, even if it is zero. Import
            your trades and check the ending shares against an independent
            broker snapshot.
          </p>
          <a className="button" href={route(p.id, "quality")}>
            Open data quality <ArrowUpRight />
          </a>
        </div>
      ) : (
        <>
          <div className="pf-kpis">
            {(
              [
                ["Gross P&L", "total", "Realized + unrealized"],
                ["Market value", "market_value", "Latest saved prices"],
                ["Realized", "realized", "Since opening balance"],
                ["Unrealized", "unrealized", "Open positions"],
              ] as const
            ).map(([label, key, hint]) => (
              <div key={key} className="card pf-kpi">
                <div>{label}</div>
                <strong className={key === "market_value" ? "" : tone(t[key])}>
                  {dollars(t[key])}
                </strong>
                <small>{t[key] == null ? "Incomplete inputs" : hint}</small>
              </div>
            ))}
          </div>
          {d.statement_realized != null && (
            <div className="card pf-statement">
              <div>
                <b>Realized · statement amounts</b>
                <strong className={tone(d.statement_realized)}>
                  {dollars(d.statement_realized)}
                </strong>
              </div>
              <p>
                Uses Revolut’s Total Amount for each purchase and sale. The
                gross figures above use share price × quantity. Differences can
                include rounding and costs. Dividends and transfers are
                excluded.
              </p>
            </div>
          )}
          <div className="card pf-holdings">
            <div className="pf-top">
              <div>
                <h2>Holdings breakdown</h2>
                <p>
                  {complete} of {d.items.length} valued ·{" "}
                  {dates.length
                    ? "Price dates " + dates.join(" / ")
                    : "No active prices"}
                </p>
              </div>
              {d.items.length > 1 && (
                <button
                  aria-pressed={onlyOpen}
                  onClick={() => setOnlyOpen(!onlyOpen)}
                >
                  {onlyOpen ? "Show all" : "Open positions only"}
                </button>
              )}
              <a className="textlink" href={route(p.id, "quality")}>
                <ShieldCheck />
                Data quality <ArrowUpRight />
              </a>
            </div>
            {(complete < d.items.length || stale > 0 || dates.length > 1) && (
              <div className="pf-warning">
                <Info />
                <div>
                  {complete < d.items.length &&
                    "Totals are withheld where any holding lacks verified inputs. "}
                  {stale > 0 &&
                    stale +
                      (stale === 1 ? " quote is " : " quotes are ") +
                      "over four calendar days old. Historical prices are included. "}
                  {dates.length > 1 && "Prices use different dates."}
                </div>
              </div>
            )}
            <div className="pf-scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      "Holding",
                      "Price",
                      "Avg. cost",
                      "Market value",
                      "Realized",
                      "Unrealized",
                      "Gross P&L",
                      "",
                    ].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.symbol}>
                      <td>
                        <b>{r.symbol}</b>
                        <small>
                          {shares(r.quantity)} shares · {pretty(r.quality)}
                        </small>
                        {r.problems.map((k) => (
                          <small className="pf-problem" key={k}>
                            {labels[k] || pretty(k)}
                          </small>
                        ))}
                      </td>
                      <td>
                        {dollars(r.quote?.price)}
                        {r.quote && (
                          <small className={r.stale ? "pf-problem" : ""}>
                            {asDate(r.quote.as_of)} · {source(r.quote)}
                          </small>
                        )}
                      </td>
                      <td>
                        {dollars(r.average)}
                        <small>Basis {dollars(r.basis)}</small>
                      </td>
                      <td>{dollars(r.market_value)}</td>
                      <td className={tone(r.realized)}>
                        {dollars(r.realized)}
                        {r.statement_realized != null && (
                          <small>
                            Statement {dollars(r.statement_realized)}
                          </small>
                        )}
                      </td>
                      <td className={tone(r.unrealized)}>
                        {dollars(r.unrealized)}
                      </td>
                      <td className={tone(r.total)}>
                        <b>{dollars(r.total)}</b>
                        {!!Number(r.total) && (
                          <div className="pf-magnitude">
                            <span
                              style={{
                                width:
                                  (Math.abs(Number(r.total)) / max) * 100 + "%",
                              }}
                            />
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          aria-label={"Inputs for " + r.symbol}
                          onClick={() => {
                            edit(r.symbol);
                            notify("");
                          }}
                        >
                          {p.archived_at ? "History" : "Inputs"}
                          <ChevronRight />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card pf-method">
            <h2>How the figures work</h2>
            <div>
              <p>
                <ArrowDownRight /> Buys increase the cost pool. Sales release
                shares at the previous average cost.
              </p>
              <p>
                <ArrowUpRight /> Unrealized P&amp;L uses each saved price.
                Realized P&amp;L counts closed shares since the opening
                snapshot.
              </p>
            </div>
            <small>
              Long USD stocks only. Excludes dividends, taxes, fees, FX and
              corporate actions. Totals are rounded after aggregation. These
              figures are not a tax statement or a time-weighted return.
            </small>
          </div>
        </>
      )}
      {active && (
        <PriceEditor
          p={p}
          row={active}
          available={d.quote_enabled}
          today={d.today}
          done={() => {
            reload((n) => n + 1);
            notify(active.symbol + " · Input saved");
            edit("");
          }}
          close={() => edit("")}
        />
      )}
    </div>
  );
}
