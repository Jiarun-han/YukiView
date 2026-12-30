import { displayCode } from "./language";
import { say as localize } from "./language";
import { say, changeLanguage } from "./language";
import yukiviewIcon from "./yukiview.svg";
import { useEffect, useState, type FormEvent } from "react";

import {
  ChartNoAxesCombined,
  FlaskConical,
  Sparkles,
  Bell,
  NotebookPen,
  LayoutDashboard,
  ArrowLeftRight,
  ShieldCheck,
  Wallet,
  Upload,
  ChevronDown,
  PanelLeft,
  PanelLeftClose,
  Moon,
  Sun,
  FileUp,
  Plus,
  Pencil,
  Archive,
  Layers3,
  ArrowUpRight,
  Check,
  Database,
  ChevronRight,
} from "lucide-react";
import {
  request,
  ROOT,
  base,
  navigate,
  route,
  useRead,
  useWrite,
  type Portfolio,
  type Schema,
} from "./api";
import { ErrorNote, Panel, Pending, Empty } from "./ui";
import { WorkspaceSearch } from "./WorkspaceSearch";
import { Overview, History } from "./portfolio";
import { Imports, Quality } from "./operations";
import "@fontsource-variable/inter/index.css";
import "./styles.css";
import { Opportunities, Notebook, Assistant } from "./review";
import { TraceDance } from "./TraceDance";
import { Coach } from "./Coach";
import { Pipeline } from "./Pipeline";
import { BrainCircuit } from "lucide-react";
import { Performance } from "./Performance";
const tabs = [
  ["overview", localize("总览", "Overview"), LayoutDashboard],
  ["performance", localize("收益表现", "Performance"), ChartNoAxesCombined],
  ["history", localize("成交记录", "Trade history"), ArrowLeftRight],
  ["coach", localize("交易教练", "Trading coach"), BrainCircuit],
  ["review", localize("AI 复盘", "AI review"), Sparkles],
  ["opportunities", localize("待办与提醒", "Opportunities"), Bell],
  ["theses", localize("投资笔记", "Investment notes"), NotebookPen],
  ["evaluations", "TraceDance", FlaskConical],
  ["imports", localize("导入记录", "Imports"), FileUp],
  ["quality", localize("数据核对", "Data quality"), ShieldCheck],
  ["pipeline", localize("数据管道", "Data pipeline"), Database],
] as const;

function Manage({
  portfolios,
  reload,
}: {
  portfolios: Portfolio[];
  reload: () => void;
}) {
  const [edit, setEdit] = useState<Portfolio | null | "create">(null);
  const [archive, setArchive] = useState<Portfolio | null>(null);
  const { send, error, busy } = useWrite();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    if (edit === "create")
      send<Portfolio>(ROOT, values, (x) => {
        reload();
        navigate(route(x.id));
      });
    else if (edit)
      send(
        base(edit.id),
        { name: values.name, version: edit.version },
        () => {
          setEdit(null);
          reload();
        },
        "PATCH",
      );
  };
  return (
    <>
      <div className="heading">
        <div>
          <h1>{localize("组合管理", "Portfolios")}</h1>
          <p>
            {localize(
              "实盘与模拟盘分账管理。",
              "Keep live and paper ledgers separate.",
            )}
          </p>
        </div>
        <button className="primary" onClick={() => setEdit("create")}>
          <Plus />
          {localize("新建组合", "New portfolio")}
        </button>
      </div>
      {!portfolios.length && (
        <section className="welcome">
          <div className="welcome-copy">
            <small>
              <ShieldCheck /> {localize("本机工作台", "LOCAL WORKSPACE")}
            </small>
            <h2>
              {localize("从你的第一笔交易开始", "Start with your own trades.")}
            </h2>
            <p>
              {localize(
                "从每日盈亏追溯到每笔订单，用自己的成交记录复盘。",
                "Trace daily P&L back to individual orders and review decisions with evidence from your own ledger.",
              )}
            </p>
            <button onClick={() => setEdit("create")}>
              <Plus /> {localize("创建首个组合", "Create your first portfolio")}
            </button>
          </div>
          <div className="welcome-list">
            <div>
              <Wallet />
              <div>
                <b>{localize("设置账户别名", "Choose an account alias")}</b>
                <p>
                  {localize(
                    "填写简短代号，选择模拟或实盘。",
                    "Use a short code and choose paper or live.",
                  )}
                </p>
              </div>
            </div>
            <div>
              <FileUp />
              <div>
                <b>{localize("导入券商报表", "Import your statement")}</b>
                <p>
                  {localize(
                    "确认前先核对重复或未通过的记录。",
                    "Review any duplicate or rejected rows before confirming.",
                  )}
                </p>
              </div>
            </div>
            <div>
              <ChartNoAxesCombined />
              <div>
                <b>{localize("核对与复盘", "Reconcile and review")}</b>
                <p>
                  {localize(
                    "确认期初、期末仓位后建立报表。",
                    "Confirm the opening and closing positions, then build your report.",
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>
      )}
      {["live", "paper", "archived"].map((group) => {
        const items = portfolios.filter(
          (p) => (p.archived_at ? "archived" : p.mode) === group,
        );
        return (
          items.length > 0 && (
            <section className={"card list accounts " + group} key={group}>
              <h2>
                {group === "live"
                  ? localize("实盘组合", "Live portfolios")
                  : group === "paper"
                    ? localize("模拟组合", "Paper portfolios")
                    : localize("已归档", "Archived")}
              </h2>
              {items.map((p) => (
                <div key={p.id} className="row">
                  <Wallet />
                  <a className="grow" href={route(p.id)}>
                    <b>{p.name}</b>
                    <small>
                      {p.broker} · {p.ledger_label}
                    </small>
                  </a>
                  {!p.archived_at && (
                    <>
                      <button
                        aria-label={localize("重命名 ", "Rename ") + p.name}
                        onClick={() => setEdit(p)}
                      >
                        <Pencil />
                        {localize("重命名", "Rename")}
                      </button>
                      <button
                        aria-label={localize("归档 ", "Archive ") + p.name}
                        onClick={() => setArchive(p)}
                      >
                        <Archive />
                      </button>
                    </>
                  )}
                  <a
                    aria-label={localize("打开 ", "Open ") + p.name}
                    href={route(p.id)}
                  >
                    <ArrowUpRight />
                  </a>
                </div>
              ))}
            </section>
          )
        );
      })}
      {edit && (
        <Panel
          title={
            edit === "create"
              ? localize("新建组合", "New portfolio")
              : localize("重命名组合", "Rename portfolio")
          }
          close={() => setEdit(null)}
        >
          <form onSubmit={submit}>
            <label>
              {localize("名称", "Name")}
              <input
                name="name"
                required
                maxLength={80}
                defaultValue={edit === "create" ? "" : edit.name}
              />
            </label>
            {edit === "create" && (
              <>
                <label>
                  {localize("模式", "Mode")}
                  <select name="mode">
                    <option value="paper">{localize("模拟", "Paper")}</option>
                    <option value="live">{localize("实盘", "Live")}</option>
                  </select>
                </label>
                <label>
                  {localize("券商", "Broker")}
                  <input
                    required
                    name="broker"
                    placeholder={localize("券商别名", "Broker alias")}
                    maxLength={80}
                  />
                </label>
                <label>
                  {localize("账本代码", "Ledger code")}
                  <input
                    name="ledger_code"
                    required
                    pattern="[A-Za-z0-9._\-]{1,80}"
                    placeholder={localize("例如 P1", "Example: P1")}
                  />
                </label>
                <p>
                  {localize(
                    "使用与 CSV 中 ledger_id 一致的别名，不要使用账号。",
                    "Use an alias, never an account number. Match ledger_id in your CSV.",
                  )}
                </p>
              </>
            )}
            <ErrorNote error={error} />
            <button className="primary" disabled={busy}>
              {edit === "create"
                ? localize("创建组合", "Create portfolio")
                : localize("保存修改", "Save changes")}
            </button>
          </form>
        </Panel>
      )}
      {archive && (
        <Panel
          title={localize("归档组合", "Archive portfolio")}
          close={() => setArchive(null)}
        >
          <p>
            {localize("归档 ", "Archive ")}
            {archive.name}
            {localize(
              "？归档后保留历史记录，不能再导入和编辑。操作不可撤销。",
              "? Its history stays available. New imports and edits will stop. This action cannot be undone.",
            )}
          </p>
          <ErrorNote error={error} />
          <button
            disabled={busy}
            className="danger"
            onClick={() =>
              send(
                base(archive.id),
                { version: archive.version, archive: true },
                () => {
                  setArchive(null);
                  reload();
                },
                "PATCH",
              )
            }
          >
            {localize("确认归档", "Confirm archive")}
          </button>
        </Panel>
      )}
    </>
  );
}
function usePreference(key: string) {
  const [enabled, set] = useState(() => {
    try {
      return localStorage.getItem(key) === "on";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    set(!enabled);
    try {
      localStorage.setItem(key, enabled ? "off" : "on");
    } catch {
      // The control still works when storage is disabled.
    }
  };
  return [enabled, toggle] as const;
}

export function App() {
  const [dark, toggleTheme] = usePreference("yukiview.dark");
  const [compact, toggleNav] = usePreference("yukiview.compact");
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  const [hash, setHash] = useState(location.hash),
    [mobile, setMobile] = useState(false),
    [picker, setPicker] = useState(false),
    [rev, setRev] = useState(0);
  const [portfolios, setPortfolios] = useState<Portfolio[]>();
  const [err, setErr] = useState("");
  const refresh = () => setRev((v) => v + 1);
  useEffect(() => {
    const change = () => {
      setHash(location.hash);
      setMobile(false);
      setPicker(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicker(false);
        setMobile(false);
      }
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    const c = new AbortController();
    async function read() {
      const list: Portfolio[] = [];
      let more = "";
      do {
        const r = await request<Schema["Page_PortfolioOut_"]>(
          ROOT + "?limit=100&include_archived=true" + more,
          undefined,
          undefined,
          c.signal,
        );
        list.push(...r.data.items);
        more = r.data.next_cursor ? "&cursor=" + r.data.next_cursor : "";
      } while (more);
      if (!c.signal.aborted) {
        setPortfolios(list);
        setErr("");
      }
    }
    read().catch((e) => {
      if (!c.signal.aborted) setErr(e.message);
    });
    return () => c.abort();
  }, [rev]);
  const [path, search] = hash.split("?"),
    [, kind, id, page = "overview", detail] = path.split("/");
  const list = portfolios || [];
  const active = list.filter((x) => !x.archived_at);
  const p = list.find((x) => x.id === id);
  const manage = kind === "portfolios" || !kind;
  // The trade list and drill-down need only a page of orders or the selected one.
  const orderPage = page === "history" || page === "review" || page === "coach";
  const sum = useRead<Schema["Overview"]>(
    p && !orderPage ? base(p.id) + "/summary" : "",
    p?.id,
    rev,
  );
  useEffect(() => {
    if (!kind && portfolios) {
      const options = portfolios.filter((x) => !x.archived_at);
      const automatic = options.length === 1 ? options[0] : undefined;
      location.replace(automatic ? route(automatic.id) : "#/portfolios");
    }
  }, [kind, portfolios]);
  if (!portfolios || err)
    return (
      <Pending
        error={err}
        retry={() => {
          setErr("");
          refresh();
        }}
      />
    );
  const params = new URLSearchParams(search);
  if (detail) params.set("decision", detail);
  const props = p ? { p, params, refresh } : null;
  const name = tabs.find(([k]) => page === k)?.[1];
  const open = sum.data?.quality_counts.open || 0;
  const current = p || active[0];
  const readOnly = !!p?.archived_at;
  return (
    <div
      className={
        "shell " + (mobile ? "mobile" : "") + (compact ? " compact" : "")
      }
    >
      {mobile && <div className="shade" onClick={() => setMobile(false)} />}
      <aside>
        <a
          href={current ? route(current.id) : "#/portfolios"}
          className="logo"
          aria-label="YukiView"
        >
          <img className="brand-icon" src={yukiviewIcon} alt="" />
          <span>YukiView</span>
        </a>
        {current &&
          (
            [
              [localize("投资组合", "Portfolio"), tabs.slice(0, 3)],
              [localize("分析与复盘", "Intelligence"), tabs.slice(3, 8)],
              [localize("数据管理", "Data"), tabs.slice(8)],
            ] as const
          ).map(([group, entries]) => (
            <nav key={group} aria-label={group}>
              <div className="caption">{group}</div>
              {entries.map(([key, title, Icon]) => (
                <a
                  key={key}
                  aria-label={title}
                  title={compact ? title : undefined}
                  href={route(current.id, key)}
                  aria-current={!manage && key === page ? "page" : undefined}
                  className={!manage && key === page ? "active" : ""}
                >
                  <Icon />
                  <span>{title}</span>
                  {key === "quality" && open > 0 && (
                    <span className="count">{open}</span>
                  )}
                </a>
              ))}
            </nav>
          ))}
        <nav>
          <a
            href="#/portfolios"
            aria-label={localize("组合管理", "Portfolios")}
            title={compact ? localize("组合管理", "Portfolios") : undefined}
            className={manage ? "active" : ""}
          >
            <Layers3 />
            <span>{localize("组合管理", "Portfolios")}</span>
          </a>
        </nav>
        <div className="foot">
          <RuntimeStatus />
          <small>
            {localize("美元账本 · 美东时间", "USD ledger · New York time")}
          </small>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="icon fold"
            onClick={toggleNav}
            aria-expanded={!compact}
            aria-label={
              compact
                ? localize("展开侧栏", "Expand sidebar")
                : localize("收起侧栏", "Collapse sidebar")
            }
            title={
              compact
                ? localize("展开侧栏", "Expand sidebar")
                : localize("收起侧栏", "Collapse sidebar")
            }
          >
            {compact ? <PanelLeft /> : <PanelLeftClose />}
          </button>
          <button
            aria-expanded={mobile}
            aria-label={localize("切换导航", "Toggle navigation")}
            className="menu icon"
            onClick={() => setMobile(!mobile)}
          >
            <PanelLeft />
          </button>
          <div className="picker">
            <button
              aria-expanded={picker}
              className="select"
              onClick={() => setPicker(!picker)}
            >
              <span className="wallet">
                <Wallet />
              </span>
              <span className="account-name">
                {current?.name || localize("选择组合", "Choose portfolio")}
              </span>
              <ChevronDown />
            </button>
            {picker && (
              <>
                <div className="dismiss" onClick={() => setPicker(false)} />
                <div className="popup">
                  {active.map((item) => (
                    <a
                      key={item.id}
                      href={route(
                        item.id,
                        page === "overview" || manage ? "overview" : page,
                      )}
                      onClick={() => setPicker(false)}
                    >
                      <span>
                        {item.name}
                        <small>
                          {displayCode(item.mode)} · {item.ledger_label}
                        </small>
                      </span>
                      {p?.id === item.id && <Check />}
                    </a>
                  ))}
                  <a href="#/portfolios" onClick={() => setPicker(false)}>
                    {localize("管理组合", "Manage portfolios")}
                    <ChevronRight />
                  </a>
                </div>
              </>
            )}
          </div>
          {current && (
            <span className={"pill " + (readOnly ? "" : current.mode)}>
              {readOnly
                ? localize("已归档", "Archived")
                : displayCode(current.mode)}
            </span>
          )}
          <span className="grow" />
          {p && (
            <WorkspaceSearch
              key={p.id + (orderPage ? "/orders" : "")}
              id={p.id}
              positions={orderPage ? undefined : sum.data?.positions || []}
              tabs={tabs}
            />
          )}
          <button
            type="button"
            className="iv-language"
            aria-label={say("Switch to English", "切换到中文")}
            onClick={changeLanguage}
          >
            {say("EN", "中文")}
          </button>
          <button
            type="button"
            className="icon theme-switch"
            aria-label={
              dark
                ? localize("切换浅色外观", "Use light theme")
                : localize("切换深色外观", "Use dark theme")
            }
            title={
              dark
                ? localize("切换浅色外观", "Use light theme")
                : localize("切换深色外观", "Use dark theme")
            }
            onClick={toggleTheme}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          {p && !readOnly && page !== "imports" && (
            <a
              href={route(p.id, "imports")}
              aria-label={localize("导入交易", "Import trades")}
              className="primary"
            >
              <Upload />
              {localize("导入交易", "Import trades")}
            </a>
          )}
        </header>
        <article key={id || kind}>
          {manage ? (
            <Manage portfolios={list} reload={refresh} />
          ) : !props || !name || !p ? (
            <Empty>
              {localize("未找到。", "Not found.")}{" "}
              <a className="textlink" href="#/portfolios">
                {localize("返回组合管理", "Return to portfolios")}
              </a>
            </Empty>
          ) : (
            <div key={page} data-screen={page}>
              {page === "overview" &&
                (sum.data ? (
                  <Overview {...props} summary={sum.data} />
                ) : (
                  <Pending error={sum.error} retry={sum.retry} />
                ))}
              {page === "performance" && <Performance {...props} />}
              {page === "coach" && <Coach {...props} />}
              {page === "history" && <History {...props} />}
              {page === "review" && (
                <Assistant key={params.toString()} {...props} />
              )}
              {page === "evaluations" && <TraceDance {...props} />}
              {page === "opportunities" && <Opportunities {...props} />}
              {page === "theses" && <Notebook {...props} />}
              {page === "imports" && <Imports {...props} />}
              {page === "quality" && <Quality {...props} />}
              {page === "pipeline" && <Pipeline {...props} />}
            </div>
          )}
        </article>
      </main>
    </div>
  );
}

function RuntimeStatus() {
  const [mode, setMode] = useState<
    "local" | "active" | "offline" | "waiting" | "unknown"
  >("local");
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    async function check() {
      if (document.visibilityState === "visible") {
        controller = new AbortController();
        const timeout = setTimeout(() => controller?.abort(), 3000);
        try {
          const res = await fetch("/api/v1/runtime", {
            cache: "no-store",
            signal: controller.signal,
          });
          if (!res.ok) throw new Error();
          const state = await res.json();
          if (!disposed)
            setMode(
              state.redis === "ready"
                ? state.queue === "celery"
                  ? "active"
                  : "waiting"
                : state.redis === "offline"
                  ? "offline"
                  : "local",
            );
        } catch {
          if (!disposed) setMode("unknown");
        } finally {
          clearTimeout(timeout);
        }
      }
      if (!disposed) timer = setTimeout(check, 15000);
    }
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);
  const label = {
    active: localize("Redis 与 Celery 正常", "Redis and Celery online"),
    waiting: localize(
      "Redis 已连接，等待任务回执",
      "Redis online. Waiting for worker",
    ),
    offline: localize(
      "Redis 离线，使用本机数据库",
      "Redis offline. Using local storage",
    ),
    unknown: localize("暂时无法确认连接", "Connection unconfirmed"),
    local: localize("本机工作台", "Local workspace"),
  }[mode];
  return (
    <span title={label} data-runtime={mode}>
      <span
        className="dot"
        style={{
          background:
            mode === "offline" || mode === "unknown" || mode === "waiting"
              ? "#da9a45"
              : undefined,
        }}
      />
      {label}
    </span>
  );
}
