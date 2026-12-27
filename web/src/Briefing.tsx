import { say as localize } from "./language";
import { useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChartSpline,
  CalendarDays,
  BrainCircuit,
  Sparkles,
  ChartColumn,
  ArrowLeftRight,
  CalendarCheck,
  Database,
  ListFilter,
} from "lucide-react";
import { dayHistory, asDate, money, route, type Schema } from "./api";

type Report = Schema["Release"];
type Day = Report["days"][number];
const monthKey = (d: Day) => d[0].slice(0, 7);
const monthTitle = (key: string) =>
  new Date(key + "-01T12:00Z").toLocaleDateString(localize("zh-CN", "en-US"), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const cents = (n: string) => Math.round(Number(n) * 100);
const tint = (n: number) => (n > 0 ? "gain" : n < 0 ? "loss" : "flat");

function EquityCurve({
  report,
  day,
  choose,
  range,
  setRange,
}: {
  report: Report;
  range: number;
  setRange: (n: number) => void;
  day: Day;
  choose: (d: Day) => void;
}) {
  const rows = report.days;
  const last = rows.at(-1)!;
  const cutoff = Date.parse(last[0]) - (range - 1) * 86400000;
  const first = range ? rows.findIndex((d) => Date.parse(d[0]) >= cutoff) : 0;
  const days = rows.slice(first);
  const base = first ? cents(rows[first - 1][6]) : 0;
  const [daily, setDaily] = useState(false);
  const totals = days.map((d) => (cents(d[6]) - base) / 100);
  const values = daily ? days.map((d) => Number(d[3])) : totals;
  const maxTrades = Math.max(1, ...days.map((d) => d[1]));
  const barWidth = Math.min(42, 650 / days.length);
  const periodNet = totals.at(-1)!;
  const flat = values.every((v) => v === 0);
  const high = flat ? 1 : Math.max(0, ...values),
    low = flat ? -1 : Math.min(0, ...values);
  const span = high - low;
  // Use round dollar intervals while keeping zero aligned with the daily bars.
  const unit = 10 ** Math.floor(Math.log10(span / 4));
  const step =
    ([1, 2, 2.5, 5, 10].find((n) => n * unit >= span / 5) ?? 10) * unit;
  const ticks = Array.from(
    { length: Math.floor(high / step) - Math.ceil(low / step) + 1 },
    (_, i) => (Math.floor(high / step) - i) * step,
  );
  const x = (i: number) =>
    days.length === 1 ? 50 : (100 * i) / (days.length - 1);
  const y = (n: number) => 5 + (90 * (high - n)) / span;
  const index = days.indexOf(day);
  const path = values
    .map((v, i) => (i ? "L" : "M") + x(i) * 10 + " " + y(v) * 2)
    .join(" ");
  const [hover, inspect] = useState<number>();
  const focus =
    hover != null && hover < days.length
      ? hover
      : index < 0
        ? days.length - 1
        : index;
  const won = days.filter((d) => Number(d[3]) > 0).length;
  const lost = days.filter((d) => Number(d[3]) < 0).length;
  const directionDays = won + lost;
  const upRate = directionDays
    ? Math.round((1000 * won) / directionDays) / 10
    : null;
  return (
    <section className="equity">
      <div className="equity-title">
        <h2>{localize("已实现盈亏", "Realized P&L")}</h2>
        <div>
          {[30, 90, 365, 0].map((n) => (
            <button
              key={n}
              aria-pressed={range === n}
              onClick={() => {
                setRange(n);
                choose(last);
              }}
            >
              {n ? n + "D" : localize("全部", "All")}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-head">
        <div>
          <div className="amount">
            {periodNet > 0 ? "+" : ""}
            {money(periodNet)} <span>USD</span>
          </div>
          <div className="equity-period">
            {asDate(days[0][0])} – {asDate(last[0])} ·{" "}
            {report.cash
              ? localize("实际收付", "Statement cash")
              : localize("成交价", "Fill prices")}
          </div>
        </div>
        <div
          className="chart-mode"
          role="group"
          aria-label={localize("图表类型", "Chart type")}
        >
          <button
            aria-pressed={!daily}
            title={localize("累计盈亏", "Cumulative P&L")}
            aria-label={localize("累计盈亏", "Cumulative P&L")}
            onClick={() => setDaily(false)}
          >
            <ChartSpline />
          </button>
          <button
            aria-pressed={daily}
            title={localize("每日盈亏", "Daily P&L")}
            aria-label={localize("每日盈亏", "Daily P&L")}
            onClick={() => setDaily(true)}
          >
            <ChartColumn />
          </button>
        </div>
      </div>
      <div className="equity-plot">
        {ticks.map((v) => {
          return (
            <span key={v} style={{ top: y(v) + "%" }}>
              <span>
                {v.toLocaleString("en-US", {
                  notation: "compact",
                  maximumFractionDigits: step < 0.01 ? 4 : 2,
                })}
              </span>
            </span>
          );
        })}
        <svg
          viewBox="0 0 1000 200"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="equityShade" x2="0" y2="1">
              <stop stopColor="var(--plot)" stopOpacity=".24" />
              <stop offset="1" stopColor="var(--plot)" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {daily ? (
            <>
              <path
                d={"M0 " + y(0) * 2 + "h1000"}
                stroke="var(--muted)"
                strokeOpacity=".6"
              />
              {values.map((v, i) => (
                <rect
                  key={days[i][0]}
                  x={x(i) * 10 - barWidth / 2}
                  y={Math.min(y(v), y(0)) * 2}
                  width={barWidth}
                  rx={Math.min(3, barWidth / 3)}
                  height={Math.max(1, Math.abs(y(v) - y(0)) * 2)}
                  fill={
                    v < 0 ? "var(--down)" : v > 0 ? "var(--up)" : "var(--muted)"
                  }
                  opacity={i === focus ? 1 : 0.8}
                />
              ))}
            </>
          ) : (
            <>
              {days.length > 1 && (
                <path
                  d={path + " L1000 200 L0 200 Z"}
                  fill="url(#equityShade)"
                />
              )}
              {days.map((d, i) => {
                const height = (d[1] / maxTrades) * 33;
                return (
                  <rect
                    key={d[0]}
                    x={x(i) * 10 - barWidth / 2}
                    y={200 - height}
                    height={height}
                    width={barWidth}
                    rx={1.4}
                    fill="var(--plot)"
                    opacity=".15"
                  />
                );
              })}
              <path
                d={path}
                fill="none"
                stroke="var(--plot)"
                strokeLinejoin="round"
                strokeWidth="2.4"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        <i style={{ left: x(focus) + "%" }}>
          <em style={{ top: y(values[focus]) + "%" }} />
        </i>
        <input
          aria-label={localize(
            "选择图上的交易日",
            "Select trading day on chart",
          )}
          onPointerMove={(e) => {
            if (e.pointerType === "mouse" && !e.buttons) {
              const box = e.currentTarget.getBoundingClientRect();
              inspect(
                Math.max(
                  0,
                  Math.min(
                    days.length - 1,
                    Math.round(
                      ((e.clientX - box.left) / box.width) * (days.length - 1),
                    ),
                  ),
                ),
              );
            }
          }}
          onPointerLeave={() => inspect(undefined)}
          onPointerDown={() => inspect(undefined)}
          onKeyDown={() => inspect(undefined)}
          type="range"
          min={0}
          max={days.length - 1}
          value={index < 0 ? days.length - 1 : index}
          aria-valuetext={
            asDate(day[0]) +
            " " +
            money(daily ? Number(day[3]) : (cents(day[6]) - base) / 100)
          }
          onChange={(e) => choose(days[Number(e.target.value)])}
        />
        <b style={{ left: "clamp(70px," + x(focus) + "%,100% - 70px)" }}>
          {asDate(days[focus][0])} · {days[focus][1]}
          {localize(" 笔成交", " trades")}
          <span>
            {localize("当日 ", "Day ")}
            <strong>{money(Number(days[focus][3]))}</strong>
          </span>
          <span>
            {localize("累计 ", "To date ")}
            <strong>{money(totals[focus])}</strong>
          </span>
        </b>
      </div>
      <div className="equity-axis">
        {Array.from(
          { length: Math.min(5, days.length) },
          (_, i) =>
            days[
              Math.round(
                (i * (days.length - 1)) /
                  Math.max(1, Math.min(4, days.length - 1)),
              )
            ],
        ).map((d) => (
          <span key={d[0]}>{asDate(d[0]).split(",")[0]}</span>
        ))}
      </div>
      <div className="equity-stats">
        <div
          title={localize(
            "曲线下方的柱形表示每日成交笔数",
            "Bars below the cumulative curve show daily trade counts",
          )}
        >
          <ArrowLeftRight />
          <div>
            {localize("成交", "Trades")}
            <b>{days.reduce((a, d) => a + d[1], 0).toLocaleString("en-US")}</b>
          </div>
        </div>
        <div>
          <CalendarCheck />
          <div>
            {localize("交易日", "Active days")}
            <b>{days.length}</b>
          </div>
        </div>
        <div
          title={
            won +
            " up / " +
            lost +
            localize(
              " 个亏损日，不含持平日。",
              " down days. Flat days excluded.",
            )
          }
        >
          <div
            className="up-ring"
            aria-hidden="true"
            style={{
              background:
                upRate === null
                  ? "var(--border)"
                  : "conic-gradient(var(--up) " + upRate + "%, var(--down) 0)",
            }}
          />
          <div>
            {localize("盈利日", "Up days")}
            <b>{upRate == null ? "—" : upRate + "%"}</b>
          </div>
        </div>
      </div>
    </section>
  );
}

function Calendar({
  days,
  day,
  choose,
}: {
  days: Day[];
  day: Day;
  choose: (d: Day) => void;
}) {
  const months = Array.from(new Set(days.map(monthKey)));
  const key = monthKey(day);
  const idx = months.indexOf(key);
  const first = new Date(key + "-01T00:00Z");
  const offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const current = days.filter((d) => monthKey(d) === key);
  const change = current.reduce((a, d) => a + cents(d[3]), 0) / 100;
  const max = Math.max(1, ...current.map((d) => Math.abs(cents(d[3]))));
  const move = (n: number) =>
    choose(days.filter((d) => monthKey(d) === months[idx + n]).at(-1)!);
  return (
    <section className="calendar card">
      <h2>
        <CalendarDays />
        {localize(" 交易日历", " Trading calendar")}
      </h2>
      <div className="month-nav">
        <button
          className="icon"
          aria-label={localize("上个交易月", "Previous active month")}
          disabled={!idx}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <b>{monthTitle(key)}</b>
        <button
          className="icon"
          aria-label={localize("下个交易月", "Next active month")}
          disabled={idx === months.length - 1}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="month-grid">
        {localize("一二三四五六日", "MTWTFSS")
          .split("")
          .map((d, i) => (
            <small key={i}>{d}</small>
          ))}
        {Array.from({ length: offset + count }, (_, i) => {
          const n = i - offset + 1;
          if (n <= 0) return <span key={i} />;
          const d = current.find((d) => Number(d[0].slice(-2)) === n);
          if (!d) return <span key={i}>{n}</span>;
          const v = cents(d[3]);
          const label =
            asDate(d[0]) +
            " · " +
            money(v / 100) +
            " · " +
            d[1] +
            localize(" 笔成交", " trades");
          return (
            <button
              key={i}
              aria-label={label}
              title={label}
              aria-pressed={day === d}
              className={
                tint(v) + (Math.abs(v) / max >= 0.45 ? " intense" : "")
              }
              onClick={() => choose(d)}
            >
              {n}
            </button>
          );
        })}
      </div>
      <div className="month-key">
        <span className="gain">{localize("盈利", "Gain")}</span>
        <span className="loss">{localize("亏损", "Loss")}</span>
        <span>{localize("持平", "Flat")}</span>
      </div>
      <div className="month-total">
        <span>{localize("本月已实现", "Monthly realized")}</span>
        <strong className={tint(change)}>{money(change)}</strong>
      </div>
    </section>
  );
}

export function Briefing({ report, pid }: { report: Report; pid: string }) {
  const [range, setRange] = useState(0);
  const [day, choose] = useState(report.days.at(-1)![0]);
  const selected = report.days.find((d) => d[0] === day) ?? report.days.at(-1)!;
  const [date, count, symbols, net] = selected;
  const leader = report.activity
    .filter((t) => t[1] === date)
    .reduce<Report["activity"][number] | undefined>(
      (top, row) =>
        !top || Math.abs(Number(row[4])) > Math.abs(Number(top[4])) ? row : top,
      undefined,
    );
  const select = (d: Day) => {
    if (
      range &&
      Date.parse(report.days.at(-1)![0]) - Date.parse(d[0]) >= range * 86400000
    )
      setRange(0);
    choose(d[0]);
  };
  return (
    <>
      <div className="briefing">
        <EquityCurve
          range={range}
          setRange={setRange}
          report={report}
          day={selected}
          choose={select}
        />
        <Calendar days={report.days} day={selected} choose={select} />
      </div>
      <section
        className="day-strip"
        aria-label={localize("当日复盘", "Session review")}
      >
        <svg
          className="contours"
          aria-hidden="true"
          viewBox="0 0 640 120"
          preserveAspectRatio="none"
        >
          {Array.from({ length: 24 }, (_, i) => (
            <path
              key={i}
              d={
                "M0 " +
                (i * 3 + 100) +
                "Q145 " +
                (i * -6 + 185) +
                " 290 " +
                (i * 5 + 40) +
                "T640 " +
                (i * 5 - 36)
              }
            />
          ))}
        </svg>
        <div className="session-summary" aria-live="polite">
          <small>
            {asDate(date)}
            {localize(" · 美东", " · ET")}
          </small>
          <b className={tint(Number(net))}>
            {Number(net) > 0 ? "+" : ""}
            {money(Number(net))}
          </b>
        </div>
        <div className="session-driver">
          <small>
            {count}{" "}
            {count === 1
              ? localize("笔成交", "trade")
              : localize("笔成交", "trades")}{" "}
            · {symbols}{" "}
            {symbols === 1
              ? localize("个标的", "symbol")
              : localize("个标的", "symbols")}
          </small>
          {leader && Number(leader[4]) !== 0 ? (
            <a href={dayHistory(pid, date, leader[0])}>
              {localize("影响最大", "Largest impact")}{" "}
              <strong>
                {leader[0]} {money(Number(leader[4]))}
              </strong>
              <ArrowUpRight />
            </a>
          ) : (
            <span>{localize("当日盈亏", "Session P&L")}</span>
          )}
        </div>
        <div className="day-actions">
          <a href={dayHistory(pid, date)}>
            <ListFilter />
            {localize("成交", "Trades")}
          </a>
          <a href={route(pid, "pipeline?day=" + date)}>
            <Database />
            {localize("数据管道", "Pipeline")}
          </a>
          <a href={route(pid, "coach?day=" + date)}>
            <BrainCircuit />
            {localize("交易教练", "Trading coach")}
          </a>
          <a href={route(pid, "review?day=" + date)}>
            <Sparkles />
            {localize(" AI 复盘 ", " AI review ")}
            <ArrowUpRight />
          </a>
        </div>
      </section>
    </>
  );
}
