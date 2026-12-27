import { say as localize } from "./language";
import { tradeName } from "./positionView";
import { useState, useRef, useImperativeHandle, type Ref } from "react";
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
    ? localize("亏损 ", "Loss  ") + money(-Number(n))
    : Number(n) > 0
      ? localize("盈利 ", "Profit  ") + money(Number(n))
      : localize("收支持平", "Break-even");
const elapsed = (m: number) =>
  m < 1
    ? localize("不足 1 分钟", "Under 1 min")
    : m < 60
      ? Math.floor(m) + localize(" 分钟", " min")
      : m < 1440
        ? (m / 60).toFixed(1) + localize(" 小时", " hours")
        : (m / 1440).toFixed(1) + localize(" 天", " days");
const compare: Record<string, string> = {
  loss_reentry: localize(
    "亏损后同日重开同一只股票",
    "Same-day re-entry after a loss",
  ),
  other_reentry: localize(
    "非亏损后同日重开同一只股票",
    "Same-day re-entry after a non-loss",
  ),
  quick_day: localize("日内不足 15 分钟", "Intraday under 15 min"),
  repeated_lower: localize("低价再买且买入至少 3 笔", "Lower add with 3+ buys"),
  overnight_lower: localize("跨日且低价再买", "Overnight with a lower buy"),
  lower: localize("低于首买价再次买入", "Added below first buy"),
  intraday: localize("日内清仓", "Closed intraday"),
  overnight: localize("跨日持有", "Held overnight"),
};
const topics: Record<string, string> = {
  reentry: localize("再次进场的依据", "Re-entry"),
  quick: localize("进出场节奏", "Timing"),
  lower: localize("仓位如何放大", "Position growth"),
  cost: localize("收付差额的影响", "Statement gap"),
  exit: localize("退出条件", "Exit conditions"),
  entry: localize("开仓前的判断", "Entry thesis"),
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
        <h2>{localize("先看亏损较大的交易", "Largest losses first")}</h2>
        <small>
          {day || localize("全部日期", "All dates")} ·{" "}
          {symbol || localize("所有股票", "All symbols")} · {book.closed}
          {localize(" 轮已清仓 · 按", "  closed cycles · ")}
          {book.statement
            ? localize("报表收付", "Statement cash")
            : localize("成交价", "Fill price")}
          {localize("统计整轮盈亏", " cycle P&L")}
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
              {localize("买入 ", "Buy  ")}
              {x.buys}
              {localize(" 笔 · 持有 ", "  fills · Held  ")}
              {elapsed(x.minutes)}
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
        {localize("这次买入", "This purchase ")}
        {d.statement
          ? localize("实际支出", "Cash spent ")
          : localize("成交金额为", "Fill value ")}{" "}
        <b>{show(d.cash)}</b>
        {localize("，成交后还持有 ", ", leaving  ")}
        {shares(o.after_quantity)}
        {localize(" 股，剩余持仓成本", "  shares with a cost basis of ")}{" "}
        {show(d.basis)}
        {localize(
          "。这笔买入本身不产生已实现盈亏。",
          ". A buy does not realize P&L.",
        )}
      </>
    );
  const priced = Number(d.gross),
    actual = Number(d.realized),
    gap = Number(d.gap);
  const metrics = (
    <>
      {localize(
        "按成交价和移动平均成本计算，这笔卖出",
        "Sale at fill prices and average cost · ",
      )}
      {result(d.gross!)}
      {localize("。", ". ")}
    </>
  );
  if (!d.statement)
    return (
      <>
        {metrics}
        {localize(
          "没有完整收付记录，暂时只能计算毛盈亏。",
          "Without statement amounts only gross P&L is available.",
        )}
      </>
    );
  if (priced > 0 && actual <= 0)
    return (
      <>
        {localize("按成交价原本盈利 ", "The fill-price gain of  ")}
        {show(d.gross)}
        {localize("，报表收付差额 ", " was offset by a statement gap of  ")}
        {show(d.gap)} {localize("抵消了这部分盈利，最终", ". Final result ")}
        {result(d.realized)}
        {localize("。", ". ")}
      </>
    );
  return (
    <>
      {metrics}
      {gap !== 0 ? (
        <>
          {gap > 0
            ? localize("扣除", "Deducting ")
            : localize("加上", "Adding ")}{" "}
          {show(String(Math.abs(gap)))}{" "}
          {localize("的收付差额后，实际", " in statement differences · ")}
          {result(d.realized)}
          {localize("。", ". ")}
          {actual < 0 &&
            priced < 0 &&
            gap > 0 &&
            Math.abs(priced) > gap &&
            localize(
              "亏损主要来自价格变化。",
              "The loss mostly reflects price movement.",
            )}
        </>
      ) : (
        localize(
          "这笔按报表收付与按成交价计算的结果一致。",
          "Statement and fill-price results agree.",
        )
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
        {localize("同一只股票上一轮", "Prior cycle in the same stock ")}
        {result(d.previous_net)}
        {localize("。清仓后", ". Re-entered ")}{" "}
        {gap < 60
          ? gap + localize(" 秒", " sec")
          : (gap >= 3600
              ? Math.floor(gap / 3600) + localize(" 小时 ", " hours ")
              : "") +
            Math.floor((gap % 3600) / 60) +
            localize(" 分 ", "  min  ") +
            (gap % 60) +
            localize(" 秒", " sec")}
        {localize("又重新买入。", " after close.")}
        {d.closed ? (
          <>
            {localize("这两轮合计", "Combined result ")}
            {result(
              (
                Math.round(Number(d.previous_net) * 100) / 100 +
                Number(d.cycle_realized)
              ).toFixed(2),
            )}
            {localize(
              "。上方金额只算本轮。",
              ". Only this cycle is shown above.",
            )}
          </>
        ) : (
          localize(
            "上一轮的结果没有计入本轮。",
            "The prior result is excluded.",
          )
        )}
      </>
    );
  }
  if (focus === "lower" && d.lower)
    return (
      <>
        {localize("这一轮买入 ", "In this cycle there were  ")}
        {d.buys}
        {localize(" 笔，首次买入价 ", "  buy fills. First price  ")}
        {show(d.price)}
        {localize("。最高持股", ". Peak position ")} {shares(d.peak)}
        {localize(" 股，是首笔的 ", "  shares,  ")}
        {d.multiple}
        {localize(" 倍。", " × the initial size. ")}
        {Number(d.multiple) > 1 && (
          <>
            {localize(
              "在持仓最高时，股价每变动 1 美元，持仓价值就变动 ",
              "At the peak, a $1 move affected value by  ",
            )}
            {show(d.peak)}
            {localize("。", ". ")}
          </>
        )}
      </>
    );
  if (focus === "quick")
    return (
      <>
        {localize(
          "这一轮从首次买入到清仓只用了 ",
          "Time from first buy to close  ",
        )}
        {elapsed(d.minutes)}
        {localize(
          "。复查时可以把开仓和退出信号放在同一条时间线上，看中间实际发生了什么变化。",
          ". Compare entry and exit signals on one timeline.",
        )}
      </>
    );
  if (focus === "cost")
    return (
      <>
        {localize("这笔按成交价", "At fill prices ")}
        {result(d.gross!)}
        {localize("，报表收付差额为 ", ", statement gap  ")}
        {show(d.gap)}
        {localize(
          "。差额可能包含舍入和交易费用，不能全部归为佣金。",
          ". This includes possible rounding and fees. It cannot all be treated as commission.",
        )}
      </>
    );
  if (focus === "entry")
    return (
      <>
        {localize("这轮开始于 ", "Cycle started  ")}
        {asDate(d.entry, true)}
        {localize(" ET，截至这笔成交已买入 ", "  ET. Buys so far  ")}
        {d.buys} {localize("笔、累计投入 ", ", total spent  ")}
        {show(d.buy_total)}
        {localize(
          "。这里显示的持仓成本不随市价变化。",
          ". Cost basis does not track the market.",
        )}
      </>
    );
  return (
    <>
      {localize("本轮从 ", "Opened  ")}
      {asDate(d.entry, true)}
      {localize(" 建仓，到本次卖出已持有 ", "  and held until this sale for  ")}
      {elapsed(d.minutes)}
      {localize("。", ". ")}
      {d.closed
        ? localize("这次已全部卖完。", "Position fully closed.")
        : localize(
            "只卖出了一部分，剩余仓位成本为 ",
            "Partial sale. Remaining cost basis  ",
          ) +
          show(d.basis) +
          localize(
            "，尚未卖出的部分不计入已实现盈亏。",
            ". Unsold shares are excluded from realized P&L.",
          )}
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
      <h3>{localize("整轮盈亏是怎么累积的", "How cycle P&L accumulated")}</h3>
      <p>
        {d.realized != null && d.earlier_realized != null ? (
          <>
            {localize("此前 ", "Previous  ")}
            {d.sales.length - 1}
            {localize(" 次卖出合计", "  sales totaled ")}
            {result(d.earlier_realized)}
            {localize("。这次", ". This sale ")}
            {result(d.realized)}
            {localize("，", ", ")}
            {d.closed
              ? localize("最终", "Final ")
              : localize("截至这笔", "As of this fill ")}
            {localize("本轮", "Cycle ")}
            {result(d.cycle_realized)}
            {localize("。", ". ")}
          </>
        ) : (
          <>
            {localize("本轮已卖出 ", "This cycle has  ")}
            {d.sales.length}
            {localize(" 次，合计", "  sales totaling ")}
            {result(d.cycle_realized)}
            {localize("。", ". ")}
          </>
        )}
        {d.statement && d.cycle_gross != null && Number(d.cycle_gap) > 0 && (
          <>
            {localize("其中按成交价", "At fill prices ")}
            {result(d.cycle_gross)}
            {localize(
              "，已卖出部分的收付差额共",
              ", statement gap on sold shares ",
            )}{" "}
            {show(d.cycle_gap)}
            {localize("。", ". ")}
          </>
        )}
      </p>
      {Number(worst.realized) < 0 && (
        <div className="rv-worst">
          <span>
            {localize("最大单次亏损 · ", "Largest single loss · ")}
            {asDate(worst.at, true)} ET
          </span>
          {worst.decision === id ? (
            <b className="red">
              {localize("本次 ", "Current  ")}
              {show(worst.realized)}
            </b>
          ) : (
            <a
              className="textlink"
              href={route(pid, "review?decision=" + worst.decision)}
            >
              {show(worst.realized)}
              {localize(" · 查看 →", " · View →")}
            </a>
          )}
        </div>
      )}
      <details>
        <summary>
          {localize("逐次核对 ", "Inspect  ")}
          {d.sales.length}
          {localize(" 次卖出", "  sales")}
        </summary>
        <div className="rv-sale">
          <small>{localize("美东时间", "ET")}</small>
          <small>
            {d.statement
              ? localize("到账", "Proceeds")
              : localize("成交额", "Fill value")}
          </small>
          <small>{localize("已实现", "Realized")}</small>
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
              {x.decision === id ? localize(" · 本次", " · This fill") : ""}
            </span>
            <b>{show(x.proceeds)}</b>
            <b className={tone(x.realized)}>{show(x.realized)}</b>
          </a>
        ))}
        <small>
          {localize(
            "每次按当时的移动平均成本计算，显示到美分后，分项相加可能有舍入差异。",
            "Each sale uses moving-average cost at that time. Displayed cents may not sum exactly.",
          )}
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
        {localize(
          "这轮首买价比上一轮最后卖出的 ",
          "First buy compared with the previous exit at  ",
        )}
        {show(d.previous_price)}{" "}
        {Math.abs(shift) < 0.005
          ? localize("基本持平", "about the same")
          : (shift > 0
              ? localize("高 ", " higher  ")
              : localize("低 ", " lower  ")) +
            show(String(Math.abs(shift))) +
            localize(" / 股", " / share")}
        {localize("。", ". ")}
        {d.closed && Number(d.cycle_realized) < 0 && Number(d.previous_net) < 0
          ? localize(
              "这次重开扩大了两轮合计的亏损。",
              "Re-entry increased the combined loss.",
            )
          : localize(
              "单看成交记录无法判断重开的理由。",
              "Fills cannot establish the reason for re-entry.",
            )}
      </>
    );
  }
  if (focus === "lower" && d.lower_count && d.lower_count > 0) {
    const priceLoss = -Number(d.cycle_gross);
    const netLoss = -Number(d.cycle_realized);
    return (
      <>
        {d.lower_count === d.buys - 1
          ? localize("之后的 ", "All subsequent  ") +
            d.lower_count +
            localize(" 笔买入都低于首买价。", "  buy fills were below entry.")
          : localize("其中有 ", "Of these,  ") +
            d.lower_count +
            localize(" 笔买入低于首买价。", "  were below entry.")}
        {d.closed &&
        d.statement &&
        priceLoss > 0 &&
        netLoss > 0 &&
        priceLoss <= netLoss ? (
          <>
            {localize("整轮亏损中，约 ", "About  ")}
            {((100 * priceLoss) / netLoss).toFixed(1)}
            {localize(
              "% 来自买卖价差。",
              "% of the loss reflects price differences.",
            )}
            {priceLoss > netLoss / 2 &&
              Number(d.multiple) > 1 &&
              localize(
                "复盘时值得先检查仓位变大后，能承受的价格波动是否也跟着变了。",
                "Check how position size changed the price movement you could absorb.",
              )}
          </>
        ) : (
          localize(
            "可以对照下单前写下的仓位上限，区分计划内和临时的买入。",
            "Compare the recorded size limit with actual adds.",
          )
        )}
      </>
    );
  }
  if (focus === "cost" && d.gross != null && Number(d.gross) > 0)
    return (
      <>
        {localize(
          "这单的收付差额相当于按成交价盈利的",
          "The statement gap amounts to this share of gross profit ",
        )}{" "}
        {((100 * Number(d.gap)) / Number(d.gross)).toFixed(0)}%。
      </>
    );
  if (focus === "quick" && d.buys > 1)
    return (
      <>
        {localize("这段时间里分 ", "There were  ")}
        {d.buys}
        {localize(" 笔买入，最高持有 ", "  buy fills and peak holdings of  ")}
        {shares(d.peak)}{" "}
        {localize(
          "股。成交笔数不等于主动下单次数。",
          " shares. A single order may have several fills.",
        )}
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
        {localize("这笔之前已", "Before this fill ")}
        {result(d.earlier_realized)}
        {localize(
          "，需要分开看此前几次卖出和这次退出的结果。",
          ". Separate prior sales from this exit.",
        )}
      </>
    );
  return null;
}

export function Journal({
  draftRef,
  p,
  o,
  onSave,
}: {
  p: Portfolio;
  o: Order;
  onSave: () => void;
  draftRef?: Ref<(text: string) => void>;
}) {
  const w = useWrite(p.id);
  const [draft, setDraft] = useState(""),
    [saved, save] = useState("");
  const panel = useRef<HTMLDetailsElement>(null);
  useImperativeHandle(
    draftRef,
    () => (text: string) => {
      if (w.busy) return;
      save("");
      setDraft((d) =>
        d.includes(text) ? d : d.trim() ? d + "\n\n" + text : text,
      );
      requestAnimationFrame(() => {
        if (panel.current) {
          panel.current.open = true;
          panel.current.scrollIntoView({ block: "center" });
          panel.current
            .querySelector("textarea")
            ?.focus({ preventScroll: true });
        }
      });
    },
    [w.busy],
  );

  if (p.archived_at) return null;
  if (saved)
    return (
      <div className="rv-saved" role="status">
        {localize(
          "已保存为这笔交易的事后记录。",
          "Saved as a hindsight entry for this trade.",
        )}{" "}
        <p style={{ whiteSpace: "pre-wrap" }}>{saved}</p>
        <a href={route(p.id, "theses?symbol=" + o.symbol)} className="textlink">
          {localize("去笔记查看 →", "View notes →")}
        </a>
      </div>
    );
  return (
    <details className="rv-journal" ref={panel}>
      <summary>
        <NotebookPen size={16} />
        {localize("记下这次复盘", "Journal this trade")}
      </summary>
      <p>
        {localize(
          "记下当时看到的信息、原来的计划和实际操作。切换当时视角和事后回看会保留草稿，离开这笔成交前请保存。",
          "Record what you saw, planned and did. The draft stays when switching views. Save before leaving the trade.",
        )}
      </p>
      <textarea
        disabled={w.busy}
        aria-label={localize("写下复盘记录", "Write a review")}
        rows={3}
        value={draft}
        maxLength={4000}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={localize(
          "当时看到了什么？事前有没有明确条件？下次想记录什么？",
          "What did you know, what was planned, and what should you track next time?",
        )}
      />
      <div className="rv-title">
        <small>
          {draft.length > 4000
            ? localize(
                "草稿超过 4000 字，请缩短后保存。",
                "Draft exceeds 4,000 characters. Shorten it to save.",
              )
            : localize(
                "只保存到这笔订单，标记为事后记录。",
                "Saved on this order only and marked as hindsight.",
              )}
        </small>
        <button
          className="primary"
          disabled={w.busy || !draft.trim() || draft.length > 4000}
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
          {w.busy
            ? localize("保存中…", "Saving…")
            : localize("保存复盘", "Save note")}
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
    lower: localize(
      "第一次以更低的价格买入前，我有没有定过持仓上限？后来最高持股和当时的计划相差多少？",
      "How did peak shares compare with the size limit set before the first lower buy?",
    ),
    reentry: localize(
      "从上一次清仓到再次买入，除了价格变化，我还看到了什么新信息？",
      "What changed between the exit and re-entry besides price?",
    ),
    cost: localize(
      "当时预计能赚多少？把买卖两边的收付差额都算进去后，还剩多少？",
      "What remained of the expected gain after cash differences?",
    ),
    entry: localize(
      "当时决定买入的依据是什么？如果判断有误，什么迹象能让我发现？",
      "What evidence would have contradicted the entry thesis?",
    ),
    quick: localize(
      "这次短时间内退出，是原先的条件触发了，还是盘中出现了新情况？",
      "Did the quick exit follow a plan or new information?",
    ),
    exit: localize(
      "这笔卖出前，我有没有记下退出条件？当时实际出现了什么变化？",
      "Which recorded condition triggered the sale?",
    ),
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
    <section
      className="rv-analysis"
      aria-label={localize("交易分析", "Trade analysis")}
    >
      <div className="rv-heading">
        <div>
          <small>
            {o.symbol} · {tradeName(o)} ·{" "}
            {d.statement
              ? localize("实际收付", "Statement cash")
              : localize("按成交价", "Fill prices")}
            {localize(" · 美元", " · USD")}
          </small>
          <h2 className={tone(d.realized)}>
            {isSale
              ? localize("这笔", "This fill · ") + result(d.realized!)
              : localize("买入 ", "Buy  ") + show(d.cash)}{" "}
            {d.rate != null && (
              <span>
                {d.statement
                  ? localize("净", "net ")
                  : localize("毛", "gross ")}
                {localize("收益率", "return")} {Number(d.rate) > 0 ? "+" : ""}
                {d.rate}%
              </span>
            )}
          </h2>
        </div>
        <div>
          <small>
            {d.closed
              ? localize("整轮已实现盈亏", "Cycle realized P&L")
              : localize("截至当时本轮已实现", "Realized so far this cycle")}
          </small>
          <b className={tone(d.cycle_realized)}>{show(d.cycle_realized)}</b>
        </div>
        <div>
          <small>
            {d.closed
              ? localize("持有时间", "Holding time")
              : localize("距首次建仓", "Time since entry")}
          </small>
          <b>
            {!isSale && d.entry === d.last
              ? localize("首次买入", "First buy")
              : elapsed(d.minutes)}
          </b>
        </div>
        <div>
          <small>{localize("持仓股数", "Shares held")}</small>
          <b>
            {shares(o.before_quantity)} <ArrowRight size={15} />{" "}
            {shares(o.after_quantity)}
          </b>
        </div>
      </div>
      <div className="rv-grid">
        <div className="rv-main">
          <h3>
            {isSale
              ? localize("这笔卖出的盈亏从哪里来", "What drove this sale’s P&L")
              : localize(
                  "这笔买入改变了什么",
                  "What changed with this purchase",
                )}
          </h3>
          <p>{impact(o, d)}</p>
          {isSale && d.statement && (
            <div className="rv-bars">
              {[
                [localize("按成交价", "Fill prices"), d.gross!],
                [localize("按报表收付", "Statement cash"), d.realized!],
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
              <small>
                {localize("本轮首买 · ", "First buy · ")}
                {asDate(d.entry, true)} ET
              </small>
              <b>
                {show(d.price)}
                {localize(" / 股", " / share")}
              </b>
            </div>
            <ArrowRight size={17} />
            <div>
              <small>
                {localize("本次", "Current ")}
                {tradeName(o)} · {asDate(d.last, true)} ET
              </small>
              <b>
                {show(o.avg_price)}
                {localize(" / 股", " / share")}{" "}
                {d.entry !== d.last && (
                  <span className={tone(String(priceMove))}>
                    {localize("较首买 ", "vs entry ")}
                    {priceMove > 0 ? "+" : ""}
                    {priceMove.toFixed(2)}%
                  </span>
                )}
              </b>
            </div>
          </div>
          <small>
            {localize("整轮累计买入 ", "Cycle purchases  ")}
            {show(d.buy_total)}
            {localize("，累计卖出 ", ", sales  ")}
            {show(d.sale_total)}
            {localize("。", ". ")}
            {isSale
              ? localize(
                  "本笔收益率以卖出部分的移动平均成本为基数。收付差额可能包含费用和舍入。",
                  "Return uses the moving cost of sold shares. Gaps can include fees and rounding.",
                )
              : localize(
                  "浮盈亏需要另行核对市价。",
                  "Unrealized P&L requires a market price.",
                )}
          </small>
          <CycleSales pid={p.id} id={o.id} d={d} />
          {d.hindsight_exit && (
            <p className="rv-later">
              {localize("事后结果 · ", "Hindsight · ")}
              {asDate(d.hindsight_exit, true)}
              {localize(" ET 清仓，整轮", "  ET close. Cycle ")}
              {result(d.hindsight_net!)}
              {localize(
                "。这是下单后才发生的结果。",
                ". This happened after the order.",
              )}
            </p>
          )}
          {later && !d.closed && !d.hindsight_exit && (
            <p className="rv-later">
              {localize(
                "此后到报表期末都未记录到这轮清仓，暂时没有整轮结果。",
                "No closing sale by statement end. Final outcome unknown.",
              )}
            </p>
          )}
          {!later && !d.closed && (
            <button className="textlink" onClick={reviewLater}>
              {localize(
                "查看这轮交易后来的结果 →",
                "See what happened later →",
              )}
            </button>
          )}
        </div>
        <div id="review-insight" className="rv-guide" aria-live="polite">
          <div className="rv-title">
            <h3>
              <Sparkles size={16} />{" "}
              {guided
                ? run?.stale
                  ? localize("历史模型记录", "Historical model record")
                  : localize("历史模型记录", "Historical model record")
                : localize("账本观察", "Ledger detail")}{" "}
              · {topics[focus]}
            </h3>
            {guided && (
              <small
                title={localize(
                  "模型选择复盘重点，不适用的文字会被过滤。金额和历史对照均由交易记录计算。",
                  "Prior model selected a focus. All figures come from fills.",
                )}
              >
                {localize("本地 Qwen3", "Local Qwen3")}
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
              {localize("查看上一轮清仓 →", "View previous close →")}
            </a>
          )}
          {reading && !meaning && <div className="rv-reason">{reading}</div>}
          {d.similar && (
            <div className="rv-peers">
              {alsoLower && (
                <p>
                  {localize("本轮还有 ", "Also  ")}
                  {d.lower_count ?? localize("多", "several")}{" "}
                  {localize(
                    "笔低于首买价的买入，最高持股是首笔的 ",
                    " buys below entry. Peak shares reached  ",
                  )}
                  {d.multiple}{" "}
                  {localize(
                    "倍。下方按买入方式对照。",
                    "× the first fill. Comparing purchase patterns below.",
                  )}
                </p>
              )}
              <b>
                {localize("历史对照 · ", "Historical comparison · ")}
                {compare[d.similar]}
              </b>
              {d.count ? (
                <p>
                  {localize(
                    "本轮开仓前，账户里有 ",
                    "Before entry there were  ",
                  )}
                  {d.count}
                  {localize(" 轮同类交易，", "  comparable cycles, ")}
                  {d.losses}{" "}
                  {localize("轮亏损。每轮盈亏中位数 ", " losses. Median  ")}
                  {show(d.median)}
                  {localize("，合计", ", total ")} {show(d.similar_net)}
                  {localize("。", ". ")}
                  {d.count < 15
                    ? localize(
                        "样本较少，不宜据此判断习惯好坏。",
                        "Small sample. Avoid generalizing.",
                      )
                    : ""}
                </p>
              ) : (
                <p>
                  {localize(
                    "本轮以前没有可比的完整交易。",
                    "No prior comparable cycles.",
                  )}
                </p>
              )}
            </div>
          )}
          {guided && (
            <div className="rv-question">
              <b>
                {guided
                  ? localize("回看决策", "Decision review")
                  : localize("值得回看", "Consider")}
              </b>
              {question}
            </div>
          )}
          {meaning && reading && (
            <details>
              <summary>
                {localize("模型建议核对的细节", "Model details")}
              </summary>
              <p>{reading}</p>
            </details>
          )}
          {compareKey && (
            <a
              className="textlink"
              href={route(p.id, "coach?group=" + compareKey)}
            >
              {localize("查看该行为的完整历史对照 ", "Full comparison ")}
              <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
