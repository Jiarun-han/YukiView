"""One-command local Docker workspace. Only Python's standard library is required."""

import argparse
import json
import os
import secrets
import subprocess
import time
import urllib.error
import urllib.request

from tools.redis_local import prepare
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SECRET_FILE = ROOT / "private" / "workspace.env"
URL = "http://127.0.0.1:8080"
COMPOSE = [
    "docker",
    "compose",
    "--project-name",
    "yukiview",
    "--env-file",
    str(SECRET_FILE),
    "-f",
    "infra/containers/compose.yml",
]


def run(*args: str) -> None:
    env = os.environ.copy()
    # Do not let an existing dev environment override the workspace passwords.
    for name in (
        "YUKIVIEW_APP_PASS",
        "YUKIVIEW_DB_PASS",
        "COMPOSE_FILE",
        "COMPOSE_PROJECT_NAME",
    ):
        env.pop(name, None)
    cmd = COMPOSE.copy()
    # Existing workspaces must retain their original Compose project, role and volume.
    settings = dict(
        line.split("=", 1)
        for line in SECRET_FILE.read_text(encoding="ascii").splitlines()
        if "=" in line
    )
    legacy = "COCKPIT_APP_PASS" in settings and "YUKIVIEW_APP_PASS" not in settings
    prefix = "cockpit" if legacy else "yukiview"
    env["YUKIVIEW_DATABASE"] = prefix + "_dev"
    env["YUKIVIEW_ROLE"] = prefix + "_app"
    if legacy:
        cmd[cmd.index("--project-name") + 1] = "investment-cockpit"
        for key in ("APP_PASS", "DB_PASS"):
            env["YUKIVIEW_" + key] = settings["COCKPIT_" + key]
    subprocess.run([*cmd, *args], cwd=ROOT, env=env, check=True)


def ready() -> None:
    # Disable proxy inheritance for the loopback readiness probe.
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def get(path: str) -> dict:
        with client.open(URL + path, timeout=4) as response:
            return json.load(response)

    deadline = time.monotonic() + 260
    while time.monotonic() < deadline:
        try:
            if get("/ready")["status"] == "ready":
                get("/api/v1/portfolios")
                print("Workspace ready.", URL)
                return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(2)
    raise SystemExit("Timed out. Check the worker with python start.py logs")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("up", "down", "logs", "check"), nargs="?", default="up")
    action = parser.parse_args().action
    if not SECRET_FILE.exists():
        if action in ("down", "logs"):
            raise SystemExit("No local credentials found.")
        SECRET_FILE.parent.mkdir(mode=0o700, exist_ok=True)
        with open(
            SECRET_FILE,
            "x",
            encoding="ascii",
            opener=lambda path, flags: os.open(path, flags, 0o600),
        ) as f:
            f.writelines(
                name + "=" + secrets.token_hex(32) + "\n"
                for name in ("YUKIVIEW_APP_PASS", "YUKIVIEW_DB_PASS")
            )
    if action in ("up","check"):
        prepare()
    if action == "check":
        run("config", "--quiet")
    elif action == "up":
        run("build", "migrate", "web")
        run("up", "--detach", "--no-build")
        ready()
    elif action == "down":
        run("down")
    else:
        run("logs", "--tail", "60", "api", "worker", "migrate", "redis")


if __name__ == "__main__":
    main()
