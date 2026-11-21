from collections.abc import Generator

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def build_engine(database_url: str | None = None) -> Engine:
    url = database_url or get_settings().database_url
    engine = create_engine(url, pool_pre_ping=True)
    if url.startswith("sqlite"):
        event.listen(
            engine, "connect", lambda connection, _: connection.execute("PRAGMA foreign_keys=ON")
        )
    return engine


engine = build_engine()
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def get_db() -> Generator[Session]:
    with SessionLocal() as session:
        yield session


def set_tenant_context(session: Session, tenant_id: str) -> None:
    """Set transaction-local RLS context. PostgreSQL resets it automatically on commit."""
    if session.bind is not None and session.bind.dialect.name == "postgresql":
        session.connection().exec_driver_sql(
            "SELECT set_config('app.current_tenant_id', %s, true)", (tenant_id,)
        )
