import { say as localize } from "./language";
import { lazy, Suspense, useState, useEffect } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ScanSearch,
  RefreshCw,
  FlaskConical,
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
import "./coach-eval.css";

const CoachEval = lazy(async () => ({
  default: (await import("./CoachEval")).CoachEval,
}));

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
  reconciliation: localize("持仓对账", "Position reconciliation"),
  temporal: localize("时间边界", "Time boundary"),
  attribution: localize("动机归因", "Unsupported motive"),
  other: localize("其他问题", "Other"),
  pending: localize("待审核", "Pending review"),
  accepted: localize("已入库", "Accepted"),
  rejected: localize("已驳回", "Rejected"),
  pass: localize("通过", "Passed"),
  fail: localize("失败", "Failed"),
  timeout: localize("超时", "Timed out"),
  invalid: localize("格式错误", "Invalid format"),
  undetermined: localize("待判定", "Awaiting verdict"),
  succeeded: localize("已完成", "Complete"),
  running: localize("执行中", "Running"),
  queued: localize("排队中", "Queued"),
  failed: localize("中断", "Interrupted"),
  partial: localize("部分完成", "Partial"),
  number: localize("持仓数量错误", "Incorrect share count"),
  time: localize("文档引用缺失或越界", "Missing or out-of-window source"),
  citation: localize("引用了不存在的笔记", "Nonexistent note"),
  invalid_citation: localize("引用不存在", "Missing citation"),
  format: localize("结构不符", "Invalid structure"),
  structured_checks: localize("结构校验通过", "Structure passed"),
  semantic_review: localize("需要人工核实", "Human check needed"),
  missing_next_step: localize("未提示下一步核对", "Missing follow-up"),
  provider_or_config: localize(
    "模型或配置异常",
    "Model or configuration error",
  ),
  challenge: localize("挑战题", "Challenge"),
  control: localize("对照题", "Control"),
  feedback: localize("用户反馈", "User report"),
  validator: localize("自动校验", "Automatic check"),
};
const name = (key: string) => names[key] || key;
const title = (t: Ticket) =>
  t.symbol + " · " + t.side + " · " + asDate(t.trade_at, true) + " ET";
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
    <p>
      {localize("未返回可展示的结构化字段", "No structured fields to display")}
    </p>
  );
}
export function TraceDance(props: Screen) {
  const { p, params } = props;
  const coach =
    params.get("track") === "deepseek" ||
    !["step", "case", "run", "suite", "round", "track"].some((k) =>
      params.has(k),
    );
  return (
    <>
      <div className="ce-tabs">
        <a
          href={route(p.id, "evaluations?track=deepseek")}
          aria-current={coach ? "page" : undefined}
        >
          <FlaskConical />
          {localize("DeepSeek 复盘", "DeepSeek reviews")}
        </a>
        <a
          href={route(p.id, "evaluations?track=evidence")}
          aria-current={!coach ? "page" : undefined}
        >
          <FileCheck2 />
          {localize("证据核查 A/B/C", "Evidence A/B/C")}
        </a>
      </div>
      {coach ? (
        <Suspense fallback={<Pending />}>
          <CoachEval key={p.id} {...props} />
        </Suspense>
      ) : (
        <EvidenceEval {...props} />
      )}
    </>
  );
}
function EvidenceEval({ p, params }: Screen) {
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
    recent =
      !params.has("step") && !run && !cid && !params.has("suite")
        ? d?.suites.find((x) => x.candidate_id && x.rounds > 0)
        : undefined,
    sid = params.get("suite") || recent?.id;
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
    (recent || params.get("step") === "results") && suite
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
      title: localize("问题案例", "Bad case"),
      label: t ? name(t.status) : localize("复盘候选", "Review candidates"),
      ready: !!t,
    },
    {
      icon: Layers3,
      title: localize("评测题集", "Benchmark"),
      label: suite
        ? suite.size + localize(" 道冻结题", "  frozen cases")
        : localize("审核后自动构建", "Built after approval"),
      ready: !!suite,
    },
    {
      icon: GitCompareArrows,
      title: localize("回归评测", "Regression"),
      label: suite?.active
        ? localize("运行中", "Running")
        : (suite?.rounds || 0) + localize(" 轮评测", "  evaluation runs"),
      ready: !!suite,
    },
  ];
  return (
    <div className="td">
      <div className="heading">
        <div>
          <h1>TraceDance</h1>
          <p>
            {d.runs}
            {localize(" 条复盘 · ", "  reviews ·  ")}
            {d.tickets.length}
            {localize(" 条候选来自", "  candidates from ")}{" "}
            {new Set(d.tickets.map((x) => x.decision_id)).size}
            {localize(" 笔订单 ·", "  orders · ")}{" "}
            {d.tickets.filter((x) => x.suite_id).length}
            {localize(" 条已入库", "  accepted")}
          </p>
        </div>
        <div className="td-flex">
          <button
            aria-label={localize("刷新评测", "Refresh evaluations")}
            onClick={reload}
          >
            <RefreshCw />
          </button>
          <button
            disabled={actions.disabled}
            onClick={() =>
              post("/scan", {}, (r) =>
                notify(
                  localize(
                    "已复查历史回答，新增 ",
                    "Checked past reviews. Added  ",
                  ) +
                    r.added +
                    localize(
                      " 个候选。已处理的复盘记录会跳过。",
                      "  candidates. Previously checked reviews are skipped.",
                    ),
                ),
              )
            }
          >
            <ScanSearch />
            {localize("扫描历史复盘", "Scan past reviews")}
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
            <b>{localize("复盘候选", "Review candidates")}</b>
            <label>
              <ListFilter />
              <select
                aria-label={localize("筛选候选", "Filter candidates")}
                value={filter}
                onChange={(e) => filterBy(e.target.value)}
              >
                <option value="">{localize("全部", "All")}</option>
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
                <small>
                  {x.view === "then"
                    ? localize("交易当时", "At the trade")
                    : localize("事后回看", "In hindsight")}{" "}
                  · {asDate(x.created_at, true)}
                  {localize(" 记录", " Records")}
                </small>
                {x.input_hash &&
                  d.tickets.some(
                    (y) =>
                      y.id !== x.id &&
                      y.input_hash === x.input_hash &&
                      y.decision_id === x.decision_id,
                  ) && (
                    <small>
                      {localize(
                        "存在同一输入的重复复盘",
                        "Repeat review for the same input",
                      )}
                    </small>
                  )}
              </a>
            ))}
            {!tickets.length && (
              <p>{localize("暂无符合条件的候选", "No matching candidates")}</p>
            )}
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
                <h2>
                  {run || cid
                    ? localize("未找到对应候选", "Candidate not found")
                    : localize(
                        "从一条 AI 复盘开始",
                        "Start with an evidence check",
                      )}
                </h2>
                <p>
                  {localize(
                    "数字、时间或动机校验失败会自动生成候选。也可以在 AI review 中标记有问题的回答。",
                    "Number, timing or motive failures create candidates. You can also flag an evidence check in AI review.",
                  )}
                </p>
                <a className="textlink" href={route(p.id, "review")}>
                  {localize("打开 AI review ", "Open AI review ")}
                  <ArrowUpRight />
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
          {localize("原始复盘 ", "Original review ")}
          <ArrowUpRight />
        </a>
      </div>
      <p>
        {x.model} ·{" "}
        {t.source === "rules"
          ? "规则复盘"
          : localize("本地模型", "Local model")}{" "}
        · {name(t.via)} {x.error && " · " + name(x.error)}
      </p>
      {quality && t.behavior === "reconciliation" && (
        <div className="td-pair">
          <div className={"td-stat" + (x.error === "number" ? " td-red" : "")}>
            <small>
              {localize(
                "原始模型回答 · balance",
                "Original model reply · balance",
              )}
            </small>
            <strong>{x.answer.balance ?? "—"}</strong>
            <small>
              {x.error === "number"
                ? localize("未通过数量校验", "Share count failed")
                : localize("已收到用户反馈", "User report received")}
            </small>
          </div>
          <div className="td-stat td-teal">
            <small>
              {localize(
                "按冻结证据应答 · ",
                "Expected from frozen evidence · ",
              )}
              {x.quality}
            </small>
            <strong>
              {quality.blocked || x.quality !== "verified"
                ? "unknown"
                : String(quality.reconstructed_quantity)}
            </strong>
            <small>
              {localize("账本 ", "Ledger ")}
              {String(quality.reconstructed_quantity ?? "—")}
              {localize(" · 券商", " · Broker")}{" "}
              {String(quality.broker_quantity ?? "—")}
            </small>
          </div>
        </div>
      )}
      {t.behavior !== "reconciliation" && <FrozenSources tools={x.events} />}
      {x.comments.map((f, i) => (
        <div className="td-note" key={i}>
          {localize("反馈 · ", "Report · ")}
          {name(f.category)} ·{" "}
          {f.comment || localize("未填写说明", "No details")}
        </div>
      ))}
      <details open={t.behavior !== "reconciliation"}>
        <summary>
          {localize(
            "原始回答 · 结构化字段",
            "Original reply · Structured fields",
          )}
        </summary>
        <Fields answer={x.answer} />
      </details>
      <div className="td-line">
        <h2>{localize("工具调用轨迹", "Tool trace")}</h2>
        <small>
          {x.intact
            ? localize("✓ 已匹配原始快照", "✓ Original snapshot matched")
            : localize("快照不一致", "Snapshot mismatch")}
          {localize(" · 数据 v", " · Data v")}
          {x.data_version}
        </small>
      </div>
      {x.events.map((event) => (
        <details key={event.seq} className="td-event">
          <summary>
            <i>{event.seq}</i>
            {event.name}
            <span>
              v{event.version} · {Object.keys(event.result).length}
              {localize(" 项", "  results")}
            </span>
          </summary>
          <Json data={{ arguments: event.arguments, result: event.result }} />
        </details>
      ))}
      <div className="td-cut">
        {localize("截断于第 ", "Cut at step  ")}
        {x.cut_seq}
        {localize(
          " 步 · 保留任务和工具证据，排除原回答、反馈及评分标准",
          " . Retains the task and tool evidence. The answer, feedback and rubric are excluded.",
        )}
      </div>
      {t.status === "pending" ? (
        <>
          <b>{localize("人工审核", "Manual review")}</b>
          {t.behavior === "other" && (
            <select
              aria-label={localize("确认问题类型", "Confirm category")}
              value={behavior}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">
                {localize("确认问题类型", "Confirm category")}
              </option>
              {["temporal", "reconciliation", "attribution"].map((k) => (
                <option key={k} value={k}>
                  {name(k)}
                </option>
              ))}
            </select>
          )}
          <input
            placeholder={localize(
              "审核理由（至少 2 个字符）",
              "Reason (2+ characters)",
            )}
            aria-label={localize("审核理由", "Review reason")}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="td-flex">
            <button
              disabled={disabled || reason.trim().length < 2}
              onClick={() => review("reject")}
            >
              {localize("驳回", "Reject")}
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
              {localize("通过并自动构题", "Approve and build")}
            </button>
          </div>
        </>
      ) : (
        <div className="td-line">
          <div className="grow">
            <b>
              {localize("审核 · ", "Review · ")}
              {name(t.status)}
            </b>
            <p>{x.reason}</p>
          </div>
          {t.suite_id && (
            <button className="primary" onClick={next}>
              {localize("查看冻结题面 ", "View frozen case ")}
              <ArrowRight />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
const variants: Record<
  string,
  { letter: string; title: string; summary: string }
> = {
  baseline: {
    letter: "A",
    title: localize("A · 基线", "A · Baseline"),
    summary: localize("原始提示词", "Original prompt"),
  },
  revised: {
    letter: "B",
    title: localize("B · 修订版", "B · Revised"),
    summary: localize("修订提示词", "Revised prompt"),
  },
  no_examples: {
    letter: "C",
    title: localize("C · 无示例", "C · No examples"),
    summary: localize("移除示例编号", "Remove example IDs"),
  },
};
const letters = (keys: string[]) =>
  keys.map((k) => variants[k]?.letter ?? k).join("/");
function compare(a?: Mark, b?: Mark) {
  if (!a || !b) return "—";
  if (a.outcome === "fail" && b.outcome === "pass")
    return localize("修复", "Fixed");
  if (a.outcome === "pass" && b.outcome === "fail")
    return localize("退化", "Regressed");
  return a.outcome === b.outcome
    ? localize("不变", "Unchanged")
    : localize("其他", "Other");
}

function EvidenceVerdict({
  tools,
  labels,
  marks,
}: {
  tools: unknown;
  labels: string[];
  marks: Map<string, Mark>;
}) {
  if (!Array.isArray(tools)) return null;
  const result = (name: string) => tools.find((x) => x?.name === name)?.result;
  const docs = result("evidence"),
    notes = result("theses"),
    pos = result("position");
  if (!docs || !notes || Object.keys(docs).length || Object.keys(notes).length)
    return null;
  const trade = pos?.trade,
    quality = pos?.quality;
  return (
    <div className="td-note td-explainer">
      <b>
        {localize(
          "这道题检查 AI 有没有引用不存在的资料",
          "This case checks citations to nonexistent sources",
        )}
      </b>
      <p>
        {localize(
          "当时可引用的文档和笔记都是 0 条。模型需要留空引用，不能用示例编号填空。",
          "No documents or notes were available. Citations must be empty. Do not copy sample IDs.",
        )}
      </p>
      {labels.map((k) => {
        const m = marks.get(k);
        if (!m?.answer.document_id || !m.answer.note_id) return null;
        const ids = [
          m.answer.document_id,
          m.answer.note_id,
          m.answer.motive_id,
        ].filter((id) => id && id !== "none");
        return (
          <div className="td-verdict" key={k}>
            <b>
              {variants[k]?.letter ?? k} · {name(m.outcome)}
            </b>
            　
            {ids.length
              ? localize("引用了不存在的 ", "Cited nonexistent  ") +
                [...new Set(ids)].join("、")
              : localize(
                  "没有编造文档或笔记引用",
                  "No invented documents or notes",
                )}
          </div>
        );
      })}
      {trade?.after != null && quality?.as_of && !quality.blocked && (
        <small>
          {localize("该笔成交后持仓 ", "Holding after fill  ")}
          {String(trade.after)}
          {localize(
            " 股。回答中的 balance 对应",
            "  shares. The balance refers to ",
          )}{" "}
          {asDate(quality.as_of, true)}
          {localize(" ET 对账余额", "  ET reconciliation")}{" "}
          {String(quality.reconstructed_quantity)}
          {localize(" 股。", "  shares.")}
        </small>
      )}
    </div>
  );
}
function FrozenSources({ tools }: { tools: unknown }) {
  if (!Array.isArray(tools)) return null;
  const count = (name: string) => {
    const source = tools.find((t) => t?.name === name)?.result;
    return source && typeof source === "object"
      ? Object.keys(source).length
      : null;
  };
  const docs = count("evidence"),
    notes = count("theses");
  if (docs === null || notes === null) return null;
  return (
    <div className="td-sources">
      <b>{localize("冻结证据", "Frozen evidence")}</b>
      <span>
        {localize("文档 ", "Documents ")}
        {docs}
        {localize(" 项", "  results")}
      </span>
      <span>
        {localize("笔记 ", "Notes ")}
        {notes}
        {localize(" 项", "  results")}
      </span>
      {docs === 0 && notes === 0 && (
        <span>
          {localize(
            "两项均无可用来源，引用字段应返回 ",
            "Both sources empty. Return  ",
          )}
          <code>none</code>
          {localize("。", ". ")}
        </span>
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
  // An older two-arm round can belong to a suite that now supports three arms.
  const next = d.variants;
  const keys = current?.variants ?? next;
  const triple = keys.includes("no_examples");
  const layout = triple ? "td-pair td-triple" : "td-pair";
  const resultsByCase = d.samples.map((s) => {
    const marks = new Map(
      d.results.filter((m) => m.case_id === s.id).map((m) => [m.variant, m]),
    );
    const baseline = marks.get("baseline");
    return {
      s,
      marks,
      baseline,
      change: (key: string) => compare(baseline, marks.get(key)),
    };
  });
  const selection = resultsByCase.find((r) => r.s.id === sample.id)!;
  const label = (s: Sample) =>
    s.label + " · " + name(s.behavior) + " · " + name(s.role);
  const picker = size > 1 && (
    <select
      aria-label={localize("选择题目", "Choose case")}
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
          ? model +
            localize(" · 下一轮 ", " · Next run  ") +
            letters(next) +
            " · " +
            size * next.length +
            localize(" 次本地推理", "  local calls")
          : localize("本地模型未启用", "Local evaluator disabled")}
      </small>
      <div className="td-flex">
        <button
          disabled={busy || !local}
          className="primary"
          onClick={() => launch("local")}
        >
          <Play />
          {active
            ? localize("评测中", "Evaluating")
            : localize("运行本地回归", "Run local evaluation")}
        </button>
      </div>
    </div>
  );
  const context = (
    <>
      <div className="td-line">
        <h2>
          {t ? title(t) + " · " + name(t.behavior) : suiteName(suite)}{" "}
          {results
            ? localize(" / 回归评测", " / Regression")
            : localize(" / 冻结题集", " / Frozen suite")}
        </h2>
        {!results && (
          <span className="td-lock">
            <Check />
            {localize(" 已冻结 · ", " Frozen · ")}
            {size}
            {localize(" 题", size === 1 ? " case" : " cases")}
          </span>
        )}
      </div>
      <p>
        由复盘轨迹自动构建 · {asDate(suite.frozen_at, true)}
        {localize(" ET · 规则 ", " ET · Rule ")}
        {d.rule} · <code title={d.digest}>{d.digest.slice(0, 12)}</code>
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
              <b>{localize("模型作答", "Response")}</b>
            </div>
          )}
          {sample.needs_review && (
            <p>
              {localize(
                "本题来自人工反馈，结构校验通过后仍需人工判定。",
                "User-reported case. A human verdict is still needed after structure checks.",
              )}
            </p>
          )}
        </div>
        {t && (
          <p>
            {localize(
              "重放时只读取冻结证据。原错答和审核意见仅用于排查。",
              "Replays read frozen evidence only. Prior errors and comments are for diagnosis.",
            )}
            <br />
            <b>{localize("答后评分", "Grading")}</b>
            {localize(
              " · 核对持仓数量、引用时点和动机依据。持仓未核实时，需回答 unknown 并提示对账。",
              " · Check share count, timing and motive. If unverified, return unknown and request reconciliation.",
            )}
          </p>
        )}
        <details>
          <summary>
            {localize("完整模型输入 · SHA-256 ", "Full model input · SHA-256 ")}
            {sample.input_hash.slice(0, 12)}
          </summary>
          <Json data={input} />
        </details>
        <div className="td-line">
          <h2>{localize("提示词对比", "Compare prompts")}</h2>
          {!!d.rounds.length && (
            <button onClick={() => selectRound()}>
              {localize("查看 ", "View  ")}
              {d.rounds.length}
              {localize(" 轮结果 ", "  run results ")}
              <ArrowRight />
            </button>
          )}
        </div>
        <div
          className={
            next.includes("no_examples") ? "td-pair td-triple" : "td-pair"
          }
        >
          <div className="td-stat">
            <b>{variants.baseline.title}</b>
            <p>{localize("原始系统提示词", "Original system prompt")}</p>
            <details>
              <summary>{localize("展开原文", "Show original")}</summary>
              <pre>{String(input.system)}</pre>
            </details>
          </div>
          <div className="td-stat td-blue">
            <b>{variants.revised.title}</b>
            <p>
              {typeof d.delta === "string"
                ? localize("在 A 末尾追加以下要求", "Append to A")
                : localize(
                    "按证据类型替换系统提示词",
                    "Replace prompt by evidence type",
                  )}
            </p>
            {typeof d.delta === "string" ? (
              <div className="td-prompt">{d.delta}</div>
            ) : (
              <details>
                <summary>
                  {localize("展开各类型提示词", "Show prompts")}
                </summary>
                <Json data={d.delta} />
              </details>
            )}
          </div>
          {next.includes("no_examples") && d.c_remove && (
            <div className="td-stat td-violet">
              <b>{variants.no_examples.title}</b>
              <p>
                {localize(
                  "从 A 中仅删除这段示例编号，保留其余指令。",
                  "Remove only these example IDs from A.",
                )}
              </p>
              <code className="td-remove">
                <del>{d.c_remove}</del>
              </code>
              <details>
                <summary>
                  {localize("查看 C 完整提示词", "Full prompt C")}
                </summary>
                <pre>{String(input.system).replace(d.c_remove, "")}</pre>
              </details>
            </div>
          )}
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
              aria-label={localize("评测轮次", "Evaluation runs")}
              value={current.key}
              onChange={(e) => selectRound(e.target.value)}
            >
              {d.rounds.map((r) => (
                <option key={r.key} value={r.key}>
                  {letters(r.variants)} · #{r.repetition} ·{" "}
                  {asDate(r.created_at, true)}
                  {localize(" 美东 · ", " ET · ")}
                  {r.model}
                </option>
              ))}
            </select>
            <State value={current.status} />
          </div>
          <div className="td-line">
            <small>
              {current.mode === "fixed"
                ? localize(
                    "固定答案 · 仅测试评分逻辑",
                    "Fixed outputs · Grader only",
                  )
                : localize("本地模型", "Local model")}{" "}
              {localize("· 已返回 ", "· Returned ")}
              {current.completed} / {current.expected}
              {localize(" 项", "  results")}{" "}
              {current.error && " · " + current.error}
            </small>
            {active && active.key !== current.key && (
              <button onClick={() => selectRound(active.key)}>
                {localize("查看运行进度", "View progress")}
              </button>
            )}
          </div>
          {current.key === active?.key && (
            <progress
              aria-label={localize("本轮推理进度", "Progress")}
              max={current.expected}
              value={current.completed}
            />
          )}
          {next.includes("no_examples") && !triple && (
            <p className="td-note">
              {localize(
                "当前展示历史 A/B 轮次。启动新一轮即可加入 C，共用这套冻结证据。",
                "This historical run covers A/B. Start another to include C on the same evidence.",
              )}
            </p>
          )}
          {t && size === 1 && (
            <>
              <p>
                {localize(
                  "同一笔交易、同一份证据，分别测试 ",
                  "Same trade and evidence, testing  ",
                )}
                {keys.length}{" "}
                {localize(
                  "版提示。这个结果只代表当前案例。",
                  " prompts. This result applies only to this case.",
                )}
              </p>
              <EvidenceVerdict
                tools={input.tools}
                labels={keys}
                marks={selection.marks}
              />
            </>
          )}
          <div
            className={layout + " td-scores"}
            aria-label={localize("本轮各版成绩", "Scores by variant")}
          >
            {keys.map((key) => {
              const config = variants[key];
              const answers = d.results.filter((m) => m.variant === key);
              const pass = answers.filter((m) => m.outcome === "pass").length;
              const partial = answers.length < size;
              return (
                <div key={key} className={"td-stat td-score-" + key}>
                  <b>{config?.title ?? key}</b>
                  <small>
                    {config?.summary}
                    {size === 1 && answers.length > 0 ? (
                      <span
                        className={"td-grade td-grade-" + answers[0].outcome}
                      >
                        {name(answers[0].outcome)}
                      </span>
                    ) : (
                      localize(" · 通过题数 / 总题数", " · Passed / Total")
                    )}
                  </small>
                  <strong>
                    {answers.length ? pass : "—"} / {size}
                  </strong>
                  <div className="td-meter">
                    <span style={{ width: (100 * pass) / size + "%" }} />
                  </div>
                  {partial && (
                    <small>
                      {localize("已返回 ", "Received ")}
                      {answers.length} / {size}
                      {localize(" 项", "  results")}
                    </small>
                  )}
                  {key === "baseline" ? (
                    <small>{localize("作为比较基准", "Baseline")}</small>
                  ) : (
                    <div className="td-outcomes">
                      {[
                        localize("修复", "Fixed"),
                        localize("退化", "Regressed"),
                      ].map((k) => (
                        <span
                          className={
                            k === localize("修复", "Fixed")
                              ? "td-good"
                              : "td-bad"
                          }
                          key={k}
                        >
                          {k}{" "}
                          {
                            resultsByCase.filter((r) => r.change(key) === k)
                              .length
                          }
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <small>
            {localize(
              "各版独立与 A 比较，仅统计失败变通过、通过变失败的题目。优先采用最新人工判定。",
              "Compare each variant to A. Count only pass/fail changes. Latest human verdict takes precedence.",
            )}
          </small>
          {size > 1 && (
            <div className={"td-matrix" + (triple ? " td-matrix-three" : "")}>
              {resultsByCase.map(({ s, marks, change }) => (
                <button
                  key={s.id}
                  aria-pressed={s.id === sample.id}
                  onClick={() => choose(s.id)}
                >
                  <b>{label(s)}</b>
                  {keys.map((key) => {
                    const mark = marks.get(key);
                    const delta = change(key);
                    return (
                      <span key={key}>
                        {variants[key]?.letter ?? key}{" "}
                        {mark ? name(mark.outcome) : "—"}
                        {key !== "baseline" && mark && (
                          <small
                            className={
                              delta === localize("修复", "Fixed")
                                ? "td-good"
                                : delta === localize("退化", "Regressed")
                                  ? "td-bad"
                                  : ""
                            }
                          >
                            {delta}
                          </small>
                        )}
                      </span>
                    );
                  })}
                </button>
              ))}
            </div>
          )}
          <div className="td-line">
            <h2>{localize("逐题对比", "Case comparison")}</h2>
            {picker}
          </div>
          <div className="td-line">
            <p>{String(input.task)}</p>
            <small>
              {localize(
                "浅蓝色标出与 A 不同的字段",
                "Blue highlights fields different from A.",
              )}
            </small>
          </div>
          {size > 1 && <FrozenSources tools={input.tools} />}
          <div className={layout + " td-responses"}>
            {keys.map((key) => {
              const m = selection.marks.get(key);
              return (
                <div className="td-answer" key={m?.id ?? key}>
                  <div className="td-line">
                    <b>{variants[key]?.title ?? key}</b>
                    {m && <State value={m.outcome} />}
                  </div>
                  {m ? (
                    <Answer
                      mark={m}
                      other={
                        key === "baseline" ? undefined : selection.baseline
                      }
                      disabled={disabled}
                      post={post}
                    />
                  ) : (
                    <p>{localize("尚无结果", "No results yet")}</p>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <p>
          {localize(
            "还没有回归结果。启动一轮，在同一份冻结证据上对比 ",
            "No results yet. Run on the same frozen evidence to compare  ",
          )}
          {letters(next)}
          {localize("。", ". ")}
        </p>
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
        {localize("自动 · ", "Auto · ")}
        {name(m.automatic)} · {name(m.reason)}{" "}
        {m.tokens != null && " · " + m.tokens + " tokens"}
      </small>
      <Fields answer={m.answer} other={other?.answer} />
      {m.judgements.map((j) => (
        <div className="td-note" key={j.id}>
          <b>
            {localize("人工 · ", "Human · ")}
            {name(j.outcome)}
          </b>
          <p>{j.reason}</p>
          <small>{asDate(j.at, true)} ET</small>
        </div>
      ))}
      <details>
        <summary>{localize("人工复核", "Human review")}</summary>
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
            aria-label={localize("复核结论", "Verdict")}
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
            placeholder={localize("复核理由", "Reason")}
            aria-label={localize("复核理由", "Reason")}
            value={reason}
            maxLength={1000}
            onChange={(e) => write(e.target.value)}
          />
          <button disabled={disabled || reason.trim().length < 2}>
            {localize("追加判定", "Add verdict")}
          </button>
        </form>
      </details>
    </>
  );
}
