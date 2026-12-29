import os
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

os.environ["WORKFORCE_DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
os.environ.pop("DATABASE_URL", None)
# Isolate tests from developer .env SMTP / callback / session secrets.
os.environ["WORKFORCE_MAIL_BACKEND"] = "file"
os.environ["WORKFORCE_EXTRACTION_CALLBACK_SECRET"] = "local-development-only"
os.environ["WORKFORCE_SESSION_SECRET"] = "test-session-secret-at-least-32-chars!!"
os.environ.pop("WORKFORCE_SMTP_HOST", None)
os.environ.pop("WORKFORCE_SMTP_PASSWORD", None)
os.environ.pop("WORKFORCE_SMTP_USERNAME", None)
os.environ.pop("WORKFORCE_SMTP_FROM", None)

from app.config import Settings, get_settings
from app.database import Base, build_engine, get_db
from app.main import app
from app.models import User
from app.passwords import hash_password
from app.rate_limit import forgot_password_limiter, login_limiter


@pytest.fixture(autouse=True)
def _fresh_sign_in_limits() -> None:
    login_limiter._hits.clear()
    forgot_password_limiter._hits.clear()


@pytest.fixture
def engine(tmp_path: Path) -> Generator[Engine]:
    database = build_engine(f"sqlite+pysqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(database)
    yield database
    database.dispose()


@pytest.fixture
def client(engine: Engine, tmp_path: Path) -> Generator[TestClient]:
    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        db.add(
            User(
                email="admin@gftconnect.com",
                display_name="GFT Connect Super Admin",
                password_hash=hash_password("ChangeMe-GFT-Admin-2026!"),
            )
        )
        # Legacy fixture email still used by older lifecycle tests via X-User-Email.
        db.add(
            User(
                email="admin@platform.local",
                display_name="Platform Admin",
                password_hash=hash_password("legacy-admin-pass"),
            )
        )
        db.commit()

    def override_db() -> Generator[Session]:
        with testing_session() as session:
            yield session

    settings = Settings(
        environment="test",
        database_url="sqlite+pysqlite://",
        mail_backend="file",
        mail_outbox_path=tmp_path / "mail",
        document_storage_path=tmp_path / "uploads",
        frontend_url="http://127.0.0.1:5173",
        extraction_callback_secret="local-development-only",
        super_admin_email="admin@gftconnect.com",
        super_admin_password="ChangeMe-GFT-Admin-2026!",
        platform_admin_emails="admin@gftconnect.com,admin@platform.local",
        session_secret="test-session-secret-at-least-32-chars!!",
        seed_demo_data=False,
    )
    get_settings.cache_clear()
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
