from functools import lru_cache
import os
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env", ".env.local", "../.env.local"),
        env_prefix="WORKFORCE_",
        extra="ignore",
    )

    environment: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://workforce:workforce@localhost:5432/workforce"
    frontend_url: str = "http://localhost:5173"
    # Comma-separated extra browser origins (Cloudflare Pages preview URLs, etc.).
    cors_origins: str = ""
    # Legacy flag: when true, X-User-Email is still accepted after a password login session.
    # Password login is always available. Set false in production to require Bearer session tokens only.
    dev_auth_enabled: bool = True
    platform_admin_emails: str = "admin@gftconnect.com"
    super_admin_email: str = "admin@gftconnect.com"
    super_admin_password: str = "ChangeMe-GFT-Admin-2026!"
    super_admin_name: str = "GFT Connect Super Admin"
    session_secret: str = "local-development-session-secret-change-me"
    session_ttl_hours: int = 12
    seed_demo_data: bool = False
    mail_backend: Literal["file", "smtp", "resend", "brevo", "webhook"] = "file"
    mail_outbox_path: Path = Path("var/mail")
    document_storage_backend: Literal["local", "s3"] = "local"
    document_storage_path: Path = Path("var/uploads")
    document_s3_bucket: str | None = None
    document_s3_endpoint: str | None = None
    document_s3_region: str | None = None
    # Hard limit: files 5 MB or larger are rejected.
    document_max_bytes: int = 5 * 1024 * 1024
    extraction_callback_secret: str = "local-development-only"
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    # Visible From: address (defaults to smtp_username).
    smtp_from: str | None = None
    # true = STARTTLS (port 587), false = SMTP_SSL (port 465).
    smtp_starttls: bool = True
    # HTTPS transactional mail (recommended on Railway / cloud hosts where SMTP is blocked).
    resend_api_key: str | None = None
    # Brevo (Sendinblue): free sender verification by email code — no custom domain required.
    brevo_api_key: str | None = None
    # Generic HTTPS mail relay (e.g. Google Apps Script Web App that sends via Gmail).
    mail_webhook_url: str | None = None
    mail_webhook_secret: str | None = None
    invitation_ttl_hours: int = 48
    password_reset_ttl_hours: int = 2
    app_name: str = "GFT Connect"

    @model_validator(mode="after")
    def apply_neon_database_url(self) -> "Settings":
        # Prefer an explicit WORKFORCE_DATABASE_URL. Fall back to Neon DATABASE_URL
        # only when the configured value is still the localhost Postgres default.
        explicit = os.getenv("WORKFORCE_DATABASE_URL")
        neon_url = os.getenv("DATABASE_URL")
        if explicit:
            object.__setattr__(self, "database_url", self._normalize_database_url(explicit))
            return self
        if neon_url and (
            "localhost" in self.database_url or "workforce:workforce@" in self.database_url
        ):
            object.__setattr__(self, "database_url", self._normalize_database_url(neon_url))
        return self

    @staticmethod
    def _normalize_database_url(raw: str) -> str:
        converted = raw.strip().strip('"').strip("'")
        # Fix common paste mistakes: postgresql+psycopg://postgresql://…
        while "postgresql+psycopg://postgresql://" in converted:
            converted = converted.replace(
                "postgresql+psycopg://postgresql://", "postgresql+psycopg://", 1
            )
        while converted.startswith("postgresql://postgresql://"):
            converted = "postgresql://" + converted.removeprefix("postgresql://postgresql://")
        if converted.startswith("postgresql://"):
            converted = "postgresql+psycopg://" + converted.removeprefix("postgresql://")
        return converted

    @model_validator(mode="after")
    def secure_production_defaults(self) -> "Settings":
        if self.environment == "production":
            if self.super_admin_password in {
                "ChangeMe-GFT-Admin-2026!",
                "changeme",
                "password",
            }:
                raise ValueError("Set a strong WORKFORCE_SUPER_ADMIN_PASSWORD for production")
            if self.session_secret in {
                "local-development-session-secret-change-me",
                "local-development-only",
            } or len(self.session_secret) < 32:
                raise ValueError("WORKFORCE_SESSION_SECRET must be a random 32+ character value")
            if self.mail_backend == "file":
                raise ValueError("file mail backend is development-only")
            if self.document_storage_backend == "local":
                raise ValueError("local document storage is development-only")
            if self.document_storage_backend == "s3" and not (
                self.document_s3_bucket or os.getenv("AWS_S3_BUCKET")
            ):
                raise ValueError("WORKFORCE_DOCUMENT_S3_BUCKET is required for S3 document storage")
            if (
                self.extraction_callback_secret == "local-development-only"
                or len(self.extraction_callback_secret) < 32
            ):
                raise ValueError("a random 32+ character extraction callback secret is required")
        if self.mail_backend == "smtp":
            if not self.smtp_host:
                raise ValueError("SMTP host is required for the smtp mail backend")
            if not (self.smtp_from or self.smtp_username):
                raise ValueError("Set WORKFORCE_SMTP_FROM or WORKFORCE_SMTP_USERNAME for outbound mail")
        if self.mail_backend == "resend":
            if not (self.resend_api_key or "").strip():
                raise ValueError("WORKFORCE_RESEND_API_KEY is required for the resend mail backend")
            if not (self.smtp_from or self.smtp_username):
                raise ValueError("Set WORKFORCE_SMTP_FROM (or USERNAME) as the Resend From address")
        if self.mail_backend == "brevo":
            if not (self.brevo_api_key or "").strip():
                raise ValueError("WORKFORCE_BREVO_API_KEY is required for the brevo mail backend")
            if not (self.smtp_from or self.smtp_username):
                raise ValueError("Set WORKFORCE_SMTP_FROM to your verified Brevo sender email")
        if self.mail_backend == "webhook":
            if not (self.mail_webhook_url or "").strip():
                raise ValueError("WORKFORCE_MAIL_WEBHOOK_URL is required for the webhook mail backend")
        return self

    @property
    def admin_email_set(self) -> set[str]:
        values = {value.strip().lower() for value in self.platform_admin_emails.split(",") if value}
        values.add(self.super_admin_email.strip().lower())
        return values

    @property
    def allowed_cors_origins(self) -> list[str]:
        origins = {self.frontend_url.strip().rstrip("/")}
        for value in self.cors_origins.split(","):
            cleaned = value.strip().rstrip("/")
            if cleaned:
                origins.add(cleaned)
        return sorted(origins)


@lru_cache
def get_settings() -> Settings:
    return Settings()
