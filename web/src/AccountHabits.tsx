import { PairCheck, GroupCheck } from "./DecisionPath";
import { useState } from "react";
import { ArrowUpRight, Layers3 } from "lucide-react";
import { type Schema, type Portfolio, route, asDate } from "./api";
import { say as t } from "./language";
import { topics, pct } from "./orderReview";
import "./accountHabits.css";

type Profile = Schema["AccountHabits"];
type Signal = Schema["HabitSignal"];
type Group = Schema["Group"];
function pairing(g: Group) {
  return t(
    g.count +
      " 轮 · " +
      (g.symbols ?? 0) +
      " 只股票 · " +
      g.wins +
      " 盈 " +
      g.losses +
      " 亏",
    g.count +
      " rounds · " +
      (g.symbols ?? 0) +
      " stocks · " +
      g.wins +
      " wins / " +
      g.losses +
      " losses",
  );
}

function outcome(s: Signal) {
  const { matches: a, others: b } = s.comparison;
  if (a.count < 2 || a.symbols < 2)
    return t(
      "以往同类交易太少或只出现在一只股票上，不能认定为跨股票习惯。",
      "Too few matches or only one stock. A cross-stock pattern is unconfirmed.",
    );
  if (!b.count)
    return t(
      "这种操作在多只股票上出现过，缺少可比较的其他做法。",
      "This recurs across stocks, but the comparison group is empty.",
    );
  if (s.consistency === "limited")
    return t(
      "在多只股票上重复过。分时段或剔除本股后样本不足，暂时无法判断哪个做法更好。",
      "This recurs across stocks. Too few rounds remain after splitting by time or excluding this stock to judge either approach.",
    );
  if (s.consistency === "mixed")
    return t(
      "这种操作在多只股票上反复出现。但换个时段或剔除本股，表现差异并不稳定。",
      "The behavior recurs across stocks. The return gap varies by period or when this stock is excluded.",
    );
  const worse = s.consistency === "lower";
  return t(
    "把历史分成前后两段，再单独排除这只股票重算，同类轮次的中位毛回报都" +
      (worse
        ? "较低。值得检查当时的决策依据。"
        : "较高。不能仅凭这笔结果就把习惯判为错误。"),
    "Median gross returns were " +
      (worse ? "lower" : "higher") +
      " in both halves of your history and separately after excluding this stock. " +
      (worse
        ? "Inspect the original decision."
        : "This outcome alone cannot invalidate that approach."),
  );
}

function AddContext({ path }: { path: NonNullable<Profile["lower_path"]> }) {
  const { matches: again, others: once } = path.outcomes;
  const lower = again.count + once.count;
  if (!path.additions || !lower) return null;
  return (
    <div className="ah-path">
      <strong>
        {t(
          "截至这笔，本轮第 " + path.times_here + " 次低于上笔买价加仓",
          "Lower-priced adds so far in this position · " + path.times_here,
        )}
      </strong>
      <p>
        {t(
          "过去 " +
            path.additions +
            " 轮加仓里，" +
            lower +
            " 轮出现过低价追加。其中 " +
            again.count +
            " 轮又低价追加过。",
          "Of " +
            path.additions +
            " earlier rounds with adds, " +
            lower +
            " had a lower add and " +
            again.count +
            " repeated it.",
        )}
      </p>
      {Math.min(again.count, once.count) >= 3 && (
        <p>
          {t(
            "只低价加仓一次的整轮中位毛回报为 ",
            "Median gross return with one lower add was ",
          )}
          <b>{pct(once.typical_pct)}</b>
          {t("，两次及以上为 ", ", versus ")}
          <b>{pct(again.typical_pct)}</b>
          {t("。", " with repeated lower adds.")}
        </p>
      )}
    </div>
  );
}

function Mechanics({ s }: { s: Signal }) {
  if (
    s.rebound_before == null ||
    s.rebound_after == null ||
    s.size_change == null
  )
    return null;
  return (
    <p className="ah-tradeoff">
      {t(
        "第 " + s.step + " 步加仓后，按成交价涨回平均成本所需的涨幅从 ",
        "At step " +
          s.step +
          ", adding cut the rebound needed to reach average cost from ",
      )}
      <b>
        {s.rebound_before.toFixed(2)}% → {s.rebound_after.toFixed(2)}%
      </b>
      {t(
        "。与此同时，股价再跌 1 美元时，持仓损失会比加仓前多 ",
        ". A further $1 decline would increase the position loss by an additional ",
      )}
      <b>{s.size_change.toFixed(2)}%</b>
      {t(
        "。仅按成交价计算，未计费用。",
        " relative to the position before the add, before costs.",
      )}
    </p>
  );
}

export function AccountHabits({
  p,
  profile: d,
  legacy = false,
}: {
  p: Portfolio;
  profile: Profile;
  legacy?: boolean;
}) {
  const [chosen, setChosen] = useState<Signal["comparison"]["topic"]>();
  const signals =
    d.primary?.selected_side === "others"
      ? [d.primary, ...d.signals]
      : d.signals;
  const s =
    signals.find((x) => x.comparison.topic === chosen) ??
    d.primary ??
    d.signals[0];
  const names = s ? topics[s.comparison.topic] : null;
  const coach = route(
    p.id,
    "coach" + (s ? "?topic=" + s.comparison.topic : ""),
  );
  const renderGroup = (g: Group, label: string) => (
    <div>
      <span>{label}</span>
      <b
        className={
          (g.typical_pct ?? 0) < 0
            ? "red"
            : (g.typical_pct ?? 0) > 0
              ? "green"
              : ""
        }
      >
        {pct(g.typical_pct)}
      </b>
      <small>{pairing(g)}</small>
    </div>
  );
  return (
    <section
      className="ah"
      aria-label={t("全账户习惯对照", "Account-wide patterns")}
    >
      <div className="ah-head">
        <span>
          <Layers3 size={17} />
          {t("全账户习惯对照", "Account-wide patterns")}
        </span>
        <a href={coach}>
          {t("查看全部习惯", "All patterns")} <ArrowUpRight size={14} />
        </a>
      </div>
      {d.primary ? (
        <p>
          {t("当前操作的主要对照", "Main comparison for this order")} ·{" "}
          {topics[d.primary.comparison.topic][0]} /{" "}
          {topics[d.primary.comparison.topic][1]} ·{" "}
          {d.primary.selected_side === "others"
            ? t("本次属于对照组", "This order is in the control group")
            : t("本次属于同类组", "This order is in the matching group")}
        </p>
      ) : (
        d.gap && (
          <p>
            {t(
              "本步缺少可靠对照。下方历史仅说明其他步骤的背景。",
              "No eligible comparison for this step. Other patterns below provide background only.",
            )}
          </p>
        )
      )}
      <div className="ah-count">
        {t("本轮开仓前 · ", "Before entry · ")}
        {d.orders.toLocaleString("en-US")} {t("笔委托 · ", "orders · ")}
        {d.closed} {t("轮已清仓 · ", "closed rounds · ")}
        {d.symbols} {t("只股票", "stocks")}
      </div>
      <div className="ah-background">
        {d.recurring?.length > 0 && (
          <div className="ah-base">
            <b>{t("跨股票反复出现", "Recurring across stocks")}</b>
            {d.recurring.map((r) => (
              <span key={r.topic}>
                {topics[r.topic][0]} · {r.count}
                {t(" 轮 / ", " rounds / ")}
                {r.symbols}
                {t(" 只股票", " stocks")}
              </span>
            ))}
          </div>
        )}
        {d.smaller_openings != null && (
          <small>
            {t(
              "这次首笔买入金额高于以往 " +
                d.closed +
                " 轮中的 " +
                d.smaller_openings +
                " 轮。这是成交金额对照，不代表总资产占比。",
              "This initial purchase exceeded " +
                d.smaller_openings +
                " of " +
                d.closed +
                " prior entries by dollar amount. Portfolio weight is unknown.",
            )}
          </small>
        )}
      </div>
      {legacy && (
        <p className="ah-legacy">
          {t(
            "全账户对照由本机新计算。之前保存的 AI 原答没有使用这份对照。",
            "The account comparison was computed locally. The saved AI reply predates this comparison.",
          )}
        </p>
      )}
      {!s || !names ? (
        <p>
          {!d.closed
            ? t(
                "开仓前还没有可核对的完整交易。",
                "No complete rounds before entry.",
              )
            : t(
                "这一步还没有匹配到可核对的重复行为。不能用你以后可能会做的操作解释这次开仓。",
                "No supported pattern matches yet. Later actions cannot explain this entry.",
              )}
        </p>
      ) : (
        <>
          {signals.length > 1 && (
            <div className="ah-tabs">
              {signals.map((x) => (
                <button
                  type="button"
                  key={x.comparison.topic}
                  aria-pressed={x === s}
                  onClick={() => setChosen(x.comparison.topic)}
                >
                  {topics[x.comparison.topic][0]}
                </button>
              ))}
            </div>
          )}
          <div className="ah-read" aria-live="polite">
            <h3>
              {t("第 " + s.step + " 步", "Step " + s.step)} ·{" "}
              {names[s.selected_side === "others" ? 1 : 0]}
            </h3>
            {d.lower_path &&
              ["lower", "repeat_lower", "later_lower"].includes(
                s.comparison.topic,
              ) && <AddContext path={d.lower_path} />}
            <Mechanics s={s} />
            {s.comparison.topic === "repeat_lower" &&
            d.interpretation?.status === "sensitive" ? (
              <p>
                {t(
                  "这项习惯随分批方式变化，应先确认这些委托是否来自同一个计划。",
                  "This match depends on grouping. Check whether the buys were part of a single plan.",
                )}
              </p>
            ) : (
              <p>{outcome(s)}</p>
            )}
            {s.comparison.topic !== "repeat_lower" && (
              <PairCheck data={s.matched} />
            )}
            {d.sensitivity &&
              ["lower", "repeat_lower", "later_lower"].includes(
                s.comparison.topic,
              ) && <GroupCheck data={d.sensitivity} />}
            <div className="ah-pair">
              {renderGroup(s.comparison.matches, names[0])}
              {renderGroup(s.comparison.others, names[1])}
            </div>
            <small>
              {t(
                "按完整轮次比较中位毛回报，未计费用。历史差异不能证明某次操作导致了盈亏。",
                "Median gross return per closed round, before costs. The comparison cannot establish causation.",
              )}
            </small>
            <div className="ah-links">
              {[s.example_loss, s.example_win].map(
                (x) =>
                  x && (
                    <a
                      key={x.decision}
                      href={route(p.id, "review?decision=" + x.decision)}
                    >
                      {x.change > 0 ? t("盈利例", "Win") : t("亏损例", "Loss")}{" "}
                      · {x.symbol} · {asDate(x.at)} <ArrowUpRight size={13} />
                    </a>
                  ),
              )}
            </div>
            <details key={s.comparison.topic}>
              <summary>
                {t(
                  "排除本股、分时段再看",
                  "Check other stocks and time periods",
                )}
              </summary>
              <p>
                {t("剔除本股后，同类 ", "Excluding this stock, matching ")}
                {s.outside.matches.count} {t("轮", "rounds")}（
                {pct(s.outside.matches.typical_pct)}） ·{" "}
                {t("对照 ", "comparison ")}
                {s.outside.others.count} {t("轮", "rounds")}（
                {pct(s.outside.others.typical_pct)}）
              </p>
              <p>
                {t(
                  "按平仓顺序对半分，同类减对照的中位毛回报差（百分点）",
                  "Median gap in percentage points by closing order",
                )}
                {t(" · 前半段 ", " · Earlier ")}
                {s.earlier_gap?.toFixed(2) ?? "—"}
                {t(" · 后半段 ", " · Later ")}
                {s.recent_gap?.toFixed(2) ?? "—"}
              </p>
              <small>
                {t(
                  "各半段两组均需至少 3 轮。剔除本股后每组还需至少 3 轮且涉及 2 只股票。仅用于筛查，不能推断因果。",
                  "Each half needs three rounds per group. Excluding this stock also requires three rounds across two stocks on each side. Descriptive only.",
                )}
              </small>
            </details>
          </div>
          {s === d.signals[0] && (
            <p className="ah-intent">
              {d.related_note_at
                ? t(
                    "这一步之前有相关笔记（" +
                      asDate(d.related_note_at) +
                      "），可核对原计划。笔记不会发给模型。",
                    "A related earlier note (" +
                      asDate(d.related_note_at) +
                      ") can help check your plan. Its text stays local.",
                  )
                : t(
                    "这一步之前没有找到相关笔记。模型对你为什么这样做的解释只能是假设。",
                    "No related prior note was found. Any explanation of your intent remains a hypothesis.",
                  )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
