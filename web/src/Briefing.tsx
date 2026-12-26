import { useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChartSpline,
  CalendarDays,
  BrainCircuit,
  Database,
  ListFilter,
} from "lucide-react";
import { dayHistory, asDate, money, route, type Schema } from "./api";

type Report = Schema["Release"];
type Day = Report["days"][number];
const monthKey = (d: Day) => d[0].slice(0, 7);
const monthTitle = (key: string) =>
  new Date(key + "-01T12:00Z").toLocaleDateString("en-US", {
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
  const values = days.map((d) => (cents(d[6]) - base) / 100);
  const flat = values.every((v) => v === 0);
  const high = flat ? 1 : Math.max(0, ...values),
    low = flat ? -1 : Math.min(0, ...values);
  const span = high - low;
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
  return (
    <section className="equity">
      <div className="equity-title">
        <h2>
          <ChartSpline /> Realized P&amp;L
        </h2>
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
              {n ? n + "D" : "All"}
            </button>
          ))}
        </div>
      </div>
      <div className="amount">
        {money(values.at(-1)!)} <span>USD</span>
      </div>
      <div className="equity-period">
        {asDate(days[0][0])} – {asDate(last[0])} ·{" "}
        {report.cash ? "Statement cash" : "Fill prices"}
      </div>
      <div className="equity-plot">
        {[0, 1, 2, 3, 4].map((i) => {
          const v = high - (i * span) / 4;
          return (
            <span key={i} style={{ top: y(v) + "%" }}>
              <span>
                {v.toLocaleString("en-US", {
                  notation: "compact",
                  maximumFractionDigits: 2,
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
              <stop stopColor="#52ecc4" stopOpacity=".33" />
              <stop offset="1" stopColor="#41cec4" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {days.length > 1 && (
            <path d={path + " L1000 200 L0 200 Z"} fill="url(#equityShade)" />
          )}
          <path
            d={path}
            fill="none"
            stroke="#76f1cc"
            strokeLinejoin="round"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <i style={{ left: x(focus) + "%" }}>
          <em style={{ top: y(values[focus]) + "%" }} />
        </i>
        <input
          aria-label="Select trading day on chart"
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
          value={index}
          aria-valuetext={asDate(day[0]) + " " + money(values[index])}
          onChange={(e) => choose(days[Number(e.target.value)])}
        />
        <b style={{ left: "clamp(70px," + x(focus) + "%,100% - 70px)" }}>
          {asDate(days[focus][0])}
          <br />
          {money(values[focus])}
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
        <div>
          <b>{days.reduce((a, d) => a + d[1], 0).toLocaleString("en-US")}</b>{" "}
          Trades
        </div>
        <div>
          <b>{days.length}</b> Active days
        </div>
        <div>
          <b>
            {won} <span>/</span> {lost}
          </b>{" "}
          Up / down days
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
        <CalendarDays /> Trading calendar
      </h2>
      <div className="month-nav">
        <button
          className="icon"
          aria-label="Previous active month"
          disabled={!idx}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <b>{monthTitle(key)}</b>
        <button
          className="icon"
          aria-label="Next active month"
          disabled={idx === months.length - 1}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="month-grid">
        {"MTWTFSS".split("").map((d, i) => (
          <small key={i}>{d}</small>
        ))}
        {Array.from({ length: offset + count }, (_, i) => {
          const n = i - offset + 1;
          if (n <= 0) return <span key={i} />;
          const d = current.find((d) => Number(d[0].slice(-2)) === n);
          if (!d) return <span key={i}>{n}</span>;
          const v = cents(d[3]);
          const label =
            asDate(d[0]) + " · " + money(v / 100) + " · " + d[1] + " trades";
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
        <span className="gain">Gain</span>
        <span className="loss">Loss</span>
        <span>Flat</span>
      </div>
      <div className="month-total">
        <span>Monthly realized</span>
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
      <section className="day-strip">
        <div aria-live="polite">
          <small>Selected day · ET</small>
          <b>{asDate(date)}</b>
        </div>
        <div>
          <small>
            {count} trades · {symbols} {symbols === 1 ? "symbol" : "symbols"}
          </small>
          <b className={tint(Number(net))}>{money(Number(net))}</b>
        </div>
        <div className="focus-symbols">
          {report.activity
            .filter((t) => t[1] === date)
            .sort((a, b) => Math.abs(Number(b[4])) - Math.abs(Number(a[4])))
            .slice(0, 3)
            .map(([ticker, , , , realized]) => (
              <a
                key={ticker}
                title={ticker + " · " + money(Number(realized))}
                href={dayHistory(pid, date, ticker)}
              >
                {ticker}
              </a>
            ))}
        </div>
        <div className="day-actions">
          <a href={dayHistory(pid, date)}>
            <ListFilter />
            Trades
          </a>
          <a href={route(pid, "pipeline?day=" + date)}>
            <Database />
            Pipeline
          </a>
          <a href={route(pid, "coach?day=" + date)}>
            <BrainCircuit />
            Trading coach <ArrowUpRight />
          </a>
        </div>
      </section>
    </>
  );
}
