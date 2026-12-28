import { displayCode } from "./language";
import { say as localize } from "./language";
import { Insights } from "./Insights";
import { say } from "./language";
import { useEffect, useState, lazy, Suspense } from "react";
import {
  ArrowUpRight,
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
    localize("跨日低价再买", "Overnight with lower buy"),
    localize("其余跨日周期", "Other overnight cycles"),
    "overnight_other",
    localize(
      "持仓跨越纽约交易日，期间有买入成交价低于首买价。再次买入也可能发生在首日。对照包括只买一次的跨日周期。",
      "Held past a New York trading day with a buy below entry, possibly on day one. Other cycles include single buys.",
    ),
  ],
  repeated_lower: [
    localize("低价再买且买入 ≥3 笔", "Lower buy · 3+ buys"),
    localize("低价再买且仅买入 2 笔", "Lower buy · 2 buys"),
    "twice_lower",
    localize(
      "两组都曾低于首买价再次买入，比较整个周期内的买入成交笔数。一次委托可能分多笔成交。",
      "Both groups added below the initial price. Counts are fills across the whole cycle. One order can split into several fills.",
    ),
  ],
  quick_day: [
    localize("日内不足 15 分钟", "Intraday under 15 min"),
    localize("日内至少 15 分钟", "Intraday 15 min or more"),
    "long_day",
    localize(
      "仅比较在同一纽约日开仓并清仓的周期，以首笔买入至最后清仓的实际用时分组。",
      "Only same-day cycles in New York, measured from first buy to last sale.",
    ),
  ],
  loss_reentry: [
    localize("亏损后同日重开", "Same-day re-entry after loss"),
    localize("非亏损后同日重开", "Same-day re-entry after a non-loss"),
    "other_reentry",
    localize(
      "同一股票清仓后当天重开，按上一轮盈亏分组。这里只统计重开这一轮的结果。",
      "New cycle in the same stock on the same day. Groups use the prior result and measure the new cycle.",
    ),
  ],
  lower: [
    localize("低价再买", "Added below entry"),
    localize("其余周期", "Other cycles"),
    "not_lower",
    localize(
      "同一周期内，至少一次买入价低于首买价。其余周期也包含等价或更高价的加仓。",
      "At least one buy below the first fill. The comparison includes flat or higher adds.",
    ),
  ],
  intraday: [
    localize("日内清仓", "Closed intraday"),
    localize("跨日持有", "Held overnight"),
    "overnight",
    localize(
      "按纽约日期划分，开仓与清仓发生在同一天。",
      "Opened and closed on the same New York date.",
    ),
  ],
  reentry: [
    localize("当天重开", "Re-entered same day"),
    localize("其余周期", "Other cycles"),
    "first",
    localize(
      "同一标的清仓后，在同一纽约日再次开仓。",
      "Reopened the same symbol on its closing date in New York.",
    ),
  ],
  short: [
    localize("不足 15 分钟", "Under 15 min"),
    localize("至少 15 分钟", "15 min or longer"),
    "longer",
    localize(
      "从首笔买入到最后一笔清仓，按实际经过时间计算。",
      "Elapsed time from first buy to final sale.",
    ),
  ],
  volume: [
    localize("高频成交日", "High-activity days"),
    localize("其余交易日", "Other days"),
    "quiet",
    localize(
      "开仓日全账户至少成交 10 笔，含当天后续成交。",
      "At least 10 account-wide fills on the opening day, including later fills.",
    ),
  ],
  cost: [
    localize("成本翻转", "Gains erased"),
    localize("全部周期", "All cycles"),
    "all",
    localize(
      "按成交价计算盈利，按报表收付后持平或亏损。差额可能包含舍入、费用等，无法拆成佣金、点差或滑点。",
      "Profitable at fill prices but flat or negative on statements. Differences can include rounding and costs. Commissions, spread and slippage are not isolated.",
    ),
  ],
  tail: [
    localize("最大亏损", "Largest losses"),
    localize("全部周期", "All cycles"),
    "all",
    localize(
      "按结果选取亏损最大的 5 个周期，样本不足时取全部亏损周期。",
      "Up to the five largest losses by outcome.",
    ),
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
    ? m + localize(" 分钟", " min")
    : m < 1440
      ? (m / 60).toFixed(1) + localize(" 小时", " hours")
      : (m / 1440).toFixed(1) + localize(" 天", " days");
const stamp = (d: Brief) => ({ day: d.day, fingerprint: d.fingerprint });
function action(pid: string, r: Schema["Followed"]) {
  navigate(route(pid, "opportunities?item=" + r.id + "&status=" + r.status));
}

const RecentCoach = lazy(() =>
  import("./RecentCoach").then((m) => ({ default: m.RecentCoach })),
);
export function Coach(props: Screen) {
  const { p, params } = props;
  const full =
    params.get("mode") === "account" ||
    params.has("cycle") ||
    params.has("group");
  const day = params.get("day") || "";
  return (
    <div className="coach">
      <div className="heading">
        <div>
          <h1>{localize("交易教练", "Trading coach")}</h1>
          <p>
            {full
              ? localize(
                  "完整账本 · 从空仓到再次清仓算一轮",
                  "Full ledger · Each round runs from flat to flat",
                )
              : localize(
                  "最近的交易习惯 · 美东时间 · 不自动调用模型",
                  "Recent trading habits · New York time · No automatic model calls",
                )}
          </p>
        </div>
        <div className="cf-modes">
          <a
            className="button"
            aria-current={!full ? "page" : undefined}
            href={route(p.id, "coach" + (day ? "?day=" + day : ""))}
          >
            {localize("近期习惯", "Recent habits")}
          </a>
          <a
            className="button"
            aria-current={full ? "page" : undefined}
            href={route(
              p.id,
              "coach?mode=account" + (day ? "&day=" + day : ""),
            )}
          >
            {localize("完整账本", "Full ledger")}
          </a>
        </div>
      </div>
      {full ? (
        <LedgerCoach {...props} />
      ) : (
        <Suspense
          fallback={
            <div role="status">
              {localize("读取近期交易…", "Loading recent trades…")}
            </div>
          }
        >
          <RecentCoach {...props} />
        </Suspense>
      )}
    </div>
  );
}

function LedgerCoach({ p, params }: Screen) {
  const [legacy, setLegacy] = useState(false);
  const day = params.get("day") || "";
  const pick = (date: string) =>
    navigate(route(p.id, "coach?mode=account" + (date ? "&day=" + date : "")));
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
        <div className="tools">
          <CalendarDays />
          <input
            type="date"
            aria-label={localize("复盘截止日", "Review through")}
            value={day || d?.latest || d?.day || ""}
            onChange={(e) => pick(e.target.value)}
          />
          {day && (
            <button onClick={() => pick("")}>
              {localize("最近成交", "Latest fill")}
            </button>
          )}
          <button
            aria-label={localize("刷新简报", "Refresh review")}
            onClick={q.retry}
          >
            <RefreshCw />
          </button>
        </div>
      </div>
      {d ? (
        <>
          <div className="gc-day">
            {day ? (
              <>
                {d.day} · {d.daily_fills} {localize("笔成交", "fills")} ·{" "}
                {localize("当日已实现 ", "Day realized ")}
                {usd(d.daily_realized)} ·{" "}
                {localize(
                  "下方为截至当日的累计复盘",
                  "Cumulative review through this date",
                )}
              </>
            ) : d.latest ? (
              <>
                {localize(
                  "数据截至最近成交日 ",
                  "Through the last active day ",
                )}
                {d.latest} · {d.total_fills.toLocaleString("en-US")}{" "}
                {localize("笔成交", "fills")}
              </>
            ) : (
              localize("暂无已导入的成交", "No fills imported")
            )}
            {d.latest && (
              <a className="textlink" href={dayHistory(p.id, d.latest)}>
                {localize("查看成交 →", "View fills →")}
              </a>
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
          {d.groups[0].n > 0 && (
            <details
              className="card cf-legacy"
              onToggle={(e) => setLegacy(e.currentTarget.open)}
            >
              <summary>
                {localize(
                  "历史模拟与旧版评测 · 展开后读取全账本",
                  "Historical simulation and legacy evaluation · loads full ledger",
                )}
              </summary>
              {legacy && <Insights p={p} target={{ day: d.latest ?? d.day }} />}
            </details>
          )}
        </>
      ) : (
        <Pending error={q.error} retry={q.retry} />
      )}
    </div>
  );
}

const signals = {
  recurring: localize("反复亏损", "Recurring losses"),
  concentrated: localize("表现不稳定", "Concentrated"),
  limited: localize("样本较少", "Small sample"),
  mixed: localize("未发现稳定劣势", "No consistent disadvantage"),
};
type Pattern = Brief["patterns"][number];
function checkText(h: Pattern, check: string, a: Stats, isCash: boolean) {
  if (check === "without_worst" && h.worst_symbol)
    return (
      <>
        {localize("去掉组内净亏最多的 ", "Excluding the worst symbol  ")}
        {h.worst_symbol}
        {localize("，其余周期合计", ", remaining cycles total ")}{" "}
        {usd(h.without_symbol)}
        {localize("。", ". ")}
      </>
    );
  if (check === "same_symbol" && h.common_symbols)
    return (
      <>
        {localize("逐只比较两组都有的 ", "Across  ")}
        {h.common_symbols}
        {localize(" 只股票，其中 ", "  shared symbols,  ")}
        {h.worse_symbols}{" "}
        {localize(
          "只在本组的每千美元盈亏更低。",
          " had lower P&L per $1,000 here.",
        )}
      </>
    );
  if (check === "cost" && isCash)
    return (
      <>
        {localize("按成交价计算为 ", "At fill prices  ")}
        {usd(a.gross)}
        {localize("，按实际收付为 ", ", on the statement  ")}
        {usd(a.net)}
        {localize(
          "。差额含费用和舍入等因素。",
          ". Includes costs and rounding.",
        )}
      </>
    );
  if (check === "cost")
    return (
      <>
        {localize(
          "缺少报表收付，无法比较成本。",
          "Statement amounts unavailable for comparison.",
        )}
      </>
    );
  if (check === "same_symbol")
    return (
      <>{localize("两组没有可直接比较的共同股票。", "No symbols in common.")}</>
    );
  if (check === "without_worst")
    return (
      <>
        {localize(
          "样本不足以排除单只股票的影响。",
          "Too few symbols to isolate one.",
        )}
      </>
    );
  if (h.early != null)
    return (
      <>
        {localize("按清仓时间平分样本，前半段 ", "First half by close time  ")}
        {usd(h.early)}
        {localize("，后半段 ", ", second half  ")}
        {usd(h.late)}
        {localize("。", ". ")}
      </>
    );
  return (
    <>
      {localize(
        "只有一轮，暂无法比较前后两段。",
        "Only one cycle. Cannot split by time.",
      )}
    </>
  );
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
    <section
      className="gc-box gc-patterns"
      aria-label={localize("习惯对照", "Habit comparison")}
    >
      <div className="gc-row">
        <h2>
          {localize(
            "哪些习惯反复伴随亏损？",
            "Which patterns repeatedly coincided with losses?",
          )}
        </h2>
        <small>
          {localize(
            "同一轮可命中多组，金额不可相加",
            "Groups overlap. Do not add these amounts.",
          )}
        </small>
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
                {g.n}
                {localize(" 轮 · ", "  cycles ·  ")}
                {g.losses}
                {localize(" 亏", "  losses")}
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
              <b>{localize("每买入 $1,000", "Per $1,000 spent")}</b>　
              <span className={color(a.normalized)}>{usd(a.normalized)}</span>{" "}
              <small>
                {localize("对照 · ", "Reference ·  ")}
                {topics[h.key][1]}
                {localize("（", " (")}
                {b.n}
                {localize(" 轮）", "  cycles)")}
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
              {localize("查看 ", "View  ")}
              {a.n}
              {localize(" 轮明细 ↓", "  cycles ↓")}
            </button>
          </div>
          <p>
            {h.losing_days}
            {localize(" 个清仓日出现亏损，", "  losing close days, ")}
            {h.losing_months}/{h.months}{" "}
            {localize(
              "个月净亏。每轮盈亏中位数 ",
              " losing months. Median P&L  ",
            )}
            {usd(h.median)}
            {localize("。", ". ")}
            {a.trimmed !== null && (
              <>
                {localize(
                  "剔除最亏的三轮后为 ",
                  "Excluding the three largest losses  ",
                )}
                {usd(a.trimmed)}
                {localize("。", ". ")}
              </>
            )}
            {joint?.n ? (
              <>
                {localize("两种习惯重合的 ", "Of the  ")}
                {joint.n}
                {localize(" 轮中，", "  overlapping cycles, ")}
                {joint.losses}
                {localize(" 轮亏损，合计", "  lost a combined ")}{" "}
                <b className={color(joint.net)}>{usd(joint.net)}</b>
                {localize(
                  "（跨日、低价再买且买入至少 3 笔）。",
                  " (overnight with a lower buy and 3+ buys).",
                )}
              </>
            ) : (
              overlap && (
                <>
                  {localize("其中 ", "Of these,  ")}
                  {overlap[1]}
                  {localize(" 轮同时符合「", "  also match “")}
                  {topics[overlap[0]][0]}
                  {localize("」。", "”. ")}
                </>
              )
            )}
          </p>
          {h.key === "quick_day" && d.mode === "statement" && (
            <p>
              {localize("合看日内全部 ", "Across all  ")}
              {day.n}
              {localize(" 轮，按成交价 ", "  intraday cycles, fill P&L  ")}
              {usd(day.gross)}
              {localize("，按报表收付", ", statement P&L ")} {usd(day.net)}
              {localize("。差额 ", ". The difference of  ")}
              {usd(day.gap)}
              {localize(
                " 可能包含费用和舍入。",
                "  can include fees and rounding.",
              )}
            </p>
          )}
          <details>
            <summary>
              {localize(
                "核对个股、时间与判定规则",
                "Check symbols, timing and rules",
              )}
            </summary>
            <p>{topics[h.key][3]}</p>
            <p>
              {h.symbols}
              {localize(" 只股票中有 ", "  symbols included  ")}
              {h.losing_symbols}
              {localize(" 只净亏。", "  net losers.")}
              {h.common_symbols > 0 && checkText(h, "same_symbol", a, false)}
              {h.worst_symbol && checkText(h, "without_worst", a, false)}
              {checkText(h, "time_split", a, false)}
            </p>
            <small>
              {localize(
                "两组各至少 15 轮，本组净亏且按累计买入额折算的盈亏低于对照组，至少 5 个清仓日出现亏损。分别去掉最亏三轮、净亏最多的股票，以及按清仓顺序分成前后两半，结果均为负才标注反复亏损。分组用于发现历史关联，不能推断因果。每千美元盈亏不等于账户收益率。",
                "Recurring losses require 15+ cycles per group, losses on 5+ closing dates and lower P&L per dollar than the comparison. Results must stay negative without the three worst cycles, without the worst symbol and in both time halves. These are associations. Normalized P&L is not an account return.",
              )}
            </small>
          </details>
        </>
      )}
    </section>
  );
}

function Dashboard({ p, d, refresh, initialCycle, initialGroup }: Props) {
  const [topic, choose] = useState(
      Object.hasOwn(topics, initialGroup) ? initialGroup : "",
    ),
    [cycle, open] = useState(
      d.trips.some((t) => t.id === initialCycle) ? initialCycle : "",
    );
  const stats = Object.fromEntries(d.groups.map((g) => [g.key, g]));
  const all = stats.all;
  const key =
    topic ||
    (stats.repeated_lower.n ? "repeated_lower" : "") ||
    d.patterns.find((x) => x.signal === "recurring")?.key ||
    (stats.lower.n ? "lower" : stats.tail.n ? "tail" : "intraday");
  const [label, other, bkey, description] = topics[key];
  const a = stats[key],
    b = stats[bkey];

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
            localize("成交记录", "Executions"),
            d.total_fills.toLocaleString("en-US"),
            d.symbols +
              localize(" 个标的 · ", "  symbols ·  ") +
              d.days.length +
              localize(" 个成交日", "  active days"),
          ],
          [
            localize("完整周期胜率", "Closed-cycle win rate"),
            win(all),
            all.wins +
              localize(" 盈 / ", "  wins /  ") +
              all.losses +
              localize(" 亏 · 共 ", "  losses ·  ") +
              all.n +
              localize(" 轮", "  cycles"),
          ],
          [
            isCash
              ? localize("累计已实现盈亏", "Realized P&L")
              : localize("累计已实现毛盈亏", "Realized before costs"),
            usd(d.realized),
            localize("平均盈 / 亏 ", "Average win / loss  ") +
              usd(all.win_mean) +
              " / " +
              usd(all.loss_mean),
            color(d.realized),
          ],
          [
            localize("完整周期收付差额", "Closed-cycle statement gap"),
            usd(all.gap),
            isCash
              ? all.flipped +
                localize(
                  " 轮从盈利变为持平或亏损",
                  "  gains reduced to flat or loss",
                )
              : localize("缺少券商收付金额", "Statement cash missing"),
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
              <h2>
                {label} · {a.n} {say("轮", "cycles")}
              </h2>
              <p>{description}</p>
              <p>
                {say("对照组", "Reference")} · {other} · {b.n}{" "}
                {say("轮", "cycles")}
              </p>
              <p>
                {say("每千美元买入额的盈亏", "P&L per $1,000 spent")}　
                {usd(a.normalized)} / {usd(b.normalized)}
              </p>
            </div>
            <div className="gc-pair">
              <b>
                {label}
                {localize(" · 同组案例", " · Examples")}
              </b>
              {examples.map((t, i) => (
                <button key={t.id} onClick={() => open(t.id)}>
                  <div>
                    <small>
                      {examples.length === 1
                        ? localize("唯一案例", "Only example")
                        : i
                          ? localize("组内最高", "Highest")
                          : localize("组内最低", "Lowest")}{" "}
                      · {ny(t.entry)} → {ny(t.exit)}
                    </small>
                    <strong>
                      {t.symbol}{" "}
                      <span className={color(t.net)}>{usd(t.net)}</span>
                    </strong>
                    <small>
                      {localize("买入 ", "Buy  ")}
                      {t.buys}
                      {localize(
                        " 笔 · 峰值股数为首笔 ",
                        "  buys · Peak vs first  ",
                      )}
                      {t.peak_multiple}
                      {localize(" 倍", " ×")}
                      <br />
                      {t.legs}
                      {localize(" 笔 · ", "  fills ·  ")}
                      {duration(t.minutes)}
                      {localize(" · 累计买入", " · Total spent")} {usd(t.spent)}
                    </small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
              {!examples.length && (
                <p>{localize("暂无符合条件的周期。", "No matching cycles.")}</p>
              )}
            </div>
          </section>
          <section className="gc-box">
            <h2>{localize("交易习惯与盈亏", "Patterns and P&L")}</h2>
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
                      localize("分组", "Group"),
                      localize("周期", "Cycles"),
                      localize("胜率", "Win rate"),
                      ...(isCash
                        ? [
                            localize("成交价盈亏", "Fill P&L"),
                            localize("收付差额", "Statement gap"),
                          ]
                        : []),
                      isCash
                        ? localize("收付盈亏", "Statement P&L")
                        : localize("毛盈亏", "Gross P&L"),
                      localize("每千美元买入盈亏", "P&L per $1,000 spent"),
                      localize(
                        "去掉最大三次亏损",
                        "Excluding three worst losses",
                      ),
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
                  {localize(
                    "全部完整周期按成交价 ",
                    "All closed cycles at fill prices  ",
                  )}
                  {usd(all.gross)}
                  {localize("，按报表收付", ", statement P&L ")} {usd(all.net)}
                  {localize(
                    "。翻转组按成交价 ",
                    ". Flipped cycles at fill prices  ",
                  )}
                  {usd(a.gross)}
                  {localize("，按报表收付", ", statement P&L ")} {usd(a.net)}
                  {localize("。", ". ")}
                </>
              ) : (
                <>
                  {isCash && Number(a.gross) > 0 && Number(a.net) <= 0 && (
                    <>
                      {localize(
                        "该组按成交价合计盈利 ",
                        "At fill prices this group gained  ",
                      )}
                      {usd(a.gross)}
                      {localize("，计入收付差额", ". With a cash gap of ")}{" "}
                      {usd(a.gap)}
                      {localize(" 后为 ", "  the result was  ")}
                      {usd(a.net)}
                      {localize("。", ". ")}
                    </>
                  )}
                  {localize("该组平均盈利 ", "Average win  ")}
                  {usd(a.win_mean)}
                  {localize("，平均亏损 ", ", average loss  ")}
                  {usd(a.loss_mean)}
                  {localize("，持有中位数 ", ", median holding time  ")}
                  {a.n ? duration(a.median_minutes) : "—"}
                  {localize("。", ". ")}
                  {key === "lower" && (
                    <>
                      {localize(
                        "对照组中仅买一次的 ",
                        "The comparison group’s  ",
                      )}
                      {stats.single.n}
                      {localize(" 轮合计", "  single buys totaled ")}{" "}
                      {usd(stats.single.net)}
                      {localize("。", ". ")}
                    </>
                  )}
                </>
              )}
            </div>
            <small>
              {localize(
                "每千美元按累计买入额折算。亏损不超过三次时不做剔除。各标签可能重叠，持仓规模、标的与行情也会影响结果，分组差异只用于复盘。",
                "Normalized by total purchase outlay. No trimming with three or fewer losses. Groups overlap. Size, symbols and market conditions also matter.",
              )}
            </small>
          </section>
          <div id="gc-ledger">
            <Explorer key={key} d={d} group={key} open={open} />
          </div>
        </>
      ) : (
        <section className="gc-box">
          {localize(
            "暂无可复盘的完整周期。请先核对期初、期末和成交记录。",
            "No complete cycles yet. Check opening and ending balances and fills.",
          )}{" "}
          <a href={route(p.id, "quality")}>
            {localize("检查数据", "Check data")}
          </a>
        </section>
      )}
      <div className="gc-box">
        <h2>{localize("核算范围", "Coverage")}</h2>
        <p>
          {d.days.at(-1) ?? "—"}
          {localize(" 至 ", " Through  ")}
          {d.day}
          {localize(
            " · 按当前核对结果重建，按标的从空仓到再次归零计一轮。完整周期合计",
            " · Verified from flat to flat per symbol. Closed P&L ",
          )}{" "}
          {usd(all.net)}
          {localize("，未清仓周期 ", ", open cycles have  ")}
          {d.open_fills}
          {localize(" 笔，已卖出部分", "  fills with realized P&L ")}{" "}
          {usd(d.partial)}
          {localize(
            "。不含浮盈亏、分红及税款调整。",
            ". Excludes unrealized gains, dividends and tax adjustments.",
          )}
        </p>
        <small>
          {localize("排除 ", "Excluded  ")}
          {d.excluded}
          {localize(
            " 笔 · 其中缺报表金额 ",
            "  fills · Missing cash amounts  ",
          )}
          {d.missing}{" "}
          {localize(
            "笔。收付差额为成交价×数量计算的盈亏减去报表盈亏，可能含费用与舍入，不能直接视作佣金。各项独立四舍五入。",
            ". The difference between fill P&L and statement P&L includes rounding and possibly fees. Figures round independently.",
          )}
        </small>
      </div>
      <Signals d={d} p={p} refresh={refresh} />
      {cycle && <Cycle d={d} p={p} id={cycle} close={() => open("")} />}
    </>
  );
}
const intersections: Record<string, string> = {
  overnight_lower: localize("跨日 · 低价再买", "Overnight · Lower buy"),
  overnight_other: localize("跨日 · 其余", "Overnight · Other"),
  intraday_lower: localize("日内 · 低价再买", "Intraday · Lower buy"),
  intraday_other: localize("日内 · 其余", "Intraday · Other"),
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
          <h2>
            {localize(
              "把持有时间和买入方式放在一起看",
              "Holding period by buying pattern",
            )}
          </h2>
          <p>
            {localize(
              "点击分组查看下方成交。金额覆盖该组全部周期，搜索只筛选明细。",
              "Select a group to view its fills. Search filters only the detail rows.",
            )}
          </p>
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
                    {s.n}
                    {localize(" 轮 · 胜率 ", "  cycles · Win rate  ")}
                    {win(s)}
                    <br />
                    {localize("每千美元 ", "Per $1,000 ")}
                    {usd(s.normalized)}
                  </small>
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="gc-row">
        <h2>
          {localize("周期明细 · ", "Cycles ·  ")}
          {rows.length}
        </h2>
        <select
          value={filter}
          aria-label={localize("周期分组", "Cycle group")}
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
            <option value="multi_day_lower">
              {localize(
                "跨日低价再买且买入 ≥3 笔",
                "Overnight · Lower buy · 3+ buys",
              )}
            </option>
          )}
          <option value="all">{localize("全部周期", "All cycles")}</option>
          <option value="today">
            {localize("当日清仓", "Same-day close")}
          </option>
        </select>
        <input
          type="search"
          aria-label={localize("搜索标的", "Search symbol")}
          placeholder={localize("搜索标的", "Search symbol")}
          value={search}
          onChange={(e) => {
            type(e.target.value);
            go(0);
          }}
        />
        <select
          aria-label={localize("周期排序", "Sort cycles")}
          value={sort}
          onChange={(e) => {
            order(e.target.value);
            go(0);
          }}
        >
          <option value="low">{localize("亏损优先", "Losses first")}</option>
          <option value="high">{localize("盈利优先", "Gains first")}</option>
          <option value="latest">{localize("最新清仓", "Latest close")}</option>
        </select>
      </div>
      <div className="gc-scroll">
        <table>
          <thead>
            <tr>
              {[
                localize("标的", "Symbol"),
                localize("开仓 → 清仓", "Open → Close"),
                localize("成交", "Fills"),
                localize("按成交价", "Fill prices"),
                localize("差额", "Gap"),
                localize("盈亏", "P&L"),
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
                    {localize("逐笔查看", "Inspect fills")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? (
        <p>{localize("没有匹配的完整周期。", "No matching closed cycles.")}</p>
      ) : (
        rows.length > 6 && (
          <div className="gc-row">
            <button disabled={!page} onClick={() => go(page - 1)}>
              {localize("上一页", "Previous")}
            </button>
            {page + 1} / {Math.ceil(rows.length / 6)}
            <button
              disabled={(page + 1) * 6 >= rows.length}
              onClick={() => go(page + 1)}
            >
              {localize("下一页", "Next")}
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
    <Panel
      title={
        (x?.trip.symbol || "") + localize(" · 周期复盘", " · Cycle review")
      }
      close={close}
    >
      {!x || !f ? (
        <Pending error={q.error} retry={q.retry} />
      ) : (
        <div className="gc-detail">
          <h2 className={color(x.trip.net)}>
            {usd(x.trip.net)} · {duration(x.trip.minutes)}
          </h2>
          <p>
            {localize("按成交价 ", "Fill prices ")}
            {usd(x.trip.gross)}
            {localize(" · 收付差额 ", " · Gap ")}
            {usd(x.trip.gap)}
            {localize(" · 累计买入", " · Total spent")} {usd(x.trip.spent)}
          </p>
          <div className="gc-tip">
            <b>
              {lower
                ? localize("首次低于首买价再次买入", "First buy below entry")
                : localize("首笔买入", "First buy")}{" "}
              · {asDate(f.at, true)}
            </b>
            <p>
              {lower
                ? localize("首买 $", "Entry $") + x.fills[0].price + " → "
                : ""}
              {shares(f.shares)}
              {localize(" 股 × $", "  shares × $")}
              {f.price}
              {localize(" · 成交后 ", " · After fill ")}
              {shares(f.balance)}
              {localize(" 股", "  shares")}
            </p>
            <a href={route(p.id, "review?decision=" + f.decision)}>
              {localize(
                "查看当时证据与单笔 AI 复盘 ",
                "Review evidence and trade ",
              )}
              <ArrowUpRight />
            </a>
          </div>
          {last?.decision && (
            <div className="gc-tip">
              <b>
                {localize("清仓 · ", "Close ·  ")}
                {asDate(last.at, true)} ET
              </b>
              <p>
                {shares(last.shares)}
                {localize(" 股 × $", "  shares × $")}
                {last.price}
                {localize(" · 成交后", " · After fill")} {shares(last.balance)}
                {localize(" 股", "  shares")}
              </p>
              <a href={route(p.id, "review?decision=" + last.decision)}>
                {localize("查看清仓单的 AI 复盘 ", "Review the closing trade ")}
                <ArrowUpRight />
              </a>
            </div>
          )}
          {x.evidence.map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          <h3>{localize("当时的计划是什么？", "What was the plan?")}</h3>
          {x.notes.length ? (
            x.notes.map((v, i) => (
              <p key={i}>
                {v.replace(
                  /^事后记录 · /,
                  localize("事后记录 · ", "Hindsight · "),
                )}
              </p>
            ))
          ) : (
            <small>
              {localize(
                "暂无相关笔记。现在补记的内容会标记为事后记录。",
                "No notes. New entries will be marked as hindsight.",
              )}
            </small>
          )}
          {!p.archived_at && (
            <>
              <div className="gc-row">
                {[
                  localize("提前计划", "Planned"),
                  localize("临时决定", "Unplanned"),
                  localize("记不清", "Unsure"),
                ].map((v) => (
                  <button
                    key={v}
                    onClick={() =>
                      write(
                        v +
                          localize("。", ".") +
                          note.replace(
                            /^(提前计划|临时决定|记不清|Planned|Unplanned|Unsure)[。. ]/,
                            "",
                          ),
                      )
                    }
                  >
                    {v}
                  </button>
                ))}
              </div>
              <textarea
                aria-label={localize("事后记录", "Hindsight")}
                value={note}
                onChange={(e) => write(e.target.value)}
                placeholder={localize(
                  "当时的仓位上限、判断依据和退出条件…",
                  "Original size limit, rationale and exit rule…",
                )}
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
                  {localize("保存事后记录", "Save hindsight note")}
                </button>
                {x.task_id ? (
                  <button
                    onClick={() => task({ id: x.task_id!, status: x.status! })}
                  >
                    {localize("查看待办", "View task")}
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
                    {localize("加入待办", "Add task")}
                  </button>
                )}
              </div>
              <ErrorNote error={w.error} />
            </>
          )}
          <h3>
            {localize("成交时间线 · ", "Execution timeline ·  ")}
            {x.fills.length}
            {localize(" 笔", "  fills")}
          </h3>
          {x.fills.map((v) => (
            <div
              key={v.id}
              className={"gc-leg " + (v.id === f.id ? "chosen" : "")}
            >
              <a href={route(p.id, "review?decision=" + v.decision)}>
                {asDate(v.at, true)} · {displayCode(v.side)} <ArrowUpRight />
              </a>
              <div>
                {shares(v.shares)}
                {localize(" 股 × $", "  shares × $")}
                {v.price}
                {localize(" · 剩余 ", " · Remaining ")}
                {shares(v.balance)}
                {localize(" 股", "  shares")}
              </div>
              <small>
                {localize("报表收付 ", "Statement cash ")}
                {usd(v.amount)}
                {localize(" · 差额 ", " · Gap ")}
                {usd(v.gap)}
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
        <h2>
          {localize("持仓、公告与投资假设", "Positions, filings and theses")}
        </h2>
        <a href={route(p.id, "performance")}>
          {localize("估值记录", "Valuation")}
        </a>
        <a href={route(p.id, "theses")}>{localize("投资笔记", "Notes")}</a>
        <a href={route(p.id, "opportunities")}>{localize("待办", "Tasks")}</a>
      </div>
      <p>
        {localize("未清仓 · ", "Open ·  ")}
        {d.open_symbols.join("、") ||
          localize("无可核验持仓", "No verified holdings")}
      </p>
      {d.notes.map((v, i) => (
        <p key={i}>{v}</p>
      ))}
      {!d.events.length && (
        <p>
          {localize(
            "截至当天未找到可见公告或可比较的两日估值。不会用今天的消息解释过去的成交。",
            "No comparable valuations or filings by this date. Later information is excluded.",
          )}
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
                {localize("SEC 原文", "SEC filing")}
              </a>
            ) : (
              e.source
            )}{" "}
            · v{e.version} ·{" "}
            {e.precision === "day"
              ? e.published + localize("（仅日期）", "(date only)")
              : asDate(e.published, true)}{" "}
            {localize("· 本机收到 ", "· Received ")}
            {asDate(e.observed, true)}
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
                {localize("跟进事件", "Follow event")}
              </button>
            )}
        </div>
      ))}
      <details>
        <summary>
          {localize("手动同步 SEC 申报索引", "Fetch SEC filing index")}
        </summary>
        <p>
          {localize(
            "仅在点击后向 SEC 请求该公司的公开申报索引，使用配置的联系信息。仅提取最新五份匹配申报的元数据。",
            "Only on request, use configured contact details to fetch metadata for the latest five matching filings from the SEC.",
          )}
        </p>
        {d.sec_enabled && sym && !p.archived_at ? (
          <div className="gc-row">
            <select
              value={sym}
              aria-label={localize("持仓标的", "Held symbol")}
              onChange={(e) => pick(e.target.value)}
            >
              {d.open_symbols.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input
              placeholder={localize("公司 CIK", "Company CIK")}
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
                        localize(" · 新增 ", " · Added ") +
                        r.added +
                        (r.retry_at
                          ? localize(" · 重试 ", " · Retry ") +
                            asDate(r.retry_at, true)
                          : ""),
                    );
                    refresh();
                  },
                )
              }
            >
              {localize("获取申报", "Fetch filings")}
            </button>
          </div>
        ) : (
          <small>
            {localize(
              "需可写持仓和本机 SEC_USER_AGENT 联系信息，默认关闭。",
              "Requires a writable holding and SEC_USER_AGENT. Off by default.",
            )}
          </small>
        )}
      </details>
      {msg && <p role="status">{msg}</p>}
      <ErrorNote error={w.error} />
    </section>
  );
}
