import { PositionTabs } from "./PositionTabs";
import { usePositionGroup, positionGroup } from "./positionView";
import { useMemo, useState, type PointerEvent } from "react";
import {
  ArrowRight,
  ChevronRight,
  Search,
  CalendarDays,
  ArrowUpRight,
  ArrowDownLeft,
  ShieldCheck,
  ArrowLeft,
} from "lucide-react";
import {
  route,
  base,
  asDate,
  money,
  pretty,
  shares,
  useRead,
  query,
  navigate,
  type Summary,
  type Schema,
} from "./api";
import {
  type Screen,
  Panel,
  Empty,
  SymbolTag,
  Badge,
  Pending,
  Next,
} from "./ui";

import { Briefing } from "./Briefing";
function Flow({ activity }: { activity: Summary["activity"] }) {
  const [days, setDays] = useState(90);
  const [hover, setHover] = useState<number>();
  const end = Date.parse(activity.at(-1)?.day || "");
  const data = activity.filter(
    (r) => end - Date.parse(r.day) < days * 86400000,
  );
  const points: { value: number; day: string }[] = [];
  for (const row of data)
    points.push({
      value: (points.at(-1)?.value || 0) + Number(row.buys) - Number(row.sells),
      day: row.day,
    });
  const net = points.at(-1)?.value || 0;
  const ys = points.map((p) => p.value);
  const lo = Math.min(0, ...ys),
    hi = Math.max(1, ...ys);
  const unit = 10 ** Math.floor(Math.log10((hi - lo) / 4));
  const gap = Math.ceil((hi - lo) / 4 / unit) * unit;
  const min = Math.floor(lo / gap) * gap;
  const ticks = Math.max(4, Math.ceil((hi - min) / gap));
  const max = min + ticks * gap;
  const x = (i: number) =>
    points.length > 1 ? (i / (points.length - 1)) * 590 + 10 : 305;
  const y = (v: number) => 10 + (166 * (max - v)) / (max - min);
  const line = points
    .map((r, i) => (i ? "L" : "M") + x(i) + " " + y(r.value))
    .join(" ");
  const focus = hover != null ? points[hover] : undefined;
  function highlight(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(
      Math.round(
        Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) *
          (points.length - 1),
      ),
    );
  }
  return (
    <section className="card flow">
      <div className="bar">
        <h2>Net trade flow</h2>
        <div className="segments">
          {[7, 30, 90, Infinity].map((n) => (
            <button
              key={n}
              className={days === n ? "chosen" : ""}
              aria-pressed={days === n}
              onClick={() => {
                setDays(n);
                setHover(undefined);
              }}
            >
              {n === Infinity ? "All" : n + "D"}
            </button>
          ))}
        </div>
      </div>
      {!points.length ? (
        <Empty>Import fills to see trade activity.</Empty>
      ) : (
        <>
          <div className="total">{money(net)}</div>
          <p className="hint">Buys minus sells · USD</p>
          <div
            className="plot"
            onPointerMove={highlight}
            onPointerLeave={() => setHover(undefined)}
          >
            {Array.from({ length: ticks + 1 }, (_, i) => max - gap * i).map(
              (v) => (
                <div
                  key={v}
                  className="gridline"
                  style={{ top: y(v) / 1.86 + "%" }}
                >
                  <span>
                    {v.toLocaleString("en-US", {
                      notation: "compact",
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              ),
            )}
            <svg
              viewBox="0 0 610 186"
              preserveAspectRatio="none"
              role="img"
              aria-label="Cumulative value of purchases less sales over selected trading days"
            >
              <defs>
                <linearGradient id="wash" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#55dcb5" stopOpacity=".26" />
                  <stop offset="100%" stopColor="#55dcb5" stopOpacity=".015" />
                </linearGradient>
              </defs>
              <path
                d={
                  line +
                  " L" +
                  x(points.length - 1) +
                  " 176 L" +
                  x(0) +
                  " 176 Z"
                }
                fill="url(#wash)"
              />
              <path
                d={line}
                fill="none"
                stroke="#6eeac6"
                strokeWidth="2.7"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span
              className="point"
              style={{
                left: x(hover ?? points.length - 1) / 6.1 + "%",
                top: y(focus?.value ?? net) / 1.86 + "%",
              }}
            />
            {focus && hover != null && (
              <div
                className="tooltip"
                style={{
                  left: Math.min(75, Math.max(4, x(hover) / 6.1)) + "%",
                }}
              >
                {asDate(focus.day)}
                <br />
                {money(focus.value)}
              </div>
            )}
          </div>
          <div className="xaxis">
            {points.map(
              (r, i) =>
                (i === points.length - 1 ||
                  (i % Math.ceil(points.length / 5) === 0 &&
                    i < points.length - 1 - Math.floor(points.length / 9))) && (
                  <span key={r.day} style={{ left: x(i) / 6.1 + "%" }}>
                    {asDate(r.day).split(",")[0]}
                  </span>
                ),
            )}
          </div>
        </>
      )}
    </section>
  );
}

function QualityChart({ s, id }: { s: Summary; id: string }) {
  const all = s.positions.length;
  const verified = s.positions.filter(
    (r) => r.quality_status === "verified",
  ).length;
  const blocked = s.positions.filter((r) => r.blocked).length;
  const stats = [
    ["Verified", verified, "#13b390"],
    ["Needs review", blocked, "#f3a43e"],
    ["Unverified", all - verified - blocked, "#cbd5e7"],
  ] as const;
  let offset = 0;
  return (
    <section className="card pie">
      <div className="bar">
        <h2>Data quality</h2>
        <ShieldCheck className="subtle" />
      </div>
      <div className="pieBody">
        <div className="ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle
              cx="60"
              cy="60"
              r="51"
              fill="none"
              stroke="#eef2f8"
              strokeWidth="12"
            />
            {stats.map(([label, count, color]) => {
              const part = (100 * count) / (all || 1),
                start = offset;
              offset += part;
              return (
                <circle
                  key={label}
                  cx="60"
                  cy="60"
                  r="51"
                  fill="none"
                  pathLength="100"
                  stroke={color}
                  strokeWidth="12"
                  strokeDasharray={
                    Math.max(part - (part === 100 ? 0 : 0.9), 0) + " 100"
                  }
                  strokeDashoffset={-start}
                  transform="rotate(-90 60 60)"
                />
              );
            })}
          </svg>
          <div>
            <b>{all ? Math.round((verified / all) * 100) + "%" : "—"}</b>
            <small>Verified</small>
          </div>
        </div>
        <div className="legend">
          {stats.map(([label, n, color]) => (
            <div key={label}>
              <i style={{ background: color }} />
              {label}
              <b>{n}</b>
            </div>
          ))}
        </div>
      </div>
      <a href={route(id, "quality")} className="reviewlink">
        {s.quality_counts.open
          ? "Review " +
            s.quality_counts.open +
            " open issue" +
            (s.quality_counts.open > 1 ? "s" : "")
          : "View data quality"}
        <ArrowRight />
      </a>
    </section>
  );
}
function realizedPaths(report: Schema["Release"] | null) {
  const histories = new Map<string, number[]>();
  if (!report) return histories;
  const sorted = [...report.activity].sort((a, b) => a[1].localeCompare(b[1]));
  for (const [symbol, , , , pnl] of sorted) {
    const series = histories.get(symbol) ?? [0];
    series.push(series[series.length - 1] + Math.round(Number(pnl) * 100));
    histories.set(symbol, series);
  }
  return histories;
}

function Trend({ series }: { series?: number[] }) {
  if (!series || series.length < 2) return <>—</>;
  const low = Math.min(...series),
    spread = Math.max(...series) - low;
  const path = series
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        ((i * 100) / (series.length - 1)).toFixed(1) +
        " " +
        (spread ? 26 - (24 * (v - low)) / spread : 14).toFixed(1),
    )
    .join(" ");
  const net = series[series.length - 1];
  const color =
    net > 0 ? "var(--up)" : net < 0 ? "var(--down)" : "var(--muted)";
  return (
    <svg
      viewBox="0 0 100 28"
      className="trend"
      role="img"
      aria-label={
        "Cumulative realized P&L over " + (series.length - 1) + " active days"
      }
    >
      <path d={path + " V28 H0 Z"} fill={color} fillOpacity=".08" />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Overview({ p, summary: s }: Screen & { summary: Summary }) {
  const [search, setSearch] = useState("");
  const [flow, setFlow] = useState(false);
  const [sort, setSort] = useState("ticker");
  const q = useRead<Schema["Pipeline"]>(
    base(p.id) + "/pipeline",
    p.id,
    p.data_version,
  );
  const stale =
    q.data?.published &&
    (q.data.published.version !== p.data_version ||
      (q.meta?.data_version != null &&
        q.meta.data_version !== q.data.published.version));
  const report =
    q.data?.published && !stale && q.data.report?.days.length
      ? q.data.report
      : null;
  const paths = useMemo(() => realizedPaths(report), [report]);
  const v = useRead<Schema["Performance"]>(
    base(p.id) + "/performance",
    p.id,
    p.data_version,
  );
  const values = new Map(v.data?.items.map((r) => [r.symbol, r]));
  const counts = new Map(report?.positions.map((r) => [r[0], r[1]]));
  const pnl = new Map<string, number>();
  for (const a of v.data?.items ?? []) {
    const n = a.statement_realized ?? a.realized;
    if (n != null) pnl.set(a.symbol, Number(n));
  }
  for (const row of report?.positions ?? [])
    if (row[5] != null) pnl.set(row[0], Number(row[5]));
  const classify = (x: Summary["positions"][number]) =>
    positionGroup(
      x.reconstructed_quantity,
      !x.blocked && x.quality_status === "verified",
    );
  const shelf = usePositionGroup(s.positions.map(classify));
  const matches = (x: Summary["positions"][number]) =>
    x.symbol.includes(search.trim().toUpperCase());
  const matched = s.positions.find(matches);
  const rows = s.positions
    .filter((r) => classify(r) === shelf.active && matches(r))
    .sort(
      (a, b) =>
        (sort === "ticker"
          ? 0
          : ((pnl.get(a.symbol) ?? 0) - (pnl.get(b.symbol) ?? 0)) *
            (sort === "loss" ? 1 : -1)) || a.symbol.localeCompare(b.symbol),
    );
  const amount = (n?: string | null) => (n == null ? "—" : money(Number(n)));
  const tone = (n?: number | string | null) =>
    Number(n) > 0 ? "green" : Number(n) < 0 ? "red" : "";
  return (
    <>
      <div className="heading">
        <div>
          <h1>Portfolio overview</h1>
          <p>
            {p.ledger_label} · 当前持仓 {shelf.counts.current} · 历史清仓{" "}
            {shelf.counts.closed}{" "}
            {shelf.counts.review > 0 && <> · 待核对 {shelf.counts.review}</>}
          </p>
        </div>
        <div className="tools">
          {report && (
            <div className="segments">
              <button
                aria-pressed={!flow}
                className={!flow ? "chosen" : ""}
                onClick={() => setFlow(false)}
              >
                P&amp;L
              </button>
              <button
                aria-pressed={flow}
                className={flow ? "chosen" : ""}
                onClick={() => setFlow(true)}
              >
                Flow
              </button>
            </div>
          )}
          <div className="date">
            <CalendarDays />
            As of {asDate(s.source_as_of)}
          </div>
        </div>
      </div>
      {(stale || q.error) && (
        <div className="report-warning" role="status">
          {stale
            ? "Ledger changed. Refresh the pipeline for current realized P&L."
            : "P&L report unavailable."}{" "}
          <a className="textlink" href={route(p.id, "pipeline")}>
            View pipeline →
          </a>
        </div>
      )}
      {report && !flow ? (
        <Briefing key={q.data?.published?.id} pid={p.id} report={report} />
      ) : (
        <div className="dashboard">
          <Flow activity={s.activity} />
          <QualityChart s={s} id={p.id} />
        </div>
      )}
      <section className="card tablecard holdings">
        <div className="bar">
          <div className="yv-positions-title">
            <h2>Positions</h2>
            <PositionTabs
              state={shelf}
              change={() => {
                setSearch("");
                setSort("ticker");
              }}
            />
          </div>
          <div className="tools">
            <div className="search">
              <Search />
              <input
                placeholder="搜索股票代码"
                aria-label="Search symbol"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {shelf.active === "closed" && (
              <select
                aria-label="Sort positions"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="ticker">股票代码 A–Z</option>
                <option value="pnl">盈利优先</option>
                <option value="loss">亏损优先</option>
              </select>
            )}
          </div>
        </div>
        <div className="yv-positions-caption">
          {shelf.active === "current" ? (
            <>
              按最后一次对账显示非零仓位。未录入股价时不估算浮盈亏。平均成本显示到美分，总成本按原始精度计算。
            </>
          ) : shelf.active === "closed" ? (
            "这里只列出余额已归零的股票。已实现盈亏包含该股票的全部历史买卖。"
          ) : (
            "这些标的缺少期初或对账记录，或数量有差异。核对前不计为持有或清仓。"
          )}{" "}
          {search && <>　找到 {rows.length} 项</>}
        </div>
        {rows.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>标的</th>
                  {shelf.active === "current" ? (
                    <>
                      <th>
                        持有股数<small className="mobile-only">平均成本</small>
                      </th>
                      <th>平均成本</th>
                      <th>持仓成本</th>
                      <th>浮动盈亏</th>
                      <th className="trend-col">持仓市值</th>
                      <th className="as-of">对账日期</th>
                    </>
                  ) : shelf.active === "closed" ? (
                    <>
                      <th>已实现盈亏</th>
                      <th>期末股数</th>
                      <th>成交笔数</th>
                      <th>最后成交</th>
                      <th className="trend-col">盈亏走势</th>
                      <th className="as-of">对账状态</th>
                    </>
                  ) : (
                    <>
                      <th>账本股数</th>
                      <th>券商股数</th>
                      <th>差异</th>
                      <th>状态</th>
                      <th className="trend-col">上次核对</th>
                      <th className="as-of">对账日期</th>
                    </>
                  )}
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const history = route(p.id, "history?symbol=" + r.symbol);
                  const item = values.get(r.symbol),
                    net = pnl.get(r.symbol);
                  const valuation = route(
                    p.id,
                    "performance?symbol=" + r.symbol,
                  );
                  const quality = route(
                    p.id,
                    "quality" +
                      (r.issue_ids.length
                        ? "?issue=" + r.issue_ids[0]
                        : "?symbol=" + r.symbol),
                  );
                  const badge = (
                    <a href={quality}>
                      <Badge status={r.quality_status} blocked={r.blocked} />
                    </a>
                  );
                  const tag = (
                    <td>
                      <a href={history}>
                        <SymbolTag symbol={r.symbol} />
                      </a>
                    </td>
                  );
                  const actions = (
                    <td>
                      <div className="yv-pos-actions">
                        <a
                          className="yv-pos-link"
                          href={route(p.id, "review?symbol=" + r.symbol)}
                        >
                          复盘
                        </a>
                        <a
                          className="icon"
                          aria-label={"View history " + r.symbol}
                          href={history}
                        >
                          <ChevronRight />
                        </a>
                      </div>
                    </td>
                  );
                  const date = <td className="as-of">{asDate(r.as_of)}</td>;
                  if (shelf.active === "review")
                    return (
                      <tr key={r.symbol}>
                        {tag}
                        <td className="strong">
                          {shares(r.reconstructed_quantity)}
                          <small className="mobile-only">
                            券商 {shares(r.broker_quantity)}
                          </small>
                        </td>
                        <td>{shares(r.broker_quantity)}</td>
                        <td>{shares(r.difference)}</td>
                        <td>{badge}</td>
                        <td className="trend-col">
                          {shares(r.latest_verified?.quantity)}
                        </td>
                        {date}
                        <td>
                          <a className="yv-pos-link" href={quality}>
                            去核对 →
                          </a>
                        </td>
                      </tr>
                    );
                  if (shelf.active === "closed")
                    return (
                      <tr key={r.symbol}>
                        {tag}
                        <td className={"strong " + tone(net)}>
                          {net == null ? "—" : money(net)}
                          <small className="mobile-only">已清仓</small>
                        </td>
                        <td>0</td>
                        <td>{counts.get(r.symbol) ?? "—"}</td>
                        <td>{asDate(item?.latest_day)}</td>
                        <td className="trend-col">
                          <a
                            href={history}
                            aria-label={"Trade history for " + r.symbol}
                          >
                            <Trend series={paths.get(r.symbol)} />
                          </a>
                        </td>
                        <td className="as-of">{badge}</td>
                        {actions}
                      </tr>
                    );
                  return (
                    <tr key={r.symbol}>
                      {tag}
                      <td className="strong">
                        {shares(r.reconstructed_quantity)}
                        <small className="mobile-only">
                          {amount(item?.average)}
                        </small>
                      </td>
                      <td
                        title={
                          item?.average ? "每股 $" + item.average : undefined
                        }
                      >
                        {!v.data && !v.error
                          ? "核算中…"
                          : amount(item?.average)}
                      </td>
                      <td>{amount(item?.basis)}</td>
                      <td className={tone(item?.unrealized)}>
                        {item?.unrealized != null ? (
                          <a href={valuation} title={item.quote?.as_of}>
                            {amount(item.unrealized)}
                            {item.stale && <small>历史价格</small>}
                          </a>
                        ) : item && !p.archived_at ? (
                          <a href={valuation} className="yv-pos-link">
                            {item.problems.includes("missing_quote")
                              ? "补录股价"
                              : "补充估值"}
                          </a>
                        ) : (
                          <span className="yv-muted">暂无估值</span>
                        )}
                      </td>
                      <td className="trend-col">
                        {amount(item?.market_value)}
                      </td>
                      {date}
                      {actions}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            {!s.positions.length ? (
              <>
                <span>No positions yet.</span>{" "}
                {!p.archived_at && (
                  <>
                    <a
                      className="textlink"
                      href={route(p.id, "quality?add=openings")}
                    >
                      Add an opening balance
                    </a>
                    {" · "}
                    <a className="textlink" href={route(p.id, "imports")}>
                      导入券商流水
                    </a>
                  </>
                )}
              </>
            ) : search ? (
              <>
                <span>本组找不到 {search}。</span>
                <button className="textlink" onClick={() => setSearch("")}>
                  清除搜索
                </button>
                {matched && (
                  <button
                    className="textlink"
                    onClick={() => shelf.set(classify(matched))}
                  >
                    去
                    {classify(matched) === "closed"
                      ? "历史清仓"
                      : classify(matched) === "current"
                        ? "当前持仓"
                        : "待核对"}
                    查看
                  </button>
                )}
              </>
            ) : shelf.active === "current" ? (
              "没有已核对的在持仓位。清仓记录和待核对标的可在上方切换。"
            ) : shelf.active === "closed" ? (
              "暂无已清仓标的。"
            ) : (
              "没有待核对的仓位。"
            )}
          </Empty>
        )}
        {v.error && (
          <p className="yv-positions-caption">
            暂时无法读取估值。
            <button className="textlink" onClick={v.retry}>
              重新加载
            </button>
          </p>
        )}
      </section>
    </>
  );
}

function TradeDetail({
  pid,
  did,
  close,
}: {
  pid: string;
  did: string;
  close: () => void;
}) {
  const [version, setVersion] = useState("");
  const {
    data: r,
    error,
    retry,
  } = useRead<Schema["EventDetail"]>(
    base(pid) + "/decisions/" + did + query({ version }),
    pid,
  );
  return (
    <Panel title="Order details" close={close}>
      {!r ? (
        <Pending error={error} retry={retry} />
      ) : (
        <>
          <div className="bar">
            <SymbolTag symbol={r.symbol} />
            <a className="textlink" href={route(pid, "review?decision=" + did)}>
              AI review
            </a>
            <select
              aria-label="Order revision"
              value={r.version}
              onChange={(e) => setVersion(e.target.value)}
            >
              {r.versions.map((v) => (
                <option key={v} value={v}>
                  Revision {v}
                </option>
              ))}
            </select>
          </div>
          <p>
            {r.order_id || "Single execution"} · {asDate(r.trade_date)} ·{" "}
            {r.side}
          </p>
          <dl>
            <dt>Shares before</dt>
            <dd>{shares(r.before_quantity)}</dd>
            <dt>Shares after</dt>
            <dd>{shares(r.after_quantity)}</dd>
            <dt>Filled</dt>
            <dd>{shares(r.filled_quantity)}</dd>
            <dt>Average price</dt>
            <dd>{money(Number(r.avg_price))}</dd>
          </dl>
          {(r.sequence_uncertain || r.interleaved) && (
            <p className="alert">
              {r.interleaved
                ? "Interleaved orders. Other orders affected this balance."
                : "Order uncertain. No reliable intraday sequence."}
            </p>
          )}
          <h3>Executions · {r.fills.length}</h3>
          {r.fills.map((v, i) => (
            <div className="box" key={i}>
              <b>
                {String(v.fill_id)} · {String(v.quantity)} × $
                {String(v.price_usd)}
              </b>
              <p>{asDate(String(v.executed_at || v.trade_date), true)} ET</p>
              <a
                className="textlink"
                href={route(pid, "imports?batch=" + v.batch_id)}
              >
                Source · line {String(v.line)}
                <ArrowRight />
              </a>
            </div>
          ))}
        </>
      )}
    </Panel>
  );
}

export function History({ p, params }: Screen) {
  const symbol = params.get("symbol") || "",
    from = params.get("from") || "",
    to = params.get("to") || "",
    cursor = params.get("cursor") || "",
    cycle = params.get("cycle") || "";
  const path = (c = "") =>
    route(p.id, "history" + query({ symbol, from, to, cursor: c, cycle }));
  const did = params.get("decision");
  const { data, error, retry } = useRead<Schema["Page_Event_"]>(
    base(p.id) +
      "/decisions" +
      query({ symbol, from, to, cursor, cycle_id: cycle }),
    p.id,
  );
  return (
    <>
      <div className="heading">
        <div>
          <h1>Trade history</h1>
          <p>Orders and their individual executions · New York time</p>
        </div>
      </div>
      <section className="card tablecard">
        <form
          className="filters"
          key={[symbol, from, to].join()}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            navigate(
              route(
                p.id,
                "history" +
                  query({
                    symbol: String(f.get("symbol")).trim().toUpperCase(),
                    from: String(f.get("from")),
                    to: String(f.get("to")),
                  }),
              ),
            );
          }}
        >
          <label>
            Symbol
            <input
              name="symbol"
              defaultValue={symbol}
              placeholder="All symbols"
            />
          </label>
          <label>
            From
            <input type="date" name="from" defaultValue={from} />
          </label>
          <label>
            Before
            <input name="to" type="date" defaultValue={to} />
          </label>
          <button>Apply</button>
          <a className="textlink" href={route(p.id, "history")}>
            Clear
          </a>
        </form>
        {cycle && <p className="note">Filtered by holding cycle</p>}
        {!data ? (
          <Pending error={error} retry={retry} />
        ) : data.items.length ? (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Executed (ET)</th>
                    <th>Side</th>
                    <th>Action</th>
                    <th>Shares</th>
                    <th>Avg. price</th>
                    <th>Before → After</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <a
                          href={
                            path(cursor) +
                            (path(cursor).includes("?") ? "&" : "?") +
                            "decision=" +
                            r.id
                          }
                        >
                          <SymbolTag symbol={r.symbol} />
                        </a>
                      </td>
                      <td>{asDate(r.first_at || r.trade_date, true)}</td>
                      <td>
                        <span className={r.side === "BUY" ? "green" : "red"}>
                          {r.side === "BUY" ? (
                            <ArrowDownLeft />
                          ) : (
                            <ArrowUpRight />
                          )}
                          {r.side}
                        </span>
                      </td>
                      <td>
                        {r.cycle_id ? (
                          <a
                            className="textlink"
                            title="Filter by holding cycle"
                            href={route(
                              p.id,
                              "history" +
                                query({ symbol: r.symbol, cycle: r.cycle_id }),
                            )}
                          >
                            {pretty(r.action)}
                          </a>
                        ) : (
                          pretty(r.action)
                        )}
                      </td>
                      <td>{shares(r.filled_quantity)}</td>
                      <td>{money(Number(r.avg_price))}</td>
                      <td>
                        {shares(r.before_quantity)} → {shares(r.after_quantity)}
                      </td>
                      <td>
                        <button
                          className="icon"
                          aria-label={"Open order " + r.order_id}
                          onClick={() =>
                            navigate(
                              path(cursor) +
                                (path(cursor).includes("?") ? "&" : "?") +
                                "decision=" +
                                r.id,
                            )
                          }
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
              onChange={(c) => navigate(path(c))}
            />
          </>
        ) : (
          <Empty>
            No orders in this range.{" "}
            <a className="textlink" href={route(p.id)}>
              <ArrowLeft />
              Overview
            </a>
          </Empty>
        )}
      </section>
      {did && (
        <TradeDetail
          pid={p.id}
          did={did}
          close={() => navigate(path(cursor))}
        />
      )}
    </>
  );
}
