"""Local GGUF process. Never connect to a third party or download at runtime."""

import http.client
import json
import os
import secrets
import subprocess
import time
from pathlib import Path

from app.services.inference import TOKEN

HOME = Path(__file__).resolve().parents[3] / "ai"


def start() -> None:
    server = HOME / "llama" / "llama-server.exe"
    model = HOME / "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
    if not server.exists() or not model.exists():
        raise FileNotFoundError("Install the local model bundle")
    TOKEN.parent.mkdir(exist_ok=True, parents=True)
    if not TOKEN.exists():
        with TOKEN.open("x", encoding="ascii") as f:
            f.write(secrets.token_hex(32))

    def ready() -> bool:
        c = http.client.HTTPConnection("127.0.0.1", 18091, timeout=1)
        try:
            c.request(
                "GET",
                "/v1/models",
                headers={"Authorization": "Bearer " + TOKEN.read_text().strip()},
            )
            res = c.getresponse()
            return (
                res.status == 200 and json.loads(res.read())["data"][0]["id"] == "cockpit-instruct"
            )
        except (OSError, ValueError, KeyError):
            return False
        finally:
            c.close()

    if ready():
        return
    proc = subprocess.Popen(
        [
            str(server),
            "--host",
            "127.0.0.1",
            "--port",
            "18091",
            "--offline",
            "--no-webui",
            "--no-warmup",
            "--log-disable",
            "--api-key-file",
            str(TOKEN),
            "--alias",
            "cockpit-instruct",
            "-m",
            str(model),
            "-ngl",
            "99",
            "-fa",
            "off",
            "-np",
            "1",
            "-c",
            "16384",
        ],
        cwd=HOME,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(90):
        if ready():
            return
        if proc.poll() is not None:
            break
        time.sleep(0.5)
    if proc.poll() is None:
        proc.terminate()
    raise RuntimeError("Could not start the authenticated local model")


if __name__ == "__main__":
    start()
