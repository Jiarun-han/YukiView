import { GroupCheck } from "./DecisionPath";
import { useRef, useState } from "react";
import { ArrowUpRight, Sparkles, ChevronRight } from "lucide-react";
import {
  request,
  type Schema,
  type Portfolio,
  base,
  useRead,
  useWrite,
  asDate,
  route,
  query,
} from "./api";
import { Pending, ErrorNote, type Screen } from "./ui";
import { language, say as t } from "./language";
import { topics, pct } from "./orderReview";
import "./focus.css";
import { ProfileLens } from "./ProfileLens";

type Data = Schema["CoachView"];
type Topic = Schema["Comparison"]["topic"];
type Sample = Schema["Group"];

export function RecentCoach({ p, params }: Screen) {
  const day = params.get("day") || "";
  const q = useRead<Data>(
    base(p.id) +
      "/coach/focus" +
      query({ day, topic: params.get("topic") || "" }),
    p.id,
    p.data_version,
    true,
  );
  if (!q.data) return <Pending error={q.error} retry={q.retry} />;
  return (
    <Focus
      key={[
        p.id,
        p.data_version,
        q.data.signature,
        day,
        q.data.report?.attempt,
      ].join("/")}
      p={p}
      data={q.data}
      day={day}
      initial={
        q.data.groups.find((g) => g.topic === params.get("topic"))?.topic
      }
      setup={params.get("setup") === "deepseek"}
      onReady={q.retry}
    />
  );
}

function GroupBar({
  label,
  g,
  max,
}: {
  label: string;
  g: Sample;
  max: number;
}) {
  const value = g.typical_pct ?? 0;
  const width = (Math.abs(value) * 50) / max;
  return (
    <div className="cf-group">
      <div>
        <b>{label}</b>
        <span>
          {g.count} {t("轮", "rounds")} · {g.losses} {t("亏", "losses")}
          {g.symbols
            ? " · " +
              g.symbols +
              t(" 只股票", g.symbols === 1 ? " stock" : " stocks")
            : ""}
        </span>
      </div>
      <div className="cf-axis" aria-hidden="true">
        <i
          style={{
            width: width + "%",
            left: (value < 0 ? 50 - width : 50) + "%",
            background: value < 0 ? "var(--red)" : "var(--green)",
          }}
        />
      </div>
      <strong className={value < 0 ? "red" : value > 0 ? "green" : ""}>
        {pct(g.typical_pct)}
      </strong>
    </div>
  );
}

function Focus({
  data: d,
  p,
  day,
  initial,
  setup,
  onReady,
}: {
  data: Data;
  p: Portfolio;
  day: string;
  initial?: Topic;
  setup: boolean;
  onReady: () => void;
}) {
  const chosen = d.topic ?? initial;
  const [answer, setAnswer] = useState(d.report);
  const [confirm, ask] = useState(false);
  const w = useWrite(p.id);
  const [settings, showSettings] = useState(setup);
  const secret = useRef<HTMLInputElement>(null);
  const [configured, setConfigured] = useState(d.configured);

  const [saving, savingKey] = useState(false);
  const [keyError, setKeyError] = useState("");
  async function storeKey(clear = false) {
    const value = clear ? null : secret.current?.value.trim();
    if (saving || w.busy || (!clear && !value)) return;
    if (secret.current) secret.current.value = "";
    savingKey(true);
    setKeyError("");
    try {
      const response = await request<Schema["ProviderStatus"]>(
        base(p.id) + "/insights/session",
        p.id,
        { method: "POST", body: { key: value }, key: crypto.randomUUID() },
      );
      setConfigured(response.data.configured);
      showSettings(false);
      ask(false);
      onReady();
    } catch (error) {
      setKeyError((error as Error).message);
    } finally {
      savingKey(false);
    }
  }
  const freshTicket = () =>
    !d.dispatch?.expires_at || Date.parse(d.dispatch.expires_at) > Date.now();
  const report = answer?.report;
  const reading = report?.[language];
  const groups = d.groups.filter((g) => g.matches.count || g.topic === chosen);
  const active =
    groups.find((g) => g.topic === (chosen ?? report?.topic)) ?? groups[0];
  const kind = active?.topic;
  const matches = d.examples.filter((x) => x.tags.includes(kind));
  const otherSign = matches.find((x) => x.change * matches[0]?.change < 0);
  const examples = matches.length
    ? [matches[0], ...(otherSign ? [otherSign] : matches.slice(1, 2))]
    : [];
  function selectGroup(topic: Topic) {
    ask(false);
    if (w.busy || saving) return;
    location.hash = route(p.id, "coach" + query({ day, topic }));
  }
  const [name, reference] = kind ? topics[kind] : ["", ""];
  const max = active
    ? Math.max(
        0.001,
        Math.abs(active.matches.typical_pct ?? 0),
        Math.abs(active.others.typical_pct ?? 0),
      )
    : 1;
  const order = (id: string) =>
    route(
      p.id,
      "review" + query({ decision: id, from: "coach", day, topic: kind }),
    );
  const caseLinks = examples.length ? (
    <div className="cf-examples">
      <b>
        {t(
          "查看对应成交 · 整轮毛回报",
          "Review trades · Gross return per round",
        )}
      </b>
      {examples.map((x, i) => (
        <a
          key={x.decision}
          href={order(x.triggers?.[kind]?.decision ?? x.decision)}
        >
          <span>
            <b>{x.symbol}</b>
            <small>
              {i === 0
                ? t("最近", "Latest")
                : otherSign
                  ? t("相反结果", "Opposite outcome")
                  : t("上一次", "Previous")}{" "}
              · {asDate(x.triggers?.[kind]?.at ?? x.at)}
            </small>
          </span>
          <strong
            className={x.change < 0 ? "red" : x.change > 0 ? "green" : ""}
          >
            {pct(x.change)}
          </strong>
          <ArrowUpRight size={15} />
        </a>
      ))}
    </div>
  ) : (
    <small>
      {t("这项习惯暂无可定位的成交。", "No linked trades for this pattern.")}
    </small>
  );
  const days = day ? query({ day }) : "";
  const cutoffTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(d.through));
  const throughDay = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York",
  }).format(new Date(d.through));
  const rounds = d.closed_count ?? d.examples.length;
  return (
    <div className="cf">
      <div className="cf-toolbar">
        <div className="gc-day">
          <span>
            {day || asDate(throughDay)} {cutoffTime} ET
          </span>{" "}
          <span>
            {t("全账户", "All history")} {d.orders.toLocaleString("en-US")}{" "}
            {t("笔委托", d.orders === 1 ? "order" : "orders")} · {rounds}{" "}
            {t("轮完整交易", rounds === 1 ? "closed round" : "closed rounds")}
            {d.symbols
              ? " · " +
                d.symbols +
                t(" 只股票", d.symbols === 1 ? " stock" : " stocks")
              : ""}
          </span>
        </div>
        <div>
          <label className="cf-date">
            {t("截至", "Through")}
            <input
              lang={t("zh-CN", "en")}
              aria-label={t("复盘截止日", "Review through")}
              type="date"
              value={day || throughDay}
              onChange={(e) => {
                location.hash = route(
                  p.id,
                  "coach" + query({ day: e.target.value, topic: chosen || "" }),
                );
              }}
            />
          </label>
          {day && <a href={route(p.id, "coach")}>{t("回到最近", "Latest")}</a>}
          {chosen && (
            <a href={route(p.id, "coach" + query({ day }))}>
              {t("查看全部习惯", "All habits")}
            </a>
          )}
          {configured && !p.archived_at && (
            <button
              className="textlink"
              disabled={saving || w.busy}
              onClick={() => {
                ask(false);
                showSettings(!settings);
                setKeyError("");
              }}
            >
              {settings
                ? t("收起设置", "Hide settings")
                : t("管理密钥", "Manage key")}
            </button>
          )}
        </div>
      </div>
      {settings && !p.archived_at && (
        <form
          className="card cf-settings"
          onSubmit={(e) => {
            e.preventDefault();
            void storeKey();
          }}
        >
          <label>
            DeepSeek API key{" "}
            <input type="password" autoComplete="off" ref={secret} required />
          </label>
          <button disabled={saving || w.busy} className="primary">
            {t("保存凭据 · 不生成报告", "Save key without generating")}
          </button>
          <button type="button" onClick={() => showSettings(false)}>
            {t("取消", "Cancel")}
          </button>
          {configured && (
            <button
              type="button"
              disabled={saving || w.busy}
              onClick={() => void storeKey(true)}
            >
              {t("清除", "Forget")}
            </button>
          )}
          <ErrorNote error={keyError} />
        </form>
      )}
      {d.orders === 0 ? (
        <section className="card cf-empty">
          <h2>{t("还没有可复盘的交易", "No trading history yet")}</h2>
          <a href={route(p.id, day ? "coach" : "imports")}>
            {day
              ? t("查看最近交易", "Latest activity")
              : t("导入交易", "Import trades")}{" "}
            →
          </a>
        </section>
      ) : (
        <>
          {d.profile && (
            <ProfileLens
              profile={d.profile}
              examples={caseLinks}
              chosen={kind}
              select={selectGroup}
              busy={w.busy || saving}
            />
          )}
          <section className="card cf-report">
            <div className="cf-eyebrow">
              <Sparkles size={16} /> DeepSeek Flash ·{" "}
              {chosen
                ? topics[chosen][0]
                : t("全部可比习惯", "All comparable habits")}{" "}
              <span>
                {reading
                  ? t("已保存", "Saved")
                  : t("个人习惯分析", "Personal habit review")}
              </span>
            </div>
            {reading && report ? (
              <>
                <h2>{reading.decision}</h2>
                <p>{reading.evidence}</p>
                <div className="cf-note">
                  <b>{t("还要考虑", "Counterevidence")}</b>
                  <p>{reading.exception}</p>
                </div>
                <div className="cf-step">
                  <b>{t("下次下单前", "Before your next order")}</b>
                  <p>{reading.action}</p>
                </div>
                <button
                  className="textlink"
                  onClick={() => {
                    selectGroup(report.topic);
                    document
                      .querySelector(".cf-analysis")
                      ?.scrollIntoView({ block: "start" });
                  }}
                >
                  {t("看这组对照", "Show this comparison")} ·{" "}
                  {topics[report.topic][0]} <ChevronRight size={14} />
                </button>
              </>
            ) : (
              <div className="cf-intro">
                <div>
                  <h2>
                    {!d.eligible
                      ? t(
                          "还没有可比较的两组交易",
                          "More completed trades needed",
                        )
                      : answer?.issue
                        ? answer.issue === "uncertain"
                          ? t(
                              "上次请求中断，请先核对用量",
                              "Interrupted request · Check usage first",
                            )
                          : t(
                              "上次回答缺少可核实的对照或行动建议",
                              "Incomplete comparison or action",
                            )
                        : chosen
                          ? t(
                              "这项习惯影响了哪些决定？",
                              "Which decisions did this habit affect?",
                            )
                          : t(
                              "哪些习惯最值得调整？",
                              "Which habit deserves attention?",
                            )}
                  </h2>
                  <p>
                    {!d.eligible
                      ? t(
                          "只有同类和对照两组都有完整交易时，才可生成习惯分析。",
                          "AI analysis requires completed rounds on both sides of a comparison.",
                        )
                      : answer?.issue
                        ? t(
                            "暂不展示建议。上次请求可能已计费，不会自动重发。",
                            "No advice is shown. The previous request may have been billed. No automatic retry.",
                          )
                        : t(
                            "结合样本和对照，检查这种习惯如何影响你的交易决定。",
                            "Examine how the pattern relates to your choices across comparable trades.",
                          )}
                  </p>
                </div>
                {d.eligible &&
                  !p.archived_at &&
                  !confirm &&
                  !w.error &&
                  (!configured || !!d.dispatch?.confirmation_id) &&
                  !settings &&
                  (configured ? (
                    <button
                      disabled={w.busy}
                      className="primary"
                      onClick={() => (freshTicket() ? ask(true) : onReady())}
                    >
                      {w.busy
                        ? t("分析中…", "Analyzing…")
                        : t("生成习惯分析", "Analyze habits")}
                    </button>
                  ) : (
                    <button onClick={() => showSettings(true)}>
                      {t("设置密钥", "Set key")}
                    </button>
                  ))}
              </div>
            )}
            {confirm && (
              <div className="cf-step">
                <strong>
                  {chosen
                    ? topics[chosen][0]
                    : t("全部可比习惯", "All comparable habits")}{" "}
                  · {d.dispatch.version}
                </strong>
                <p>
                  {t("输入保守估算 ", "Conservative input estimate ")}
                  {d.dispatch.input_estimate} / {d.dispatch.input_limit} ·{" "}
                  {t("输出上限 ", "Max output ")}
                  {d.dispatch.output_limit} tokens
                </p>
                {answer?.issue && (
                  <p>
                    {t(
                      "前一次请求可能已计费。这次将单独计费。",
                      "The last call may have been billed. This is a separate paid request.",
                    )}
                  </p>
                )}
                <details>
                  <summary>
                    {t("核对本次完整请求", "Inspect this request")}
                  </summary>
                  <pre>
                    {d.dispatch.system_prompt}
                    {"\n"}
                    {d.preview_json}
                  </pre>
                </details>
                <p>
                  {t(
                    "只发送有对照的分组统计和样本数，不发个股、金额或成交记录。中英文一次生成，关闭思考模式。",
                    "Only grouped counts and relative outcomes are sent. Both languages in one call, thinking disabled.",
                  )}
                </p>
                <div className="cf-actions">
                  <button
                    disabled={w.busy}
                    className="primary"
                    onClick={() => {
                      ask(false);
                      if (!freshTicket()) {
                        onReady();
                        return;
                      }
                      void w.send<Schema["CoachAnswer"]>(
                        base(p.id) + "/coach/focus/analyze",
                        {
                          signature: d.signature,
                          consent: true,
                          ...(day ? { day } : {}),
                          ...(chosen ? { topic: chosen } : {}),
                          intent: answer ? "regenerate" : "generate",
                          confirmation_id: d.dispatch.confirmation_id,
                          ...(answer
                            ? { previous_attempt: answer.attempt }
                            : {}),
                        },
                        (r) => {
                          if (r.signature === d.signature) {
                            setAnswer(r);
                            if (r.issue) onReady();
                          }
                        },
                      );
                    }}
                  >
                    {answer?.issue
                      ? t(
                          "确认重新生成 · 另计一次",
                          "Confirm another paid request",
                        )
                      : t("确认生成 · 计费一次", "Confirm one paid call")}
                  </button>
                  <button onClick={() => ask(false)}>
                    {t("取消", "Cancel")}
                  </button>
                </div>
              </div>
            )}
            {d.dispatch?.status === "processing" && (
              <button className="textlink" onClick={onReady}>
                {t("处理中 · 免费查询状态", "In progress · Check status")}
              </button>
            )}
            {["over_budget", "estimate_unavailable"].includes(
              d.dispatch?.blocked ?? "",
            ) && (
              <p>
                {t(
                  "本次输入无法在预算内发送，请选定一个习惯。",
                  "Input cannot be bounded within budget. Choose a single habit.",
                )}
              </p>
            )}
            {!settings && <ErrorNote error={w.error} />}
            {w.error && (
              <button
                className="textlink"
                onClick={() => {
                  ask(false);
                  w.clearError();
                  onReady();
                }}
              >
                {t("重查保存状态 · 免费", "Check saved status · Free")}
              </button>
            )}
            {d.eligible && (
              <details>
                <summary>
                  {t("查看模型输入与用量", "Model input and usage")}
                </summary>
                {answer && (
                  <p>
                    {t("已请求次数", "Requests")} {answer.sequence ?? 1} ·{" "}
                    {answer.input_tokens ?? "—"} / {answer.output_tokens ?? "—"}{" "}
                    {t("输入 / 输出 tokens", "input / output tokens")}
                  </p>
                )}
                <pre>{d.preview_json}</pre>
              </details>
            )}
          </section>
          {active && (
            <section className="card cf-analysis">
              <div className="cf-title">
                <h2>{t("行为对照", "Behavior comparison")}</h2>
                <span>
                  {t(
                    "按完整交易的毛回报中位数比较",
                    "Median gross return per closed round",
                  )}
                </span>
              </div>
              <p>
                {t(
                  "以下对照截至所选日期。打开单笔时只看该轮开仓前已结束的交易。",
                  "These figures use the selected cutoff. Each order uses only rounds closed before its entry.",
                )}
              </p>
              {!d.profile && (
                <div className="cf-options">
                  {groups.map((g) => (
                    <button
                      key={g.topic}
                      disabled={w.busy || saving}
                      aria-pressed={chosen === g.topic}
                      onClick={() => selectGroup(g.topic)}
                    >
                      {topics[g.topic][0]}
                      <small>{g.matches.count}</small>
                    </button>
                  ))}
                </div>
              )}
              {kind === "repeat_lower" && d.sensitivity && (
                <GroupCheck data={d.sensitivity} />
              )}
              <div
                className={"cf-columns" + (d.profile ? " cf-compare-only" : "")}
              >
                <div>
                  <GroupBar label={name} g={active.matches} max={max} />
                  <GroupBar label={reference} g={active.others} max={max} />
                  <small>
                    {!active.others.count
                      ? t(
                          "暂无可用对照，不能比较优劣。",
                          "No comparable control group.",
                        )
                      : Math.min(active.matches.count, active.others.count) < 3
                        ? t(
                            "至少一组不足 3 轮，只描述现象。",
                            "At least one group has fewer than three rounds.",
                          )
                        : t(
                            "只说明相关性。不同习惯可以出现在同一轮中。",
                            "Groups can overlap. Association alone does not establish cause.",
                          )}
                  </small>
                </div>
                {!d.profile && caseLinks}
              </div>
              <details>
                <summary>
                  {t("范围与计算方式", "Scope and calculation")}
                </summary>
                <p>
                  {t(
                    "统计截止时点前全账户所有股票的委托，只比较从空仓到再次清仓的完整轮次。每轮在同一类中只计一次，类别之间可能重叠。每轮毛回报按成交价计算，等于卖出总额减买入总额，再除以买入总额。未计费用，不等于账户净收益。低价加仓与同一轮上次买价比较。",
                    "All account orders before the cutoff. Each completed flat-to-flat round counts once per behavior. Behaviors may overlap. Gross return equals proceeds less purchases, divided by purchases. Fees are excluded. Lower adds are measured against the previous buy in the same round.",
                  )}
                </p>
              </details>
            </section>
          )}
          <div className="cf-footer">
            {d.latest && (
              <a className="button" href={order(d.latest)}>
                {t("最近一笔", "Latest order")} · {d.symbol}{" "}
                <ArrowUpRight size={14} />
              </a>
            )}
            <a className="textlink" href={route(p.id, "review" + days)}>
              {t("打开复盘列表", "Browse trade reviews")} →
            </a>
          </div>
        </>
      )}
    </div>
  );
}
