import { useState } from "react";
import { type Schema, asDate } from "./api";
import { say as t } from "./language";
import { topics, pct } from "./orderReview";
import "./decisionPath.css";

type Settings = Schema["ReviewSettings"];
type Intent = Schema["Recollection"]["intent"];
const purposes: Record<Intent, string> = {
  unknown: t("未记录", "Not recorded"),
  split: t("同一计划分批成交", "Part of a planned entry"),
  new_risk: t("重新决定增加仓位", "Separate decision to add"),
  rebalance: t("组合再平衡", "Rebalance"),
  reduce_risk: t("缩小敞口", "Reduce exposure"),
  take_profit: t("兑现盈利", "Realize gains"),
  exit_plan: t("按计划退出", "Planned exit"),
  close_loss: t("控制亏损", "Limit loss"),
  new_position: t("建立新仓", "New position"),
};
const choices: Record<Schema["Step"]["kind"], Intent[]> = {
  start: ["new_position", "rebalance"],
  add: ["split", "new_risk", "rebalance"],
  trim: ["reduce_risk", "take_profit", "exit_plan", "rebalance"],
  close: ["close_loss", "take_profit", "exit_plan", "rebalance"],
};
const roles: Record<string, string> = {
  entry: t("首次建仓", "Initial entry"),
  reentry: t("同日重新建仓", "Same-day re-entry"),
  possible_split: t("可能是同一笔计划", "Possible split entry"),
  lower_add: t("低于上次买价追加", "Added below the previous buy"),
  higher_add: t("高于上次买价追加", "Added above the previous buy"),
  size_add: t("同价追加", "Added at the same price"),
  exit_loss: t("低于平均成本清仓", "Exit below gross cost"),
  exit_gain: t("高于平均成本清仓", "Exit above gross cost"),
  exit_flat: t("按平均成本清仓", "Exit at gross cost"),
  restore_size: t("减回上次追加前的股数", "Back to the pre-add share count"),
  reduce: t("部分退出", "Partial exit"),
};
const styles: Record<Settings["style"], string> = {
  unknown: t("未记录", "Not recorded"),
  intraday: t("日内", "Intraday"),
  swing: t("波段", "Swing"),
  long_term: t("长期", "Long term"),
};
const sectors = [
  "XLK",
  "XLV",
  "XLF",
  "XLY",
  "XLP",
  "XLI",
  "XLB",
  "XLE",
  "XLU",
  "XLRE",
  "XLC",
  "SMH",
  "SOXX",
  "XBI",
  "KRE",
];
const sources: Record<string, string> = {
  earnings: t("财报", "Results"),
  news: t("公告", "News"),
  calendar: t("预告", "Calendar"),
};

export function PairCheck({
  data: d,
}: {
  data?: Schema["MatchedCheck"] | null;
}) {
  if (!d) return null;
  return (
    <p className="dp-match">
      {t("相近条件下可配对 ", "Matched ")}
      {d.pairs}
      {t(" 对，涉及 ", " pairs across ")}
      {d.symbols}
      {t(" 只股票。", " stocks. ")}
      {d.supported && d.median_gap_pp != null
        ? t(
            "同类减对照，毛回报差的中位数为 ",
            "Median paired difference, pattern minus control, was ",
          ) +
          (d.median_gap_pp > 0 ? "+" : "") +
          d.median_gap_pp.toFixed(2) +
          t(" 个百分点。仅说明相关。", " pp. Association only.")
        : t(
            "少于 5 对或不足 2 只股票，无法区分行为影响与选股、时点差异。",
            "Below five pairs or two stocks. Stock and timing differences may explain the result.",
          )}
    </p>
  );
}
export function GroupCheck({ data: d }: { data: Schema["Sensitivity"] }) {
  return (
    <details className="dp-pairs">
      <summary>
        {t(
          "合并分批成交后，历史对照怎么变？",
          "How grouping changes historical comparisons",
        )}{" "}
        ·{" "}
        {d.changed
          ? d.changed + t(" 轮历史交易改组", " prior rounds reclassified")
          : t("历史分组不变", "No prior rounds reclassified")}
      </summary>
      <p>
        {t(
          "比较至少两次低价追加与恰好一次。合并试算限同日连续买入，距首笔不超过 5 分钟、价差不超过 0.5%。原始成交保持不变。",
          "Two or more lower adds vs exactly one. The second view combines consecutive same-day buys within five minutes and 0.5% of the first buy. Orders stay intact.",
        )}
      </p>
      {[d.raw, d.grouped].map((g, i) => (
        <div className="dp-compare" key={i}>
          <strong>
            {i ? t("合并试算", "Grouped") : t("按委托", "By order")}
          </strong>
          <span>
            <small>{t("低价追加至少两次", "Two or more lower adds")}</small>
            {g.matches.count}
            {t(" 轮", " rounds")} · {pct(g.matches.typical_pct)}
          </span>
          <span>
            <small>{t("恰好一次", "Exactly one")}</small>
            {g.others.count}
            {t(" 轮", " rounds")} · {pct(g.others.typical_pct)}
          </span>
          <PairCheck data={i ? d.grouped_matched : d.matched} />
        </div>
      ))}
      <small>
        {t(
          "每轮毛回报中位数，未计费用。配对限同股、建仓相隔 180 天内、起始金额相差不超过一倍。另要求首次低价追加同为当天或同为跨日，降幅相差至多 3 个百分点。",
          "Median gross return before fees. Pairs use the same stock, entry dates within 180 days and initial size within 2×. First lower adds must agree on same-day vs later and differ in price decline by at most 3 pp.",
        )}
      </small>
    </details>
  );
}
export function DecisionPath({
  view: v,
  trace,
  save,
  busy,
  locked,
  cancel,
  dirty,
  edit,
  feedback,
}: {
  view: Schema["BriefView"];
  trace: Schema["Trace"];
  save: (x: Settings) => void;
  busy: boolean;
  locked: boolean;
  cancel: () => void;
  dirty: boolean;
  edit: (d: boolean) => void;
  feedback?: string;
}) {
  const [step, choose] = useState(trace.steps.length);
  const x = trace.steps[step - 1];
  const w = v.scene.window;
  const order = w?.sequence?.[step - 1];
  if (!x || !order) return null;
  const data = trace.settings;
  const profile = w?.account;
  const group = profile?.interpretation;
  const events =
    profile?.signals.filter((s) =>
      (s.steps?.length ? s.steps : [s.step]).includes(step),
    ) ?? [];
  const doc = x.stated;
  const bundle = group?.bundles.find((b) => b.first <= step && step <= b.last);
  const changes = group?.status === "sensitive";
  const reports =
    x.sources?.filter((id) => v.pack?.sources?.[id - 1]?.kind === "earnings") ??
    [];
  const verified = x.sources?.some(
    (id) => v.pack?.sources?.[id - 1]?.kind === "news",
  );
  const items = x.sources?.map((id) => {
    const src = v.pack?.sources?.[id - 1];
    return src ? (
      <li key={id}>
        <a target="_blank" rel="noopener noreferrer" href={src.url}>
          {sources[src.kind]} · {src.title}
        </a>{" "}
        <small>{asDate(src.published, true)} ET</small>
      </li>
    ) : null;
  });
  return (
    <section className="dp" aria-label={t("逐步还原", "Decision timeline")}>
      <div className="dp-heading">
        <strong>{t("当时能知道什么", "What was known then")}</strong>
        <small>
          {t("本机核对 · 不调用模型", "Local checks · No model call")}
        </small>
      </div>
      {(v.memo || v.partial?.zh || v.partial?.en) && !v.used_decision_path && (
        <p className="dp-old">
          {t(
            "保存的原答未使用下列最新资料，修改记录不会重新调用模型。",
            "The saved reply predates this context. Edits do not call the model.",
          )}
        </p>
      )}
      {changes && (
        <p className="dp-alert">
          {t("本轮低价追加按委托算 ", "Lower adds this round · By order ")}
          {group.raw_lower}
          {t(" 次，合并可能属于同一计划的买入后为 ", " → after grouping ")}
          {group.grouped_lower}
          {t(
            " 次。仅凭成交无法断定是反复加码。",
            ". Fills alone cannot establish repeated decisions.",
          )}
        </p>
      )}
      <div className="dp-select">
        {trace.steps.length <= 8 ? (
          trace.steps.map((m) => (
            <button
              type="button"
              key={m.step}
              disabled={dirty || busy}
              aria-pressed={x.step === m.step}
              onClick={() => {
                cancel();
                choose(m.step);
              }}
            >
              {t("第 ", "Step ")}
              {m.step}
              {t(" 步", "")} · {roles[m.role]}
            </button>
          ))
        ) : (
          <select
            aria-label={t("选择步骤", "Select step")}
            value={step}
            disabled={dirty || busy}
            onChange={(e) => {
              cancel();
              choose(Number(e.target.value));
            }}
          >
            {trace.steps.map((m) => (
              <option key={m.step} value={m.step}>
                {m.step} · {roles[m.role]}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="dp-body" aria-live="polite">
        <div className="dp-heading">
          <b>
            {asDate(order.at, true)} ET · {roles[x.role]}
          </b>
          <span>
            {t("占首笔股数 ", "Shares vs entry ")}
            {x.opening_relative}
          </span>
        </div>
        {x.vs_mean_before && (
          <p>
            {t("成交价相对操作前均价 ", "Fill vs prior average ")}
            {x.vs_mean_before}
            {order.vs_last_buy && (
              <>
                {" "}
                · {t("相对上笔买价 ", "vs previous buy ")}
                {order.vs_last_buy}
              </>
            )}
            {x.mean_direction && (
              <>
                {" "}
                · {t("平均成本", "Average cost ")}
                {
                  {
                    up: t("升高", "rose"),
                    down: t("下降", "fell"),
                    flat: t("不变", "unchanged"),
                  }[x.mean_direction]
                }
              </>
            )}
          </p>
        )}
        {bundle && (
          <p>
            {t("第 ", "Steps ")}
            {bundle.first}–{bundle.last}
            {t(" 步相隔 ", " span ")}
            {bundle.span_seconds}
            {t(" 秒，距首笔最大价差 ", "s, largest gap from the first price ")}
            {bundle.price_spread_pct.toFixed(2)}%{t("。", ". ")}{" "}
            {t(
              "同一计划与临时加仓均有可能。",
              "A staged entry and a separate decision are both possible.",
            )}
          </p>
        )}
        {x.rebound_before && (
          <p>
            {t(
              "按本次成交价，回到毛成本所需涨幅 ",
              "Rise needed to reach gross cost at this fill ",
            )}
            {x.rebound_before} → {x.rebound_after}
            {t("，持股变化 ", ", share count ")}
            {x.relative_change}
            {t(
              "。回本更近，但同样的价格下跌会带来更大的金额损失。",
              ". A lower break-even price increases neither protection nor certainty. More shares lose more on the same price drop.",
            )}
          </p>
        )}
        {events.length > 0 && (
          <div className="dp-signals">
            {events.map((s) => (
              <span key={s.comparison.topic}>
                {topics[s.comparison.topic][0]} · {t("此前 ", "Prior ")}
                {s.comparison.matches.count}
                {t(" 轮", " rounds")}
              </span>
            ))}
          </div>
        )}
        <div className="dp-grid">
          {[
            [t("成交相对前收", "Fill vs prior close"), x.vs_previous_close],
            [t("开盘相对前收", "Open vs prior close"), x.open_gap],
            [t("上个交易日 · 个股", "Prior session · Stock"), x.stock],
            ["SPY", x.market],
            [data.sector ?? t("行业参考", "Sector"), x.sector],
          ].map(([k, val], i) => (
            <div key={i}>
              <small>{k}</small>
              <b>{val ?? "—"}</b>
            </div>
          ))}
        </div>
        <small>
          {x.prior_day ? asDate(x.prior_day) + " · " : ""}
          {t(
            "个股、SPY 和行业仅比较已收盘的同一交易日。横线表示缺资料，无法判断盘中相对强弱。",
            "Stock, SPY and sector use the same completed session. Dashes mean unavailable. No intraday comparison.",
          )}
        </small>
        {x.earnings_in === 0 ? (
          <p>
            {t(
              "当日有财报安排，日程本身不包含结果。",
              "Results were scheduled for today. The calendar contains no outcome.",
            )}
          </p>
        ) : (
          x.earnings_in != null && (
            <p>
              {t(
                "按当时已公布的日程，距财报还有 ",
                "Announced results due in ",
              )}
              {x.earnings_in}
              {t(" 天，结果未知。", " days. Outcome unknown.")}
            </p>
          )
        )}
        {!!items?.length && (
          <p className="dp-coverage">
            {reports.length > 0
              ? t(
                  "最近一份可核实财报已发布 ",
                  "Latest verified report published ",
                ) +
                Math.min(
                  ...reports.map((id) => x.public_days?.[String(id)] ?? 0),
                ) +
                t(" 天。", " days earlier. ")
              : t("缺少已发布的财报。", "No verified results. ")}
            {!verified &&
              t(
                "同期新闻覆盖不足，不能认定没有消息。",
                "Missing news coverage does not rule out material events.",
              )}
          </p>
        )}
        {items?.length ? (
          <details className="dp-sources">
            <summary>
              {t("当时已发布的资料", "Disclosures already public")} ·{" "}
              {items.length}
            </summary>
            <ul>{items}</ul>
          </details>
        ) : (
          <p>
            {t(
              "这里缺少可核实的同期披露，无法判断是否有消息。",
              "No verified disclosures in this snapshot. News coverage is incomplete.",
            )}
          </p>
        )}
        <p>
          {t("当时的计划", "Plan at the time")} ·{" "}
          {x.note_before
            ? t("有事前笔记，仅本机可见", "Prior note on file, local only")
            : t("没有找到事前笔记", "No prior plan on file")}
          {(doc || data.style !== "unknown") && (
            <>
              {" "}
              · {t("事后补充", "Recollection")} · {styles[data.style]} ·{" "}
              {purposes[doc?.intent ?? "unknown"]}
            </>
          )}
          {x.budget !== "unknown" && (
            <>
              {" "}
              · {doc?.weight_pct}% / {doc?.limit_pct}% ·{" "}
              {x.budget === "exceeded"
                ? t("高于自述上限", "Above reported limit")
                : t("在自述上限内", "Within reported limit")}
            </>
          )}
        </p>
      </div>
      {!locked && (
        <details
          className="dp-settings"
          onToggle={(e) => {
            if (e.currentTarget.open) cancel();
          }}
        >
          <summary>
            {t(
              "补充交易意图、仓位上限和行业参考",
              "Add intent, exposure limit and sector context",
            )}
          </summary>
          <form
            key={step + "-" + v.signature}
            onChange={() => {
              cancel();
              edit(true);
            }}
            onReset={() => edit(false)}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const num = (key: string) =>
                f.get(key) ? Number(f.get(key)) : null;
              const intent = f.get("intent") as Intent,
                weight_pct = num("weight"),
                limit_pct = num("limit");
              const entries = (data.entries ?? []).filter(
                (y) => y.step !== step,
              );
              if (
                intent !== "unknown" ||
                (weight_pct != null && order.kind !== "close") ||
                limit_pct != null
              )
                entries.push({ step, intent, weight_pct, limit_pct });
              save({
                style: f.get("style") as Settings["style"],
                sector: (f.get("sector") || null) as Settings["sector"],
                entries,
              });
            }}
          >
            <label>
              {t("本轮计划", "Style")}
              <select name="style" defaultValue={data.style}>
                {Object.entries(styles).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("第 ", "Step ")}
              {step}
              {t(" 步意图", " intent")}
              <select name="intent" defaultValue={doc?.intent ?? "unknown"}>
                <option value="unknown">{purposes.unknown}</option>
                {choices[order.kind].map((k) => (
                  <option key={k} value={k}>
                    {purposes[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("本轮行业参考", "Sector proxy")}
              <select name="sector" defaultValue={data.sector ?? ""}>
                <option value="">{t("未选择", "None")}</option>
                {sectors.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              {t("成交后占净资产 %", "After fill · % of equity")}
              <input
                type="number"
                step="any"
                min={0}
                max={order.kind === "close" ? 0 : 10000}
                name="weight"
                defaultValue={
                  doc?.weight_pct ?? (order.kind === "close" ? 0 : "")
                }
                readOnly={order.kind === "close"}
              />
            </label>
            <label>
              {t("当时计划上限 %", "Planned limit %")}
              <input
                type="number"
                step="any"
                min={0.0001}
                max={10000}
                name="limit"
                defaultValue={doc?.limit_pct ?? ""}
              />
            </label>
            {v.recorded_at && (
              <small>
                {t("事后补录 · ", "Recalled · ")}
                {asDate(v.recorded_at, true)} ET
              </small>
            )}
            <small>
              {t(
                "仅保存到这笔复盘。按步保存后再切换。行业行情需手动补查。确认生成 AI 复盘时才发送上述选项及百分比，不含笔记、金额或股数。",
                "Local to this review. Save each step before switching. Refresh prices manually. Options and percentages go to the model only on confirmation. No notes, amounts or shares.",
              )}
            </small>
            {dirty && (
              <button type="reset" disabled={busy}>
                {t("撤销本步编辑", "Discard edits")}
              </button>
            )}
            <button type="submit" disabled={busy || !dirty}>
              {t("保存到本机 · 免费", "Save locally · Free")}
            </button>
          </form>
        </details>
      )}
      {dirty ? (
        <p className="dp-old" role="status">
          {t(
            "先保存或撤销编辑，再切换步骤、补查或生成。",
            "Save or discard edits before switching steps, refreshing or generating.",
          )}
        </p>
      ) : feedback ? (
        <p role="status" className="dp-old">
          {feedback}
        </p>
      ) : null}
    </section>
  );
}
