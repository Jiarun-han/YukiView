import os
from typing import Literal, cast
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

Mode = Literal["test", "local"]


# Previous installations keep their physical databases. Never cross the test/dev boundary.
DATABASES = {
    "local": ("yukiview_dev", "cockpit_dev"),
    "test": ("yukiview_test", "cockpit_test"),
}


class Settings(BaseModel):
    model_config = ConfigDict(frozen=True, validate_default=True)
    env: Mode = Field(default_factory=lambda: cast(Mode, os.getenv("APP_ENV", "local")))
    owner_id: UUID = Field(
        default_factory=lambda: UUID(
            os.getenv("APP_OWNER_ID", "00000000-0000-4000-8000-000000000101")
        )
    )
    database: str = Field(default_factory=lambda: os.getenv("PGDATABASE", "yukiview_dev"))
    db_schema: str = Field(
        default_factory=lambda: os.getenv("YUKIVIEW_TEST_SCHEMA", "public"),
        pattern=r"^(public|test_[0-9a-f]{32})$",
    )
    max_bytes: int = Field(
        default_factory=lambda: int(os.getenv("UPLOAD_MAX_BYTES", "5242880")), gt=0, le=5242880
    )
    max_rows: int = Field(
        default_factory=lambda: int(os.getenv("UPLOAD_MAX_ROWS", "10000")), gt=0, le=10000
    )

    ai_mode: Literal["fixed", "local", "cloud"] = Field(
        default_factory=lambda: cast(
            Literal["fixed", "local", "cloud"], os.getenv("AI_MODE", "fixed")
        )
    )
    allow_cloud: bool = Field(
        default_factory=lambda: os.getenv("ALLOW_CLOUD", "false").lower() in {"yes", "true", "1"}
    )

    @model_validator(mode="after")
    def local_only(self) -> "Settings":
        if self.allow_cloud or self.ai_mode == "cloud":
            raise ValueError("Cloud models are disabled")
        if self.database not in DATABASES[self.env]:
            raise ValueError("Database does not match APP_ENV")
        if self.env != "test" and self.db_schema != "public":
            raise ValueError("Test schema in local mode")
        if os.getenv("PGHOST", "127.0.0.1") not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("A local PostgreSQL server is required")
        return self

    @property
    def origins(self) -> set[str]:
        ports = [
            int(os.getenv(key, str(default)))
            for key, default in zip(
                ("API_PORT", "WEB_PORT"),
                (8100, 5174) if self.env == "test" else (8000, 5173),
                strict=True,
            )
        ]
        return {f"http://{host}:{port}" for host in ("127.0.0.1", "localhost") for port in ports}
