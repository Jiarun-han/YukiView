import { PositionTabs } from "./PositionTabs";
import { positionGroup, usePositionGroup } from "./positionView";
import { useEffect, useState } from "react";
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
  useRead,
  useWrite,
  type Schema,
} from "./api";
import { type Screen, ErrorNote, Pending } from "./ui";
import "./pipeline.css";

type Report = Schema["Release"];
const usd = (v: string) => money(Number(v));
const tint = (v: string) =>
  Number(v) < 0 ? "pl-neg" : Number(v) > 0 ? "pl-pos" : "";
const num = (v: string) =>
  Number(v).toLocaleString("en-US", { maximumFractionDigits: 8 });
const states: Record<string, string> = {
  succeeded: "已发布",
  running: "核算中",
  queued: "排队中",
  failed: "发布失败",
};
const reasons: Record<string, string> = {
  partial_amounts: "部分成交缺少收付金额",
  unverified_ledger: "请先核对期初、期末、成本和异常行",
  no_trades: "缺少可核验的成交记录",
  source_changed: "账本已更新，请重跑",
  dbt_checks_failed: "dbt 质量检查未通过",
  snow_mismatch: "两个本地引擎计算结果不一致",
  day_mismatch: "当日或累计盈亏逐分核对未通过",
  ledger_totals: "与工作台收益不一致",
};

export function Pipeline({ p, params }: Screen) {
  const day = params.get("day") || "";
  const root = base(p.id) + "/pipeline";
  const q = useRead<Schema["Pipeline"]>(root, p.id),
    w = useWrite(p.id);
  const [mode, pick] = useState("incremental"),
    [since, start] = useState("");
  const d = q.data,
    latest = d?.runs[0],
    busy = latest && ["queued", "running"].includes(latest.status);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(q.retry, 1600);
    return () => clearTimeout(t);
  }, [busy, q.retry]);
  if (!d) return <Pending retry={q.retry} error={q.error} />;
  const r = d.report,
    pub = d.published;
  return (
    <div className="pl">
      <div className="heading">
        <div>
          <h1>Data pipeline</h1>
          <p>本机数仓 · PostgreSQL / dbt / Snowflake SQL 模拟</p>
        </div>
        <div className="pl-controls">
          <button aria-label="刷新状态" onClick={q.retry}>
            <RefreshCw />
          </button>
          <select
            aria-label="运行模式"
            value={mode}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="incremental">增量更新</option>
            <option value="full">全量重建</option>
            <option value="since">按日期补跑</option>
          </select>
          {mode === "since" && (
            <input
              aria-label="补跑起始日"
              type="date"
              value={since}
              onChange={(e) => start(e.target.value)}
            />
          )}
          <button
            className="primary"
            disabled={
              !d.enabled ||
              !!busy ||
              w.busy ||
              !!p.archived_at ||
              (mode === "since" && !since)
            }
            onClick={() =>
              w.send(
                root,
                {
                  full: mode === "full",
                  since: mode === "since" ? since : null,
                },
                q.retry,
              )
            }
          >
            <Play />
            {busy ? "运行中…" : "运行管道"}
          </button>
        </div>
      </div>
      <ErrorNote error={w.error} />
      {!d.enabled && <p role="alert">本机尚未安装分析环境。</p>}
      {busy && (
        <div className="pl-notice" role="status">
          正在核对账本、构建 dbt 模型并运行本地 Snowflake
          SQL。完成前保留上一版结果。
        </div>
      )}
      {latest?.status === "failed" && (
        <div role="alert" className="pl-notice warn">
          {reasons[latest.error || ""] || latest.error}。本次未发布。{" "}
          <a href={route(p.id, "quality")}>检查账本</a>
        </div>
      )}
      {r && pub ? (
        <>
          <div className="pl-banner">
            <div>
              <div className="pl-check">
                <CircleCheck />{" "}
                {pub.version === p.data_version
                  ? "已与当前账本核对"
                  : "旧版结果 · 请重新运行"}{" "}
                · v{pub.version}
              </div>
              <h2>{usd(r.net)}</h2>
              <p>
                {r.cash ? "报表收付" : "成交单价"}口径已实现盈亏 · 成交价口径{" "}
                {usd(r.gross)}
              </p>
            </div>
            <div className="pl-numbers">
              {[
                [r.total.toLocaleString("en-US"), "成交"],
                [r.positions.length, "标的"],
                [r.days.length, "成交日"],
                [r.activity.length, "标的日记录"],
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
              <h2>从成交到发布</h2>
              <small>
                {asDate(pub.finished_at, true)} ET ·{" "}
                {((pub.ms || 0) / 1000).toFixed(1)} 秒
              </small>
            </div>
            <div className="pl-chain">
              {[
                {
                  icon: Database,
                  title: "PostgreSQL",
                  sub: r.total + " 笔已核对",
                  ms: r.times.extract + r.times.stage,
                },
                {
                  icon: Layers3,
                  title: "dbt build",
                  sub: r.models.length + " 个模型 · " + r.tests + " 项测试",
                  ms: r.times.dbt,
                },
                {
                  icon: CheckCheck,
                  title: "账本对照",
                  sub: r.positions.length + " 个标的 · 0 差异",
                  ms: r.times.ledger,
                },
                {
                  icon: Snowflake,
                  title: "Snowflake SQL",
                  sub: "本机模拟 · 逐日一致",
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
                本轮新增 {r.arrivals} 笔 · 重建 {r.dirty} 个标的的 {r.rebuilt}{" "}
                笔成交 · 复用 {r.total - r.rebuilt} 笔
              </p>
              <small>结果指纹 {r.checksum.slice(0, 12)}</small>
            </div>
            <details>
              <summary>查看 dbt 模型与核对规则</summary>
              <p>
                从账本读取一致快照，按入库时间与成交 ID
                识别新增，按标的指纹查找修订。延迟补传会重算受影响标的的完整持仓历史。未变化的标的沿用上版日记录。按日期补跑会重算起始日及之后有成交的标的。
              </p>
              <p>
                最近入库 {asDate(r.watermark[0], true)} ET · 最早受影响日{" "}
                {r.earliest || "无变化"}
              </p>
              <p>
                本机 FakeSnow
                使用内存数据库进行全量复算，逐日核对成交数、股数与盈亏，不连接
                Snowflake 云账户。模拟耗时仅表示本机运行时间。
              </p>
              <ol>
                {r.models.map((m, i) => (
                  <li key={m}>
                    <code>{m}</code> ·{" "}
                    {
                      [
                        "标准化交易方向、数量和时间",
                        "组合维度",
                        "证券和期初成本",
                        "成交事实与已实现损益",
                        "标的在有成交日的收盘持仓",
                        "对比券商快照及工作台盈亏",
                        "按组合汇总每日盈亏",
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
      ) : (
        <section className="pl-section">
          <h2>建立第一份报表</h2>
          <p>
            先确认期初、成交和期末快照，再点「运行管道」。首次运行会自动全量构建。数据仅在本机处理。
          </p>
        </section>
      )}
      <div className="pl-section">
        <div className="pl-head">
          <h2>运行记录</h2>
          <small>最多显示最近 10 次</small>
        </div>
        <div className="pl-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "开始时间 · ET",
                  "模式",
                  "账本",
                  "状态",
                  "总耗时",
                  "结果指纹",
                ].map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.runs.map((b) => (
                <tr key={b.id}>
                  <td>{asDate(b.created_at, true)}</td>
                  <td>
                    {b.full ? "全量" : b.since ? "补跑 " + b.since : "增量"}
                  </td>
                  <td>v{b.version}</td>
                  <td className={b.error ? "pl-neg" : "pl-pos"}>
                    {states[b.status] || b.status} {b.error}
                  </td>
                  <td>{b.ms ? (b.ms / 1000).toFixed(1) + " s" : "—"}</td>
                  <td>{b.checksum?.slice(0, 12) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          本机 API 最近 {d.request_count} 次请求 · P95 {d.p95 ?? "—"} ms ·
          服务错误 {d.errors} 次
        </p>
        <small>
          组合全部任务 · 进行中 {d.queued} · 历史失败 {d.failed} · 最近估值日{" "}
          {d.quote_day || "暂无"}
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
          <h2>累计已实现盈亏 · USD</h2>
          {initial && start < 0 && (
            <p role="status">所选日期无成交，已显示最近成交日。</p>
          )}
          <p>
            {day} 收盘 <b className={tint(cumulative)}>{usd(cumulative)}</b>
          </p>
        </div>
        <div className="pl-controls">
          <button
            aria-label="上一个成交日"
            disabled={index === 0}
            onClick={() => show(index - 1)}
          >
            <ChevronLeft />
          </button>
          <select
            aria-label="选择成交日"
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
            aria-label="下一个成交日"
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
              <Snowflake /> {month[0]} · 共 {month[3]} 笔 · 本月已实现{" "}
              <b className={tint(month[4])}>{usd(month[4])}</b>
            </span>
            <button
              onClick={() => show(days.findIndex((t) => t[0] === month[1]))}
            >
              查看月内最低日 {month[1]} · {usd(month[2])}
            </button>
          </div>
          <details>
            <summary>这条 Snowflake SQL 怎么算？</summary>
            <p>
              先按月汇总，再按当日已实现盈亏从低到高排名。QUALIFY
              保留每月第一行，同额取最早一天。使用本机模拟器执行并与 PostgreSQL
              核对。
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
          aria-label="拖动切换成交日"
        />
      </div>
      <div className="pl-head">
        <small>{days[0][0]}</small>
        <small>沿曲线拖动查看当日成交</small>
        <small>{days[last][0]}</small>
      </div>
      <div className="pl-head pl-summary">
        <span>
          {count} 笔成交 · 当日已实现 <b className={tint(net)}>{usd(net)}</b> ·
          按成交价 {usd(gross)} {r.cash && " · 当日收付差额 " + usd(gap)}
        </span>
        <a href={dayHistory(pid, day)}>查看当日成交 →</a>
        <a href={route(pid, "coach?day=" + day)}>去当天复盘 →</a>
      </div>
      <div className="pl-scroll">
        <table>
          <thead>
            <tr>
              <th>标的</th>
              <th>成交笔数</th>
              <th>收盘股数</th>
              <th>当日已实现</th>
              <th>成交明细</th>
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
                  <a href={dayHistory(pid, day, s)}>查看 {s} 成交 →</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        按成交日排列，跳过无交易日。买入时发生的收付差额随卖出结转，可能含费用和舍入。未计浮盈亏。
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
        <h2>期末对账</h2>
        <PositionTabs compact state={shelf} change={() => find("")} />
        <input
          placeholder="搜索标的"
          aria-label="搜索期末持仓"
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
                "标的",
                "笔数",
                "数仓股数",
                "快照股数",
                "成交价盈亏",
                r.cash ? "收付盈亏" : "已实现",
                "核对",
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={7}>本组没有匹配的标的。</td>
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
                  {shelf.active === "review" ? "待核对" : "一致"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
