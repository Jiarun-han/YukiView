FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /work/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache
COPY warehouse/requirements.txt /work/warehouse/requirements.txt
RUN uv venv /work/warehouse/.venv && uv pip install --no-cache --python /work/warehouse/.venv/bin/python -r /work/warehouse/requirements.txt
COPY warehouse/ /work/warehouse/
COPY backend/ ./
RUN useradd -m -u 10001 yukiview && mkdir -p /work/warehouse/dbt/logs && chown yukiview /work/warehouse/dbt/logs
USER 10001
ENV PATH="/work/backend/.venv/bin:$PATH"
CMD ["python","-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000","--no-access-log"]
