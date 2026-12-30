import logging
import os
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from threading import Event, Thread
from time import monotonic
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, OperationalError, TimeoutError
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api import (  # noqa: F401
    coach_evaluations,
    coaching,
    evaluations,
    insights,
    pipeline,
    review,
    trade_briefs,  # noqa: F401
    valuation,
)
from app.api.portfolio import router
from app.config import Settings
from app.db import build_engine, probe_database
from app.errors import Problem
from app.services import vault
from app.worker import loop


class RequestLimit:
    """Bound even chunked uploads before the multipart parser spools them."""

    def __init__(self, app: ASGIApp, limit: int):
        self.app = app
        self.limit = limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        size = 0

        async def limited() -> Message:
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > self.limit:
                raise HTTPException(413)
            return message

        await self.app(scope, limited, send)


def failure(req: Request, problem: Problem) -> JSONResponse:
    return JSONResponse(
        {
            "error": {
                "code": problem.code,
                "message": problem.code.replace("_", " "),
                "fields": problem.fields,
                "request_id": str(req.state.rid),
                "retryable": problem.status == 503 or problem.code == "in_progress",
            }
        },
        headers={"Retry-After": "60"} if problem.code == "ai_rate_limit" else None,
        status_code=problem.status,
    )


def create_app(
    settings: Settings | None = None,
    *,
    start_worker: bool = False,
    probe: Callable[[], None] | None = None,
    clock: Callable[[], datetime] | None = None,
) -> FastAPI:
    cfg = settings or Settings()
    engine = build_engine(cfg)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        stop = Event()
        worker = Thread(target=loop, args=(engine, cfg, stop), daemon=True)
        if (cfg.env == "local" and os.getenv("SEPARATE_WORKER") != "1") or start_worker:
            worker.start()
        try:
            yield
        finally:
            stop.set()
            if worker.is_alive():
                worker.join(timeout=32)
            engine.dispose()

    app = FastAPI(title="YukiView", version="0.1.0", lifespan=lifespan)
    app.add_middleware(RequestLimit, limit=cfg.max_bytes + 65536)
    app.state.deepseek_key = vault.restore(cfg)
    app.state.settings = cfg
    app.state.engine = engine
    app.state.requests = deque(maxlen=200)
    app.state.clock = clock or (lambda: datetime.now(UTC))

    @app.middleware("http")
    async def boundary(
        req: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        req.state.rid = uuid4()
        hosts = {"127.0.0.1", "localhost"}
        if cfg.env == "test":
            hosts.add("testserver")
        host = req.headers.get("host", "").lower()
        if host.split(":", 1)[0] not in hosts or "@" in host:
            return failure(req, Problem(400, "invalid_host"))
        if "origin" in req.headers and req.headers["origin"] not in cfg.origins:
            return failure(req, Problem(403, "invalid_origin"))
        start = monotonic()
        try:
            response = await call_next(req)
        except Exception as exc:
            logging.getLogger("yukiview").error(
                "request=%s failure=%s", req.state.rid, type(exc).__name__
            )
            response = failure(req, Problem(500, "internal_error"))
        if req.url.path.startswith("/api/"):
            app.state.requests.append((round(1000 * (monotonic() - start)), response.status_code))
        response.headers["X-Request-ID"] = str(req.state.rid)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(Problem)
    async def problem(req: Request, exc: Problem) -> Response:
        return failure(req, exc)

    @app.exception_handler(RequestValidationError)
    async def invalid(req: Request, exc: RequestValidationError) -> Response:
        e = Problem(422, "invalid_input")
        e.fields = [
            {"path": ".".join(map(str, f["loc"])), "reason": f["type"]} for f in exc.errors()
        ]
        return failure(req, e)

    @app.exception_handler(HTTPException)
    async def http_error(req: Request, exc: HTTPException) -> Response:
        return failure(
            req,
            Problem(
                exc.status_code, "file_too_large" if exc.status_code == 413 else "invalid_request"
            ),
        )

    @app.exception_handler(IntegrityError)
    async def conflict(req: Request, exc: IntegrityError) -> Response:
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        return failure(
            req,
            Problem(409, "ledger_bound" if constraint == "uq_ledger_binding" else "data_conflict"),
        )

    @app.exception_handler(OperationalError)
    @app.exception_handler(TimeoutError)
    async def unavailable(req: Request, exc: Exception) -> Response:
        return failure(req, Problem(503, "unavailable"))

    @app.get("/health", operation_id="R01")
    def health() -> dict[str, Literal["ok"]]:
        return {"status": "ok"}

    @app.get(
        "/ready",
        response_model=dict[str, Literal["ready"]],
        operation_id="R02",
        responses={
            503: {
                "description": "Database or migrations unavailable",
                "model": dict[str, Literal["unavailable"]],
            }
        },
    )
    def ready() -> Response:
        try:
            if probe is None:
                probe_database(engine)
            else:
                probe()
        except Exception:
            return JSONResponse({"status": "unavailable"}, status_code=503)
        return JSONResponse({"status": "ready"})

    from app.accelerator import runtime

    @app.get("/api/v1/runtime", operation_id="R68")
    def runtime_status() -> dict[str, str]:
        return runtime(cfg)

    app.include_router(router)
    from pathlib import Path

    from fastapi.staticfiles import StaticFiles

    dist = Path(__file__).resolve().parents[2] / "web" / "dist"
    if cfg.env == "local" and (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist, html=True), name="workspace")
    return app


app = create_app()
