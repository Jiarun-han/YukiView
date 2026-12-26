"""One local completion. No URL from a browser or model, no implicit provider changes."""

import http.client
import json
import time
from pathlib import Path
from typing import Any

from pydantic import BaseModel

TOKEN = Path(__file__).resolve().parents[3] / "private" / "llama.key"
MODEL = "Qwen3-4B-Instruct-2507 · Q4_K_M"
PARAMS = {"temperature": 0, "seed": 17, "max_tokens": 450}
type Data = dict[str, Any]


def complete(bundle: Data, schema: type[BaseModel]) -> tuple[Data, Data]:
    payload = {
        "model": "yukiview-instruct",
        "messages": [
            {"role": "system", "content": bundle["system"]},
            {
                "role": "user",
                "content": json.dumps(
                    {k: v for k, v in bundle.items() if k != "system"}, ensure_ascii=False
                ),
            },
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "answer", "strict": True, "schema": schema.model_json_schema()},
        },
        **PARAMS,
    }
    raw = json.dumps(payload, ensure_ascii=False).encode()
    if len(raw) > 42000:
        raise ValueError("context_limit")
    deadline = time.monotonic() + 30
    for attempt in range(2):
        conn = http.client.HTTPConnection(
            "127.0.0.1", 18091, timeout=max(0.1, deadline - time.monotonic())
        )
        try:
            headers = {"Content-Type": "application/json"}
            if secret := TOKEN.read_text(encoding="ascii").strip():
                headers["Authorization"] = "Bearer " + secret
            conn.request("POST", "/v1/chat/completions", raw, headers)
            res = conn.getresponse()
            if res.status in (429, 503) and not attempt and deadline - time.monotonic() > 3:
                time.sleep(1)
                continue
            if res.status != 200:
                raise ConnectionError(res.status)
            ans = json.loads(res.read(131072))
            if time.monotonic() > deadline:
                raise TimeoutError()
            reply = ans["choices"][0]["message"]["content"]
            usage = {**ans.get("usage", {}), "attempts": attempt + 1}
            try:
                decoded = json.loads(reply)
                if isinstance(decoded, dict):
                    return decoded, usage
            except ValueError:
                pass
            return {"invalid": str(reply)[:4000]}, usage
        finally:
            conn.close()
    raise ConnectionError()
