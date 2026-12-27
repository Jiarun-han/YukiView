import { say as localize } from "./language";
import { useEffect, useRef, type ReactNode } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  CircleDashed,
  ChevronRight,
  ChevronLeft,
  X,
  RefreshCw,
  ArrowRight,
} from "lucide-react";
import { pretty, route, type Portfolio, type Position } from "./api";
export function Pending({
  error,
  retry,
}: {
  error?: string;
  retry?: () => void;
}) {
  return (
    <div className="pending" role={error ? "alert" : "status"}>
      {error || localize("正在加载…", "Loading…")}
      {error && (
        <>
          <button onClick={retry}>
            <RefreshCw />
            {localize("重试", "Retry")}
          </button>
          <a href="#/portfolios">{localize("组合管理", "Portfolios")}</a>
        </>
      )}
    </div>
  );
}
export function ErrorNote({ error }: { error: string }) {
  return error ? (
    <p className="alert" role="alert">
      {error}
    </p>
  ) : null;
}
export function Badge({
  status,
  blocked,
}: {
  status: string;
  blocked?: boolean | null;
}) {
  const bad = blocked && status === "unverified";
  return (
    <span className={"badge " + (bad ? "hold" : status)}>
      {status === "verified" ? (
        <CheckCircle2 />
      ) : status === "mismatch" || bad ? (
        <AlertTriangle />
      ) : (
        <CircleDashed />
      )}
      {bad ? localize("需要复核", "Review required") : pretty(status)}
    </span>
  );
}
export function SymbolTag({ symbol }: { symbol: string }) {
  const names: Record<string, string> = {
    AAPL: "Apple",
    AMZN: "Amazon",
    GOOGL: "Alphabet",
    MSFT: "Microsoft",
    NVDA: "NVIDIA",
    TSLA: "Tesla",
  };
  return (
    <span className="symbol">
      <span className={"ticker " + symbol}>{symbol.slice(0, 2)}</span>
      <span>
        {symbol}
        {names[symbol] && <small>{names[symbol]}</small>}
      </span>
    </span>
  );
}
export function Panel({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="drawer">
        <div className="bar">
          <h2>{title}</h2>
          <button
            aria-label={localize("关闭", "Close")}
            className="icon"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Next({
  cursor,
  next,
  onChange,
}: {
  cursor: string;
  next?: string | null;
  onChange: (c: string) => void;
}) {
  if (!cursor && !next) return null;
  return (
    <div className="end pages">
      {cursor && (
        <button onClick={() => onChange("")}>
          <ChevronLeft />
          {localize("首页", "First page")}
        </button>
      )}
      {next && (
        <button onClick={() => onChange(next)}>
          {localize("下一页", "Next page")}
          <ChevronRight />
        </button>
      )}
    </div>
  );
}
export function GoQuality({ p, row }: { p: Portfolio; row: Position }) {
  return row.issue_ids.length ? (
    <a
      className="textlink"
      href={route(p.id, "quality?issue=" + row.issue_ids[0])}
    >
      {localize("查看异常 ", "View issue ")}
      <ArrowRight />
    </a>
  ) : (
    <Badge status={row.quality_status} blocked={row.blocked} />
  );
}
export type Screen = {
  p: Portfolio;
  params: URLSearchParams;
  refresh: () => void;
};
