"""Private, local-only build process. Stdin is a snapshot, stdout one aggregate envelope."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from decimal import ROUND_HALF_UP, localcontext
from decimal import Decimal as D
from fractions import Fraction as F
from pathlib import Path
from time import perf_counter
from uuid import UUID, uuid4

import psycopg2
from psycopg2.extras import execute_values

ROOT = Path(__file__).resolve().parents[1]
MODELS = [
    "stg_fills",
    "dim_portfolio",
    "dim_instrument",
    "fct_fills",
    "fct_position_daily",
    "fct_quality_check",
    "mart_portfolio_review",
]
NUM = "decimal(38,16)"
CARRY = f"""portfolio_key varchar, symbol varchar, trade_day date, fills bigint, delta {NUM}, basis_delta {NUM},pnl {NUM},gross_pnl {NUM},cash_gap {NUM},closing_qty {NUM},closing_basis {NUM}"""
TABLES = {
    "executions": f"""portfolio_key varchar, event_key varchar, batch_key varchar, order_key varchar, symbol varchar, seq integer, trade_day date, executed_at varchar, received_at varchar, side varchar, qty {NUM}, price {NUM}, amount {NUM}, gross {NUM}, basis_released {NUM}, gross_released {NUM}""",
    "observations": f"""portfolio_key varchar, book_mode varchar, symbol varchar, initial_qty {NUM}, initial_basis {NUM}, broker_qty {NUM}, ref_pnl {NUM}, ref_gross {NUM}, ref_basis {NUM}, verified integer""",
}
REPORTS = {
    "days": "select trade_day,fills,instruments,pnl,gross_pnl,cash_gap,running_pnl from mart_portfolio_review order by trade_day",
    "positions": "select symbol,fills,closing_qty,broker_qty,closing_basis,realized,gross_realized from fct_quality_check order by symbol",
    "activity": "select symbol,trade_day,fills,closing_qty,pnl from fct_position_daily order by symbol,trade_day",
}


def sha(x):
    return hashlib.sha256(json.dumps(x, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def money(x):
    v = D(str(x)).quantize(D(".01"), rounding=ROUND_HALF_UP)
    return format(v or D("0.00"), "f")


def fixed(f):
    with localcontext() as ctx:
        ctx.prec = 80
        return (D(f.numerator) / D(f.denominator)).quantize(D("1e-16"), rounding=ROUND_HALF_UP)


def cents(f):
    # Independent reference, integer arithmetic for exact half-cent ties.
    q, r = divmod(abs(f.numerator) * 100, f.denominator)
    return money(D((q + int(2 * r >= f.denominator)) * (-1 if f < 0 else 1)) / 100)


def prepare(snap):
    expected = defaultdict(F)
    rows = []
    signatures = {}
    for i in snap["observations"]:
        signatures[i[2]] = [sha(["exact-v2", i])]
    groups = {s: [] for s in signatures}
    for r in snap["fills"]:
        groups[r[4]].append(r)
    for symbol, items in groups.items():
        for row in items:
            signatures[symbol].append(sha(row))
    meta = {a[2]: a for a in snap["observations"]}
    for symbol, items in groups.items():
        q, basis = map(F, meta[symbol][3:5])
        gross_basis = basis
        for r in items:
            qty, price, amount = map(F, r[10:13])
            gross = qty * price
            expected[r[6]] += 0
            release = g_release = D(0)
            if r[9] == "BUY":
                q += qty
                basis += amount
                gross_basis += gross
            else:
                if q < qty:
                    raise ValueError("negative_position")
                # Pool fractions are independent of Performance.replay.
                fraction = qty / q
                expected[r[6]] += amount - basis * fraction
                previous, previous_gross = basis, gross_basis
                basis *= 1 - fraction
                gross_basis *= 1 - fraction
                # Differences of fixed ending balances telescope on final liquidation.
                release = fixed(previous) - fixed(basis)
                g_release = fixed(previous_gross) - fixed(gross_basis)
                q -= qty
            rows.append([*r, str(fixed(gross)), str(release), str(g_release)])
    return rows, signatures, expected


def stage(cur, schema, snap, rows, signatures, previous, force):
    cur.execute(f"create schema {schema}")
    cur.execute(f"set search_path to {schema}")
    for name, ddl in TABLES.items():
        cur.execute(f"create table {name} ({ddl})")
    execute_values(cur, "insert into observations values %s", snap["observations"])
    cur.execute(f"create table carry ({CARRY})")
    old = previous.get("schema", "")
    reuse = bool(
        old and re.fullmatch("wh_[a-f0-9]{32}", old) and previous.get("book") == snap["book"]
    )
    if reuse:
        cur.execute("select to_regclass(%s)", (old + ".executions",))
        reuse = bool(cur.fetchone()[0])
    dirty = {s for s, x in signatures.items() if not reuse or x != previous["signatures"].get(s)}
    high = previous.get("watermark", [])
    arrivals = [r for r in rows if [r[8], r[1]] > high]
    dirty.update(r[4] for r in arrivals)
    starts = {}
    for r in rows:
        symbol = r[4]
        prior = previous.get("signatures", {}).get(symbol, [])
        if force and force <= r[6]:
            dirty.add(symbol)
            starts.setdefault(symbol, r[6])
        if not reuse or r[5] >= len(prior) or signatures[symbol][r[5]] != prior[r[5]]:
            starts.setdefault(symbol, r[6])
    if reuse:
        # Copy only unchanged symbols. Rebuild the complete cost pool for each dirty instrument.
        same = list(set(signatures) - dirty)
        if same:
            cur.execute(
                f"insert into carry select * from {old}.fct_position_daily where symbol=any(%s)",
                (same,),
            )
            cur.execute(
                f"insert into executions select * from {old}.executions where symbol=any(%s)",
                (same,),
            )
    changed = [r for r in rows if r[4] in dirty]
    if changed:
        execute_values(cur, "insert into executions values %s", changed)
    cur.execute("select count(*) from executions")
    if cur.fetchone()[0] != len(rows):
        raise ValueError("count_mismatch")
    return dict(
        arrivals=len(arrivals),
        rebuilt=len(changed),
        dirty=len(dirty),
        earliest=min(starts.values(), default=None),
    )


def dbt_run(tmp, schema):
    proj = ROOT / "dbt"
    shutil.copyfile(proj / "profile.template.yml", tmp / "profiles.yml")
    env = {
        **os.environ,
        "DBT_PROFILES_DIR": str(tmp),
        "DBT_LOG_PATH": str(tmp / "logs"),
        "DBT_TARGET_PATH": str(tmp / "target"),
        "LAB_SCHEMA": schema,
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
    }
    env["DBT_ENV_SECRET_PG_PASS"] = os.getenv("PGPASSWORD", "")
    cli = Path(sys.executable).with_name("dbt.exe" if os.name == "nt" else "dbt")
    proc = subprocess.run(
        [str(cli), "build", "--target", "local", "--project-dir", str(proj), "--no-use-colors"],
        cwd=tmp,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=140,
    )
    if proc.returncode:
        raise ValueError("dbt_checks_failed")
    artifacts = tmp / "target"
    checks = json.loads((artifacts / "run_results.json").read_text())["results"]
    tests = [r for r in checks if r["unique_id"].startswith("test.")]
    if len(tests) < 15 or any(t["status"] != "pass" for t in tests):
        raise ValueError("incomplete_tests")
    nodes = json.loads((artifacts / "manifest.json").read_text())["nodes"]
    return len(tests), {name: nodes["model.podium." + name]["compiled_code"] for name in MODELS}


def reports(c):
    out = {}
    for name, sql in REPORTS.items():
        c.execute(sql)
        data = c.fetchall()
        if name == "days":
            out[name] = [
                [str(day), int(n), int(k), *map(money, amounts)] for day, n, k, *amounts in data
            ]
            out["net"] = money(data[-1][-1])
            out["gross"] = money(sum((D(str(r[4])) for r in data), D(0)))
        elif name == "positions":
            out[name] = [
                [
                    sym,
                    int(n),
                    format(D(str(q)), ".8f"),
                    format(D(str(b)), ".8f"),
                    *map(money, amounts),
                ]
                for sym, n, q, b, *amounts in data
            ]
        else:
            out[name] = [
                [sym, str(day), int(n), format(D(str(q)), ".8f"), money(pnl)]
                for sym, day, n, q, pnl in data
            ]
    return out


def snow_check(data, models):
    # No real Snowflake connector is opened. Build the exact compiled dbt graph in memory.
    from fakesnow.dbapi import connect_dbapi
    from fakesnow.engine import FakeSnow

    fs = FakeSnow()
    try:
        con = connect_dbapi(fs, database="YUKIVIEW", schema="LAB", paramstyle="qmark")
        cur = con.cursor()
        for name, ddl in TABLES.items():
            cur.execute(f"create table {name} ({ddl})")
            rows = data[name]
            stmt = "insert into " + name + " values (" + ",".join(["?"] * len(rows[0])) + ")"
            cur.executemany(stmt, rows)
        cur.execute(f"create table carry ({CARRY})")
        for name in MODELS:
            sql = re.sub(
                r'"(?:yukiview|cockpit)_(?:dev|test)"\."wh_[a-f0-9]{32}"\."([a-z_]+)"', r"\1", models[name]
            )
            cur.execute("create table " + name + " as " + sql)
        cur.execute(
            "select symbol,closing_qty from fct_position_daily qualify row_number() over(partition by symbol order by trade_day desc)=1 order by symbol"
        )
        latest = {sym: D(str(q)) for sym, q in cur.fetchall()}
        result = reports(cur)
        monthly = (ROOT / "snowflake" / "monthly.sql").read_text(encoding="utf-8")
        cur.execute(monthly)
        months = [
            [str(m)[:7], str(day), money(net), int(n), money(total)]
            for m, day, net, n, total in cur.fetchall()
        ]
        if any(D(q) != latest.get(s, D(q)) for s, n, q, *_ in result["positions"]):
            raise ValueError("snow_balance")
        return result, months, monthly
    finally:
        fs.close()


def build(snap, previous=None, force=None, interrupt=False, candidate_id=None):
    if os.getenv("PGHOST") != "127.0.0.1" or os.getenv("PGDATABASE") not in (
        "yukiview_dev",
        "yukiview_test",
        "cockpit_dev",
        "cockpit_test",
    ):
        raise ValueError("local_only")
    # The worker assigns a fresh ID per attempt. Standalone checks allocate their own.
    schema = "wh_" + (UUID(candidate_id) if candidate_id else uuid4()).hex
    staged = False
    times = {}
    t = perf_counter()

    def step(label):
        nonlocal t
        times[label] = round((perf_counter() - t) * 1000)
        t = perf_counter()

    rows, sigs, expected = prepare(snap)
    if not rows:
        raise ValueError("no_trades")
    conn = psycopg2.connect(host="127.0.0.1", connect_timeout=4)
    try:
        with conn, conn.cursor() as c:
            info = stage(c, schema, snap, rows, sigs, previous or {}, force)
        staged = True
        step("stage")
        with tempfile.TemporaryDirectory(prefix="yukiview_") as tmp:
            tests, models = dbt_run(Path(tmp), schema)
        step("dbt")
        with conn, conn.cursor() as c:
            pg = reports(c)
        running = F(0)
        if len(expected) != len(pg["days"]):
            raise ValueError("day_mismatch")
        for day, _, _, pnl, _, _, cumulative in pg["days"]:
            running += expected[day]
            if cents(expected[day]) != pnl or cents(running) != cumulative:
                raise ValueError("day_mismatch")
        if pg["net"] != snap["net"] or pg["gross"] != snap["gross"]:
            raise ValueError("ledger_totals")
        step("ledger")
        sf, months, monthly = snow_check(
            {"observations": snap["observations"], "executions": rows}, models
        )
        with conn, conn.cursor() as c:
            c.execute("""select to_char(trade_day,'YYYY-MM'), (array_agg(trade_day order by pnl,trade_day))[1],
                         min(pnl),sum(fills),sum(pnl) from mart_portfolio_review group by 1 order by 1 desc""")
            check = [
                [m, str(day), money(net), int(n), money(total)]
                for m, day, net, n, total in c.fetchall()
            ]
            if check != months:
                raise ValueError("snow_mismatch")
        if pg != sf:
            raise ValueError("snow_mismatch")
        step("snow")
        if interrupt:
            raise ValueError("injected_stop")
        published = schema
        if (
            previous
            and not info["dirty"]
            and previous.get("checksum") == sha(pg)
            and previous["signatures"] == sigs
        ):
            # Dispose only this new candidate if the last published warehouse already matches.
            with conn, conn.cursor() as c:
                c.execute(f"drop schema {schema} cascade")
            published = previous["schema"]
        return dict(
            **pg,
            months=months,
            monthly_sql=monthly,
            **info,
            tests=tests,
            models=MODELS,
            times=times,
            total=len(rows),
            checksum=sha(pg),
            schema=published,
            book=snap["book"],
            signatures=sigs,
            watermark=max([r[8], r[1]] for r in rows),
        )
    except Exception:
        conn.rollback()
        if staged:
            with conn, conn.cursor() as c:
                c.execute(f"drop schema if exists {schema} cascade")
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    try:
        result = build(**json.load(sys.stdin))
        print(json.dumps(result))
    except Exception as exc:
        allowed = {
            "negative_position",
            "count_mismatch",
            "dbt_checks_failed",
            "incomplete_tests",
            "snow_mismatch",
            "snow_balance",
            "ledger_totals",
            "day_mismatch",
            "no_trades",
        }
        print(
            json.dumps(
                {"failure": str(exc) if str(exc) in allowed else "warehouse_" + type(exc).__name__}
            )
        )
