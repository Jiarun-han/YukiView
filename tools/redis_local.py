"""Prepare the local-only Docker credential outside the source tree."""

import argparse
import os
import re
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SECRET = ROOT / "private" / "redis" / "password"


def prepare():
    # The protected directory is readable only by the launcher. Docker bind-mounts
    # the individual file for two different non-root UIDs in the containers.
    SECRET.parent.mkdir(exist_ok=True, mode=0o700, parents=True)
    if os.name != "nt":
        SECRET.parent.chmod(0o700)
    try:
        with SECRET.open("x", encoding="ascii") as f:
            f.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    if not re.fullmatch("[0-9a-f]{64}", SECRET.read_text(encoding="ascii").strip()):
        raise RuntimeError("Invalid local Redis credential")
    if os.name != "nt":
        SECRET.chmod(0o444)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    prepare()
