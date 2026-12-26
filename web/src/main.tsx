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
  ["overview", "Overview", LayoutDashboard],
  ["performance", "Performance", ChartNoAxesCombined],
  ["history", "Trade history", ArrowLeftRight],
  ["coach", "Trading coach", BrainCircuit],
  ["review", "AI review", Sparkles],
  ["opportunities", "Opportunities", Bell],
  ["theses", "Investment notes", NotebookPen],
  ["evaluations", "TraceDance", FlaskConical],
  ["imports", "Imports", FileUp],
  ["quality", "Data quality", ShieldCheck],
  ["pipeline", "Data pipeline", Database],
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
          <h1>Portfolios</h1>
          <p>Keep live and paper ledgers separate.</p>
        </div>
        <button className="primary" onClick={() => setEdit("create")}>
          <Plus />
          New portfolio
        </button>
      </div>
      {!portfolios.length && (
        <section className="welcome">
          <div className="welcome-copy">
            <small>
              <ShieldCheck /> LOCAL WORKSPACE
            </small>
            <h2>Start with your own trades.</h2>
            <p>
              Trace daily P&amp;L back to individual orders and review decisions
              with evidence from your own ledger.
            </p>
            <button onClick={() => setEdit("create")}>
              <Plus /> Create your first portfolio
            </button>
          </div>
          <div className="welcome-list">
            <div>
              <Wallet />
              <div>
                <b>Choose an account alias</b>
                <p>Use a short code and choose paper or live.</p>
              </div>
            </div>
            <div>
              <FileUp />
              <div>
                <b>Import your statement</b>
                <p>Review any duplicate or rejected rows before confirming.</p>
              </div>
            </div>
            <div>
              <ChartNoAxesCombined />
              <div>
                <b>Reconcile and review</b>
                <p>
                  Confirm the opening and closing positions, then build your
                  report.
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
                  ? "Live portfolios"
                  : group === "paper"
                    ? "Paper portfolios"
                    : "Archived"}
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
                        aria-label={"Rename " + p.name}
                        onClick={() => setEdit(p)}
                      >
                        <Pencil />
                        Rename
                      </button>
                      <button
                        aria-label={"Archive " + p.name}
                        onClick={() => setArchive(p)}
                      >
                        <Archive />
                      </button>
                    </>
                  )}
                  <a aria-label={"Open " + p.name} href={route(p.id)}>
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
          title={edit === "create" ? "New portfolio" : "Rename portfolio"}
          close={() => setEdit(null)}
        >
          <form onSubmit={submit}>
            <label>
              Name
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
                  Mode
                  <select name="mode">
                    <option value="paper">Paper</option>
                    <option value="live">Live</option>
                  </select>
                </label>
                <label>
                  Broker
                  <input
                    required
                    name="broker"
                    placeholder="Broker alias"
                    maxLength={80}
                  />
                </label>
                <label>
                  Ledger code
                  <input
                    name="ledger_code"
                    required
                    pattern="[A-Za-z0-9._\-]{1,80}"
                    placeholder="Example: P1"
                  />
                </label>
                <p>
                  Use an alias, never an account number. Match ledger_id in your
                  CSV.
                </p>
              </>
            )}
            <ErrorNote error={error} />
            <button className="primary" disabled={busy}>
              {edit === "create" ? "Create portfolio" : "Save changes"}
            </button>
          </form>
        </Panel>
      )}
      {archive && (
        <Panel title="Archive portfolio" close={() => setArchive(null)}>
          <p>
            Archive {archive.name}? Its history stays available. New imports and
            edits will stop. This action cannot be undone.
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
            Confirm archive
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
  const sum = useRead<Schema["Overview"]>(
    p ? base(p.id) + "/summary" : "",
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
              ["Portfolio", tabs.slice(0, 3)],
              ["Intelligence", tabs.slice(3, 8)],
              ["Data", tabs.slice(8)],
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
            aria-label="Portfolios"
            title={compact ? "Portfolios" : undefined}
            className={manage ? "active" : ""}
          >
            <Layers3 />
            <span>Portfolios</span>
          </a>
        </nav>
        <div className="foot">
          <span className="dot" />
          Local workspace<small>PostgreSQL · USD</small>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="icon fold"
            onClick={toggleNav}
            aria-expanded={!compact}
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            title={compact ? "Expand sidebar" : "Collapse sidebar"}
          >
            {compact ? <PanelLeft /> : <PanelLeftClose />}
          </button>
          <button
            aria-label="Toggle navigation"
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
              {current?.name || "Choose portfolio"}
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
                          {item.mode} · {item.ledger_label}
                        </small>
                      </span>
                      {p?.id === item.id && <Check />}
                    </a>
                  ))}
                  <a href="#/portfolios" onClick={() => setPicker(false)}>
                    Manage portfolios
                    <ChevronRight />
                  </a>
                </div>
              </>
            )}
          </div>
          {current && (
            <span className={"pill " + (readOnly ? "" : current.mode)}>
              {readOnly ? "Archived" : current.mode}
            </span>
          )}
          <span className="grow" />
          {p && (
            <WorkspaceSearch
              key={p.id}
              id={p.id}
              positions={sum.data?.positions || []}
              tabs={tabs}
            />
          )}
          <button
            type="button"
            className="icon theme-switch"
            aria-label={dark ? "Use light theme" : "Use dark theme"}
            title={dark ? "Use light theme" : "Use dark theme"}
            onClick={toggleTheme}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          {p && !readOnly && page !== "imports" && (
            <a href={route(p.id, "imports")} className="primary">
              <Upload />
              Import trades
            </a>
          )}
        </header>
        <article key={id || kind}>
          {manage ? (
            <Manage portfolios={list} reload={refresh} />
          ) : !props || !name || !p ? (
            <Empty>
              Not found.{" "}
              <a className="textlink" href="#/portfolios">
                Return to portfolios
              </a>
            </Empty>
          ) : (
            <div key={page}>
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
