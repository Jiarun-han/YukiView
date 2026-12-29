import type { ReactNode } from "react";
import { ArrowUpRight, ChartNoAxesColumn } from "lucide-react";
import { route, type Schema } from "./api";
import { PriceDirection } from "./BehaviorPath";
import { names } from "./pathNames";
import { topics } from "./orderReview";
import { language, say as t } from "./language";
import "./profile9.css";

type Base = Schema["HabitProfile"];
type Trait = Schema["HabitTrend"];
type Topic = Trait["topic"];
type Hit = Schema["PathSummary"];

const pools: Record<Topic, string> = {
  lower: t("有加仓的轮次", "rounds with adds"),
  add: t("完整轮次", "closed rounds"),
  later_lower: t("有低价加仓的轮次", "rounds with lower adds"),
  repeat_lower: t("有低价加仓的轮次", "rounds with lower adds"),
  reopen: t("能核实上次退出的开仓", "entries with known exit history"),
  trim: t("完整轮次", "closed rounds"),
  overnight: t("完整轮次", "closed rounds"),
  quick: t("日内完成的轮次", "intraday rounds"),
};
function ratio(a: number, b: number) {
  return b ? ((100 * a) / b).toFixed(1) + "%" : "—";
}
function baseFor(x: Hit): Topic | null {
  if (x.action === "possible_split") return null;
  if (x.action === "add_lower") return "lower";
  if (x.action === "add_other") return "add";
  if (x.action === "reopen" || x.action === "entry") return "reopen";
  return "trim";
}

function TraitLine({ item: x }: { item: Trait }) {
  return (
    <div className="pf-row">
      <span>
        <b>{topics[x.topic][0]}</b>
        <small>{pools[x.topic]}</small>
      </span>
      <div>
        <i aria-hidden>
          <em style={{ width: ratio(x.count, x.eligible) }} />
        </i>
        <span>
          {x.count} / {x.eligible}
        </span>
      </div>
      <strong>{ratio(x.count, x.eligible)}</strong>
    </div>
  );
}

export function ProfileLens({
  profile,
  chosen,
  select,
  busy,
  examples,
}: {
  profile: Base;
  chosen?: Topic;
  select: (topic: Topic) => void;
  busy: boolean;
  examples?: ReactNode;
}) {
  const featured =
    profile.trends.find((x) => x.topic === chosen) ?? profile.trends[0];
  if (!featured || !profile.closed) return null;
  const x = featured;
  const grouped =
    x.grouped_count !== x.count || x.grouped_eligible !== x.eligible;
  return (
    <section className="pf card pf-account">
      <div className="pf-top">
        <span>
          <ChartNoAxesColumn size={17} />
          {t("个人交易画像", "Trading profile")}
        </span>
        <small>
          {t("本机统计 · 未调用模型", "Local statistics · No model call")}
        </small>
      </div>
      <div className="pf-grid">
        <div className="pf-focus" aria-live="polite">
          <h2>{topics[x.topic][0]}</h2>
          <p className="pf-observation">
            {!x.eligible ? (
              t("暂无符合条件的轮次。", "No eligible rounds yet.")
            ) : language === "zh" ? (
              <>
                在 {x.eligible} 个{pools[x.topic]}中，<b>{x.count} 轮</b>出现
                {topics[x.topic][0]}，其中 <b>{x.losses} 轮</b>整轮毛亏。
              </>
            ) : (
              <>
                Of {x.eligible} {pools[x.topic]}, <b>{x.count}</b> matched this
                pattern. <b>{x.losses}</b> of those ended in a gross loss.
              </>
            )}
          </p>
          {x.count > 0 && (
            <div className="pf-outcome-band">
              <div aria-hidden="true">
                <i style={{ width: ratio(x.losses, x.count) }} />
              </div>
              <div>
                <span>
                  {t("毛亏", "Gross loss")} <b>{x.losses}</b>
                </span>
                <span>
                  {t("持平或盈利", "Flat or profitable")}{" "}
                  <b>{x.count - x.losses}</b>
                </span>
              </div>
            </div>
          )}
          <small>
            {t(
              "整轮盈亏无法归因于单次操作。",
              "A round’s outcome cannot be attributed to one decision.",
            )}
          </small>
          {examples}
          <details className="profile-method">
            <summary>
              {t("样本范围与近期变化", "Coverage and recent shifts")}
            </summary>
            <p>
              {t(
                "涉及 " + x.stocks + " 只股票，同一轮可能出现多种行为。",
                "Across " +
                  x.stocks +
                  " stocks. One round can include multiple patterns.",
              )}
            </p>
            <p>
              {x.comparable
                ? t(
                    "最近 30 轮中，符合比较条件的 " +
                      x.recent_eligible +
                      " 轮里出现 " +
                      x.recent +
                      " 次（" +
                      ratio(x.recent, x.recent_eligible) +
                      "），此前为 " +
                      ratio(x.previous, x.previous_eligible) +
                      "。",
                    "In the last 30 rounds, " +
                      x.recent +
                      " of " +
                      x.recent_eligible +
                      " eligible rounds matched (" +
                      ratio(x.recent, x.recent_eligible) +
                      "), versus " +
                      ratio(x.previous, x.previous_eligible) +
                      " earlier.",
                  )
                : t(
                    "近期或更早的可比样本不足，暂不判断习惯是否改变。",
                    "Too little comparable history to assess a recent shift.",
                  )}
            </p>
            {grouped && (
              <p>
                {t(
                  "合并可能的拆单后为 ",
                  "Grouping potential split fills gives ",
                )}
                {x.grouped_count} / {x.grouped_eligible}
                {t("。", ".")}
              </p>
            )}
          </details>
        </div>
        <div
          className="pf-select"
          role="group"
          aria-label={t("选择交易习惯", "Select a trading habit")}
        >
          {profile.trends.map((z) => (
            <button
              type="button"
              key={z.topic}
              aria-pressed={z.topic === x.topic}
              disabled={busy}
              onClick={() => select(z.topic)}
            >
              <TraitLine item={z} />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function MatchDetails({ x }: { x: Hit }) {
  const alt = x.contrast;
  const skipped = alt ? x.situations - x.same - alt.other : 0;
  if (!x.same) return null;
  return (
    <div className="matched-choice">
      <b>
        {t("第 ", "Step ")}
        {x.step}
        {t(" 步", "")} · {names[x.action]}
      </b>
      {x.same > 0 && (
        <small>
          {t(
            "覆盖 " +
              x.stocks +
              " 只股票。整轮毛亏 " +
              x.losses +
              " / " +
              x.same +
              "。",
            "Across " +
              x.stocks +
              " stocks. Gross losses in " +
              x.losses +
              " / " +
              x.same +
              " rounds.",
          )}
        </small>
      )}
      {alt && x.same > 0 && x.action !== "possible_split" && (
        <small className="pf-peer">
          {alt.other
            ? t(
                "同情境其他选择，整轮毛亏 " +
                  alt.other_losses +
                  " / " +
                  alt.other +
                  "。",
                "Other choices in this context lost in " +
                  alt.other_losses +
                  " / " +
                  alt.other +
                  " rounds.",
              )
            : t(
                "缺少相同情境下的其他选择。",
                "No alternative choices in this context.",
              )}
          {skipped > 0 &&
            t(
              "剔除 " + skipped + " 轮疑似拆单。",
              " Excludes " + skipped + " possible splits.",
            )}
        </small>
      )}
    </div>
  );
}

function Match({ x }: { x: Hit }) {
  return (
    <div className="pf-match">
      {x.situations > 0 && (
        <span className="sample-track" aria-hidden="true">
          {x.same > 0 && <i style={{ width: ratio(x.same, x.situations) }} />}
        </span>
      )}
      <small>
        {t("第 ", "Step ")}
        {x.step}
        {t(" 步", "")} · {names[x.action]}
      </small>
      <div>
        <strong>{x.situations ? x.same + " / " + x.situations : "—"}</strong>
        <span>
          {x.situations
            ? t("相似情境中做了相同操作", "same choice in comparable rounds")
            : t("没有可比记录", "No comparable rounds")}
        </span>
      </div>
    </div>
  );
}

export function TradeLens({
  account,
  pid,
  more,
}: {
  account: Schema["AccountHabits"];
  pid: string;
  more: () => void;
}) {
  const x = account.path;
  const base = account.baseline;
  if (!x || !base) return null;
  const prev = x.prior;
  const joint = x.linked;
  const focus = prev?.repeat && prev.action !== "possible_split" ? prev : x;
  const trend = base.trends.find((z) => z.topic === baseFor(focus));
  const repeated = focus.repeat && focus.action !== "possible_split";
  const title =
    x.action === "possible_split"
      ? t("相邻成交可能属于同一笔计划", "Nearby fills may be one order")
      : prev && joint && joint.recurrent
        ? t("这组连续操作以前也出现过", "These actions have recurred together")
        : prev && repeated && focus === prev
          ? x.repeat
            ? t(
                "两步都出现过，未证实是连续习惯",
                "Both actions recur, but the sequence is unconfirmed",
              )
            : t(
                "加仓重复出现，卖出习惯还不能确定",
                "The earlier add recurs. The sale pattern is unclear.",
              )
          : repeated
            ? names[focus.action] + t("，以前也多次出现", " has recurred")
            : t("相似记录不足以认定为习惯", "Too little evidence for a habit");
  const alternatives = x.contrast;
  const tied =
    alternatives &&
    x.action !== "possible_split" &&
    x.same > 0 &&
    alternatives.other > 0 &&
    alternatives.other_losses * x.same === x.losses * alternatives.other;
  const sample =
    focus.measured > 0 && focus.action !== "possible_split" ? focus : null;
  return (
    <section
      className="pf pf-trade"
      aria-label={t("开仓前个人画像", "Pre-entry profile")}
    >
      <div className="pf-top">
        <span>
          <ChartNoAxesColumn size={16} />{" "}
          {t("个人习惯 · 本机核对", "Your habits · Local check")}
        </span>
        <small>
          {t("只用开仓前已结束的 ", "Only ")}
          {base.closed}
          {t(" 轮 · ", " rounds closed before entry · ")}
          {base.stocks}
          {t(" 只股票", " stocks")}
        </small>
      </div>
      <h2>{title}</h2>
      {trend && trend.eligible > 0 && (
        <p className="pf-baseline">
          {t(
            "开仓前的 " +
              trend.eligible +
              " 个" +
              pools[trend.topic] +
              "中，" +
              trend.count +
              " 轮有" +
              topics[trend.topic][0] +
              "（" +
              ratio(trend.count, trend.eligible) +
              "）。",
            "Before entry, " +
              topics[trend.topic][0].toLowerCase() +
              " occurred in " +
              trend.count +
              " / " +
              trend.eligible +
              " " +
              pools[trend.topic] +
              " (" +
              ratio(trend.count, trend.eligible) +
              ").",
          )}
        </p>
      )}
      <div className="pf-matches">
        {prev && <Match x={prev} />}
        <Match x={x} />
      </div>
      <div className="pf-outcome">
        <b>{t("能认定是重复犯错吗？", "Evidence of a repeated error? ")}</b>
        {tied
          ? t(
              "你在相似情境下做其他选择时，整轮亏损的比例也一样。单靠这些记录无法将亏损归因于这一步。",
              "The same fraction of rounds lost money with other choices in this context. These data cannot attribute losses to this step.",
            )
          : alternatives?.state === "higher"
            ? t(
                "同情境下，这样做的历史亏损比例更高。值得检查当时的风险上限，仍不能确认损失由这步造成。",
                "Losses occurred more frequently with this choice. Check the original risk limit. Causation is unproven.",
              )
            : alternatives?.state === "lower"
              ? t(
                  "在相似情境中选择其他做法时，整轮亏损更常见。没有证据说这一步反复带来更多亏损。",
                  "Losing rounds were more frequent with other choices here. This comparison does not implicate this step.",
                )
              : alternatives?.state === "limited"
                ? t(
                    "可比记录不足，无法认定你在重复犯错。",
                    "Too few similar examples on one or both sides to identify a repeated mistake.",
                  )
                : null}
        {alternatives?.state === "sensitive" &&
          t(
            "相邻买入可能是拆单，分组会影响判断。",
            " Nearby buys may be split orders, making the comparison sensitive to grouping.",
          )}{" "}
        {(!alternatives ||
          alternatives.state === "sensitive" ||
          x.action === "possible_split") &&
          !tied &&
          t(
            "成交只能确认操作，暂时无法判断它是否造成损失。",
            "The fills confirm the choice. Its effect on losses remains unclear.",
          )}
      </div>
      <details className="pf-evidence">
        <summary>{t("对照条件与反例", "Comparisons and exceptions")}</summary>
        {prev && <MatchDetails x={prev} />}
        <MatchDetails x={x} />
        {joint && (
          <p>
            <b>
              {t(
                "这两个动作是否经常连在一起？",
                "Do the two actions recur together? ",
              )}
            </b>
            {joint.eligible
              ? t(
                  "按相同的加仓和卖出情境筛选，" +
                    joint.eligible +
                    " 轮中有 " +
                    joint.count +
                    " 轮也这样卖出，其中 " +
                    joint.losses +
                    " 轮最终毛亏。",
                  "Given the same add and sale conditions, " +
                    joint.count +
                    " of " +
                    joint.eligible +
                    " rounds matched the sale, with " +
                    joint.losses +
                    " ending in a gross loss.",
                )
              : t(
                  "没有找到同时满足两步条件的历史轮次，不能把各自出现的次数算作连续行为。",
                  "No earlier round matches both contexts. Separate counts cannot establish a recurring sequence.",
                )}
          </p>
        )}
        <PriceDirection x={x} />
        <p>
          {" "}
          {sample
            ? t(
                "第 " +
                  sample.step +
                  " 步的相似操作中，随后没有再买的 " +
                  sample.measured +
                  " 轮里，卖出均价高于该笔成交价 " +
                  sample.above +
                  " 轮、低于 " +
                  sample.below +
                  " 轮" +
                  (sample.measured - sample.above - sample.below
                    ? "，其余持平"
                    : "") +
                  "。",
                "After similar step " +
                  sample.step +
                  " actions with no further buys, the average sale price finished higher in " +
                  sample.above +
                  " and lower in " +
                  sample.below +
                  " of " +
                  sample.measured +
                  " rounds.",
              )
            : x.action === "exit"
              ? t(
                  "清仓后没有继续持有的成交结果。无法凭整轮盈亏判断卖早了。",
                  "No holding outcome is observed after an exit. Whole-round P&L cannot establish an early sale.",
                )
              : t(
                  "成交能核实操作，缺少独立证据判断它是否反复造成损失。",
                  "Fills establish the action. Its effect on losses is not established.",
                )}
        </p>
      </details>
      <div className="pf-links">
        <button className="textlink" onClick={more}>
          {t("查看匹配依据与反例", "Inspect matches and exceptions")} ↓
        </button>
        <a href={route(pid, "coach" + (trend ? "?topic=" + trend.topic : ""))}>
          {t("全账户画像", "Full profile")} <ArrowUpRight size={14} />
        </a>
      </div>
    </section>
  );
}
