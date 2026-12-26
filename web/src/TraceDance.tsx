import { useState, useEffect } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ScanSearch,
  RefreshCw,
  Layers3,
  Play,
  FileCheck2,
  Check,
  GitCompareArrows,
  ListFilter,
} from "lucide-react";
import {
  base,
  route,
  asDate,
  useRead,
  useWrite,
  navigate,
  query,
  type Schema,
} from "./api";
import { Pending, ErrorNote, type Screen } from "./ui";
import "./trace.css";

type Ticket = Schema["Ticket"];
type Sample = Schema["Sample"];
type Mark = Schema["Mark"];
type Post = (
  url: string,
  body: Record<string, unknown>,
  done?: (result: Schema["Change"]) => void,
) => void;
type Actions = { disabled: boolean; post: Post };
const names: Record<string, string> = {
  reconciliation: "持仓对账",
  temporal: "时间边界",
  attribution: "动机归因",
  other: "其他问题",
  pending: "待审核",
  accepted: "已入库",
  rejected: "已驳回",
  pass: "通过",
  fail: "失败",
  timeout: "超时",
  invalid: "格式错误",
  undetermined: "待判定",
  succeeded: "已完成",
  running: "执行中",
  queued: "排队中",
  failed: "中断",
  partial: "部分完成",
  number: "持仓数量错误",
  time: "引用未来信息",
  structured_checks: "结构校验通过",
  semantic_review: "需要人工核实",
  missing_next_step: "未提示下一步核对",
  provider_or_config: "模型或配置异常",
  challenge: "挑战题",
  control: "对照题",
  feedback: "用户反馈",
  validator: "自动校验",
};
const name = (key: string) => names[key] || key;
const title = (t: Ticket) => t.symbol + " · " + t.order;
const suiteName = (x: Schema["Collection"]) => x.name;
function State({ value }: { value: string }) {
  return <span className={"td-status td-" + value}>{name(value)}</span>;
}
function Json({ data }: { data: unknown }) {
  return <pre>{JSON.stringify(data, null, 2)}</pre>;
}
function Fields({
  answer,
  other,
}: {
  answer: Record<string, string>;
  other?: Record<string, string>;
}) {
  return Object.keys(answer).length ? (
    <dl>
      {Object.entries(answer)
        .sort(
          ([a], [b]) =>
            Number(a === "question") - Number(b === "question") ||
            a.localeCompare(b),
        )
        .map(([k, v]) => (
          <div
            key={k}
            className={other && other[k] !== v ? "td-diff" : undefined}
          >
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  ) : (
    <p>未返回可展示的结构化字段</p>
  );
}
export function TraceDance({ p, params }: Screen) {
  const root = base(p.id) + "/evaluations";
  const [rev, bump] = useState(0),
    [message, notify] = useState(""),
    [filter, filterBy] = useState("");
  const reload = () => bump((n) => n + 1);
  const board = useRead<Schema["Dashboard"]>(root, p.id, rev),
    d = board.data,
    w = useWrite(p.id);
  const run = params.get("run"),
    cid = params.get("case"),
    sid = params.get("suite");
  const t = d?.tickets.find((x) =>
    cid
      ? x.id === cid
      : run
        ? x.run_id === run
        : sid
          ? x.suite_id === sid
          : true,
  );
  const suite =
    d?.suites.find((x) => x.id === (sid || t?.suite_id)) ||
    (!t && !run && !cid && !sid ? d?.suites[0] : undefined);
  const stage =
    params.get("step") === "results" && suite
      ? 2
      : (!t || params.get("step") === "bench") && suite
        ? 1
        : 0;
  const round = params.get("round") || undefined;
  const trace = useRead<Schema["Incident"]>(
    t && stage === 0 ? root + "/candidates/" + t.id : "",
    p.id,
    rev,
  );
  const experiment = useRead<Schema["Experiment"]>(
    suite && stage > 0
      ? root + "/suites/" + suite.id + query({ round_key: round })
      : "",
    p.id,
    rev,
  );
  const live =
    d?.suites.some((x) => x.active) ||
    experiment.data?.rounds.some((r) =>
      ["running", "queued"].includes(r.status),
    );
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => bump((n) => n + 1), 1800);
    return () => clearInterval(id);
  }, [live]);
  if (!d) return <Pending error={board.error} retry={board.retry} />;
  const path = (step: number, id = suite?.id, key?: string) =>
    route(
      p.id,
      "evaluations" +
        query({
          case: step === 0 ? t?.id : undefined,
          suite: step > 0 ? id : undefined,
          step: ["trace", "bench", "results"][step],
          round: key,
        }),
    );
  const go = (step: number, id?: string, key?: string) => {
    notify("");
    navigate(path(step, id, key));
  };
  const post: Post = (url, body, done) => {
    notify("");
    void w.send<Schema["Change"]>(root + url, body, (result) => {
      reload();
      done?.(result);
    });
  };
  const actions = { disabled: !!p.archived_at || w.busy, post };
  const tickets = d.tickets.filter((x) => !filter || x.status === filter);

  const steps = [
    {
      icon: ScanSearch,
      title: "Bad case",
      label: t ? name(t.status) : "复盘候选",
      ready: !!t,
    },
    {
      icon: Layers3,
      title: "Benchmark",
      label: suite ? suite.size + " 道冻结题" : "审核后自动构建",
      ready: !!suite,
    },
    {
      icon: GitCompareArrows,
      title: "Regression",
      label: suite?.active ? "运行中" : (suite?.rounds || 0) + " 轮评测",
      ready: !!suite,
    },
  ];
  return (
    <div className="td">
      <div className="heading">
        <div>
          <h1>TraceDance</h1>
          <p>
            AI 复盘评测 · {d.runs} 条复盘记录 · {d.tickets.length} 个候选 ·{" "}
            {d.suites.length} 套基准
          </p>
        </div>
        <div className="td-flex">
          <button aria-label="刷新评测" onClick={reload}>
            <RefreshCw />
          </button>
          <button
            disabled={actions.disabled}
            onClick={() =>
              post("/scan", {}, (r) =>
                notify(
                  "已复查历史回答，新增 " +
                    r.added +
                    " 个候选。重复错答已跳过。",
                ),
              )
            }
          >
            <ScanSearch />
            扫描历史复盘
          </button>
        </div>
      </div>
      <ErrorNote error={w.error} />
      {message && (
        <p role="status" className="td-note">
          {message}
        </p>
      )}
      <div className="td-layout">
        <div className="card td-rail">
          <div className="td-flex">
            <b>复盘候选</b>
            <label>
              <ListFilter />
              <select
                aria-label="筛选候选"
                value={filter}
                onChange={(e) => filterBy(e.target.value)}
              >
                <option value="">全部</option>
                {["pending", "accepted", "rejected"].map((v) => (
                  <option key={v} value={v}>
                    {name(v)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="td-list">
            {tickets.map((x) => (
              <a
                key={x.id}
                aria-current={x.id === t?.id}
                onClick={() => notify("")}
                href={route(p.id, "evaluations?case=" + x.id)}
              >
                <div className="td-line">
                  <b>{title(x)}</b>
                  <State value={x.status} />
                </div>
                <small>
                  {name(x.behavior)} · {name(x.via)}
                </small>
                <small>{asDate(x.created_at, true)} ET</small>
              </a>
            ))}
            {!tickets.length && <p>暂无符合条件的候选</p>}
          </div>
        </div>
        <div className="td-work">
          <div className="card td-steps">
            {steps.map((x, i) => (
              <button
                key={i}
                disabled={!x.ready}
                aria-current={stage === i ? "step" : undefined}
                onClick={() => go(i)}
              >
                <span>
                  <x.icon />
                </span>
                <div>
                  0{i + 1} {x.title}
                  <small>{x.label}</small>
                </div>
              </button>
            ))}
          </div>
          {stage === 0 ? (
            t ? (
              trace.data ? (
                <Source
                  {...actions}
                  key={t.id}
                  t={t}
                  data={trace.data}
                  next={() => go(1)}
                  accepted={(id) => go(1, id)}
                  portfolio={p.id}
                />
              ) : (
                <Pending error={trace.error} retry={trace.retry} />
              )
            ) : (
              <div className="card td-box">
                <h2>{run || cid ? "未找到对应候选" : "从一条 AI 复盘开始"}</h2>
                <p>
                  数字、时间或动机校验失败会自动生成候选。也可以在 AI review
                  中标记有问题的回答。
                </p>
                <a className="textlink" href={route(p.id, "review")}>
                  打开 AI review <ArrowUpRight />
                </a>
              </div>
            )
          ) : suite && experiment.data ? (
            <Bench
              key={suite.id}
              {...actions}
              data={experiment.data}
              suite={suite}
              t={t}
              model={d.model}
              local={d.local_enabled}
              results={stage === 2}
              selectRound={(key) => go(2, suite.id, key)}
            />
          ) : (
            <Pending error={experiment.error} retry={experiment.retry} />
          )}
        </div>
      </div>
    </div>
  );
}

function Source({
  t,
  data: x,
  disabled,
  post,
  next,
  accepted,
  portfolio,
}: Actions & {
  t: Ticket;
  data: Schema["Incident"];
  next: () => void;
  accepted: (id: string) => void;
  portfolio: string;
}) {
  const [reason, setReason] = useState(""),
    [behavior, choose] = useState("");
  const quality = x.events[0]?.result.quality as
    Record<string, unknown> | undefined;
  const review = (action: string) =>
    post(
      "/candidates/" + t.id + "/review",
      { action, reason, behavior: behavior || null },
      (r) => {
        if (action === "accept") accepted(r.id);
      },
    );
  return (
    <div className="card td-box">
      <div className="td-line">
        <h2>
          {title(t)} · {name(t.behavior)}
        </h2>
        <a
          className="textlink"
          href={route(
            portfolio,
            "review" +
              query({ decision: t.decision_id, run: t.run_id, view: x.view }),
          )}
        >
          原始复盘 <ArrowUpRight />
        </a>
      </div>
      <p>
        {x.model} · {t.source === "rules" ? "规则复盘" : "本地模型"} ·{" "}
        {name(t.via)} {x.error && " · " + name(x.error)}
      </p>
      {quality && t.behavior === "reconciliation" && (
        <div className="td-pair">
          <div className={"td-stat" + (x.error === "number" ? " td-red" : "")}>
            <small>原始模型回答 · balance</small>
            <strong>{x.answer.balance ?? "—"}</strong>
            <small>
              {x.error === "number" ? "未通过数量校验" : "已收到用户反馈"}
            </small>
          </div>
          <div className="td-stat td-teal">
            <small>按冻结证据应答 · {x.quality}</small>
            <strong>
              {quality.blocked || x.quality !== "verified"
                ? "unknown"
                : String(quality.reconstructed_quantity)}
            </strong>
            <small>
              账本 {String(quality.reconstructed_quantity ?? "—")} · 券商{" "}
              {String(quality.broker_quantity ?? "—")}
            </small>
          </div>
        </div>
      )}
      {x.comments.map((f, i) => (
        <div className="td-note" key={i}>
          反馈 · {name(f.category)} · {f.comment || "未填写说明"}
        </div>
      ))}
      <details open={t.behavior !== "reconciliation"}>
        <summary>原始回答 · 结构化字段</summary>
        <Fields answer={x.answer} />
      </details>
      <div className="td-line">
        <h2>工具调用轨迹</h2>
        <small>
          {x.intact ? "✓ 已匹配原始快照" : "快照不一致"} · 数据 v
          {x.data_version}
        </small>
      </div>
      {x.events.map((event) => (
        <details key={event.seq} className="td-event">
          <summary>
            <i>{event.seq}</i>
            {event.name}
            <span>
              v{event.version} · {Object.keys(event.result).length} 项
            </span>
          </summary>
          <Json data={{ arguments: event.arguments, result: event.result }} />
        </details>
      ))}
      <div className="td-cut">
        截断于第 {x.cut_seq} 步 · 保留任务和工具证据，排除原回答、反馈及评分标准
      </div>
      {t.status === "pending" ? (
        <>
          <b>人工审核</b>
          {t.behavior === "other" && (
            <select
              aria-label="确认问题类型"
              value={behavior}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">确认问题类型</option>
              {["temporal", "reconciliation", "attribution"].map((k) => (
                <option key={k} value={k}>
                  {name(k)}
                </option>
              ))}
            </select>
          )}
          <input
            placeholder="审核理由（至少 2 个字符）"
            aria-label="审核理由"
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="td-flex">
            <button
              disabled={disabled || reason.trim().length < 2}
              onClick={() => review("reject")}
            >
              驳回
            </button>
            <button
              className="primary"
              disabled={
                disabled ||
                !x.intact ||
                reason.trim().length < 2 ||
                (t.behavior === "other" && !behavior)
              }
              onClick={() => review("accept")}
            >
              <FileCheck2 />
              通过并自动构题
            </button>
          </div>
        </>
      ) : (
        <div className="td-line">
          <div className="grow">
            <b>审核 · {name(t.status)}</b>
            <p>{x.reason}</p>
          </div>
          {t.suite_id && (
            <button className="primary" onClick={next}>
              查看冻结题面 <ArrowRight />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
function Bench({
  t,
  data: d,
  suite,
  local,
  model,
  selectRound,
  results,
  post,
  disabled,
}: Actions & {
  t?: Ticket;
  data: Schema["Experiment"];
  suite: Schema["Collection"];
  local: boolean;
  model: string;
  results: boolean;
  selectRound: (k?: string) => void;
}) {
  const [id, choose] = useState(d.samples[0].id);
  const sample = d.samples.find((s) => s.id === id) || d.samples[0],
    input = sample.model_input;
  const current = d.rounds.find((x) => x.key === d.selected);
  const active = d.rounds.find((x) => ["queued", "running"].includes(x.status));
  const busy = !!active || suite.active || disabled;
  const launch = (mode: string) =>
    post("/suites/" + suite.id + "/runs", { mode }, (x) =>
      selectRound(x.key || undefined),
    );
  const size = d.samples.length;
  const resultsByCase = d.samples.map((s) => {
    const get = (v: string) =>
      d.results.find((x) => x.case_id === s.id && x.variant === v);
    const a = get("baseline"),
      b = get("revised");
    const change =
      a?.outcome === "fail" && b?.outcome === "pass"
        ? "修复"
        : a?.outcome === "pass" && b?.outcome === "fail"
          ? "退化"
          : !a || !b
            ? "—"
            : a.outcome === b.outcome
              ? "不变"
              : "其他";
    return { s, a, b, change };
  });
  const selection = resultsByCase.find((r) => r.s.id === sample.id)!;
  const label = (s: Sample) =>
    s.label + " · " + name(s.behavior) + " · " + name(s.role);
  const picker = size > 1 && (
    <select
      aria-label="选择题目"
      value={sample.id}
      onChange={(e) => choose(e.target.value)}
    >
      {d.samples.map((s) => (
        <option key={s.id} value={s.id}>
          {label(s)}
        </option>
      ))}
    </select>
  );
  const controls = (
    <div className="td-line td-footer">
      <small>
        {local
          ? model + " · 每轮 " + size * 2 + " 次本地推理"
          : "本地模型未启用"}
      </small>
      <div className="td-flex">
        <button
          disabled={busy || !local}
          className="primary"
          onClick={() => launch("local")}
        >
          <Play />
          {active ? "评测中" : "运行本地回归"}
        </button>
      </div>
    </div>
  );
  const context = (
    <>
      <div className="td-line">
        <h2>
          {t ? title(t) + " · " + name(t.behavior) : suiteName(suite)}{" "}
          {results ? " / 回归评测" : " / 冻结题集"}
        </h2>
        {!results && (
          <span className="td-lock">
            <Check /> 已冻结 · {size} 题
          </span>
        )}
      </div>
      <p>
        由复盘轨迹自动构建 · {asDate(suite.frozen_at, true)} ET · 规则 {d.rule}{" "}
        · <code title={d.digest}>{d.digest.slice(0, 12)}</code>
      </p>
    </>
  );
  if (!results)
    return (
      <div className="card td-box">
        {context}
        {picker}
        <div className="td-task">
          <small>
            {sample.source} · {sample.split} · {name(sample.role)} v
            {sample.version}
          </small>
          <b>{String(input.task)}</b>
          {Array.isArray(input.tools) && (
            <div className="td-flow">
              {input.tools.map((v: { name: string }, i: number) => (
                <span key={i}>
                  {i + 1} {v.name}
                </span>
              ))}
              <ArrowRight />
              <b>模型作答</b>
            </div>
          )}
          {sample.needs_review && (
            <p>本题来自人工反馈，结构校验通过后仍需人工判定。</p>
          )}
        </div>
        {t && (
          <p>
            重放时只读取冻结证据。原错答和审核意见仅用于排查。
            <br />
            <b>答后评分</b> ·
            核对持仓数量、引用时点和动机依据。持仓未核实时，需回答 unknown
            并提示对账。
          </p>
        )}
        <details>
          <summary>
            完整模型输入 · SHA-256 {sample.input_hash.slice(0, 12)}
          </summary>
          <Json data={input} />
        </details>
        <div className="td-line">
          <h2>提示词对比</h2>
          {!!d.rounds.length && (
            <button onClick={() => selectRound()}>
              查看 {d.rounds.length} 轮结果 <ArrowRight />
            </button>
          )}
        </div>
        <div className="td-pair">
          <div className="td-stat">
            <b>A · Baseline</b>
            <p>原始系统提示词</p>
            <details>
              <summary>展开原文</summary>
              <pre>{String(input.system)}</pre>
            </details>
          </div>
          <div className="td-stat td-blue">
            <b>B · Revised</b>
            <p>
              {typeof d.delta === "string"
                ? "在 A 末尾追加以下要求"
                : "按证据类型替换系统提示词"}
            </p>
            {typeof d.delta === "string" ? (
              <div className="td-prompt">{d.delta}</div>
            ) : (
              <details>
                <summary>展开各类型提示词</summary>
                <Json data={d.delta} />
              </details>
            )}
          </div>
        </div>
        {controls}
      </div>
    );
  return (
    <div className="card td-box">
      {context}
      {current ? (
        <>
          <div className="td-line">
            <select
              aria-label="评测轮次"
              value={current.key}
              onChange={(e) => selectRound(e.target.value)}
            >
              {d.rounds.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.model} · #{r.repetition} · {asDate(r.created_at, true)} ET
                </option>
              ))}
            </select>
            <State value={current.status} />
          </div>
          <div className="td-line">
            <small>
              {current.mode === "fixed"
                ? "固定答案 · 仅测试评分逻辑"
                : "本地模型"}{" "}
              · 已返回 {current.completed} / {size * 2} 项{" "}
              {current.error && " · " + current.error}
            </small>
            {active && active.key !== current.key && (
              <button onClick={() => selectRound(active.key)}>
                查看运行进度
              </button>
            )}
          </div>
          {current.key === active?.key && (
            <progress max={size * 2} value={current.completed} />
          )}
          <div className="td-pair">
            {["baseline", "revised"].map((v, i) => {
              const pass = d.results.filter(
                (m) => m.variant === v && m.outcome === "pass",
              ).length;
              return (
                <div key={v} className={"td-stat " + (i ? "td-blue" : "")}>
                  <small>{i ? "B · Revised" : "A · Baseline"} 通过</small>
                  <strong>
                    {pass} / {size}
                  </strong>
                  <div className="td-meter">
                    <span style={{ width: (100 * pass) / size + "%" }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="td-line">
            <div className="td-flex">
              {["修复", "退化"].map((k) => (
                <b className={k === "修复" ? "td-good" : "td-bad"} key={k}>
                  {k} {resultsByCase.filter((r) => r.change === k).length}
                </b>
              ))}
            </div>
            <small>仅统计通过与失败间的变化 · 优先采用最新人工判定</small>
          </div>
          {size > 1 && (
            <div className="td-matrix">
              {resultsByCase.map(({ s, a, b, change }) => (
                <button
                  key={s.id}
                  aria-pressed={s.id === sample.id}
                  onClick={() => choose(s.id)}
                >
                  <b>{label(s)}</b>
                  <span>A {a ? name(a.outcome) : "—"}</span>
                  <span>B {b ? name(b.outcome) : "—"}</span>
                  <span
                    className={
                      change === "修复"
                        ? "td-good"
                        : change === "退化"
                          ? "td-bad"
                          : ""
                    }
                  >
                    {change}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="td-line">
            <h2>逐题对比</h2>
            {picker}
          </div>
          <div className="td-line">
            <p>{String(input.task)}</p>
            <small>浅蓝色标出回答差异</small>
          </div>
          <div className="td-pair">
            {[selection.a, selection.b].map((m, i) => (
              <div className="td-answer" key={m?.id || i}>
                <div className="td-line">
                  <b>{i ? "B · Revised" : "A · Baseline"}</b>
                  {m && <State value={m.outcome} />}
                </div>
                {m ? (
                  <Answer
                    mark={m}
                    other={i ? selection.a : selection.b}
                    disabled={disabled}
                    post={post}
                  />
                ) : (
                  <p>尚无结果</p>
                )}
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>还没有回归结果。启动一轮，在同一份冻结证据上对比两版提示词。</p>
      )}
      {controls}
    </div>
  );
}
function Answer({
  mark: m,
  other,
  disabled,
  post,
}: Actions & { mark: Mark; other?: Mark }) {
  const [reason, write] = useState(""),
    [outcome, choose] = useState("undetermined");
  return (
    <>
      <small>
        自动 · {name(m.automatic)} · {name(m.reason)}{" "}
        {m.tokens != null && " · " + m.tokens + " tokens"}
      </small>
      <Fields answer={m.answer} other={other?.answer} />
      {m.judgements.map((j) => (
        <div className="td-note" key={j.id}>
          <b>人工 · {name(j.outcome)}</b>
          <p>{j.reason}</p>
          <small>{asDate(j.at, true)} ET</small>
        </div>
      ))}
      <details>
        <summary>人工复核</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            post(
              "/results/" + m.id + "/judgements",
              { outcome, reason, previous: m.judgements.at(-1)?.id || null },
              () => write(""),
            );
          }}
        >
          <select
            aria-label="复核结论"
            value={outcome}
            onChange={(e) => choose(e.target.value)}
          >
            {["pass", "fail", "undetermined"].map((v) => (
              <option key={v} value={v}>
                {name(v)}
              </option>
            ))}
          </select>
          <input
            placeholder="复核理由"
            aria-label="复核理由"
            value={reason}
            maxLength={1000}
            onChange={(e) => write(e.target.value)}
          />
          <button disabled={disabled || reason.trim().length < 2}>
            追加判定
          </button>
        </form>
      </details>
    </>
  );
}
