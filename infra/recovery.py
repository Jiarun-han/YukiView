"""Backup rehearsal on a disposable loopback-only PostgreSQL cluster."""

import os
import secrets
import socket
import subprocess
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import psycopg
from psycopg import sql


def run(env, *cmd):
    subprocess.run(cmd, env=env, check=True, stdout=subprocess.DEVNULL, timeout=180)


def signature(db):
    db.execute("SET LOCAL TIME ZONE 'UTC'")
    result = {}
    for schema, name in db.execute("""select schemaname,tablename from pg_tables
       where schemaname='public' or schemaname ~ '^wh_[a-f0-9]{32}$' order by 1,2""").fetchall():
        # Order independent sanity check on restored content.
        query = sql.SQL(
            "select count(*),sum(hashtextextended(to_jsonb(t)::text,0)::numeric) from {}.{} t"
        ).format(sql.Identifier(schema), sql.Identifier(name))
        result[(schema, name)] = db.execute(query).fetchone()
    return result


def main():
    if os.getenv("PGHOST") != "127.0.0.1" or os.getenv("PGDATABASE") not in ("yukiview_dev","cockpit_dev"):
        raise RuntimeError("local development database only")
    home = Path(os.getenv("YUKIVIEW_DATA") or os.environ["COCKPIT_DATA"]).resolve()
    backups = home / "backups"
    backups.mkdir(exist_ok=True)
    file = backups / ("warehouse-" + datetime.now(UTC).strftime("%Y%m%d-%H%M%S") + ".dump")
    if file.exists():
        raise RuntimeError("name conflict")
    with psycopg.connect("") as source:
        source.execute("set transaction isolation level repeatable read read only")
        snapshot = source.execute("select pg_export_snapshot()").fetchone()[0]
        before = signature(source)
        run(
            os.environ,
            "pg_dump",
            "-w",
            "-Fc",
            "--no-owner",
            "--no-acl",
            "--snapshot",
            snapshot,
            "-f",
            str(file),
        )
    with tempfile.TemporaryDirectory(dir=home / "tmp", prefix="restore-") as name:
        tmp = Path(name)
        data = tmp / "db"
        pw = tmp / "owner"
        pw.write_text(secrets.token_hex(32), encoding="ascii")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = str(sock.getsockname()[1])
        env = {
            **os.environ,
            "PGPORT": port,
            "PGDATABASE": "postgres",
            "PGUSER": "lab_recovery",
            "PGPASSWORD": pw.read_text(),
            "PGDATA": str(data),
        }
        run(
            env,
            "initdb",
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            "--pwfile",
            str(pw),
            "-D",
            str(data),
            "-U",
            "lab_recovery",
        )
        run(
            env,
            "pg_ctl",
            "-D",
            str(data),
            "-l",
            str(tmp / "pg.log"),
            "-o",
            f"-p {port} -h 127.0.0.1",
            "-w",
            "start",
        )
        try:
            run(
                env,
                "pg_restore",
                "-w",
                "--no-owner",
                "--no-acl",
                "--exit-on-error",
                "-d",
                "postgres",
                str(file),
            )
            with psycopg.connect(
                host="127.0.0.1",
                port=port,
                user=env["PGUSER"],
                password=env["PGPASSWORD"],
                dbname="postgres",
            ) as recovered:
                after = signature(recovered)
                if not before or before != after:
                    raise RuntimeError(
                        "restore data mismatch: "
                        + ",".join(
                            sorted(
                                {
                                    k[1]
                                    for k in before.keys() | after.keys()
                                    if before.get(k) != after.get(k)
                                }
                            )
                        )
                    )
                print(f"PASS isolated restore: {len(before)} tables matched, {file.name}")
        finally:
            run(env, "pg_ctl", "-D", str(data), "-w", "-m", "fast", "stop")


if __name__ == "__main__":
    main()
