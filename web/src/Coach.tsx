import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Sparkles,
  RefreshCw,
  ChevronRight,
  CalendarDays,
} from "lucide-react";
import {
  dayHistory,
  base,
  route,
  navigate,
  asDate,
  shares,
  money,
  useRead,
  useWrite,
  type Portfolio,
  type Schema,
} from "./api";
import { type Screen, Panel, Pending, ErrorNote } from "./ui";
import "./coach.css";

type Brief = Schema["Brief"];

type Stats = Schema["Stats"];
type Props = {
  p: Portfolio;
  d: Brief;
  refresh: () => void;
  initialCycle: string;
  initialGroup: string;
};
const topics: Record<string, string[]> = {
  overnight_lower: [
    "跨日低价再买",
    "其余跨日周期",
    "overnight_other",
    "持仓跨越纽约交易日，期间有买入成交价低于首买价。再次买入也可能发生在首日。对照包括只买一次的跨日周期。",
  ],
  repeated_lower: [
    "低价再买且买入 ≥3 笔",
    "低价再买且仅买入 2 笔",
    "twice_lower",
    "两组都曾低于首买价再次买入，比较整个周期内的买入成交笔数。一次委托可能分多笔成交。",
  ],
  quick_day: [
    "日内不足 15 分钟",
    "日内至少 15 分钟",
    "long_day",
    "仅比较在同一纽约日开仓并清仓的周期，以首笔买入至最后清仓的实际用时分组。",
  ],
  loss_reentry: [
    "亏损后同日重开",
    "非亏损后同日重开",
    "other_reentry",
    "同一股票清仓后当天重开，按上一轮盈亏分组。这里只统计重开这一轮的结果。",
  ],
  lower: [
    "低价再买",
    "其余周期",
    "not_lower",
    "同一周期内，至少一次买入价低于首买价。其余周期也包含等价或更高价的加仓。",
  ],
  intraday: [
    "日内清仓",
    "跨日持有",
    "overnight",
    "按纽约日期划分，开仓与清仓发生在同一天。",
  ],
  reentry: [
    "当天重开",
    "其余周期",
    "first",
    "同一标的清仓后，在同一纽约日再次开仓。",
  ],
  short: [
    "不足 15 分钟",
    "至少 15 分钟",
    "longer",
    "从首笔买入到最后一笔清仓，按实际经过时间计算。",
  ],
  volume: [
    "高频成交日",
    "其余交易日",
    "quiet",
    "开仓日全账户至少成交 10 笔，含当天后续成交。",
  ],
  cost: [
    "成本翻转",
    "全部周期",
    "all",
    "按成交价计算盈利，按报表收付后持平或亏损。差额可能包含舍入、费用等，无法拆成佣金、点差或滑点。",
  ],
  tail: [
    "最大亏损",
    "全部周期",
    "all",
    "按结果选取亏损最大的 5 个周期，样本不足时取全部亏损周期。",
  ],
};
const usd = (x?: string | null) => (x == null ? "—" : money(Number(x)));
const win = (g: Stats) => (g.n ? ((100 * g.wins) / g.n).toFixed(1) + "%" : "—");
const color = (x: string | null) =>
  Number(x) < 0 ? "red" : Number(x) > 0 ? "green" : "";
const ny = (t: string) =>
  new Date(t).toLocaleDateString("sv-SE", { timeZone: "America/New_York" });
const duration = (m: number) =>
  m < 60
    ? m + " 分钟"
    : m < 1440
      ? (m / 60).toFixed(1) + " 小时"
      : (m / 1440).toFixed(1) + " 天";
const stamp = (d: Brief) => ({ day: d.day, fingerprint: d.fingerprint });
function action(pid: string, r: Schema["Followed"]) {
  navigate(route(pid, "opportunities?item=" + r.id + "&status=" + r.status));
}

export function Coach({ p, params }: Screen) {
  const [day, pick] = useState(params.get("day") || "");
  const q = useRead<Brief>(
    base(p.id) + "/coach" + (day ? "?day=" + day : ""),
    p.id,
  );
  const d = q.data;
  const pending = d?.runs.some((r) => ["queued", "running"].includes(r.status));
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(q.retry, 1700);
    return () => clearTimeout(t);
  }, [pending, q.retry]);
  return (
    <div className="coach">
      <div className="heading">
        <div>
          <h1>Trading coach</h1>
          <p>从空仓到再次清仓算一轮 · 纽约时间 · USD</p>
        </div>
        <div className="tools">
          <CalendarDays />
          <input
            type="date"
            aria-label="复盘截止日"
            value={day || d?.day || ""}
            onChange={(e) => pick(e.target.value)}
          />
          {day && <button onClick={() => pick("")}>今天</button>}
          <button aria-label="刷新简报" onClick={q.retry}>
            <RefreshCw />
          </button>
        </div>
      </div>
      {d ? (
        <>
          <div className="gc-day">
            {d.day} 当日成交 {d.daily_fills} 笔 · 当日已实现{" "}
            {usd(d.daily_realized)} · 下方统计累计至当日
            {d.daily_fills > 0 && (
              <a className="textlink" href={dayHistory(p.id, d.day)}>
                查看当日成交 →
              </a>
            )}
            {d.latest && d.latest !== d.day && (
              <button className="textlink" onClick={() => pick(d.latest!)}>
                最近成交日 {d.latest} →
              </button>
            )}
          </div>
          <Dashboard
            key={p.id + d.fingerprint + params.toString()}
            p={p}
            d={d}
            refresh={q.retry}
            initialCycle={params.get("cycle") || ""}
            initialGroup={params.get("group") || ""}
          />
        </>
      ) : (
        <Pending error={q.error} retry={q.retry} />
      )}
    </div>
  );
}

const signals = {
  recurring: "反复亏损",
  concentrated: "表现不稳定",
  limited: "样本较少",
  mixed: "未发现稳定劣势",
};
type Pattern = Brief["patterns"][number];
function checkText(h: Pattern, check: string, a: Stats, isCash: boolean) {
  if (check === "without_worst" && h.worst_symbol)
    return (
      <>
        去掉组内净亏最多的 {h.worst_symbol}，其余周期合计{" "}
        {usd(h.without_symbol)}。
      </>
    );
  if (check === "same_symbol" && h.common_symbols)
    return (
      <>
        逐只比较两组都有的 {h.common_symbols} 只股票，其中 {h.worse_symbols}{" "}
        只在本组的每千美元盈亏更低。
      </>
    );
  if (check === "cost" && isCash)
    return (
      <>
        按成交价计算为 {usd(a.gross)}，按实际收付为 {usd(a.net)}
        。差额含费用和舍入等因素。
      </>
    );
  if (check === "cost") return <>缺少报表收付，无法比较成本。</>;
  if (check === "same_symbol") return <>两组没有可直接比较的共同股票。</>;
  if (check === "without_worst") return <>样本不足以排除单只股票的影响。</>;
  if (h.early != null)
    return (
      <>
        按清仓时间平分样本，前半段 {usd(h.early)}，后半段 {usd(h.late)}。
      </>
    );
  return <>只有一轮，暂无法比较前后两段。</>;
}
function Patterns({
  d,
  stats,
  selected,
  choose,
}: {
  d: Brief;
  stats: Record<string, Stats>;
  selected: string;
  choose: (k: string) => void;
}) {
  const h = d.patterns.find((x) => x.key === selected);
  const overlap =
    h &&
    Object.entries(h.overlap)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])[0];
  const a = h && stats[h.key],
    b = h && stats[h.peer];
  const day = stats.intraday;
  const joint = ["overnight_lower", "repeated_lower"].includes(selected)
    ? stats.multi_day_lower
    : undefined;
  if (!d.patterns.length) return null;
  return (
    <section className="gc-box gc-patterns" aria-label="习惯对照">
      <div className="gc-row">
        <h2>哪些习惯反复伴随亏损？</h2>
        <small>同一轮可命中多组，金额不可相加</small>
      </div>
      <div className="gc-choices">
        {d.patterns.map((x) => {
          const g = stats[x.key];
          return (
            <button
              key={x.key}
              aria-pressed={x.key === selected}
              onClick={() => choose(x.key)}
            >
              <span>{topics[x.key][0]}</span>
              <strong className={color(g.net)}>{usd(g.net)}</strong>
              <small>
                {g.n} 轮 · {g.losses} 亏
              </small>
              <span className={"gc-badge " + x.signal}>
                {signals[x.signal]}
              </span>
            </button>
          );
        })}
      </div>
      {h && a && b && (
        <>
          <div className="gc-summary">
            <div>
              <b>每买入 $1,000</b>　
              <span className={color(a.normalized)}>{usd(a.normalized)}</span>{" "}
              <small>
                对照 · {topics[h.key][1]}（{b.n} 轮）
              </small>{" "}
              <span className={color(b.normalized)}>{usd(b.normalized)}</span>
            </div>
            <button
              className="textlink"
              onClick={() =>
                document
                  .getElementById("gc-ledger")
                  ?.scrollIntoView({ block: "start" })
              }
            >
              查看 {a.n} 轮明细 ↓
            </button>
          </div>
          <p>
            {h.losing_days} 个清仓日出现亏损，{h.losing_months}/{h.months}{" "}
            个月净亏。每轮盈亏中位数 {usd(h.median)}。
            {a.trimmed !== null && <>剔除最亏的三轮后为 {usd(a.trimmed)}。</>}
            {joint?.n ? (
              <>
                两种习惯重合的 {joint.n} 轮中，{joint.losses} 轮亏损，合计{" "}
                <b className={color(joint.net)}>{usd(joint.net)}</b>
                （跨日、低价再买且买入至少 3 笔）。
              </>
            ) : (
              overlap && (
                <>
                  其中 {overlap[1]} 轮同时符合「{topics[overlap[0]][0]}」。
                </>
              )
            )}
          </p>
          {h.key === "quick_day" && d.mode === "statement" && (
            <p>
              合看日内全部 {day.n} 轮，按成交价 {usd(day.gross)}，按报表收付{" "}
              {usd(day.net)}。差额 {usd(day.gap)} 可能包含费用和舍入。
            </p>
          )}
          <details>
            <summary>核对个股、时间与判定规则</summary>
            <p>{topics[h.key][3]}</p>
            <p>
              {h.symbols} 只股票中有 {h.losing_symbols} 只净亏。
              {h.common_symbols > 0 && checkText(h, "same_symbol", a, false)}
              {h.worst_symbol && checkText(h, "without_worst", a, false)}
              {checkText(h, "time_split", a, false)}
            </p>
            <small>
              两组各至少 15 轮，本组净亏且按累计买入额折算的盈亏低于对照组，至少
              5
              个清仓日出现亏损。分别去掉最亏三轮、净亏最多的股票，以及按清仓顺序分成前后两半，结果均为负才标注反复亏损。分组用于发现历史关联，不能推断因果。每千美元盈亏不等于账户收益率。
            </small>
          </details>
        </>
      )}
    </section>
  );
}

function Dashboard({ p, d, refresh, initialCycle, initialGroup }: Props) {
  const w = useWrite(p.id);
  const [topic, choose] = useState(
      Object.hasOwn(topics, initialGroup) ? initialGroup : "",
    ),
    [cycle, open] = useState(
      d.trips.some((t) => t.id === initialCycle) ? initialCycle : "",
    );
  const stats = Object.fromEntries(d.groups.map((g) => [g.key, g]));
  const all = stats.all;
  const run = d.runs[0],
    ai = d.runs.find((r) => r.status === "succeeded");
  const busy = run && ["running", "queued"].includes(run.status);
  const key =
    topic ||
    ai?.focus ||
    d.patterns.find((x) => x.signal === "recurring")?.key ||
    (stats.lower.n ? "lower" : stats.tail.n ? "tail" : "intraday");
  const [label, other, bkey, description] = topics[key];
  const a = stats[key],
    b = stats[bkey];
  const pattern = d.patterns.find((x) => x.key === key);
  const list = d.trips.filter((t) => t.tags.includes(key));
  const examples = list.length > 1 ? [list[0], list[list.length - 1]] : list;
  const isCash = d.mode === "statement";
  const scale = Math.max(
    1,
    Math.abs(Number(a.normalized)),
    Math.abs(Number(b.normalized)),
  );
  return (
    <>
      <div className="gc-metrics">
        {[
          [
            "成交记录",
            d.total_fills.toLocaleString("en-US"),
            d.symbols + " 个标的 · " + d.days.length + " 个成交日",
          ],
          [
            "完整周期胜率",
            win(all),
            all.wins + " 盈 / " + all.losses + " 亏 · 共 " + all.n + " 轮",
          ],
          [
            isCash ? "累计已实现盈亏" : "累计已实现毛盈亏",
            usd(d.realized),
            "平均盈 / 亏 " + usd(all.win_mean) + " / " + usd(all.loss_mean),
            color(d.realized),
          ],
          [
            "完整周期收付差额",
            usd(all.gap),
            isCash
              ? all.flipped + " 轮从盈利变为持平或亏损"
              : "缺少券商收付金额",
          ],
        ].map(([title, value, sub, cls]) => (
          <div key={title}>
            <span>{title}</span>
            <strong className={cls}>{value}</strong>
            <small>{sub}</small>
          </div>
        ))}
      </div>
      {all.n ? (
        <>
          <Patterns d={d} stats={stats} selected={key} choose={choose} />
          <section className="gc-hero">
            <div>
              <div className="gc-brand">
                <Sparkles />{" "}
                {ai && key === ai.focus ? "本地 AI 复盘" : "复盘起点"}{" "}
                <small>
                  {ai && key === ai.focus ? ai.model : "已核对的成交记录"}
                </small>
              </div>
              <h2>
                {topics[key][0]} · {stats[key].n} 个周期
              </h2>
              {ai && ai.focus === key ? (
                <>
                  {!pattern && (
                    <p>
                      {topics[ai.focus][0]}组有 {stats[ai.focus].n} 轮，合计{" "}
                      {usd(stats[ai.focus].net)}。
                    </p>
                  )}
                  {pattern && (
                    <p>
                      <b>AI 选定的核查点 · </b>
                      {checkText(pattern, ai.check, a, isCash)}
                    </p>
                  )}
                  <p>{ai.contrast}</p>
                  <p>
                    <b>回看成交时问自己</b>　{ai.question}
                  </p>
                  <small>
                    模型选择分组和核查角度并提问，盈亏与案例数据均由账本计算。
                  </small>
                </>
              ) : (
                <p>
                  先对比同组两个案例，核对当时的仓位上限、加仓依据和退出记录。本地模型选择核查重点并提问，金额由账本计算。
                </p>
              )}
              <div className="gc-row">
                {ai && topic && topic !== ai.focus && (
                  <button onClick={() => choose("")}>回到 AI 案例</button>
                )}
                {d.local_enabled && !p.archived_at ? (
                  <button
                    className={ai ? "" : "primary"}
                    disabled={w.busy || !!busy}
                    onClick={() =>
                      w.send(
                        base(p.id) + "/coach/brief",
                        { ...stamp(d), replay_id: run?.id },
                        () => {
                          choose("");
                          refresh();
                        },
                      )
                    }
                  >
                    {busy
                      ? "本地模型分析中…"
                      : run?.status === "failed"
                        ? "重试生成"
                        : ai
                          ? "重放简报"
                          : "生成本地 AI 复盘"}
                  </button>
                ) : (
                  <small>当前仅显示规则统计</small>
                )}
                {run?.status === "failed" && (
                  <small role="alert">
                    生成失败 · {run.error}，保留已有结果
                  </small>
                )}
              </div>
              <ErrorNote error={w.error} />
              <details>
                <summary>查看依据与运行记录</summary>
                <small>
                  账本 v{d.version} · 输入 {d.fingerprint.slice(0, 12)} ·{" "}
                  {d.tools.join(" / ")}
                </small>
                {d.runs.map((r) => (
                  <p key={r.id}>
                    {asDate(r.created_at, true)} · {r.replay ? "重放" : "首次"}{" "}
                    · {r.status} · {r.elapsed_ms} ms · {r.tokens ?? "—"} tokens
                    <br />
                    {r.calls
                      .map((c) => c.name + " " + c.version + " " + c.ms + "ms")
                      .join(" · ")}
                    {r.id !== ai?.id && r.question && (
                      <>
                        <br />
                        {r.question} {r.contrast}
                      </>
                    )}
                  </p>
                ))}
              </details>
            </div>
            <div className="gc-pair">
              <b>{label} · 同组案例</b>
              {examples.map((t, i) => (
                <button key={t.id} onClick={() => open(t.id)}>
                  <div>
                    <small>
                      {examples.length === 1
                        ? "唯一案例"
                        : i
                          ? "组内最高"
                          : "组内最低"}{" "}
                      · {ny(t.entry)} → {ny(t.exit)}
                    </small>
                    <strong>
                      {t.symbol}{" "}
                      <span className={color(t.net)}>{usd(t.net)}</span>
                    </strong>
                    <small>
                      买入 {t.buys} 笔 · 峰值股数为首笔 {t.peak_multiple} 倍
                      <br />
                      {t.legs} 笔 · {duration(t.minutes)} · 累计买入{" "}
                      {usd(t.spent)}
                    </small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
              {!examples.length && <p>暂无符合条件的周期。</p>}
            </div>
          </section>
          <section className="gc-box">
            <h2>交易习惯与盈亏</h2>
            <div className="gc-tabs">
              {Object.entries(topics)
                .filter(
                  ([k]) =>
                    ![
                      "overnight_lower",
                      "repeated_lower",
                      "quick_day",
                      "loss_reentry",
                    ].includes(k),
                )
                .map(([k, [text]]) => (
                  <button
                    key={k}
                    aria-pressed={key === k}
                    onClick={() => choose(k)}
                  >
                    {text}
                  </button>
                ))}
            </div>
            <p>{description}</p>
            <div className="gc-scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      "分组",
                      "周期",
                      "胜率",
                      ...(isCash ? ["成交价盈亏", "收付差额"] : []),
                      isCash ? "收付盈亏" : "毛盈亏",
                      "每千美元买入盈亏",
                      "去掉最大三次亏损",
                    ].map((v) => (
                      <th key={v}>{v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[a, b].map((g, i) => (
                    <tr key={g.key}>
                      <td>{i ? other : label}</td>
                      <td>{g.n}</td>
                      <td>{win(g)}</td>
                      {isCash && (
                        <>
                          <td>{usd(g.gross)}</td>
                          <td>{usd(g.gap)}</td>
                        </>
                      )}
                      <td className={color(g.net)}>{usd(g.net)}</td>
                      <td className={color(g.normalized)}>
                        <i
                          style={{
                            width:
                              (Math.abs(Number(g.normalized)) / scale) * 72,
                          }}
                        />
                        {usd(g.normalized)}
                      </td>
                      <td>{usd(g.trimmed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="gc-tip">
              {key === "cost" ? (
                <>
                  全部完整周期按成交价 {usd(all.gross)}，按报表收付{" "}
                  {usd(all.net)}。翻转组按成交价 {usd(a.gross)}，按报表收付{" "}
                  {usd(a.net)}。
                </>
              ) : (
                <>
                  {isCash && Number(a.gross) > 0 && Number(a.net) <= 0 && (
                    <>
                      该组按成交价合计盈利 {usd(a.gross)}，计入收付差额{" "}
                      {usd(a.gap)} 后为 {usd(a.net)}。
                    </>
                  )}
                  该组平均盈利 {usd(a.win_mean)}，平均亏损 {usd(a.loss_mean)}
                  ，持有中位数 {a.n ? duration(a.median_minutes) : "—"}。
                  {key === "lower" && (
                    <>
                      对照组中仅买一次的 {stats.single.n} 轮合计{" "}
                      {usd(stats.single.net)}。
                    </>
                  )}
                </>
              )}
            </div>
            <small>
              每千美元按累计买入额折算。亏损不超过三次时不做剔除。各标签可能重叠，持仓规模、标的与行情也会影响结果，分组差异只用于复盘。
            </small>
          </section>
          <div id="gc-ledger">
            <Explorer key={key} d={d} group={key} open={open} />
          </div>
        </>
      ) : (
        <section className="gc-box">
          暂无可复盘的完整周期。请先核对期初、期末和成交记录。{" "}
          <a href={route(p.id, "quality")}>检查数据</a>
        </section>
      )}
      <div className="gc-box">
        <h2>核算范围</h2>
        <p>
          {d.days.at(-1) ?? "—"} 至 {d.day} ·
          按当前核对结果重建，按标的从空仓到再次归零计一轮。完整周期合计{" "}
          {usd(all.net)}，未清仓周期 {d.open_fills} 笔，已卖出部分{" "}
          {usd(d.partial)}。不含浮盈亏、分红及税款调整。
        </p>
        <small>
          排除 {d.excluded} 笔 · 其中缺报表金额 {d.missing}{" "}
          笔。收付差额为成交价×数量计算的盈亏减去报表盈亏，可能含费用与舍入，不能直接视作佣金。各项独立四舍五入。
        </small>
      </div>
      <Signals d={d} p={p} refresh={refresh} />
      {cycle && <Cycle d={d} p={p} id={cycle} close={() => open("")} />}
    </>
  );
}
const intersections: Record<string, string> = {
  overnight_lower: "跨日 · 低价再买",
  overnight_other: "跨日 · 其余",
  intraday_lower: "日内 · 低价再买",
  intraday_other: "日内 · 其余",
};
function Explorer({
  d,
  group,
  open,
}: {
  d: Brief;
  group: string;
  open: (id: string) => void;
}) {
  const [search, type] = useState(""),
    [page, go] = useState(0),
    [filter, select] = useState(group),
    [sort, order] = useState("low");
  const [label, other, bkey] = topics[group];
  const showBreakdown = ["lower", "intraday"].includes(group);
  const rows = d.trips.filter(
    (t) =>
      t.symbol.includes(search.trim().toUpperCase()) &&
      (filter === "all" ||
        (filter === "today" ? ny(t.exit) === d.day : t.tags.includes(filter))),
  );
  if (sort === "high") rows.reverse();
  if (sort === "latest")
    rows.sort((a, b) => Date.parse(b.exit) - Date.parse(a.exit));
  return (
    <section className="gc-box">
      {showBreakdown && (
        <>
          <h2>把持有时间和买入方式放在一起看</h2>
          <p>点击分组查看下方成交。金额覆盖该组全部周期，搜索只筛选明细。</p>
          <div className="gc-cross">
            {Object.entries(intersections).map(([k, name]) => {
              const s = d.groups.find((v) => v.key === k)!;
              return (
                <button
                  key={k}
                  aria-pressed={filter === k}
                  onClick={() => {
                    select(k);
                    go(0);
                    type("");
                  }}
                >
                  <span>{name}</span>
                  <strong className={color(s.net)}>
                    {s.n ? usd(s.net) : "—"}
                  </strong>
                  <small>
                    {s.n} 轮 · 胜率 {win(s)}
                    <br />
                    每千美元 {usd(s.normalized)}
                  </small>
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="gc-row">
        <h2>周期明细 · {rows.length}</h2>
        <select
          value={filter}
          aria-label="周期分组"
          onChange={(e) => {
            select(e.target.value);
            go(0);
          }}
        >
          <option value={group}>{label}</option>
          {bkey !== "all" && <option value={bkey}>{other}</option>}
          {showBreakdown &&
            Object.entries(intersections).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          {["overnight_lower", "repeated_lower"].includes(group) && (
            <option value="multi_day_lower">跨日低价再买且买入 ≥3 笔</option>
          )}
          <option value="all">全部周期</option>
          <option value="today">当日清仓</option>
        </select>
        <input
          type="search"
          aria-label="搜索标的"
          placeholder="搜索标的"
          value={search}
          onChange={(e) => {
            type(e.target.value);
            go(0);
          }}
        />
        <select
          aria-label="周期排序"
          value={sort}
          onChange={(e) => {
            order(e.target.value);
            go(0);
          }}
        >
          <option value="low">亏损优先</option>
          <option value="high">盈利优先</option>
          <option value="latest">最新清仓</option>
        </select>
      </div>
      <div className="gc-scroll">
        <table>
          <thead>
            <tr>
              {[
                "标的",
                "开仓 → 清仓",
                "成交",
                "按成交价",
                "差额",
                "盈亏",
                "",
              ].map((v) => (
                <th key={v}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(page * 6, page * 6 + 6).map((t) => (
              <tr key={t.id}>
                <td>
                  <button className="textlink" onClick={() => open(t.id)}>
                    {t.symbol}
                  </button>
                </td>
                <td>
                  {ny(t.entry)} → {ny(t.exit)}
                </td>
                <td>{t.legs}</td>
                <td>{usd(t.gross)}</td>
                <td>{usd(t.gap)}</td>
                <td className={color(t.net)}>{usd(t.net)}</td>
                <td>
                  <button className="textlink" onClick={() => open(t.id)}>
                    逐笔查看
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? (
        <p>没有匹配的完整周期。</p>
      ) : (
        rows.length > 6 && (
          <div className="gc-row">
            <button disabled={!page} onClick={() => go(page - 1)}>
              上一页
            </button>
            {page + 1} / {Math.ceil(rows.length / 6)}
            <button
              disabled={(page + 1) * 6 >= rows.length}
              onClick={() => go(page + 1)}
            >
              下一页
            </button>
          </div>
        )
      )}
    </section>
  );
}

function Cycle({
  d,
  p,
  id,
  close,
}: {
  d: Brief;
  p: Portfolio;
  id: string;
  close: () => void;
}) {
  const url = base(p.id) + "/coach";
  const q = useRead<Schema["ReviewCycle"]>(
    url + "/cycles/" + id + "?day=" + d.day,
    p.id,
  );
  const w = useWrite(p.id);
  const [note, write] = useState("");
  const x = q.data;
  const f = x?.fills.find((v) => v.id === x.trip.focus);
  const last = x?.fills.at(-1);
  const lower = x?.trip.tags.includes("lower");
  const task = (r: Schema["Followed"]) => action(p.id, r);
  return (
    <Panel title={(x?.trip.symbol || "") + " · 周期复盘"} close={close}>
      {!x || !f ? (
        <Pending error={q.error} retry={q.retry} />
      ) : (
        <div className="gc-detail">
          <h2 className={color(x.trip.net)}>
            {usd(x.trip.net)} · {duration(x.trip.minutes)}
          </h2>
          <p>
            按成交价 {usd(x.trip.gross)} · 收付差额 {usd(x.trip.gap)} · 累计买入{" "}
            {usd(x.trip.spent)}
          </p>
          <div className="gc-tip">
            <b>
              {lower ? "首次低于首买价再次买入" : "首笔买入"} ·{" "}
              {asDate(f.at, true)}
            </b>
            <p>
              {lower ? "首买 $" + x.fills[0].price + " → " : ""}
              {shares(f.shares)} 股 × ${f.price} · 成交后 {shares(f.balance)} 股
            </p>
            <a href={route(p.id, "review?decision=" + f.decision)}>
              查看当时证据与单笔 AI 复盘 <ArrowUpRight />
            </a>
          </div>
          {last?.decision && (
            <div className="gc-tip">
              <b>清仓 · {asDate(last.at, true)} ET</b>
              <p>
                {shares(last.shares)} 股 × ${last.price} · 成交后{" "}
                {shares(last.balance)} 股
              </p>
              <a href={route(p.id, "review?decision=" + last.decision)}>
                查看清仓单的 AI 复盘 <ArrowUpRight />
              </a>
            </div>
          )}
          {x.evidence.map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          <h3>当时的计划是什么？</h3>
          {x.notes.length ? (
            x.notes.map((v, i) => <p key={i}>{v}</p>)
          ) : (
            <small>暂无相关笔记。现在补记的内容会标记为事后记录。</small>
          )}
          {!p.archived_at && (
            <>
              <div className="gc-row">
                {["提前计划", "临时决定", "记不清"].map((v) => (
                  <button
                    key={v}
                    onClick={() =>
                      write(
                        v +
                          "。" +
                          note.replace(/^(提前计划|临时决定|记不清)。/, ""),
                      )
                    }
                  >
                    {v}
                  </button>
                ))}
              </div>
              <textarea
                aria-label="事后记录"
                value={note}
                onChange={(e) => write(e.target.value)}
                placeholder="当时的仓位上限、判断依据和退出条件…"
                rows={3}
                maxLength={1000}
              />
              <div className="gc-row">
                <button
                  disabled={w.busy || !note.trim()}
                  className="primary"
                  onClick={() =>
                    w.send(
                      base(p.id) + "/theses",
                      {
                        symbol: x.trip.symbol,
                        kind: "recollection",
                        body: note.trim(),
                        decision_id: f.decision,
                      },
                      () => {
                        write("");
                        q.retry();
                      },
                    )
                  }
                >
                  保存事后记录
                </button>
                {x.task_id ? (
                  <button
                    onClick={() => task({ id: x.task_id!, status: x.status! })}
                  >
                    查看待办
                  </button>
                ) : (
                  <button
                    disabled={w.busy}
                    onClick={() =>
                      w.send<Schema["Followed"]>(
                        url + "/follow",
                        { kind: "habit", source: f.decision, ...stamp(d) },
                        task,
                      )
                    }
                  >
                    加入待办
                  </button>
                )}
              </div>
              <ErrorNote error={w.error} />
            </>
          )}
          <h3>成交时间线 · {x.fills.length} 笔</h3>
          {x.fills.map((v) => (
            <div
              key={v.id}
              className={"gc-leg " + (v.id === f.id ? "chosen" : "")}
            >
              <a href={route(p.id, "review?decision=" + v.decision)}>
                {asDate(v.at, true)} · {v.side} <ArrowUpRight />
              </a>
              <div>
                {shares(v.shares)} 股 × ${v.price} · 剩余 {shares(v.balance)} 股
              </div>
              <small>
                报表收付 {usd(v.amount)} · 差额 {usd(v.gap)}
              </small>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function Signals({ p, d, refresh }: Pick<Props, "p" | "d" | "refresh">) {
  const w = useWrite(p.id);
  const [sym, pick] = useState(d.open_symbols[0] || ""),
    [cik, set] = useState(""),
    [msg, report] = useState("");
  const root = base(p.id) + "/coach";
  return (
    <section className="gc-box">
      <div className="gc-row">
        <h2>持仓、公告与投资假设</h2>
        <a href={route(p.id, "performance")}>估值记录</a>
        <a href={route(p.id, "theses")}>投资笔记</a>
        <a href={route(p.id, "opportunities")}>待办</a>
      </div>
      <p>未清仓 · {d.open_symbols.join("、") || "无可核验持仓"}</p>
      {d.notes.map((v, i) => (
        <p key={i}>{v}</p>
      ))}
      {!d.events.length && (
        <p>
          截至当天未找到可见公告或可比较的两日估值。不会用今天的消息解释过去的成交。
        </p>
      )}
      {d.events.map((e) => (
        <div key={e.id} className="gc-leg">
          <b>
            {e.symbol} · {e.label}
          </b>
          <p>{e.body}</p>
          <small>
            {e.source.startsWith("https://www.sec.gov/Archives/") ? (
              <a href={e.source} rel="noreferrer" target="_blank">
                SEC 原文
              </a>
            ) : (
              e.source
            )}{" "}
            · v{e.version} ·{" "}
            {e.precision === "day"
              ? e.published + "（仅日期）"
              : asDate(e.published, true)}{" "}
            · 本机收到 {asDate(e.observed, true)}
          </small>
          {!p.archived_at &&
            ["price", "notice", "earnings"].includes(e.kind) && (
              <button
                disabled={w.busy}
                onClick={() =>
                  w.send<Schema["Followed"]>(
                    root + "/follow",
                    { kind: e.kind, source: e.id, ...stamp(d) },
                    (r) => action(p.id, r),
                  )
                }
              >
                跟进事件
              </button>
            )}
        </div>
      ))}
      <details>
        <summary>手动同步 SEC 申报索引</summary>
        <p>
          仅在点击后向 SEC
          请求该公司的公开申报索引，使用配置的联系信息。仅提取最新五份匹配申报的元数据。
        </p>
        {d.sec_enabled && sym && !p.archived_at ? (
          <div className="gc-row">
            <select
              value={sym}
              aria-label="持仓标的"
              onChange={(e) => pick(e.target.value)}
            >
              {d.open_symbols.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input
              placeholder="公司 CIK"
              value={cik}
              onChange={(e) => set(e.target.value)}
            />
            <button
              disabled={w.busy || !/^\d{1,10}$/.test(cik)}
              onClick={() =>
                w.send<Schema["FilingResult"]>(
                  root + "/filings",
                  { symbol: sym, cik },
                  (r) => {
                    report(
                      r.status +
                        " · 新增 " +
                        r.added +
                        (r.retry_at
                          ? " · 重试 " + asDate(r.retry_at, true)
                          : ""),
                    );
                    refresh();
                  },
                )
              }
            >
              获取申报
            </button>
          </div>
        ) : (
          <small>需可写持仓和本机 SEC_USER_AGENT 联系信息，默认关闭。</small>
        )}
      </details>
      {msg && <p role="status">{msg}</p>}
      <ErrorNote error={w.error} />
    </section>
  );
}
