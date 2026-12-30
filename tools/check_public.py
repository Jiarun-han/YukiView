"""Inspect the Git index without printing matching text. Run before committing."""

import hashlib
import re
import subprocess
import sys
from pathlib import PurePosixPath

# Only manually reviewed images from an isolated synthetic workspace.
MEDIA = {
    "docs/media/overview.png": "8bf15d7fb4a86df4a72aab47aa0d8e882c803317e9767e847f6b39d2943bd4c8",
    "docs/media/night.png": "a89e6a5086a3dc2854d9feca9140c3e5210e00f1618b9aabb3333aeded9177d3",
    "docs/media/review.png": "de7719b6edd237d659bdbe7062a394f55c9f433d81f905ab66ccfb52760f860c",
    "docs/media/coach.png": "0011e86b2acd03995decae1835aa4448a52bc844ca3ed2819784a0782402e1fb",
    "docs/media/warehouse.png": "4de34fa45d1c0d9ef2ba57b643266e96508b57f7adb3d03abf5fd3a3b0771a0b",
}
PRIVATE = {
    "private",
    "exports",
    "raw",
    "logs",
    "node_modules",
    ".venv",
    "dbt_packages",
    "target",
    "test-results",
    "fixtures",
    "seeds",
}
BLOCKED = {
    ".csv",
    ".tsv",
    ".xls",
    ".xlsx",
    ".pdf",
    ".db",
    ".db3",
    ".duckdb",
    ".sqlite",
    ".sqlite3",
    ".parquet",
    ".dpapi",
    ".pem",
    ".key",
    ".jks",
    ".p12",
    ".pfx",
    ".bak",
    ".dump",
    ".zip",
    ".tar",
    ".gz",
    ".log",
    ".jsonl",
    ".har",
    ".gguf",
    ".pt",
    ".arrow",
    ".ofx",
    ".qfx",
}
PATTERNS = {
    "private key": rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----",
    "possible credential": rb"\b(?:gh[pousr]_[A-Za-z0-9]{28,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{26,}|AKIA[A-Z0-9]{16})\b",
    "connection string": rb"://[^/@\s:]+:[^/@\s]{5,}@",
    "broker statement": rb"\d{4}-\d\d-\d\dT\d\d:\d\d:[^,\n]+,[^,\n]*,(?:BUY|SELL|CASH|DIVIDEND)[^,\n]*,",
    "execution record": rb",\s*(?:BUY|SELL),\s*[\d.]+,\s*[\d.]+,\s*\d{4}-\d\d-\d\d",
    "personal path": rb"(?i)(?:[a-z]:[\\/]+users[\\/]+|/[Uu]sers/|/[Hh]ome/)[^/\s\\]+[/\\]",
}


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args])


def check(name: str, data: bytes) -> str | None:
    path = PurePosixPath(name.lower())
    if (
        set(path.parts) & PRIVATE
        or path.suffix in BLOCKED
        or path.name in {"profiles.yml", ".pgpass", ".npmrc", "id_rsa", "id_ed25519"}
        or (".env" in path.name and name != "backend/.env.example")
    ):
        return "restricted file"
    if name in MEDIA:
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            return "invalid documentation image"
        if hashlib.sha256(data).hexdigest() != MEDIA[name]:
            return "unreviewed replacement screenshot"
        return None
    if b"\x00" in data or path.suffix in {
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".webm",
    }:
        return "unreviewed binary"
    for label, pattern in PATTERNS.items():
        if re.search(pattern, data):
            return label
    return None


def main() -> None:
    issues = []
    files = git("ls-files", "-s", "-z").split(b"\0")[:-1]
    if not files:
        raise SystemExit("No files in the index")
    proc = subprocess.Popen(
        ["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    )
    assert proc.stdin and proc.stdout
    for row in files:
        meta, raw = row.split(b"\t", 1)
        mode, oid, stage = meta.split()
        name = raw.decode()
        if mode not in (b"100644", b"100755") or stage != b"0":
            issues.append((name, "unexpected index entry"))
            continue
        proc.stdin.write(oid + b"\n")
        proc.stdin.flush()
        size = int(proc.stdout.readline().strip().split()[2])
        data = proc.stdout.read(size)
        if proc.stdout.read(1) != b"\n":
            raise RuntimeError("Incomplete object")
        if issue := check(name, data):
            issues.append((name, issue))
    proc.stdin.close()
    if proc.wait():
        raise SystemExit("Could not read the entire index")
    for name, label in issues:
        print(name, label, file=sys.stderr)
    print(f"Checked {len(files)} tracked files. Flags: {len(issues)}.")
    sys.exit(bool(issues))


if __name__ == "__main__":
    main()
