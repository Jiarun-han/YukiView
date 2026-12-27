import { PositionTabs } from "./PositionTabs";
import { positionGroup, usePositionGroup } from "./positionView";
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
                  ALPHAVANTAGE_API_KEY on the server and restart YukiView.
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

export function Performance({ p, params }: Screen) {
  const [id, edit] = useState(params.get("symbol") || ""),
    [rev, reload] = useState(0),
    [message, notify] = useState("");
  const q = useRead<Schema["Performance"]>(
    base(p.id) + "/performance",
    p.id,
    rev,
  );
  const group = (r: Schema["Performance"]["items"][number]) =>
    positionGroup(
      r.quantity,
      r.quality === "verified" && !r.problems.includes("unverified"),
    );
  const shelf = usePositionGroup((q.data?.items ?? []).map(group));
  if (!q.data) return <Pending error={q.error} retry={q.retry} />;
  const d = q.data,
    t = d.totals,
    active = d.items.find((r) => r.symbol === id);
  const open = d.items.filter((r) => group(r) === "current");
  const complete = open.filter((r) => r.total != null).length,
    stale = open.filter((r) => r.stale && Number(r.quantity) > 0).length;
  const dates = [
    ...new Set(
      open
        .filter((r) => r.quote && Number(r.quantity) > 0)
        .map((r) => r.quote!.as_of),
    ),
  ].sort();
  const sorted = d.items
    .filter((r) => group(r) === shelf.active)
    .sort(
      (a, b) =>
        Number(!!Number(b.quantity)) - Number(!!Number(a.quantity)) ||
        Math.abs(Number(b.realized)) - Math.abs(Number(a.realized)),
    );
  const max = Math.max(1, ...sorted.map((r) => Math.abs(Number(r.total) || 0)));
  return (
    <div className="pf">
      <div className="heading">
        <div>
          <h1>Performance</h1>
          <p>全账户 · 美元 · 上方按成交价计算，报表实际收付单独列出</p>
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
                ["总盈亏", "total", "已实现 + 浮动盈亏"],
                ["持仓市值", "market_value", "按最近录入的股价"],
                ["累计已实现", "realized", "按成交价计算"],
                ["浮动盈亏", "unrealized", "仅当前持仓"],
              ] as const
            ).map(([label, key, hint]) => (
              <div key={key} className="card pf-kpi">
                <div>{label}</div>
                <strong className={key === "market_value" ? "" : tone(t[key])}>
                  {dollars(t[key])}
                </strong>
                <small>{t[key] == null ? "缺少股价或成本" : hint}</small>
              </div>
            ))}
          </div>
          {d.statement_realized != null && (
            <div className="card pf-statement">
              <div>
                <b>按报表收付核算的累计已实现盈亏</b>
                <strong className={tone(d.statement_realized)}>
                  {dollars(d.statement_realized)}
                </strong>
              </div>
              <p>
                按买入实际支出和卖出实际到账计算，和交易复盘使用同一口径。与按成交价计算的差额可能包含舍入或费用。股息和转账不计入。
              </p>
            </div>
          )}
          <div className="card pf-holdings">
            <div className="pf-top">
              <div>
                <h2>
                  {shelf.active === "current"
                    ? "当前持仓明细"
                    : shelf.active === "closed"
                      ? "历史清仓明细"
                      : "持仓待核对"}
                </h2>
                <p>
                  {shelf.active === "current" ? (
                    <>
                      持仓 {open.length} 只 · 已估值 {complete} 只
                      {dates.length ? " · 股价日期 " + dates.join(" / ") : ""}
                      。已实现栏包含该股票过去的所有卖出。
                    </>
                  ) : shelf.active === "closed" ? (
                    "只显示已卖完的股票。两栏分别按成交价和报表收付核算。"
                  ) : (
                    "这些股票的数量或成本还未核实。请在数据核对页查看原因。"
                  )}
                </p>
              </div>
              <a className="textlink" href={route(p.id, "quality")}>
                <ShieldCheck />
                Data quality <ArrowUpRight />
              </a>
            </div>
            <PositionTabs state={shelf} />
            {shelf.active === "current" &&
              (complete < open.length || stale > 0 || dates.length > 1) && (
                <div className="pf-warning">
                  <Info />
                  <div>
                    {complete < open.length &&
                      "有仓位缺少股价或成本，暂不估算账户总盈亏。点击对应股票的「补充数据」即可录入。"}
                    {stale > 0 &&
                      stale + " 只股票使用的是超过 4 天的历史价格。"}
                    {dates.length > 1 && "不同股票的估值日期不一致。"}
                  </div>
                </div>
              )}
            <div className="pf-scroll">
              {sorted.length === 0 ? (
                <div className="yv-empty-position">这一组暂无标的。</div>
              ) : shelf.active === "closed" ? (
                <table>
                  <thead>
                    <tr>
                      {[
                        "已清仓",
                        "最后成交日",
                        "按成交价已实现",
                        "按报表已实现",
                        "查看记录",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((r) => (
                      <tr key={r.symbol}>
                        <td>
                          <b>{r.symbol}</b>
                        </td>
                        <td>{asDate(r.latest_day)}</td>
                        <td className={tone(r.realized)}>
                          {dollars(r.realized)}
                        </td>
                        <td className={tone(r.statement_realized)}>
                          {dollars(r.statement_realized)}
                        </td>
                        <td>
                          <a
                            className="yv-pos-link"
                            href={route(p.id, "review?symbol=" + r.symbol)}
                          >
                            逐笔复盘 →
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table>
                  <thead>
                    <tr>
                      {[
                        "标的",
                        "股价",
                        "平均成本",
                        "市值",
                        "历次已实现",
                        "浮动盈亏",
                        "累计毛盈亏",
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
                          <small>成本 {dollars(r.basis)}</small>
                        </td>
                        <td>{dollars(r.market_value)}</td>
                        <td className={tone(r.realized)}>
                          {dollars(r.realized)}
                          {r.statement_realized != null && (
                            <small>报表 {dollars(r.statement_realized)}</small>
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
                                    (Math.abs(Number(r.total)) / max) * 100 +
                                    "%",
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
                            {p.archived_at ? "历史" : "补充数据"}
                            <ChevronRight />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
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
