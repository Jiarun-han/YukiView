import { say as localize } from "./language";
import { PositionTabs } from "./PositionTabs";
import { positionGroup, usePositionGroup } from "./positionView";
import { useEffect, useRef, useState } from "react";
import {
  Database,
  Layers3,
  CheckCheck,
  Snowflake,
  Play,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
} from "lucide-react";
import {
  route,
  dayHistory,
  base,
  money,
  asDate,
  useWrite,
  type Schema,
} from "./api";
import { type Screen, ErrorNote, Pending } from "./ui";
import { usePipeline } from "./usePipeline";
import "./pipeline.css";

type Report = Schema["Release"];
const usd = (v: string) => money(Number(v));
const tint = (v: string) =>
  Number(v) < 0 ? "pl-neg" : Number(v) > 0 ? "pl-pos" : "";
const num = (v: string) =>
  Number(v).toLocaleString("en-US", { maximumFractionDigits: 8 });
const states: Record<string, string> = {
  succeeded: localize("已发布", "Published"),
  running: localize("核算中", "Running"),
  queued: localize("排队中", "Queued"),
  failed: localize("发布失败", "Publication failed"),
};
const reasons: Record<string, string> = {
  ambiguous_fill: localize(
    "无法确认成交顺序，请核对时间。",
    "Check the execution times and their order.",
  ),
  lease_exhausted: localize(
    "后台任务多次中断，请检查后台服务后重试。",
    "Worker interrupted repeatedly. Check the worker before retrying.",
  ),
  timeout: localize(
    "计算超时，请检查后台服务。",
    "The build timed out. Check the worker.",
  ),
  analytics_failed: localize(
    "构建失败，请检查本机数仓环境。",
    "Build failed. Check the local warehouse environment.",
  ),
  partial_amounts: localize(
    "部分成交缺少收付金额",
    "Statement amounts missing",
  ),
  unverified_ledger: localize(
    "请先核对期初、期末、成本和异常行",
    "Check opening and closing balances, costs and flagged rows",
  ),
  no_trades: localize("缺少可核验的成交记录", "No verified executions"),
  source_changed: localize("账本已更新，请重跑", "Ledger changed. Run again."),
  dbt_checks_failed: localize("dbt 质量检查未通过", "dbt checks failed"),
  snow_mismatch: localize(
    "两个本地引擎计算结果不一致",
    "Local engines disagree",
  ),
  day_mismatch: localize(
    "当日或累计盈亏逐分核对未通过",
    "Daily or cumulative P&L differs by at least one cent",
  ),
  ledger_totals: localize("与工作台收益不一致", "Mismatch with performance"),
};

function failure(code?: string | null) {
  return (
    reasons[code ?? ""] ??
    localize(
      "后台核对未通过，请查看运行记录。",
      "Build checks failed. See run history.",
    )
  );
}

export function Pipeline({ p, params, refresh }: Screen) {
  const day = params.get("day") || "";
  const root = base(p.id) + "/pipeline";
  const q = usePipeline(root, p.id);
  const w = useWrite(p.id);
  const [mode, pick] = useState("incremental"),
    [since, start] = useState("");
  const d = q.data,
    latest = d?.runs[0],
    busy = !!q.active;
  const { load } = q;
  const notified = useRef("");
  const submitted = useRef<{
    known: Set<string>;
    version: number;
    full: boolean;
    since: string | null;
  } | null>(null);
  const { confirmInterrupted } = w;
  useEffect(() => {
    const sent = submitted.current;
    if (!w.error || !sent || !latest || sent.known.has(latest.id)) return;
    if (
      latest.version === sent.version &&
      latest.full === sent.full &&
      latest.since === sent.since
    ) {
      confirmInterrupted();
      submitted.current = null;
    }
  }, [w.error, latest, confirmInterrupted]);
  useEffect(() => {
    // A second tab can update the ledger while we wait. Refresh the shared
    // portfolio list once, so returning to Overview uses the same revision.
    if (q.version != null && q.version > p.data_version) {
      const key = p.id + "/" + q.version;
      if (notified.current !== key) {
        notified.current = key;
        refresh();
      }
    }
  }, [q.version, p.id, p.data_version, refresh]);
  useEffect(() => {
    // A lost POST response can still mean the server accepted the job.
    if (w.error) load();
  }, [w.error, load]);
  if (!d) return <Pending retry={() => load()} error={q.error} />;
  const r = d.report,
    pub = d.published;
  const version = Math.max(q.version ?? p.data_version, p.data_version);
  const stale = pub && pub.version !== version;
  const shownMode = q.active
    ? q.active.full
      ? "full"
      : q.active.since
        ? "since"
        : "incremental"
    : mode;
  const runs = q.active
    ? [q.active, ...d.runs.filter((run) => run.id !== q.active?.id)].slice(
        0,
        10,
      )
    : d.runs;
  return (
    <div className="pl">
      <div className="heading">
        <div>
          <h1>{localize("数据管道", "Data pipeline")}</h1>
          <p>
            {localize(
              "本机数仓 · PostgreSQL / dbt / Snowflake SQL 模拟",
              "Local warehouse · PostgreSQL / dbt / Snowflake SQL simulation",
            )}
          </p>
        </div>
        <div className="pl-controls">
          <button
            aria-label={localize("刷新状态", "Refresh status")}
            onClick={() => {
              w.clearError();
              load();
            }}
            disabled={w.busy || q.checking}
          >
            <RefreshCw />
          </button>
          <select
            aria-label={localize("运行模式", "Run mode")}
            disabled={w.busy || busy}
            value={shownMode}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="incremental">
              {pub
                ? localize("增量更新", "Incremental")
                : localize("首次全量构建", "First full build")}
            </option>
            <option value="full">{localize("全量重建", "Full rebuild")}</option>
            <option value="since">
              {localize("按日期补跑", "Backfill by date")}
            </option>
          </select>
          {shownMode === "since" && (
            <input
              aria-label={localize("补跑起始日", "Backfill from")}
              type="date"
              disabled={w.busy || busy}
              value={q.active?.since ?? since}
              onChange={(e) => start(e.target.value)}
            />
          )}
          <button
            className="primary"
            disabled={
              !d.enabled ||
              busy ||
              q.checking ||
              !!q.error ||
              w.busy ||
              !!p.archived_at ||
              (mode === "since" && !since)
            }
            onClick={() => {
              const body = {
                full: mode === "full",
                since: mode === "since" ? since : null,
              };
              submitted.current = {
                known: new Set(d.runs.map((r) => r.id)),
                version,
                full: body.full || (!body.since && !pub),
                since: body.since,
              };
              void w.send<Schema["Build"]>(root, body, load);
            }}
          >
            <Play />
            {q.active?.status === "queued"
              ? localize("排队中…", "Queued…")
              : busy
                ? localize("运行中…", "Running…")
                : w.busy
                  ? localize("提交中…", "Submitting…")
                  : localize("运行管道", "Run pipeline")}
          </button>
        </div>
      </div>
      <ErrorNote error={w.error} />
      {!d.enabled && (
        <p role="alert">
          {localize(
            "本机尚未安装分析环境。",
            "Analytics environment not installed locally.",
          )}
        </p>
      )}
      {q.error && (
        <div className="pl-notice warn" role="alert">
          {localize(
            "暂时无法刷新状态。保留上次读取的结果，正在自动重连。请勿重复提交。",
            "Status unavailable. Showing the last snapshot while reconnecting. No need to resubmit.",
          )}
        </div>
      )}
      {busy && (
        <div className="pl-notice" role="status">
          {q.active?.status === "queued"
            ? localize(
                "任务已排队，等待后台领取。可以离开页面，稍后回来查看。",
                "Job queued. Waiting for a worker. You can leave this page and return later.",
              )
            : localize(
                "后台正在核对账本并构建报表。完成前保留上一版结果。",
                "Running ledger checks and building the report. Previous results stay visible until completion.",
              )}
        </div>
      )}
      {!busy && latest?.status === "failed" && (
        <div role="alert" className="pl-notice warn">
          {failure(latest.error)}{" "}
          {localize("本次未发布。", "No new report published.")}{" "}
          <a href={route(p.id, "quality")}>
            {localize("检查账本", "Check ledger")}
          </a>
        </div>
      )}
      {r && pub && !r.days.length ? (
        <div role="alert" className="pl-notice warn">
          {localize(
            "这份报表缺少每日记录，请全量重建。",
            "This report has no daily rows. Run a full rebuild.",
          )}
        </div>
      ) : r && pub ? (
        <>
          <div className="pl-banner">
            <div>
              <div className="pl-check">
                {!stale && !q.error && <CircleCheck />}{" "}
                {q.error
                  ? localize(
                      "上次读取的报表 · 状态待确认",
                      "Last report · Status unconfirmed",
                    )
                  : !stale
                    ? localize("已与当前账本核对", "Matched current ledger")
                    : localize(
                        "旧版结果 · 请重新运行",
                        "Stale report · Run again",
                      )}{" "}
                · v{pub.version}
                {stale &&
                  !q.error &&
                  localize(" · 当前账本 v", " · Ledger v") + version}
              </div>
              <h2>{usd(r.net)}</h2>
              <p>
                {r.cash
                  ? localize("报表收付", "Statement cash")
                  : localize("成交单价", "Fill prices")}
                {localize(
                  "口径已实现盈亏 · 成交价口径",
                  " realized P&L · Fill prices",
                )}{" "}
                {usd(r.gross)}
              </p>
            </div>
            <div className="pl-numbers">
              {[
                [r.total.toLocaleString("en-US"), localize("成交", "Fills")],
                [
                  r.positions.length,
                  localize(
                    "标的",
                    r.positions.length === 1 ? "Symbol" : "Symbols",
                  ),
                ],
                [r.days.length, localize("成交日", "Trading days")],
                [r.activity.length, localize("标的日记录", "Symbol-days")],
              ].map(([n, k]) => (
                <div key={k}>
                  <strong>{n}</strong>
                  {k}
                </div>
              ))}
            </div>
          </div>
          {day && <Curve key={pub.id + day} r={r} pid={p.id} initial={day} />}
          <div className="pl-section">
            <div className="pl-head">
              <h2>{localize("从成交到发布", "From fills to publication")}</h2>
              <small>
                {asDate(pub.finished_at, true)}
                {localize(" 美东 ·", " ET ·")}{" "}
                {((pub.ms || 0) / 1000).toFixed(1)}
                {localize(" 秒", " sec")}
              </small>
            </div>
            <div className="pl-chain">
              {[
                {
                  icon: Database,
                  title: "PostgreSQL",
                  sub: r.total + localize(" 笔已核对", "  verified"),
                  ms: r.times.extract + r.times.stage,
                },
                {
                  icon: Layers3,
                  title: localize("dbt 构建", "dbt build"),
                  sub:
                    r.models.length +
                    localize(" 个模型 · ", "  models ·  ") +
                    r.tests +
                    localize(" 项测试", "  tests"),
                  ms: r.times.dbt,
                },
                {
                  icon: CheckCheck,
                  title: localize("账本对照", "Ledger comparison"),
                  sub:
                    r.positions.length +
                    localize(
                      " 个标的 · 0 差异",
                      r.positions.length === 1
                        ? " symbol · 0 differences"
                        : " symbols · 0 differences",
                    ),
                  ms: r.times.ledger,
                },
                {
                  icon: Snowflake,
                  title: "Snowflake SQL",
                  sub: localize(
                    "本机模拟 · 逐日一致",
                    "Local simulation · Daily match",
                  ),
                  ms: r.times.snow,
                },
              ].map(({ icon: Icon, title, sub, ms }) => (
                <div key={title}>
                  <div>
                    <Icon />
                    {title}
                  </div>
                  <b>{sub}</b>
                  <small>{ms} ms</small>
                </div>
              ))}
            </div>
            <div className="pl-head">
              <p>
                {localize("本轮新增 ", "New ")}
                {r.arrivals}
                {localize(" 笔 · 重建 ", "  fills · Rebuilt  ")}
                {r.dirty}
                {localize(" 个标的的 ", "  symbols covering  ")}
                {r.rebuilt} {localize("笔成交 · 复用 ", " fills · Reused ")}
                {r.total - r.rebuilt}
                {localize(" 笔", "  fills")}
              </p>
              <small>
                {localize("结果指纹 ", "Result fingerprint ")}
                {r.checksum.slice(0, 12)}
              </small>
            </div>
            <details>
              <summary>
                {localize("查看 dbt 模型与核对规则", "dbt models and checks")}
              </summary>
              <p>
                {localize(
                  "从账本读取一致快照，按入库时间与成交 ID 识别新增，按标的指纹查找修订。延迟补传会重算受影响标的的完整持仓历史。未变化的标的沿用上版日记录。按日期补跑会重算起始日及之后有成交的标的。",
                  "Take a consistent ledger snapshot. Ingestion time and fill IDs identify new rows. Symbol fingerprints catch edits. Rebuild the entire history of changed symbols including late arrivals. Reuse unchanged days. Backfills rebuild symbols traded on or after the start date.",
                )}
              </p>
              <p>
                {localize("最近入库 ", "Last ingested ")}
                {asDate(r.watermark[0], true)}
                {localize(
                  " ET · 最早受影响日",
                  " ET · First affected date",
                )}{" "}
                {r.earliest || localize("无变化", "No changes")}
              </p>
              <p>
                {localize(
                  "本机 FakeSnow 使用内存数据库进行全量复算，逐日核对成交数、股数与盈亏，不连接 Snowflake 云账户。模拟耗时仅表示本机运行时间。",
                  "FakeSnow recomputes daily fills, shares and P&L in local memory. No Snowflake cloud account is used. Durations reflect local execution only.",
                )}
              </p>
              <ol>
                {r.models.map((m, i) => (
                  <li key={m}>
                    <code>{m}</code> ·{" "}
                    {
                      [
                        localize(
                          "标准化交易方向、数量和时间",
                          "Standardize direction, quantity and time",
                        ),
                        localize("组合维度", "Portfolio dimension"),
                        localize(
                          "证券和期初成本",
                          "Securities and opening cost",
                        ),
                        localize(
                          "成交事实与已实现损益",
                          "Fills and realized P&L",
                        ),
                        localize(
                          "标的在有成交日的收盘持仓",
                          "End-of-day holdings on active days",
                        ),
                        localize(
                          "对比券商快照及工作台盈亏",
                          "Check against broker snapshot and workspace",
                        ),
                        localize(
                          "按组合汇总每日盈亏",
                          "Roll up daily P&L by portfolio",
                        ),
                      ][i]
                    }
                  </li>
                ))}
              </ol>
            </details>
          </div>
          {!day && <Curve key={pub.id} r={r} pid={p.id} />}
          <Positions r={r} pid={p.id} />
        </>
      ) : busy ? null : (
        <section className="pl-section">
          <h2>{localize("建立第一份报表", "Create your first report")}</h2>
          <p>
            {localize(
              "先确认期初、成交和期末快照，再点「运行管道」。首次运行会自动全量构建。数据仅在本机处理。",
              "Verify opening shares, fills and closing snapshot, then run the pipeline. The first run is a full local build.",
            )}
          </p>
        </section>
      )}
      <div className="pl-section">
        <div className="pl-head">
          <h2>{localize("运行记录", "Run history")}</h2>
          <small>{localize("最多显示最近 10 次", "Latest 10")}</small>
        </div>
        <div className="pl-scroll">
          <table>
            <thead>
              <tr>
                {[
                  localize("开始时间 · ET", "Started · ET"),
                  localize("模式", "Mode"),
                  localize("账本", "Ledger"),
                  localize("状态", "Status"),
                  localize("总耗时", "Duration"),
                  localize("结果指纹", "Result fingerprint"),
                ].map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((b) => (
                <tr key={b.id}>
                  <td>{asDate(b.created_at, true)}</td>
                  <td>
                    {b.full
                      ? localize("全量", "Full")
                      : b.since
                        ? localize("补跑 ", "Backfill ") + b.since
                        : localize("增量", "Incremental")}
                  </td>
                  <td>v{b.version}</td>
                  <td className={b.error ? "pl-neg" : "pl-pos"}>
                    {states[b.status] || b.status} {b.error && failure(b.error)}
                  </td>
                  <td>{b.ms ? (b.ms / 1000).toFixed(1) + " s" : "—"}</td>
                  <td>{b.checksum?.slice(0, 12) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          {localize("本机 API 最近 ", "Recent local API  ")}
          {d.request_count}
          {localize(" 次请求 · P95 ", "  requests · P95  ")}
          {d.p95 ?? "—"}
          {localize(" ms · 服务错误 ", "  ms · Server errors  ")}
          {d.errors}
          {localize(" 次", "  times")}
        </p>
        <small>
          {!busy && !q.error && (
            <>
              {localize("组合全部任务 · 进行中 ", "Active portfolio jobs  ")}
              {d.queued} ·{" "}
            </>
          )}
          {localize("历史失败 ", "Past failures ")}
          {d.failed}
          {localize(" · 最近估值日", " · Latest valuation")}{" "}
          {d.quote_day || localize("暂无", "None")}
        </small>
      </div>
    </div>
  );
}
type Props = { r: Report; pid: string };
function Curve({ r, pid, initial }: Props & { initial?: string }) {
  const days = r.days,
    last = days.length - 1;
  const start = days.findIndex((d) => d[0] === initial);
  const [index, show] = useState(start < 0 ? last : start);
  const month = r.months?.find((m) => m[0] === days[index][0].slice(0, 7));
  const values = days.map((t) => Number(t[6]));
  const lo = Math.min(...values, 0),
    hi = Math.max(...values, 0);
  const x = (i: number) => (i * 1000) / (last || 1);
  const y = (n: number) => 10 + (150 * (hi - n)) / (hi - lo || 1);
  const points = values.map((n, i) => x(i) + "," + y(n)).join(" ");
  const [day, count, , net, gross, gap, cumulative] = days[index];
  const detail = r.activity
    .filter((a) => a[1] === day)
    .sort((a, b) => Number(a[4]) - Number(b[4]));
  return (
    <section className="pl-section">
      <div className="pl-head">
        <div>
          <h2>
            {localize("累计已实现盈亏 · USD", "Cumulative realized P&L · USD")}
          </h2>
          {initial && start < 0 && (
            <p role="status">
              {localize(
                "所选日期无成交，已显示最近成交日。",
                "No trades that day. Showing the latest trading day.",
              )}
            </p>
          )}
          <p>
            {day}
            {localize(" 收盘 ", " Close ")}
            <b className={tint(cumulative)}>{usd(cumulative)}</b>
          </p>
        </div>
        <div className="pl-controls">
          <button
            aria-label={localize("上一个成交日", "Previous active day")}
            disabled={index === 0}
            onClick={() => show(index - 1)}
          >
            <ChevronLeft />
          </button>
          <select
            aria-label={localize("选择成交日", "Select day")}
            value={index}
            onChange={(e) => show(Number(e.target.value))}
          >
            {days.map((t, i) => (
              <option key={t[0]} value={i}>
                {t[0]}
              </option>
            ))}
          </select>
          <button
            aria-label={localize("下一个成交日", "Next active day")}
            disabled={index === last}
            onClick={() => show(index + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {month && (
        <div className="pl-month">
          <div className="pl-head">
            <span>
              <Snowflake /> {month[0]}
              {localize(" · 共 ", " · Total  ")}
              {month[3]}
              {localize(" 笔 · 本月已实现", "  fills · Month realized")}{" "}
              <b className={tint(month[4])}>{usd(month[4])}</b>
            </span>
            <button
              onClick={() => show(days.findIndex((t) => t[0] === month[1]))}
            >
              {localize("查看月内最低日 ", "View worst day of month ")}
              {month[1]} · {usd(month[2])}
            </button>
          </div>
          <details>
            <summary>
              {localize(
                "这条 Snowflake SQL 怎么算？",
                "How does the Snowflake query work?",
              )}
            </summary>
            <p>
              {localize(
                "先按月汇总，再按当日已实现盈亏从低到高排名。QUALIFY 保留每月第一行，同额取最早一天。使用本机模拟器执行并与 PostgreSQL 核对。",
                "Rank daily P&L from lowest to highest within each month. QUALIFY keeps the first row, breaking ties by earliest date. Run locally and compare with PostgreSQL.",
              )}
            </p>
            <pre>{r.monthly_sql}</pre>
          </details>
        </div>
      )}
      <div className="pl-chart">
        <svg
          viewBox="0 0 1000 175"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="pl-blue" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="var(--plot)" stopOpacity=".24" />
              <stop offset="100%" stopColor="var(--plot)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <polygon
            points={"0,175 " + points + " 1000,175"}
            fill="url(#pl-blue)"
          />
          <line
            x1="0"
            x2="1000"
            y1={y(0)}
            y2={y(0)}
            stroke="#9bb2d2"
            strokeDasharray="6 4"
          />
          <polyline
            stroke="var(--plot)"
            strokeWidth="2.3"
            vectorEffect="non-scaling-stroke"
            fill="none"
            points={points}
          />
          <line
            x1={x(index)}
            x2={x(index)}
            y1={0}
            y2={175}
            stroke="var(--plot)"
          />
        </svg>
        <b
          style={{
            left: x(index) / 10 + "%",
            top: y(values[index]) / 1.75 + "%",
          }}
        />
        <input
          type="range"
          min="0"
          max={last}
          value={index}
          onChange={(e) => show(Number(e.target.value))}
          aria-label={localize("拖动切换成交日", "Drag to change day")}
        />
      </div>
      <div className="pl-head">
        <small>{days[0][0]}</small>
        <small>
          {localize(
            "沿曲线拖动查看当日成交",
            "Drag along the curve for daily trades",
          )}
        </small>
        <small>{days[last][0]}</small>
      </div>
      <div className="pl-head pl-summary">
        <span>
          {count}
          {localize(" 笔成交 · 当日已实现 ", "  fills · Realized  ")}
          <b className={tint(net)}>{usd(net)}</b>
          {localize(" · 按成交价 ", " · At fill prices ")}
          {usd(gross)}{" "}
          {r.cash &&
            localize(" · 当日收付差额 ", " · Statement gap ") + usd(gap)}
        </span>
        <a href={dayHistory(pid, day)}>
          {localize("查看当日成交 →", "View day →")}
        </a>
        <a href={route(pid, "coach?day=" + day)}>
          {localize("去当天复盘 →", "Review day →")}
        </a>
      </div>
      <div className="pl-scroll">
        <table>
          <thead>
            <tr>
              <th>{localize("标的", "Symbol")}</th>
              <th>{localize("成交笔数", "Fill count")}</th>
              <th>{localize("收盘股数", "Closing shares")}</th>
              <th>{localize("当日已实现", "Realized today")}</th>
              <th>{localize("成交明细", "Executions")}</th>
            </tr>
          </thead>
          <tbody>
            {detail.map(([s, , n, q, v]) => (
              <tr key={s}>
                <td>
                  <a href={route(pid, "review?symbol=" + s)}>{s}</a>
                </td>
                <td>{n}</td>
                <td>{num(q)}</td>
                <td className={tint(v)}>{usd(v)}</td>
                <td>
                  <a href={dayHistory(pid, day, s)}>
                    {localize("查看 ", "View  ")}
                    {s}
                    {localize(" 成交 →", " Fills →")}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        {localize(
          "按成交日排列，跳过无交易日。买入时发生的收付差额随卖出结转，可能含费用和舍入。未计浮盈亏。",
          "Trading days only. Buy-side differences are allocated on sale. Includes possible costs and rounding. Excludes unrealized P&L.",
        )}
      </small>
    </section>
  );
}
function Positions({ r, pid }: Props) {
  const [symbol, find] = useState("");
  const shelf = usePositionGroup(
    r.positions.map((row) =>
      positionGroup(
        row[2],
        row[3] != null && Number(row[3]) === Number(row[2]),
      ),
    ),
  );
  const rows = r.positions
    .filter(
      (row) =>
        positionGroup(
          row[2],
          row[3] != null && Number(row[3]) === Number(row[2]),
        ) === shelf.active && row[0].includes(symbol.trim().toUpperCase()),
    )
    .sort((a, b) => Number(b[2]) - Number(a[2]) || Number(a[5]) - Number(b[5]));
  return (
    <div className="pl-section">
      <div className="pl-head">
        <h2>{localize("期末对账", "Closing reconciliation")}</h2>
        <PositionTabs compact state={shelf} change={() => find("")} />
        <input
          placeholder={localize("搜索标的", "Search symbol")}
          aria-label={localize("搜索期末持仓", "Search ending holdings")}
          type="search"
          value={symbol}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <div className="pl-scroll pl-limited">
        <table>
          <thead>
            <tr>
              {[
                localize("标的", "Symbol"),
                localize("笔数", "Fills"),
                localize("数仓股数", "Warehouse shares"),
                localize("快照股数", "Broker shares"),
                localize("成交价盈亏", "Fill P&L"),
                r.cash
                  ? localize("收付盈亏", "Statement P&L")
                  : localize("已实现", "Realized"),
                localize("核对", "Check"),
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={7}>
                  {localize(
                    "本组没有匹配的标的。",
                    "No symbols in this group.",
                  )}
                </td>
              </tr>
            )}
            {rows.map(([sym, n, q, b, , v, g]) => (
              <tr key={sym}>
                <td>
                  <a href={route(pid, "review?symbol=" + sym)}>{sym}</a>
                </td>
                <td>{n}</td>
                <td>{num(q)}</td>
                <td>{num(b)}</td>
                <td>{usd(g)}</td>
                <td className={tint(v)}>{usd(v)}</td>
                <td className={shelf.active === "review" ? "" : "pl-pos"}>
                  {shelf.active === "review"
                    ? localize("待核对", "Needs review")
                    : localize("一致", "Matched")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
