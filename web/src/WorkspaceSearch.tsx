import { positionGroup } from "./positionView";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Search,
  X,
  type LucideIcon,
  ChartCandlestick,
} from "lucide-react";
import { route, type Summary } from "./api";

export function WorkspaceSearch({
  id,
  tabs,
  positions,
}: {
  id: string;
  tabs: readonly (readonly [string, string, LucideIcon])[];
  positions: Summary["positions"];
}) {
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, search] = useState("");
  const [active, select] = useState(0);
  const open = () => {
    if (document.querySelector("dialog[open]")) return;
    search("");
    select(0);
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
      label: "Page",
    })),
    ...positions.map(
      ({ symbol, reconstructed_quantity, quality_status, blocked }) => ({
        page: "history?symbol=" + encodeURIComponent(symbol),
        title: symbol,
        Icon: ChartCandlestick,
        label: { current: "当前持仓", closed: "历史清仓", review: "待核对" }[
          positionGroup(
            reconstructed_quantity,
            !blocked && quality_status === "verified",
          )
        ],
      }),
    ),
  ].filter((x) => x.title.toLowerCase().includes(q));
  const navigate = (i: number) => {
    if (!items[i]) return;
    box.current?.close();
    location.hash = route(id, items[i].page);
  };
  return (
    <>
      <button className="launch" aria-label="Search workspace" onClick={open}>
        <Search />
        <span>Search pages or tickers</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        ref={box}
        className="quick"
        aria-label="Quick navigation"
        onClick={(e) => {
          if (e.target === box.current) box.current.close();
        }}
      >
        <div className="quick-entry">
          <Search />
          <input
            ref={field}
            placeholder="Find a page or symbol"
            aria-label="Find a page or symbol"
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
            aria-label="Close search"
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
            <li>No matching pages or symbols.</li>
          )}
        </ul>
      </dialog>
    </>
  );
}
