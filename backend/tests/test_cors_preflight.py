"""Browser CORS preflight must allow timesheet Save draft headers."""

from fastapi.testclient import TestClient

from app.main import settings as app_settings


def test_options_put_entries_allows_if_match(client: TestClient) -> None:
    origin = app_settings.allowed_cors_origins[0]
    path = "/api/v1/t/gft/timesheets/4c2efeae-c048-4a89-aade-1edbdcb6ea60/entries"
    response = client.options(
        path,
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "authorization,content-type,if-match",
        },
    )
    assert response.status_code == 200, response.text
    allow_headers = response.headers.get("access-control-allow-headers", "").lower()
    assert "if-match" in allow_headers
    allow_methods = response.headers.get("access-control-allow-methods", "").upper()
    assert "PUT" in allow_methods
    assert response.headers.get("access-control-allow-origin") == origin


def test_options_timesheet_setups_allows_pages_peek_origin(client: TestClient) -> None:
    path = "/api/v1/t/gft-demo/timesheet-setups"
    peek = "https://185e244e.gft-connect.pages.dev"
    response = client.options(
        path,
        headers={
            "Origin": peek,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type,x-user-email",
        },
    )
    assert response.status_code == 200, response.text
    assert response.headers.get("access-control-allow-origin") == peek
    allow_methods = response.headers.get("access-control-allow-methods", "").upper()
    assert "POST" in allow_methods
