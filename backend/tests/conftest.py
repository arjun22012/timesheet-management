import os
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

os.environ["WORKFORCE_DATABASE_URL"] = "sqlite+pysqlite:///:memory:"

from app.config import Settings, get_settings
from app.database import Base, build_engine, get_db
from app.main import app
from app.models import User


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
        db.add(User(email="admin@platform.local", display_name="Platform Admin"))
        db.commit()

    def override_db() -> Generator[Session]:
        with testing_session() as session:
            yield session

    settings = Settings(
        environment="test",
        database_url="sqlite+pysqlite://",
        mail_outbox_path=tmp_path / "mail",
        document_storage_path=tmp_path / "uploads",
    )
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
