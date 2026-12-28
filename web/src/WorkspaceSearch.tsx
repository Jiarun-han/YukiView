import { say as localize } from "./language";
import { positionGroup } from "./positionView";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Search,
  X,
  type LucideIcon,
  ChartCandlestick,
} from "lucide-react";
import { base, route, useRead, type Summary } from "./api";

export function WorkspaceSearch({
  id,
  tabs,
  positions,
}: {
  id: string;
  tabs: readonly (readonly [string, string, LucideIcon])[];
  positions?: Summary["positions"];
}) {
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, search] = useState("");
  const [active, select] = useState(0);
  const [requested, requestPositions] = useState(false);
  const loaded = useRead<Summary>(
    requested && !positions ? base(id) + "/summary" : "",
    id,
  );
  const open = () => {
    if (document.querySelector("dialog[open]")) return;
    search("");
    select(0);
    requestPositions(true);
    box.current?.showModal();
    field.current?.focus();
  };
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  const q = query.trim().toLowerCase();
  const items = [
    ...tabs.map(([page, title, Icon]) => ({
      page,
      title,
      Icon,
      label: localize("页面", "Page"),
    })),
    ...(positions ?? loaded.data?.positions ?? []).map(
      ({ symbol, reconstructed_quantity, quality_status, blocked }) => ({
        page: "history?symbol=" + encodeURIComponent(symbol),
        title: symbol,
        Icon: ChartCandlestick,
        label: {
          current: localize("当前持仓", "Current positions"),
          closed: localize("历史清仓", "Closed positions"),
          review: localize("待核对", "Needs review"),
        }[
          positionGroup(
            reconstructed_quantity,
            !blocked && quality_status === "verified",
          )
        ],
      }),
    ),
  ].filter((x) => x.title.toLowerCase().includes(q));
  // Allow Enter on a complete ticker before the optional positions list resolves.
  if (!positions && !items.length && /^[a-z][a-z0-9.-]{0,13}$/.test(q)) {
    items.push({
      page: "history?symbol=" + encodeURIComponent(q.toUpperCase()),
      title: q.toUpperCase(),
      Icon: ChartCandlestick,
      label: localize("查找成交", "Find trades"),
    });
  }
  const navigate = (i: number) => {
    if (!items[i]) return;
    box.current?.close();
    location.hash = route(id, items[i].page);
  };
  return (
    <>
      <button
        className="launch"
        aria-label={localize("搜索工作台", "Search workspace")}
        onClick={open}
      >
        <Search />
        <span>{localize("搜索页面或股票代码", "Search pages or tickers")}</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        ref={box}
        className="quick"
        onClose={() => requestPositions(false)}
        aria-label={localize("快速导航", "Quick navigation")}
        onClick={(e) => {
          if (e.target === box.current) box.current.close();
        }}
      >
        <div className="quick-entry">
          <Search />
          <input
            ref={field}
            placeholder={localize(
              "查找页面或股票代码",
              "Find a page or symbol",
            )}
            aria-label={localize("查找页面或股票代码", "Find a page or symbol")}
            value={query}
            onChange={(e) => {
              search(e.target.value);
              select(0);
              box.current?.querySelector("ul")?.scrollTo(0, 0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") navigate(active);
              if (
                items.length &&
                (e.key === "ArrowDown" || e.key === "ArrowUp")
              ) {
                e.preventDefault();
                const next =
                  (active + (e.key === "ArrowUp" ? -1 : 1) + items.length) %
                  items.length;
                select(next);
                box.current
                  ?.querySelectorAll("li")
                  [next]?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
          <button
            className="icon"
            aria-label={localize("关闭搜索", "Close search")}
            onClick={() => box.current?.close()}
          >
            <X />
          </button>
        </div>
        <ul>
          {items.length ? (
            items.map(({ page, title, Icon, label }, i) => (
              <li key={page}>
                <button
                  className={active === i ? "picked" : ""}
                  onClick={() => navigate(i)}
                >
                  <Icon />
                  {title}
                  <small>{label}</small>
                  <ArrowUpRight />
                </button>
              </li>
            ))
          ) : (
            <li>
              {localize(
                "没有匹配的页面或股票。",
                "No matching pages or symbols.",
              )}
            </li>
          )}
        </ul>
      </dialog>
    </>
  );
}
