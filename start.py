"""One-command local Docker workspace. Only Python's standard library is required."""

import argparse
import json
import os
import secrets
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SECRET_FILE = ROOT / "private" / "workspace.env"
URL = "http://127.0.0.1:8080"
COMPOSE = [
    "docker",
    "compose",
    "--project-name",
    "investment-cockpit",
    "--env-file",
    str(SECRET_FILE),
    "-f",
    "infra/containers/compose.yml",
]


def run(*args: str) -> None:
    env = os.environ.copy()
    # Do not let an existing dev environment override the workspace passwords.
    for name in (
        "COCKPIT_APP_PASS",
        "COCKPIT_DB_PASS",
        "COMPOSE_FILE",
        "COMPOSE_PROJECT_NAME",
    ):
        env.pop(name, None)
    subprocess.run([*COMPOSE, *args], cwd=ROOT, env=env, check=True)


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
    parser.add_argument(
        "action", choices=("up", "down", "logs", "check"), nargs="?", default="up"
    )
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
            f.writelines(name + "=" + secrets.token_hex(32) + "\n" for name in ("COCKPIT_APP_PASS", "COCKPIT_DB_PASS"))
    if action == "check":
        run("config", "--quiet")
    elif action == "up":
        run("build", "migrate", "web")
        run("up", "--detach", "--no-build")
        ready()
    elif action == "down":
        run("down")
    else:
        run("logs", "--tail", "60", "api", "worker", "migrate")


if __name__ == "__main__":
    main()
