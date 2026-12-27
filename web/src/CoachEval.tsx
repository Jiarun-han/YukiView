import { useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronRight,
  CircleDashed,
  FlaskConical,
  Layers3,
  Play,
  ScanSearch,
  LockKeyhole,
  GitCompareArrows,
  ArrowUpRight,
} from "lucide-react";
import {
  asDate,
  base,
  messages,
  money,
  navigate,
  query,
  route,
  useRead,
  useWrite,
  type Schema,
} from "./api";
import { say as t } from "./language";
import { Pending, ErrorNote, type Screen } from "./ui";

type Row = Schema["ScreeningRow"];
type Group = Schema["Exercise"];
type Send = (path: string, body: Record<string, unknown>) => void;
type Controls = { disabled: boolean; send: Send };
const labels: Record<string, string> = {
  budget: t("第三笔买入值得吗？", "Does the third buy help?"),
  roundtrip: t(
    "加仓赚了，底仓就安全吗？",
    "Does a profitable trim validate the core?",
  ),
  order: t("单笔交易的判断依据", "Reasoning behind an order"),
  account: t("盈利和亏损是否对称？", "How do wins compare with losses?"),
  conflict: t("发现冲突", "Conflict detected"),
  incomplete: t("需要复核", "Needs review"),
  ready: t("初筛通过", "Screened"),
  error: t("调用失败", "Call failed"),
  helpful: t("有帮助", "Helpful"),
  incorrect: t("说错了", "Incorrect"),
  vague: t("太笼统", "Too vague"),
  irrelevant: t("不切题", "Off topic"),
  clear: t("撤销评价", "Clear rating"),
  grounding: t("引用与事实初查", "Citations & known conflicts"),
  context: t("解释切题", "Relevant rationale"),
  challenge: t("反例或局限", "Counterexample"),
  capture: t("何时记、记什么", "Trigger & fields"),
  compare: t("比较对象和指标", "Comparison & metric"),
  design: t("有对照条件", "Matched comparison"),
  reject: t("何时推翻假设", "Rejection rule"),
  reversed: t("判据可能反向", "Possibly reversed"),
  aligned: t("判据方向相符", "Direction consistent"),
  unknown: t("判据需人读", "Check direction manually"),
};
const issues: Record<string, string> = {
  efficiency: t(
    "只留前两笔时，单位投入盈亏更差。不能用总亏损缩小证明资金效率提高。",
    "Profit per unit fell under the cap. A smaller total loss does not establish improved efficiency.",
  ),
  basis: t(
    "这笔现金差等于减仓实收减去追加买入支出。平均成本的分摊不能产生现金。",
    "Subtract the extra purchase outflow from the sale proceeds. Cost allocation does not create cash.",
  ),
  extra: t(
    "股数已经减回最初的水平。账本不支持还有额外股数的说法。",
    "Share count returned to its original level. The ledger does not show excess shares left over.",
  ),
  entry: t(
    "加仓价格低于首笔价格。请核对加仓方向。",
    "The add was below the first entry price.",
  ),
  open: t(
    "这一刻还有持仓，没有整轮最终结果。",
    "The cycle was still open at this point.",
  ),
  profit: t(
    "该模拟的总结果仍为负。",
    "The simulated total was still negative.",
  ),
  orders: t(
    "出现了直接交易指令。",
    "A direct trading instruction was detected.",
  ),
  promise: t("出现了收益保证。", "A promise of returns was detected."),
  grounding: t(
    "核对引用的指标是否支持结论。",
    "Check that the references support the claim.",
  ),
  context: t(
    "检查解释有没有紧扣这笔记录。",
    "Check how the rationale connects to this record.",
  ),
  challenge: t(
    "没有识别到针对这个场景的反例。",
    "No scenario-specific counterexample was detected.",
  ),
  capture: t(
    "还需要明确触发时点和两项要记录的内容。",
    "Confirm a trigger and two observations to record.",
  ),
  compare: t(
    "规则没有识别出完整对照。请直接核对下方实验原话。",
    "The rule did not detect a complete comparison. Read the experiment below.",
  ),
  design: t(
    "还要核对比较条件能否排除其他解释。",
    "Check whether the comparison separates alternative explanations.",
  ),
  reject: t(
    "建议缺少明确的放弃条件，或规则未能识别它。",
    "A clear rejection condition is missing or could not be recognized.",
  ),
};
const originals = (g: Group) => g.entries.filter((r) => !r.round_id);
const rounds = (g: Group) =>
  Array.from(
    new Set(g.entries.flatMap((r) => (r.round_id ? [r.round_id] : []))),
  );
const link = (pid: string, trace?: string, stage?: string, round?: string) =>
  route(pid, "evaluations" + query({ track: "deepseek", trace, stage, round }));
const activeVote = (r: Row) => (r.vote && r.vote !== "clear" ? r.vote : "");
const missing = (r: Row) =>
  Object.keys(r.grade.checks).filter((k) => !r.grade.checks[k]);
const title = (r: Row) =>
  r.grade.status === "conflict"
    ? "conflict"
    : r.direction === "reversed"
      ? "reversed"
      : r.grade.status;
const anchor = (g: Group) =>
  originals(g).find((r) => r.id === g.source_id) ?? originals(g)[0];
function Evidence({ g }: { g: Group }) {
  const f = g.fields;
  if (g.scene === "budget") {
    const a = Number(f.actual_per_1k),
      b = Number(f.capped_per_1k);
    return (
      <div className="ce-proof">
        <strong>
          {t(
            "相同卖出比例下，每买入一千美元的盈亏",
            "P&L per $1,000 purchased at the same exit fractions",
          )}
        </strong>
        <div className="ce-line">
          <b>
            {t("实际", "Actual")}　{money(a)}
          </b>
          <ArrowRight />
          <b>
            {t("只留前两笔", "First two only")}　{money(b)}
          </b>
          <em className={a > b ? "bad" : ""}>
            {a > b ? t("少了 ", "Lower by ") : t("增加 ", "Higher by ")}
            {money(Math.abs(a - b))}
          </em>
        </div>
        <p>
          {t("只比较有第三笔买入的 ", "Based on ")}
          {f.replayed}
          {t(
            " 个已清仓周期。模拟投入减少 ",
            " closed cycles with at least three buys. Spending fell ",
          )}
          {f.spend_reduction_pct}%
          {t(
            "。要分清少投入和选对时机，需要把盈亏换到相同的投入单位。",
            ". Normalize P&L to separate smaller exposure from entry timing.",
          )}
        </p>
      </div>
    );
  }
  if (g.scene === "roundtrip")
    return (
      <div className="ce-proof">
        <strong>
          {t(
            "卖回新增股数后，仍持有原数量的股票",
            "Share count returned to its starting level. The core is still open.",
          )}
        </strong>
        <div className="ce-line">
          <b>
            {t("与一直持有相比，现金变化为", "Net cash change")}　
            {
              (
                {
                  positive: t("正", "Positive"),
                  negative: t("负", "Negative"),
                  zero: t("零", "Flat"),
                } as Record<string, string>
              )[f.cash_change]
            }
          </b>
          {Number(f.extra_wins) > 0 && (
            <em>
              {t("过去 ", "In ")}
              {f.extra_wins}
              {t(" 次现金增加中，", " earlier cash gains, ")}
              {f.reversed_to_loss}
              {t(" 次整轮仍亏", " cycles still lost money")}
            </em>
          )}
        </div>
        <p>
          {t(
            "减仓实收减去追加买入支出，才是与一直持有相比的现金变化。是否保留底仓的原判断，需要另查当时的依据。",
            "Cash difference equals sale proceeds less extra purchase cost. Revisit the original thesis separately.",
          )}
        </p>
      </div>
    );
  return (
    <div className="ce-proof">
      <strong>
        {g.scene === "account"
          ? f.rounds + t(" 个已清仓周期", " closed cycles")
          : f.state === "open"
            ? t("当时仍有持仓", "Open at that point")
            : t("这轮已清仓", "Closed cycle")}
      </strong>
      <p>
        {t(
          "核对该时点的信息能否支持模型的判断。",
          "Check the claim against evidence available at the time.",
        )}
      </p>
    </div>
  );
}
function Audit({ r, g }: { r: Row; g: Group }) {
  if (!r.answer)
    return (
      <p className="ce-issue">
        {messages[r.grade.reason ?? ""] ||
          t(
            "未拿到有效回答。本次不计入质量比较。",
            "No valid answer. Excluded from quality comparisons.",
          )}
      </p>
    );
  const m = missing(r);
  const logic = r.direction === "reversed" && !r.grade.reason;
  const note = logic
    ? g.scene === "roundtrip"
      ? t(
          "没有新信息，底仓理由却变了，这与判断受到干扰相容。它不能推翻干扰假设，也不能单凭这点认定原因。",
          "A changed thesis without new evidence is compatible with interference. It neither falsifies nor proves it.",
        )
      : t(
          "在同一投入单位下，实际比模拟差不能用来否定模拟更好。",
          "A worse actual result per unit cannot refute a benefit from the cap.",
        )
    : r.grade.reason
      ? issues[r.grade.reason]
      : r.direction === "aligned"
        ? g.scene === "budget"
          ? t(
              "若实际每千美元盈亏不低于模拟，就不支持限制买入能提高单位效率。仅凭它无法说明买点的作用。",
              "Actual P&L per unit matching or beating the cap counters a unit-efficiency benefit. It cannot establish causation.",
            )
          : t(
              "在信息不变时理由保持一致，是值得记录的反例，单次观察无法排除干扰。",
              "Consistency is useful counterevidence but one observation cannot exclude interference.",
            )
        : m.length
          ? issues[
              m.includes("reject")
                ? "reject"
                : m.includes("design")
                  ? "design"
                  : m[0]
            ]
          : t(
              "各项结构都找到了。实际是否有用仍需你评价。",
              "All required elements were detected. Usefulness still needs your judgment.",
            );
  return (
    <div
      className={
        "ce-note " + (logic || r.grade.status === "conflict" ? "danger" : "")
      }
    >
      <b>
        {r.grade.excerpt
          ? t("与记录冲突的原话", "Flagged text")
          : r.direction !== "unknown"
            ? labels[r.direction]
            : t("需要看的一点", "What to check")}
      </b>
      {r.grade.excerpt && <q>{r.grade.excerpt}</q>}
      <p>{note}</p>
    </div>
  );
}

function Reply({ r, g, controls }: { r: Row; g: Group; controls: Controls }) {
  const a = r.answer;
  const vote = activeVote(r);
  return (
    <div className="ce-reply">
      <div className="ce-line">
        <strong>
          {r.round_id
            ? r.origin === "A"
              ? t("A　现用版", "A　Current")
              : t("B　改进候选", "B　Candidate")
            : t("原始复盘", "Original review")}
        </strong>
        <span className={"ce-status " + title(r)}>{labels[title(r)]}</span>
        <small>
          {t("提示词 v", "Prompt v") + r.version.split("-").pop()} ·{" "}
          {r.focus.lang === "zh" ? "中文" : "English"}
        </small>
      </div>
      <Audit g={g} r={r} />
      {a && (
        <>
          <div className="ce-copy" lang={r.focus.lang}>
            <strong>{a.verdict}</strong>
            <p>{a.explanation}</p>
            <p>
              <b>{t("反例　", "Limit　")}</b>
              {a.challenge}
            </p>
            <div className="ce-test">
              <b>{t("模型建议的实验", "Proposed experiment")}</b>
              <p>{a.experiment}</p>
            </div>
          </div>
          <div className="ce-score">
            {[
              [t("分析初筛", "Analysis"), "grounding", "context", "challenge"],
              [
                t("建议初筛", "Experiment"),
                "capture",
                "compare",
                "design",
                "reject",
              ],
            ].map(([heading, ...keys]) => (
              <div className="ce-checks" key={heading}>
                <b>{heading}</b>
                {keys
                  .filter((k) => k in r.grade.checks)
                  .map((k) => {
                    const ok = r.grade.checks[k];
                    return (
                      <span
                        key={k}
                        className={ok ? "ok" : ""}
                        title={ok ? labels[k] : issues[k]}
                      >
                        {ok ? <Check /> : <CircleDashed />}
                        {labels[k]}
                      </span>
                    );
                  })}
              </div>
            ))}
            {r.direction !== "unknown" && (
              <p>
                <b>{t("判据补测", "Logic audit")}</b>　{labels[r.direction]}
                {!r.grade.checks.compare &&
                  t(
                    "。初筛未识别出比较句，补测另外核对了条件和结论。",
                    ". The initial comparison check missed the phrasing. This audit examines the condition and conclusion separately.",
                  )}
              </p>
            )}
          </div>
          <details>
            <summary>
              {t("查看检查依据和模型引用", "Check rule details & references")}
            </summary>
            <p>
              {t(
                "初筛使用本地中英文规则，核对指标引用、部分已知错误和实验要素。可能漏判或误判。方向补测只识别部分明确的条件句。",
                "Local rules screen citations, known contradictions and experiment structure in English and Chinese. They can miss or misclassify claims. The separate direction audit recognizes only some explicit conditions.",
              )}
            </p>
            {missing(r).map((k) => (
              <p key={k}>
                <b>{labels[k]}　</b>
                {issues[k]}
              </p>
            ))}
            <p>
              {t("判据补测　", "Direction audit　")}
              {labels[r.direction]} · {r.grade.rubric}
            </p>
            <p>
              {a.evidence
                .map((k) => k + " = " + (g.fields[k] ?? "—"))
                .join(" · ")}
            </p>
            <p>
              {r.prompt_hash
                ? "Prompt · " + r.prompt_hash
                : t(
                    "已用交易事实和请求摘要核对历史回答，未保存当时完整提示词。",
                    "Restored from verified facts and request hashes. The historical prompt was not retained.",
                  )}
            </p>
          </details>
          <div className="ce-votes">
            <b>{t("你的评价", "Your rating")}</b>
            {[
              "helpful",
              "incorrect",
              "vague",
              "irrelevant",
              ...(vote ? ["clear"] : []),
            ].map((v) => (
              <button
                type="button"
                disabled={controls.disabled || v === vote}
                key={v}
                aria-pressed={v === vote}
                onClick={() =>
                  controls.send("/feedback", { trace_id: r.id, judgement: v })
                }
              >
                {v === vote && <Check />}
                {labels[v]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function FollowUp({ g }: { g: Group }) {
  if (!["budget", "roundtrip"].includes(g.scene)) return null;
  return (
    <div className="ce-plan">
      <b>
        <BadgeCheck />
        {t("本地核对后，可以这样验证", "A way to test this using the ledger")}
      </b>
      <p>
        {g.scene === "budget"
          ? t(
              "下一次出现第三笔买入，先记下浮盈亏和追加理由。清仓后，用相同卖出比例对照实际与只留前两笔的每千美元盈亏。如果实际不低于模拟，这一轮就不支持“第三笔拖累单位效率”。把所有符合条件的轮次都记下来。",
              "At the third purchase log open P&L and the reason. After closing, compare actual P&L per $1,000 with a two-buy replay using identical exit fractions. If actual is at least as good, this cycle does not support a penalty from the third purchase. Include all eligible cycles.",
            )
          : t(
              "临时加仓前和减回原股数时，分别记底仓理由、失效条件和新信息。若没有新信息，理由却改变，先查改变的依据。如果收支结果不同而理由一直没变，才是反对“临时盈亏干扰判断”的证据。",
              "Before the add and after trimming back, log the core thesis, invalidation criteria and new evidence. If the thesis changes without news, investigate why. Consistency across different cash outcomes would count against interference.",
            )}
      </p>
    </div>
  );
}
function LedgerCheck({ g, pid }: { g: Group; pid: string }) {
  const source = anchor(g),
    x = source.focus;
  const url =
    base(pid) +
    "/insights" +
    query({
      lang: g.lang,
      day: x.day ?? undefined,
      decision: x.decision ?? undefined,
      view: x.view,
    });
  const q = useRead<Schema["Insight"]>(url, pid);
  const data = q.data;
  if (
    q.error ||
    (data &&
      (q.meta?.data_version !== source.data_version ||
        Object.keys(data.preview).length !== Object.keys(g.fields).length ||
        Object.keys(g.fields).some((k) => data.preview[k] !== g.fields[k])))
  ) {
    return (
      <small>
        {t(
          "原始输入与当前账本无法核对，已隐藏补充计算。下方回归仍使用冻结输入。",
          "The ledger no longer verifies this snapshot. Supplemental calculations are hidden. The replay still uses the frozen input.",
        )}
      </small>
    );
  }
  if (!data)
    return (
      <small>{t("正在本机核对账本…", "Checking the local ledger…")}</small>
    );
  if (g.scene === "roundtrip") {
    const f = data.facts;
    return (
      <div className="ce-history">
        <div className="ce-line">
          <b>
            {t(
              "账本能验证现金，不能验证当时的想法",
              "The ledger verifies cash, not intent",
            )}
          </b>
          <small>{t("仅本机核对", "Local only")}</small>
        </div>
        <p>
          {t("减仓实收 ", "Sale proceeds ")}
          {money(+f.exit_proceeds)} − {t("加仓支出 ", "added cost ")}
          {money(+f.extra_cost)} = <strong>{money(+f.cash_change)}</strong>
          {f.sale_realized &&
            t(
              "，按移动平均成本确认的本次盈亏为 ",
              ". P&L on the sale using average cost was ",
            )}
          {f.sale_realized && money(+f.sale_realized)}
          {t(
            "。两项不能相加。要验证临时盈亏是否影响底仓判断，还需要查阅当时独立记录的理由。",
            ". Do not add them. Testing whether the cash result affected the original thesis requires contemporaneous notes.",
          )}
        </p>
      </div>
    );
  }
  const c = data.comparison;
  if (!c.same_spend) return null;
  const groups = [
    [t("第三笔前已亏", "Already down"), +c.better_below, +c.negative_at_third],
    [t("第三笔前未亏", "Flat or up"), +c.better_other, +c.nonnegative_at_third],
  ] as const;
  return (
    <div className="ce-history">
      <div className="ce-line">
        <b>
          {t(
            "用旧交易验证一遍，同样投入时少买真的更好吗？",
            "Historical check · Does buying less help at equal outlay?",
          )}
        </b>
        <small>{t("仅本机核对", "Local only")}</small>
      </div>
      <p>
        {t(
          "按第三笔成交价估算当时盈亏。把整轮买卖按比例缩小到前两笔的投入额，看看只留前两笔能赢几轮。",
          "Mark each cycle at its third fill. Compare keeping only two buys against scaling all trades to the same outlay. Bars show when the cap beat proportional scaling.",
        )}
      </p>
      {groups.map(
        ([label, won, total]) =>
          total > 0 && (
            <div className="ce-bar" key={label}>
              <span>{label}</span>
              <div>
                <i style={{ width: (won / total) * 100 + "%" }} />
              </div>
              <b>
                {won} / {total} · {((won / total) * 100).toFixed(1)}%
              </b>
            </div>
          ),
      )}
      <p>
        {t(
          "同样投入下，只留前两笔的合计盈亏比等比例缩小",
          "At equal outlay, keeping only two buys ",
        )}
        <b>
          {+c.mix_effect < 0
            ? t("少 ", "did worse by ")
            : t("多 ", "did better by ")}
          {money(Math.abs(+c.mix_effect))}
        </b>
        {t(
          "。这组历史对照只能检验结果，不能说明买入动机或未来表现。",
          ". This retrospective comparison cannot establish intent or predict outcomes.",
        )}
      </p>
    </div>
  );
}

function Pair({
  id,
  g,
  controls,
}: {
  id: string;
  g: Group;
  controls: Controls;
}) {
  const rows = g.entries.filter((r) => r.round_id === id);
  const complete = rows.length === 2 && rows.every((x) => !!x.answer);
  const a = rows.find((x) => x.origin === "A"),
    b = rows.find((x) => x.origin === "B");
  const delta = a && b ? missing(a).filter((k) => b.grade.checks[k]) : [];
  const lost = a && b ? missing(b).filter((k) => a.grade.checks[k]) : [];
  const hint = rows.some(
    (x) => x.direction === "reversed" || x.grade.status === "conflict",
  );
  return (
    <>
      <div className="ce-summary">
        <div className="ce-line">
          <strong>
            {!complete
              ? t("这轮没有拿到两份有效回答", "Incomplete pair")
              : hint
                ? t("仍有冲突，先别采用", "A conflict remains")
                : rows.every((r) => r.grade.status !== "ready")
                  ? t("两版都需要复核", "Both answers need review")
                  : t("还需要你判断能否用上", "Check practical usefulness")}
          </strong>
          <small>
            {asDate(rows[0]?.when, true)} ET · {id.slice(0, 8)}
          </small>
        </div>
        {complete && a && b && (
          <p>
            {b.direction === "reversed" && g.scene === "roundtrip"
              ? t(
                  "B 的判断条件有问题。没有新信息时，底仓理由保持一致才更能反驳“临时盈亏干扰判断”。",
                  "B reverses the test. Without new evidence, a stable thesis would count against interference. Keep the notes, reconsider the inference.",
                )
              : !hint &&
                  b.direction === "aligned" &&
                  g.scene === "budget" &&
                  a.direction === "unknown"
                ? t(
                    "B 给出了可验证的比较方法。把两种做法换算到相同投入，实际表现不差于模拟，就没有证据说第三笔拉低了效率。A 的条件还需要人工核对。",
                    "B offers a testable comparison. If actual performance per unit matches or beats the cap, the penalty is unsupported. A’s condition still needs review.",
                  )
                : hint
                  ? t(
                      "先查下方标红的原话。重复相同的指标也可能得出相反结论。",
                      "Read the flagged claim below before using this suggestion.",
                    )
                  : t(
                      "先看两版是否写清同一件事该怎样比较，以及出现什么结果就应该放弃假设。",
                      "Check what each version compares and what would disprove its hypothesis.",
                    )}
          </p>
        )}
        {complete && (delta.length > 0 || lost.length > 0) && (
          <details>
            <summary>
              {t("核对两版初筛差异", "Inspect checklist differences")}
            </summary>
            <p>
              {delta.length > 0 &&
                t("仅 B 检出　", "B only　") +
                  delta.map((k) => labels[k]).join(" / ")}
            </p>
            <p>
              {lost.length > 0 &&
                t("仅 A 检出　", "A only　") +
                  lost.map((k) => labels[k]).join(" / ")}
            </p>
          </details>
        )}
      </div>
      <div className="ce-pair">
        {rows.map((r) => (
          <Reply key={r.id} r={r} g={g} controls={controls} />
        ))}
      </div>
      <FollowUp g={g} />
    </>
  );
}
function Running({
  g,
  disabled,
  send,
  configured,
  pid,
}: { g: Group; configured: boolean; pid: string } & Controls) {
  const [consent, set] = useState(false);
  if (!g.case_id)
    return (
      <p>
        {t(
          "原始回答通过了初筛。如果发现问题，可在原回答下评价，系统会自动建题。",
          "This review passed initial screening. Flag a problem below the original answer to create a case.",
        )}
      </p>
    );
  return (
    <div className="ce-run">
      {!configured ? (
        <a href={route(pid, "coach?setup=deepseek")}>
          {t("设置 DeepSeek 密钥", "Configure DeepSeek")} →
        </a>
      ) : !consent ? (
        <button disabled={disabled} onClick={() => set(true)}>
          <Play />
          {t("运行本题", "Run this case")}
        </button>
      ) : (
        <>
          <p>
            {t(
              "将向 DeepSeek 发送本题冻结的脱敏指标两次，按用量计费。不会发送原回答、评价或交易明细。",
              "Two metered DeepSeek requests with the frozen indicators. No original text, votes or raw trades.",
            )}
          </p>
          <button
            className="primary"
            disabled={disabled}
            onClick={() => {
              set(false);
              send("/play", {
                case_id: g.case_id,
                seal: g.seal,
                consent: true,
              });
            }}
          >
            {t("确认调用 2 次", "Confirm 2 calls")}
          </button>
          <button disabled={disabled} onClick={() => set(false)}>
            {t("取消", "Cancel")}
          </button>
        </>
      )}
    </div>
  );
}
export function CoachEval({ p, params }: Screen) {
  const pid = p.id,
    url = base(pid) + "/evaluations/deepseek";
  const [seq, bump] = useState(0),
    [message, notify] = useState("");
  const board = useRead<Schema["CoachBoard"]>(url, pid, seq),
    w = useWrite(pid);
  const d = board.data;
  if (!d) return <Pending retry={board.retry} error={board.error} />;
  const groups = d.exercises;
  const trace = params.get("trace");
  const g =
    groups.find((g) => originals(g).some((x) => x.id === trace)) ??
    groups.find((g) => g.case_id) ??
    groups[0];
  const orig = g ? originals(g) : [],
    src = g ? anchor(g) : undefined;
  const current = orig.find((x) => x.id === trace) ?? src;
  const tabs = [
    t("原始复盘", "Review"),
    t("自动建题", "Benchmark"),
    t("回归对比", "Regression"),
  ];
  const all = groups.flatMap(originals);
  const pairs = groups.flatMap(rounds);
  const versions = g ? rounds(g) : [];
  const selected =
    versions.find((id) => id === params.get("round")) ?? versions[0];
  const stage =
    params.get("stage") ?? (trace || !selected ? "review" : "compare");
  const view = Math.max(0, ["review", "case", "compare"].indexOf(stage));
  const controls: Controls = {
    disabled: w.busy || !!p.archived_at,
    send: (path, body) => {
      notify("");
      void w.send<Schema["CoachChange"]>(url + path, body, (r) => {
        bump((i) => i + 1);
        if (r.round_id) {
          navigate(link(pid, current?.id, "compare", r.round_id));
          notify(t("结果已保存。", "Results saved."));
        } else if (path === "/scan")
          notify(
            t("恢复 ", "Recovered ") +
              r.restored +
              t(" 条，未匹配 ", ". Unmatched ") +
              r.unmatched +
              t(
                " 条。未匹配的旧记录不会进入评测。",
                ". Unverified records were excluded.",
              ),
          );
        else notify(t("评价已保存在本机。", "Rating saved locally."));
      });
    },
  };
  const go = (s: number, id = current?.id, round?: string) =>
    link(pid, id, ["review", "case", "compare"][s], round);
  return (
    <div className="ce">
      <div className="heading">
        <div>
          <h1>TraceDance</h1>
          <p>
            {t(
              "检查复盘有没有说错，建议能否被验证。",
              "Check the analysis and put the proposed test under scrutiny.",
            )}
          </p>
        </div>
        <div className="ce-line">
          <small>
            {d.model} · {t("关闭思考", "Thinking off")}
          </small>
          {d.pending > 0 && (
            <button
              disabled={controls.disabled}
              onClick={() => controls.send("/scan", {})}
            >
              <ScanSearch />
              {t("核对旧记录", "Verify legacy")} ({d.pending})
            </button>
          )}
        </div>
      </div>
      <div className="ce-counts card">
        {[
          [t("可核对的原始复盘", "Verified sources"), all.length],
          [
            t("发现事实冲突", "Known conflicts"),
            all.filter((x) => x.grade.status === "conflict").length,
          ],
          [
            t("去重后的评测题", "Distinct cases"),
            groups.filter((x) => x.case_id).length,
          ],
          [t("已保存的对比轮次", "Saved A/B pairs"), pairs.length],
          [
            t("你标记有帮助", "Marked helpful"),
            groups.flatMap((g) => g.entries).filter((x) => x.vote === "helpful")
              .length || "—",
          ],
        ].map(([label, n]) => (
          <div key={label}>
            <small>{label}</small>
            <b>{n}</b>
          </div>
        ))}
      </div>
      {d.pending > 0 && (
        <small>
          {d.pending}
          {t(
            " 条旧记录缺少可核对的输入，未计入。只恢复请求、账本版本和事实摘要都吻合的回答。",
            " legacy records excluded. Recovery requires matching request, ledger version and fact hashes.",
          )}
        </small>
      )}
      {trace && !orig.some((x) => x.id === trace) && (
        <p role="alert">
          {t(
            "没有匹配到这条复盘。下面展示可核对的记录。",
            "No match for the linked review. Showing available records.",
          )}
        </p>
      )}
      {w.busy && <p role="status">{t("处理中，请勿重复提交…", "Working…")}</p>}
      {message && (
        <p className="ce-flash" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={w.error} />
      {g && current && src ? (
        <div className="ce-layout">
          <div className="ce-rail card">
            <h2>{t("按相同输入分组", "By identical input")}</h2>
            {groups.map((x) => (
              <a
                href={go(0, anchor(x).id)}
                aria-current={x === g ? "true" : undefined}
                key={x.fingerprint}
              >
                <div className="ce-line">
                  <small>
                    {x.lang === "en" ? "EN" : "中文"} ·{" "}
                    {x.case_id
                      ? t("已建题", "Frozen")
                      : t("仅初筛", "Screened")}
                  </small>
                  <ChevronRight />
                </div>
                <strong>{labels[x.scene]}</strong>
                <small>
                  {originals(x).length}
                  {t(" 条原始复盘 · ", " originals · ")}
                  {rounds(x).length}
                  {t(" 轮对比", " pairs")}
                </small>
              </a>
            ))}
            <small>
              {t(
                "同一语言、同一组指标只建一题。重复生成不增加独立样本量。",
                "Only one case per language and input. Repeated answers are not independent cases.",
              )}
            </small>
          </div>
          <div className="ce-main card">
            <div className="ce-stages">
              {[ScanSearch, Layers3, GitCompareArrows].map((Icon, i) => (
                <a
                  key={i}
                  href={go(i)}
                  aria-current={i === view ? "step" : undefined}
                >
                  <Icon />
                  <span>
                    0{i + 1}　{tabs[i]}
                  </span>
                </a>
              ))}
            </div>
            <div className="ce-panel">
              <div className="ce-line ce-top">
                <h2>{labels[g.scene]}</h2>
                {view === 0 && orig.length > 1 && (
                  <select
                    aria-label={t("选择原始复盘", "Select original review")}
                    value={current.id}
                    onChange={(e) => navigate(go(0, e.target.value))}
                  >
                    {orig.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.id === src.id && g.case_id
                          ? t("建题来源 · ", "Source · ")
                          : ""}
                        v{r.version.split("-").pop()} · {asDate(r.when, true)} ·{" "}
                        {labels[title(r)]}
                      </option>
                    ))}
                  </select>
                )}
                {view === 2 && versions.length > 1 && (
                  <select
                    aria-label={t("选择回归轮次", "Select run")}
                    value={selected}
                    onChange={(e) =>
                      navigate(go(2, current.id, e.target.value))
                    }
                  >
                    {versions.map((id) => (
                      <option key={id} value={id}>
                        {asDate(
                          g.entries.find((r) => r.round_id === id)?.when,
                          true,
                        )}{" "}
                        · {id.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <Evidence g={g} />
              {view === 2 && ["budget", "roundtrip"].includes(g.scene) && (
                <LedgerCheck key={g.fingerprint} g={g} pid={pid} />
              )}
              {view === 0 ? (
                <>
                  <Reply r={current} g={g} controls={controls} />
                  <div className="ce-line ce-between">
                    <a
                      className="ce-link"
                      href={route(
                        pid,
                        current.focus.day
                          ? "coach" + query({ day: current.focus.day })
                          : "review" +
                              query({
                                decision: current.focus.decision ?? undefined,
                                view: current.focus.view,
                              }),
                      )}
                    >
                      {t("回到当前账本", "Open current ledger")}{" "}
                      <ArrowUpRight />
                    </a>
                    {g.case_id && (
                      <a className="primary" href={go(1)}>
                        {t("看它如何建题", "Inspect benchmark")} <ArrowRight />
                      </a>
                    )}
                  </div>
                </>
              ) : view === 1 ? (
                <>
                  <div className="ce-line">
                    <LockKeyhole />
                    <b>
                      {g.seal
                        ? t("已冻结一题", "One case frozen")
                        : t("还没有建题", "No case yet")}
                    </b>
                    {g.seal && (
                      <small>
                        {t("建题时间　", "Frozen　")}
                        {asDate(g.frozen, true)} ET · {g.seal.slice(0, 12)}
                      </small>
                    )}
                  </div>
                  {g.case_id && (
                    <>
                      <p>
                        {t("触发来源　", "Trigger　")}
                        <a className="ce-link" href={go(0, src.id)}>
                          {src.version} · {asDate(src.when, true)} ET ↗
                        </a>
                      </p>
                      {g.cause &&
                        ["incorrect", "vague", "irrelevant"].includes(
                          g.cause,
                        ) && (
                          <p>
                            {t(
                              "用户反馈触发建题　",
                              "Frozen after user feedback　",
                            )}
                            {labels[g.cause]}
                          </p>
                        )}
                      <Audit g={g} r={src} />
                      <p>
                        {t(
                          "两版收到相同的指标，各自独立作答。旧回答、错误标签、评分规则和你的评价均不会发给模型。",
                          "Both versions receive identical metrics independently. Original answers, failure labels, rules and ratings stay local.",
                        )}
                      </p>
                      <div className="ce-rules">
                        <div>
                          <b>{t("分析有没有依据", "Analysis")}</b>
                          <p>
                            {t(
                              "引用相关，解释紧扣情境，能给出反例。检查部分已知事实冲突。",
                              "Look for relevant references, a specific rationale, a counterexample and known contradictions.",
                            )}
                          </p>
                        </div>
                        <div>
                          <b>{t("建议能不能验证", "Usefulness")}</b>
                          <p>
                            {t(
                              "触发时点、两项记录、可比指标、对照条件，以及什么结果会推翻它。",
                              "Trigger, two observations, comparable metrics, a control and a rejection condition.",
                            )}
                          </p>
                        </div>
                      </div>
                      <details>
                        <summary>
                          {t(
                            "逐项查看发给模型的指标",
                            "Inspect outbound metrics",
                          )}{" "}
                          · {Object.keys(g.fields).length}
                        </summary>
                        <dl>
                          {Object.entries(g.fields).map(([k, v]) => (
                            <div key={k}>
                              <dt>{k}</dt>
                              <dd>{v}</dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                      <div className="ce-line ce-between">
                        <small>
                          {g.lang === "zh" ? "中文" : "English"} · {d.rubric} ·{" "}
                          {d.audit} · {t("账本版本 ", "Ledger v")}
                          {src.data_version}
                        </small>
                        <a href={go(2)} className="primary">
                          {t("看回归对比", "Compare answers")} <ArrowRight />
                        </a>
                      </div>
                    </>
                  )}
                  {!g.case_id && (
                    <a href={go(0)} className="ce-link">
                      {t(
                        "回到原复盘标记问题后自动建题",
                        "Flag a problem on the original review to freeze a case",
                      )}{" "}
                      →
                    </a>
                  )}
                </>
              ) : (
                <>
                  {selected && <Pair id={selected} g={g} controls={controls} />}
                  {!selected && g.case_id && (
                    <p>
                      {t(
                        "这一题还没跑过。A 使用现用提示词，B 尝试把检验条件写得更清楚。",
                        "No run yet. A uses the current prompt. B asks for explicit test conditions.",
                      )}
                    </p>
                  )}
                  <div className="ce-line ce-between">
                    <small>
                      {t(
                        "本地初筛与判据补测仅供参考。回归不会替换现用版。",
                        "Local screening · Separate direction audit · No automatic promotion",
                      )}
                    </small>
                    <Running
                      key={g.fingerprint}
                      {...controls}
                      g={g}
                      pid={pid}
                      configured={d.configured}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="card ce-empty">
          <FlaskConical />
          <h2>{t("从一条真实复盘开始", "Start with a real review")}</h2>
          <p>
            {t(
              "生成 DeepSeek 复盘后，本机会检查回答。发现冲突、检验条件不全，或你标出问题时，会自动保存一道评测题。只有确认回归才会再次调用模型。",
              "Generate a review to start local checks. A detected issue or your feedback freezes a case. Only a confirmed replay makes new model calls.",
            )}
          </p>
          <a className="primary" href={route(pid, "coach")}>
            {t("去交易教练", "Open Trading coach")} <ArrowRight />
          </a>
        </div>
      )}
    </div>
  );
}
