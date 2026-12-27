import { tradeName } from "./positionView";
import { useState } from "react";
import {
  ArrowUpRight,
  Sparkles,
  ArrowRight,
  NotebookPen,
  ChevronRight,
} from "lucide-react";
import {
  asDate,
  base,
  money,
  shares,
  query,
  route,
  useWrite,
  type Portfolio,
  type Schema,
} from "./api";
import { ErrorNote, SymbolTag } from "./ui";
import "./analysis.css";

type Breakdown = Schema["OrderAnalysis"];
type Order = Schema["EventDetail"];
const show = (n: string | null | undefined) =>
  n == null ? "—" : money(Number(n));
const tone = (n: string | null | undefined) =>
  Number(n) < 0 ? "red" : Number(n) > 0 ? "green" : "";
const result = (n: string) =>
  Number(n) < 0
    ? "亏损 " + money(-Number(n))
    : Number(n) > 0
      ? "盈利 " + money(Number(n))
      : "收支持平";
const elapsed = (m: number) =>
  m < 1
    ? "不足 1 分钟"
    : m < 60
      ? Math.floor(m) + " 分钟"
      : m < 1440
        ? (m / 60).toFixed(1) + " 小时"
        : (m / 1440).toFixed(1) + " 天";
const compare: Record<string, string> = {
  loss_reentry: "亏损后同日重开同一只股票",
  other_reentry: "非亏损后同日重开同一只股票",
  quick_day: "日内不足 15 分钟",
  repeated_lower: "低价再买且买入至少 3 笔",
  overnight_lower: "跨日且低价再买",
  lower: "低于首买价再次买入",
  intraday: "日内清仓",
  overnight: "跨日持有",
};
const topics: Record<string, string> = {
  reentry: "再次进场的依据",
  quick: "进出场节奏",
  lower: "仓位如何放大",
  cost: "收付差额的影响",
  exit: "退出条件",
  entry: "开仓前的判断",
};
export function Highlights({
  book,
  pid,
  day,
  symbol,
}: {
  book: Schema["ReviewIndex"];
  pid: string;
  day: string;
  symbol: string;
}) {
  if (!book.picks.length) return null;
  return (
    <section className="rv-picks">
      <div className="rv-title">
        <h2>先看亏损较大的交易</h2>
        <small>
          {day || "全部日期"} · {symbol || "所有股票"} · {book.closed} 轮已清仓
          · 按{book.statement ? "报表收付" : "成交价"}统计整轮盈亏
        </small>
      </div>
      <div>
        {book.picks.map((x) => (
          <a
            key={x.decision}
            className="card rv-pick"
            href={route(
              pid,
              "review" + query({ decision: x.decision, symbol, day }),
            )}
          >
            <div className="rv-title">
              <SymbolTag symbol={x.symbol} />
              <strong className="red">{show(x.net)}</strong>
            </div>
            <div className="rv-title">
              <span>{asDate(x.exit, true)} ET</span>
              <ChevronRight size={16} />
            </div>
            <small>
              买入 {x.buys} 笔 · 持有 {elapsed(x.minutes)}
            </small>
          </a>
        ))}
      </div>
    </section>
  );
}

function impact(o: Order, d: Breakdown) {
  if (d.realized == null)
    return (
      <>
        这次买入{d.statement ? "实际支出" : "成交金额为"} <b>{show(d.cash)}</b>
        ，成交后还持有 {shares(o.after_quantity)} 股，剩余持仓成本{" "}
        {show(d.basis)}。这笔买入本身不产生已实现盈亏。
      </>
    );
  const priced = Number(d.gross),
    actual = Number(d.realized),
    gap = Number(d.gap);
  const metrics = <>按成交价和移动平均成本计算，这笔卖出{result(d.gross!)}。</>;
  if (!d.statement) return <>{metrics}没有完整收付记录，暂时只能计算毛盈亏。</>;
  if (priced > 0 && actual <= 0)
    return (
      <>
        按成交价原本盈利 {show(d.gross)}，报表收付差额 {show(d.gap)}{" "}
        抵消了这部分盈利，最终{result(d.realized)}。
      </>
    );
  return (
    <>
      {metrics}
      {gap !== 0 ? (
        <>
          {gap > 0 ? "扣除" : "加上"} {show(String(Math.abs(gap)))}{" "}
          的收付差额后，实际{result(d.realized)}。
          {actual < 0 &&
            priced < 0 &&
            gap > 0 &&
            Math.abs(priced) > gap &&
            "亏损主要来自价格变化。"}
        </>
      ) : (
        "这笔按报表收付与按成交价计算的结果一致。"
      )}
    </>
  );
}
function pattern(d: Breakdown, focus: string) {
  if (focus === "reentry" && d.previous_exit && d.previous_net != null) {
    const gap = Math.round(
      (Date.parse(d.entry) - Date.parse(d.previous_exit)) / 1000,
    );
    return (
      <>
        同一只股票上一轮{result(d.previous_net)}。清仓后{" "}
        {gap < 60
          ? gap + " 秒"
          : (gap >= 3600 ? Math.floor(gap / 3600) + " 小时 " : "") +
            Math.floor((gap % 3600) / 60) +
            " 分 " +
            (gap % 60) +
            " 秒"}
        又重新买入。
        {d.closed ? (
          <>
            这两轮合计
            {result(
              (
                Math.round(Number(d.previous_net) * 100) / 100 +
                Number(d.cycle_realized)
              ).toFixed(2),
            )}
            。上方金额只算本轮。
          </>
        ) : (
          "上一轮的结果没有计入本轮。"
        )}
      </>
    );
  }
  if (focus === "lower" && d.lower)
    return (
      <>
        这一轮买入 {d.buys} 笔，首次买入价 {show(d.price)}。最高持股{" "}
        {shares(d.peak)} 股，是首笔的 {d.multiple} 倍。
        {Number(d.multiple) > 1 && (
          <>在持仓最高时，股价每变动 1 美元，持仓价值就变动 {show(d.peak)}。</>
        )}
      </>
    );
  if (focus === "quick")
    return (
      <>
        这一轮从首次买入到清仓只用了 {elapsed(d.minutes)}
        。复查时可以把开仓和退出信号放在同一条时间线上，看中间实际发生了什么变化。
      </>
    );
  if (focus === "cost")
    return (
      <>
        这笔按成交价{result(d.gross!)}，报表收付差额为 {show(d.gap)}
        。差额可能包含舍入和交易费用，不能全部归为佣金。
      </>
    );
  if (focus === "entry")
    return (
      <>
        这轮开始于 {asDate(d.entry, true)} ET，截至这笔成交已买入 {d.buys}{" "}
        笔、累计投入 {show(d.buy_total)}。这里显示的持仓成本不随市价变化。
      </>
    );
  return (
    <>
      本轮从 {asDate(d.entry, true)} 建仓，到本次卖出已持有 {elapsed(d.minutes)}
      。
      {d.closed
        ? "这次已全部卖完。"
        : "只卖出了一部分，剩余仓位成本为 " +
          show(d.basis) +
          "，尚未卖出的部分不计入已实现盈亏。"}
    </>
  );
}

function CycleSales({ pid, id, d }: { pid: string; id: string; d: Breakdown }) {
  if (!d.sales || d.sales.length < 2) return null;
  const worst = d.sales.reduce((x, y) =>
    Number(x.realized) < Number(y.realized) ? x : y,
  );
  return (
    <div className="rv-exits">
      <h3>整轮盈亏是怎么累积的</h3>
      <p>
        {d.realized != null && d.earlier_realized != null ? (
          <>
            此前 {d.sales.length - 1} 次卖出合计{result(d.earlier_realized)}
            。这次{result(d.realized)}，{d.closed ? "最终" : "截至这笔"}本轮
            {result(d.cycle_realized)}。
          </>
        ) : (
          <>
            本轮已卖出 {d.sales.length} 次，合计{result(d.cycle_realized)}。
          </>
        )}
        {d.statement && d.cycle_gross != null && Number(d.cycle_gap) > 0 && (
          <>
            其中按成交价{result(d.cycle_gross)}，已卖出部分的收付差额共{" "}
            {show(d.cycle_gap)}。
          </>
        )}
      </p>
      {Number(worst.realized) < 0 && (
        <div className="rv-worst">
          <span>最大单次亏损 · {asDate(worst.at, true)} ET</span>
          {worst.decision === id ? (
            <b className="red">本次 {show(worst.realized)}</b>
          ) : (
            <a
              className="textlink"
              href={route(pid, "review?decision=" + worst.decision)}
            >
              {show(worst.realized)} · 查看 →
            </a>
          )}
        </div>
      )}
      <details>
        <summary>逐次核对 {d.sales.length} 次卖出</summary>
        <div className="rv-sale">
          <small>美东时间</small>
          <small>{d.statement ? "到账" : "成交额"}</small>
          <small>已实现</small>
        </div>
        {d.sales.map((x) => (
          <a
            aria-current={x.decision === id ? "step" : undefined}
            key={x.decision}
            className="rv-sale"
            href={route(pid, "review?decision=" + x.decision)}
          >
            <span>
              {asDate(x.at, true)}
              {x.decision === id ? " · 本次" : ""}
            </span>
            <b>{show(x.proceeds)}</b>
            <b className={tone(x.realized)}>{show(x.realized)}</b>
          </a>
        ))}
        <small>
          每次按当时的移动平均成本计算，显示到美分后，分项相加可能有舍入差异。
        </small>
      </details>
    </div>
  );
}
function insight(d: Breakdown, focus: string) {
  if (focus === "reentry" && d.previous_price != null) {
    const shift = Number(d.price) - Number(d.previous_price);
    return (
      <>
        这轮首买价比上一轮最后卖出的 {show(d.previous_price)}{" "}
        {Math.abs(shift) < 0.005
          ? "基本持平"
          : (shift > 0 ? "高 " : "低 ") +
            show(String(Math.abs(shift))) +
            " / 股"}
        。
        {d.closed && Number(d.cycle_realized) < 0 && Number(d.previous_net) < 0
          ? "这次重开扩大了两轮合计的亏损。"
          : "单看成交记录无法判断重开的理由。"}
      </>
    );
  }
  if (focus === "lower" && d.lower_count && d.lower_count > 0) {
    const priceLoss = -Number(d.cycle_gross);
    const netLoss = -Number(d.cycle_realized);
    return (
      <>
        {d.lower_count === d.buys - 1
          ? "之后的 " + d.lower_count + " 笔买入都低于首买价。"
          : "其中有 " + d.lower_count + " 笔买入低于首买价。"}
        {d.closed &&
        d.statement &&
        priceLoss > 0 &&
        netLoss > 0 &&
        priceLoss <= netLoss ? (
          <>
            整轮亏损中，约 {((100 * priceLoss) / netLoss).toFixed(1)}%
            来自买卖价差。
            {priceLoss > netLoss / 2 &&
              Number(d.multiple) > 1 &&
              "复盘时值得先检查仓位变大后，能承受的价格波动是否也跟着变了。"}
          </>
        ) : (
          "可以对照下单前写下的仓位上限，区分计划内和临时的买入。"
        )}
      </>
    );
  }
  if (focus === "cost" && d.gross != null && Number(d.gross) > 0)
    return (
      <>
        这单的收付差额相当于按成交价盈利的{" "}
        {((100 * Number(d.gap)) / Number(d.gross)).toFixed(0)}%。
      </>
    );
  if (focus === "quick" && d.buys > 1)
    return (
      <>
        这段时间里分 {d.buys} 笔买入，最高持有 {shares(d.peak)}{" "}
        股。成交笔数不等于主动下单次数。
      </>
    );
  if (
    focus === "exit" &&
    d.sales?.length &&
    d.sales.length > 1 &&
    d.earlier_realized != null
  )
    return (
      <>
        这笔之前已{result(d.earlier_realized)}
        ，需要分开看此前几次卖出和这次退出的结果。
      </>
    );
  return null;
}

export function Journal({
  p,
  o,
  onSave,
}: {
  p: Portfolio;
  o: Order;
  onSave: () => void;
}) {
  const w = useWrite(p.id);
  const [draft, setDraft] = useState(""),
    [saved, save] = useState("");
  if (p.archived_at) return null;
  if (saved)
    return (
      <div className="rv-saved" role="status">
        已保存为这笔交易的事后记录。{" "}
        <p style={{ whiteSpace: "pre-wrap" }}>{saved}</p>
        <a href={route(p.id, "theses?symbol=" + o.symbol)} className="textlink">
          去笔记查看 →
        </a>
      </div>
    );
  return (
    <details className="rv-journal">
      <summary>
        <NotebookPen size={16} />
        记下这次复盘
      </summary>
      <p>
        记下当时看到的信息、原来的计划和实际操作。切换当时视角和事后回看会保留草稿，离开这笔成交前请保存。
      </p>
      <textarea
        disabled={w.busy}
        aria-label="写下复盘记录"
        rows={3}
        value={draft}
        maxLength={4000}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="当时看到了什么？事前有没有明确条件？下次想记录什么？"
      />
      <div className="rv-title">
        <small>只保存到这笔订单，标记为事后记录。</small>
        <button
          className="primary"
          disabled={w.busy || !draft.trim()}
          onClick={() =>
            w.send(
              base(p.id) + "/theses",
              {
                symbol: o.symbol,
                decision_id: o.id,
                kind: "recollection",
                body: draft.trim(),
                condition: null,
                review_at: null,
              },
              () => {
                save(draft);
                setDraft("");
                onSave();
              },
            )
          }
        >
          {w.busy ? "保存中…" : "保存复盘"}
        </button>
      </div>
      <ErrorNote error={w.error} />
    </details>
  );
}

export function TradeAnalysis({
  p,
  o,
  d,
  run,
  later,
  reviewLater,
}: {
  p: Portfolio;
  o: Order;
  d: Breakdown;
  run?: Schema["RunOut"];
  later: boolean;
  reviewLater: () => void;
}) {
  const output = run?.output;
  const sameLedger =
    run?.data_version === p.data_version && run?.decision_version === o.version;
  const guided = !!output?.focus && (!run?.stale || sameLedger);
  const selected = guided ? output!.focus! : Object.keys(d.angles)[0];
  const focus = selected || "entry";
  const meaning = guided ? insight(d, focus) : null;
  // Keep the model on the chosen action. A sale cannot explain a previous buy.
  const relevant = (line?: string | null) =>
    !!line &&
    !/一致的市场行为|时间点|是否与|是否已经|触发条件与|是否存在新的|风控逻辑|市场状态|价格行为|对应的逻辑|信号或市场/.test(
      line,
    ) &&
    !(focus === "lower" && /卖出|清仓|退出/.test(line)) &&
    !(focus === "reentry" && /加仓|持仓上限/.test(line));
  const fallback: Record<string, string> = {
    lower:
      "第一次以更低的价格买入前，我有没有定过持仓上限？后来最高持股和当时的计划相差多少？",
    reentry: "从上一次清仓到再次买入，除了价格变化，我还看到了什么新信息？",
    cost: "当时预计能赚多少？把买卖两边的收付差额都算进去后，还剩多少？",
    entry: "当时决定买入的依据是什么？如果判断有误，什么迹象能让我发现？",
    quick: "这次短时间内退出，是原先的条件触发了，还是盘中出现了新情况？",
    exit: "这笔卖出前，我有没有记下退出条件？当时实际出现了什么变化？",
  };
  const question =
    (guided && relevant(output?.reflection) && output?.reflection) ||
    fallback[focus] ||
    d.angles[focus];
  const reading = guided && relevant(output?.reading) ? output?.reading : null;
  const alsoLower =
    d.lower && focus !== "lower" && d.similar?.includes("lower");

  const isSale = d.realized != null;
  const priceMove = 100 * (Number(o.avg_price) / Number(d.price) - 1);
  const ratio = Math.max(
    1,
    Math.abs(Number(d.gross)),
    Math.abs(Number(d.realized)),
  );
  const compareKey =
    (d.similar &&
      (
        { overnight: "intraday", other_reentry: "loss_reentry" } as Record<
          string,
          string
        >
      )[d.similar]) ||
    d.similar;
  return (
    <section className="rv-analysis" aria-label="交易分析">
      <div className="rv-heading">
        <div>
          <small>
            {o.symbol} · {tradeName(o)} ·{" "}
            {d.statement ? "实际收付" : "按成交价"} · 美元
          </small>
          <h2 className={tone(d.realized)}>
            {isSale ? "这笔" + result(d.realized!) : "买入 " + show(d.cash)}{" "}
            {d.rate != null && (
              <span>
                {d.statement ? "净" : "毛"}收益率{" "}
                {Number(d.rate) > 0 ? "+" : ""}
                {d.rate}%
              </span>
            )}
          </h2>
        </div>
        <div>
          <small>{d.closed ? "整轮已实现盈亏" : "截至当时本轮已实现"}</small>
          <b className={tone(d.cycle_realized)}>{show(d.cycle_realized)}</b>
        </div>
        <div>
          <small>{d.closed ? "持有时间" : "距首次建仓"}</small>
          <b>
            {!isSale && d.entry === d.last ? "首次买入" : elapsed(d.minutes)}
          </b>
        </div>
        <div>
          <small>持仓股数</small>
          <b>
            {shares(o.before_quantity)} <ArrowRight size={15} />{" "}
            {shares(o.after_quantity)}
          </b>
        </div>
      </div>
      <div className="rv-grid">
        <div className="rv-main">
          <h3>{isSale ? "这笔卖出的盈亏从哪里来" : "这笔买入改变了什么"}</h3>
          <p>{impact(o, d)}</p>
          {isSale && d.statement && (
            <div className="rv-bars">
              {[
                ["按成交价", d.gross!],
                ["按报表收付", d.realized!],
              ].map(([label, v]) => (
                <div key={label}>
                  <span>{label}</span>
                  <div>
                    <i
                      className={tone(v)}
                      style={{
                        width: (Math.abs(Number(v)) / ratio) * 100 + "%",
                      }}
                    />
                  </div>
                  <b className={tone(v)}>{show(v)}</b>
                </div>
              ))}
            </div>
          )}
          <div className="rv-track">
            <div>
              <small>本轮首买 · {asDate(d.entry, true)} ET</small>
              <b>{show(d.price)} / 股</b>
            </div>
            <ArrowRight size={17} />
            <div>
              <small>
                本次{tradeName(o)} · {asDate(d.last, true)} ET
              </small>
              <b>
                {show(o.avg_price)} / 股{" "}
                {d.entry !== d.last && (
                  <span className={tone(String(priceMove))}>
                    较首买 {priceMove > 0 ? "+" : ""}
                    {priceMove.toFixed(2)}%
                  </span>
                )}
              </b>
            </div>
          </div>
          <small>
            整轮累计买入 {show(d.buy_total)}，累计卖出 {show(d.sale_total)}。
            {isSale
              ? "本笔收益率以卖出部分的移动平均成本为基数。收付差额可能包含费用和舍入。"
              : "浮盈亏需要另行核对市价。"}
          </small>
          <CycleSales pid={p.id} id={o.id} d={d} />
          {d.hindsight_exit && (
            <p className="rv-later">
              事后结果 · {asDate(d.hindsight_exit, true)} ET 清仓，整轮
              {result(d.hindsight_net!)}。这是下单后才发生的结果。
            </p>
          )}
          {later && !d.closed && !d.hindsight_exit && (
            <p className="rv-later">
              此后到报表期末都未记录到这轮清仓，暂时没有整轮结果。
            </p>
          )}
          {!later && !d.closed && (
            <button className="textlink" onClick={reviewLater}>
              查看这轮交易后来的结果 →
            </button>
          )}
        </div>
        <div id="review-insight" className="rv-guide" aria-live="polite">
          <div className="rv-title">
            <h3>
              <Sparkles size={16} />{" "}
              {guided ? (run?.stale ? "上次 AI 复盘" : "AI 复盘") : "账本观察"}{" "}
              · {topics[focus]}
            </h3>
            {guided && (
              <small title="模型选择复盘重点，不适用的文字会被过滤。金额和历史对照均由交易记录计算。">
                本地 Qwen3
              </small>
            )}
          </div>
          <p>{pattern(d, focus)}</p>
          {meaning && <p className="rv-meaning">{meaning}</p>}
          {d.previous_id && (
            <a
              className="textlink"
              href={route(p.id, "review?decision=" + d.previous_id)}
            >
              查看上一轮清仓 →
            </a>
          )}
          {reading && !meaning && <div className="rv-reason">{reading}</div>}
          {d.similar && (
            <div className="rv-peers">
              {alsoLower && (
                <p>
                  本轮还有 {d.lower_count ?? "多"}{" "}
                  笔低于首买价的买入，最高持股是首笔的 {d.multiple}{" "}
                  倍。下方按买入方式对照。
                </p>
              )}
              <b>历史对照 · {compare[d.similar]}</b>
              {d.count ? (
                <p>
                  本轮开仓前，账户里有 {d.count} 轮同类交易，{d.losses}{" "}
                  轮亏损。每轮盈亏中位数 {show(d.median)}，合计{" "}
                  {show(d.similar_net)}。
                  {d.count < 15 ? "样本较少，不宜据此判断习惯好坏。" : ""}
                </p>
              ) : (
                <p>本轮以前没有可比的完整交易。</p>
              )}
            </div>
          )}
          <div className="rv-question">
            <b>{guided ? "回看决策" : "值得回看"}</b>
            {question}
          </div>
          {meaning && reading && (
            <details>
              <summary>模型建议核对的细节</summary>
              <p>{reading}</p>
            </details>
          )}
          {compareKey && (
            <a
              className="textlink"
              href={route(p.id, "coach?group=" + compareKey)}
            >
              查看该行为的完整历史对照 <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      </div>
      {run?.status === "succeeded" && !guided && (
        <small className="rv-foot">
          这份交易分析由账本计算。
          {run.stale
            ? "原复盘后资料发生变化，可重新生成。"
            : run.mode === "local"
              ? "上次复盘只核对了证据，重新生成可补充 AI 解读。"
              : "切换本地模型可补充 AI 解读。"}
        </small>
      )}
    </section>
  );
}
