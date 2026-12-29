import { say as localize } from "./language";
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
  money,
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
  missing_quote: localize("添加报价", "Add a quote"),
  missing_opening_cost: localize("添加期初成本", "Add opening cost"),
  quote_out_of_range: localize(
    "报价早于建仓日或晚于今天",
    "Quote predates the position or is in the future",
  ),
  no_comparable_snapshot: localize(
    "添加匹配的券商快照",
    "Add a matching broker snapshot",
  ),
  pending_recheck: localize("重新核对数据", "Run a data quality recheck"),
  quantity_mismatch: localize("核对持股数", "Reconcile share count"),
  missing_opening: localize("添加期初股数", "Add opening shares"),
  ambiguous_sequence: localize("核对成交顺序", "Check trade sequence"),
  quarantined_rows: localize("处理隔离记录", "Resolve quarantined rows"),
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
  m.source === "alpha_vantage" ? "Alpha Vantage" : localize("手动", "Manual");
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
    <Panel
      close={close}
      title={row.symbol + localize(" · 估值参数", " · Valuation inputs")}
    >
      <p>
        {p.name} · {shares(row.quantity)}
        {localize(" 股 · ", " shares · ")}
        {asDate(row.latest_day)} ET
      </p>
      {!p.archived_at && (
        <>
          <form key={mode} onSubmit={save}>
            <label>
              {localize("录入类型", "Input type")}
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="quote">
                  {localize("市场价格", "Market price")}
                </option>
                {!!Number(row.opening_quantity) && (
                  <option value="opening_cost">
                    {localize("期初每股成本", "Opening cost per share")}
                  </option>
                )}
              </select>
            </label>
            {cost ? (
              <p>
                {localize("原始每股成本， ", "Original unit cost of ")}
                {shares(row.opening_quantity)}
                {localize(" 股期初持仓于 ", " opening shares at ")}
                {asDate(row.opening_day)}
                {localize(
                  "。请按凭证录入后续交易前的成本。",
                  ". Enter your documented cost before later trades.",
                )}
              </p>
            ) : (
              <label>
                {localize("报价日期（纽约）", "Quote date (New York)")}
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
              {cost
                ? localize(
                    "期初每股成本（美元）",
                    "Opening cost per share (USD)",
                  )
                : localize("每股价格（美元）", "Price per share (USD)")}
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
              {cost
                ? localize("保存期初成本", "Save opening cost")
                : localize("保存报价", "Save quote")}
            </button>
          </form>
          {!cost && (
            <div className="pf-provider">
              <b>{localize("收盘报价", "End-of-day quote")}</b>
              {available ? (
                <>
                  <p>
                    {localize("仅发送 ", "Send only ")}
                    {row.symbol}
                    {localize(
                      " 给 Alpha Vantage。将消耗一次额度，有效报价会更新此组合。",
                      " to Alpha Vantage. One request uses your provider quota. A valid response updates this portfolio.",
                    )}
                  </p>
                  <button
                    disabled={w.busy}
                    onClick={() => w.send(url + "/refresh", identity, done)}
                  >
                    <RefreshCw />
                    {localize(
                      "从 Alpha Vantage 刷新",
                      "Refresh from Alpha Vantage",
                    )}
                  </button>
                </>
              ) : (
                <p>
                  {localize(
                    "可离线手动报价。使用在线刷新需在服务端配置 ALPHAVANTAGE_API_KEY 并重启。",
                    "Manual quotes work offline. To enable provider refresh, set ALPHAVANTAGE_API_KEY on the server and restart YukiView.",
                  )}
                </p>
              )}
            </div>
          )}
          <ErrorNote error={w.error} />
        </>
      )}
      <h3>{localize("录入历史", "Input history")}</h3>
      {history.data ? (
        history.data.items.length ? (
          history.data.items.map((x) => (
            <div key={x.id} className="pf-ledger">
              <div>
                <b>
                  {x.kind === "quote"
                    ? localize("价格", "Price")
                    : localize("期初成本", "Opening cost")}{" "}
                  · {dollars(x.price)}
                </b>
                <small>
                  {asDate(x.as_of)} · {source(x)} · v{x.revision}
                </small>
              </div>
            </div>
          ))
        ) : (
          <p>{localize("暂无录入。", "No saved inputs yet.")}</p>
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
    <div className="pf valuation">
      <div className="heading">
        <div>
          <h1>{localize("收益表现", "Performance")}</h1>
          <p>
            {localize(
              "全账户 · 美元 · 区分报表收付与成交价",
              "Account · USD · Statement cash and fill prices",
            )}
          </p>
        </div>
        <div className="tools">
          <button
            onClick={() => {
              notify("");
              q.retry();
            }}
            aria-label={localize("刷新收益", "Reload performance")}
          >
            <RefreshCw />
          </button>
          <a className="primary" href={route(p.id, "coach")}>
            {localize("交易教练", "Trading coach")}
          </a>
          {!p.archived_at && (
            <a href={route(p.id, "history")} className="button">
              <History />
              {localize("查看交易", "View trades")}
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
          {d.unresolved_rows}
          {localize(
            " 项导入异常未解决，暂不汇总账户。",
            " unresolved import issues. Portfolio totals are withheld.",
          )}{" "}
          <a className="textlink" href={route(p.id, "quality")}>
            {localize("查看异常", "Review issues")}
          </a>
        </div>
      )}
      {!d.items.length ? (
        <div className="card pf-empty">
          <ChartNoAxesCombined />
          <h2>
            {localize("先录入期初持仓", "Start with your opening shares")}
          </h2>
          <p>
            {localize(
              "每只股票都需录入期初股数，空仓填零。导入后用独立券商快照核对期末。",
              "Add an opening position for each stock, even if it is zero. Import your trades and check the ending shares against an independent broker snapshot.",
            )}
          </p>
          <a className="button" href={route(p.id, "quality")}>
            {localize("打开数据核对 ", "Open data quality ")}
            <ArrowUpRight />
          </a>
        </div>
      ) : (
        <>
          <section className="account-result pf-kpis">
            <div className="cash-comparison">
              {d.statement_realized != null && (
                <div className="pf-statement">
                  <div>
                    {localize(
                      "已实现盈亏 · 报表收付",
                      "Realized P&L · Statement cash",
                    )}
                  </div>
                  <strong className={tone(d.statement_realized)}>
                    {dollars(d.statement_realized)}
                  </strong>
                </div>
              )}
              <div className="pf-fill-result">
                <div>
                  {localize(
                    "已实现盈亏 · 成交价",
                    "Realized P&L · Fill prices",
                  )}
                </div>
                <strong className={tone(t.realized)}>
                  {dollars(t.realized)}
                </strong>
              </div>
              {d.statement_realized != null && (
                <p>
                  {localize(
                    "报表按买卖实际收付计算，与复盘口径一致。差额可能包含舍入或费用，不含股息和转账。",
                    "Statement cash uses actual proceeds and outlays, as in reviews. The difference may include rounding or fees. Dividends and transfers excluded.",
                  )}
                </p>
              )}
            </div>
            {!d.unresolved_rows && (
              <div className="pf-valuation-strip">
                {(
                  [
                    [localize("总盈亏", "Total P&L"), "total"],
                    [localize("持仓市值", "Market value"), "market_value"],
                    [localize("浮动盈亏", "Unrealized"), "unrealized"],
                  ] as const
                ).map(
                  ([label, key]) =>
                    t[key] != null && (
                      <div key={key}>
                        {label}{" "}
                        <strong
                          className={key === "market_value" ? "" : tone(t[key])}
                        >
                          {dollars(t[key])}
                        </strong>
                      </div>
                    ),
                )}
                {(t.total == null ||
                  t.market_value == null ||
                  t.unrealized == null) && (
                  <span>
                    {complete < open.length
                      ? localize(
                          "部分持仓缺少股价或成本，相关估值暂缺。",
                          "Some prices or costs are missing. Related valuations are unavailable.",
                        )
                      : localize(
                          "账户尚未核对完整，相关估值暂缺。",
                          "Complete reconciliation to see the remaining valuations.",
                        )}
                  </span>
                )}
              </div>
            )}
          </section>
          <div className="card pf-holdings">
            <div className="pf-top">
              <div>
                <h2>
                  {shelf.active === "current"
                    ? localize("当前持仓明细", "Current holdings")
                    : shelf.active === "closed"
                      ? localize("历史清仓明细", "Closed positions")
                      : localize("持仓待核对", "Holdings to verify")}
                </h2>
                <p>
                  {shelf.active === "current" ? (
                    <>
                      {localize("持仓 ", "Holdings ")}
                      {open.length}
                      {localize(
                        " 只 · 已估值 ",
                        open.length === 1
                          ? " symbol · Priced "
                          : " symbols · Priced ",
                      )}
                      {complete}
                      {localize(" 只", complete === 1 ? " symbol" : " symbols")}
                      {dates.length
                        ? localize(" · 股价日期 ", " · Price date ") +
                          dates.join(" / ")
                        : ""}
                      {localize(
                        "。已实现栏包含该股票过去的所有卖出。",
                        ". Realized includes all prior sales for the symbol.",
                      )}
                    </>
                  ) : shelf.active === "closed" ? (
                    localize(
                      "只显示已卖完的股票。两栏分别按成交价和报表收付核算。",
                      "Fully closed symbols only. Compare fill prices with statement cash.",
                    )
                  ) : (
                    localize(
                      "这些股票的数量或成本还未核实。请在数据核对页查看原因。",
                      "Share count or cost not verified. See Data quality.",
                    )
                  )}
                </p>
              </div>
              <a className="textlink" href={route(p.id, "quality")}>
                <ShieldCheck />
                {localize("数据核对 ", "Data quality ")}
                <ArrowUpRight />
              </a>
            </div>
            <PositionTabs state={shelf} />
            {shelf.active === "current" && (stale > 0 || dates.length > 1) && (
              <div className="pf-warning">
                <Info />
                <div>
                  {stale > 0 &&
                    stale +
                      localize(
                        " 只股票使用的是超过 4 天的历史价格。",
                        "  symbols have prices older than four days.",
                      )}
                  {dates.length > 1 &&
                    localize(
                      "不同股票的估值日期不一致。",
                      "Valuation dates differ across symbols.",
                    )}
                </div>
              </div>
            )}
            <div className="pf-scroll" data-group={shelf.active}>
              {sorted.length === 0 ? (
                <div className="yv-empty-position">
                  {localize("这一组暂无标的。", "No symbols in this group.")}
                </div>
              ) : shelf.active === "closed" ? (
                <table>
                  <thead>
                    <tr>
                      {[
                        localize("已清仓", "Closed"),
                        localize("最后成交日", "Last trade"),
                        localize("按成交价已实现", "Realized at fills"),
                        localize("按报表已实现", "Statement realized"),
                        localize("查看记录", "View records"),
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
                            {localize("逐笔复盘 →", "Review trades →")}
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
                        localize("标的", "Symbol"),
                        localize("股价", "Price"),
                        localize("平均成本", "Average cost"),
                        localize("市值", "Value"),
                        localize("历次已实现", "Realized to date"),
                        localize("浮动盈亏", "Unrealized"),
                        localize("累计毛盈亏", "Gross to date"),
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
                            {shares(r.quantity)}
                            {localize(" 股 · ", " shares · ")}
                            {pretty(r.quality)}
                          </small>
                          {r.problems
                            .filter(
                              (k) =>
                                k !== "missing_quote" ||
                                r.problems.includes("missing_opening_cost") ||
                                p.archived_at,
                            )
                            .map((k) => (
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
                          {r.average == null ? (
                            "—"
                          ) : dollars(r.average) ===
                            money(Number(r.average)) ? (
                            dollars(r.average)
                          ) : (
                            <details className="cost-precision">
                              <summary>{money(Number(r.average))}</summary>
                              <small>
                                {localize("原始精度 ", "Full precision ")}
                                {dollars(r.average)}
                              </small>
                            </details>
                          )}
                          <small>
                            {localize("成本 ", "Cost ")}
                            {dollars(r.basis)}
                          </small>
                        </td>
                        <td>{dollars(r.market_value)}</td>
                        <td className={tone(r.realized)}>
                          {dollars(r.realized)}
                          {r.statement_realized != null && (
                            <small>
                              {localize("报表 ", "Statement ")}
                              {dollars(r.statement_realized)}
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
                                    (Math.abs(Number(r.total)) / max) * 100 +
                                    "%",
                                }}
                              />
                            </div>
                          )}
                        </td>
                        <td>
                          <button
                            aria-label={
                              localize("估值参数 ", "Inputs for ") + r.symbol
                            }
                            onClick={() => {
                              edit(r.symbol);
                              notify("");
                            }}
                          >
                            {p.archived_at
                              ? localize("历史", "History")
                              : r.problems.includes("missing_quote") &&
                                  !r.problems.includes("missing_opening_cost")
                                ? localize("补录股价", "Add a quote")
                                : localize("补充数据", "Add inputs")}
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
            <h2>{localize("计算说明", "How the figures work")}</h2>
            <div>
              <p>
                <ArrowDownRight />
                {localize(
                  " 买入计入成本池，卖出按卖出前平均成本结转。",
                  " Buys increase the cost pool. Sales release shares at the previous average cost.",
                )}
              </p>
              <p>
                <ArrowUpRight />
                {localize(
                  " 浮动盈亏使用保存的股价。已实现盈亏涵盖期初快照以来卖出的股份。",
                  " Unrealized P&L uses each saved price. Realized P&L counts closed shares since the opening snapshot.",
                )}
              </p>
            </div>
            <small>
              {localize(
                "仅含美元股票多头。未计股息、税费、汇率和公司行动。汇总后舍入，不等同税表或时间加权收益。",
                "Long USD stocks only. Excludes dividends, taxes, fees, FX and corporate actions. Totals are rounded after aggregation. These figures are not a tax statement or a time-weighted return.",
              )}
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
            notify(active.symbol + localize(" · 已保存", " · Input saved"));
            edit("");
          }}
          close={() => edit("")}
        />
      )}
    </div>
  );
}
