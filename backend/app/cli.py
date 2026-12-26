import argparse
import json
from pathlib import Path

from app.main import app

CONTRACT = Path(__file__).resolve().parents[2] / "contracts" / "openapi.json"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("group", choices=["contract"])
    parser.add_argument("action", choices=["export", "check"])
    args = parser.parse_args()
    content = json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if args.action == "export":
        CONTRACT.parent.mkdir(exist_ok=True)
        CONTRACT.write_text(content, encoding="utf-8", newline="\n")
    elif not CONTRACT.exists() or CONTRACT.read_text(encoding="utf-8") != content:
        raise SystemExit("OpenAPI changed. Review before running contract export.")
    print("OpenAPI", args.action, "OK")


if __name__ == "__main__":
    main()
