from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_prefix="WORKFORCE_",
        extra="ignore",
    )

    environment: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://workforce:workforce@localhost:5432/workforce"
    frontend_url: str = "http://localhost:5173"
    dev_auth_enabled: bool = True
    platform_admin_emails: str = "admin@platform.local"
    mail_backend: Literal["file", "smtp"] = "file"
    mail_outbox_path: Path = Path("var/mail")
    document_storage_backend: Literal["local", "s3"] = "local"
    document_storage_path: Path = Path("var/uploads")
    document_max_bytes: int = 20 * 1024 * 1024
    extraction_callback_secret: str = "local-development-only"
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    invitation_ttl_hours: int = 48

    @model_validator(mode="after")
    def secure_production_defaults(self) -> "Settings":
        if self.environment == "production":
            if self.dev_auth_enabled:
                raise ValueError("WORKFORCE_DEV_AUTH_ENABLED must be false in production")
            if self.mail_backend == "file":
                raise ValueError("file mail backend is development-only")
            if self.document_storage_backend == "local":
                raise ValueError("local document storage is development-only")
            if (
                self.extraction_callback_secret == "local-development-only"
                or len(self.extraction_callback_secret) < 32
            ):
                raise ValueError("a random 32+ character extraction callback secret is required")
        if self.mail_backend == "smtp" and not self.smtp_host:
            raise ValueError("SMTP host is required for the smtp mail backend")
        return self

    @property
    def admin_email_set(self) -> set[str]:
        return {value.strip().lower() for value in self.platform_admin_emails.split(",") if value}


@lru_cache
def get_settings() -> Settings:
    return Settings()
