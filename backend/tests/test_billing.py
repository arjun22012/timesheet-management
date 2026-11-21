import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from app.billing_models import (
    CreditNote,
    CreditNoteLine,
    Invoice,
    InvoiceDocument,
    InvoiceSource,
    PaymentAllocation,
    PaymentReversal,
)
from app.workforce_models import Document
from tests.test_operational_onboarding import seed_tenant
from tests.test_timesheets import accept_worker_invitation, setup_timesheet_chain


def approve_timesheet(client: TestClient, chain: dict[str, str]) -> str:
    admin_headers = {"X-User-Email": chain["admin_email"]}
    invited = client.post(
        f"/api/v1/t/timeco/timesheet-setups/{chain['setup_id']}/invite",
        json={"display_name": "Billing Worker"},
        headers=admin_headers,
    )
    accept_worker_invitation(client, invited.json()["invitation_preview"])
    worker = {"X-User-Email": "worker@timeco.co.uk"}
    period = client.post(
        "/api/v1/t/timeco/timesheets/periods",
        json={"setup_id": chain["setup_id"], "anchor_date": "2026-07-06"},
        headers=worker,
    ).json()
    entries = [
        {
            "work_date": f"2026-07-{day:02d}",
            "regular_minutes": 480,
            "overtime_minutes": 0,
            "other_minutes": 0,
            "description": "Billable delivery",
            "project_code": "BILL",
        }
        for day in range(6, 11)
    ]
    saved = client.put(
        f"/api/v1/t/timeco/timesheets/{period['id']}/entries",
        json={"entries": entries},
        headers={**worker, "If-Match": '"1"'},
    ).json()
    submitted = client.post(
        f"/api/v1/t/timeco/timesheets/{period['id']}/submit",
        headers={**worker, "If-Match": f'"{saved["etag"]}"'},
    ).json()
    client_review = client.post(
        f"/api/v1/t/timeco/timesheets/{period['id']}/versions/{submitted['version']['id']}/review",
        json={"decision": "APPROVE", "comment": "Client approved"},
        headers={
            "X-User-Email": "client-reviewer@timeco.co.uk",
            "If-Match": f'"{submitted["etag"]}"',
        },
    ).json()
    approved = client.post(
        f"/api/v1/t/timeco/timesheets/{period['id']}/versions/{submitted['version']['id']}/review",
        json={"decision": "APPROVE", "comment": "Employer approved"},
        headers={
            "X-User-Email": "approver@timeco.co.uk",
            "If-Match": f'"{client_review["etag"]}"',
        },
    )
    assert approved.status_code == 200
    return approved.json()["version"]["id"]


def configure_billing(
    client: TestClient,
    chain: dict[str, str],
) -> str:
    headers = {"X-User-Email": chain["admin_email"]}
    entity = client.post(
        "/api/v1/t/timeco/legal-entities",
        json={
            "code": "UK01",
            "registered_name": "Timeco Services Ltd",
            "registration_number": "SYNTH-100",
            "jurisdiction": "GB",
            "tax_identifier": "GB-SYNTH",
            "address_line1": "1 Billing Square",
            "city": "London",
            "postal_code": "EC1A 1AA",
            "country": "GB",
            "base_currency": "GBP",
        },
        headers=headers,
    )
    assert entity.status_code == 201
    entity_id = entity.json()["id"]
    settings = client.post(
        "/api/v1/t/timeco/invoice-settings",
        json={
            "legal_entity_id": entity_id,
            "invoice_prefix": "INV",
            "credit_prefix": "CN",
            "default_payment_terms_days": 30,
            "bank_instructions": "Synthetic bank instructions",
        },
        headers=headers,
    )
    assert settings.status_code == 201
    terms = client.post(
        "/api/v1/t/timeco/billing-terms",
        json={
            "project_id": chain["project_id"],
            "legal_entity_id": entity_id,
            "currency": "GBP",
            "payment_terms_days": 30,
            "tax_rate_basis_points": 2000,
            "purchase_order_reference": "PO-100",
            "billing_recipient_email": "billing@example.com",
        },
        headers=headers,
    )
    assert terms.status_code == 201
    for rate_type, amount in (
        ("REGULAR", 10000),
        ("OVERTIME", 15000),
        ("OTHER", 8000),
    ):
        rate = client.post(
            "/api/v1/t/timeco/billing-rates",
            json={
                "worker_project_assignment_id": chain["assignment_id"],
                "rate_type": rate_type,
                "amount_minor": amount,
                "currency": "GBP",
                "effective_start": "2026-01-01",
                "effective_end": "2026-12-31",
            },
            headers=headers,
        )
        assert rate.status_code == 201
    return entity_id


def test_invoice_issue_credit_payment_allocation_and_reversal(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    version_id = approve_timesheet(client, chain)
    entity_id = configure_billing(client, chain)
    headers = {"X-User-Email": chain["admin_email"]}
    eligible = client.get(
        f"/api/v1/t/timeco/invoice-sources/eligible?project_id={chain['project_id']}",
        headers=headers,
    )
    assert eligible.status_code == 200
    assert any(item["version_id"] == version_id for item in eligible.json())

    draft = client.post(
        "/api/v1/t/timeco/invoices/drafts",
        json={
            "legal_entity_id": entity_id,
            "project_id": chain["project_id"],
            "timesheet_version_ids": [version_id],
            "adjustment_minor": -1000,
            "adjustment_reason": "Synthetic service adjustment",
        },
        headers=headers,
    )
    assert draft.status_code == 201, draft.text
    invoice = draft.json()
    assert invoice["subtotal_minor"] == 400000
    assert invoice["tax_minor"] == 80000
    assert invoice["total_minor"] == 479000
    assert len(invoice["lines"]) == 1

    duplicate = client.post(
        "/api/v1/t/timeco/invoices/drafts",
        json={
            "legal_entity_id": entity_id,
            "project_id": chain["project_id"],
            "timesheet_version_ids": [version_id],
        },
        headers=headers,
    )
    assert duplicate.status_code == 409

    submitted = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/submit-review",
        headers={**headers, "If-Match": f'"{invoice["etag"]}"'},
    ).json()
    stale = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/review",
        json={"decision": "APPROVE", "comment": "Accounts checked"},
        headers={**headers, "If-Match": f'"{invoice["etag"]}"'},
    )
    assert stale.status_code == 409
    approved = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/review",
        json={"decision": "APPROVE", "comment": "Accounts checked"},
        headers={**headers, "If-Match": f'"{submitted["etag"]}"'},
    ).json()
    issued = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/issue",
        headers={**headers, "If-Match": f'"{approved["etag"]}"'},
    )
    assert issued.status_code == 200, issued.text
    issued_invoice = issued.json()
    assert issued_invoice["status"] == "ISSUED"
    assert issued_invoice["invoice_number"].startswith("INV-")
    assert issued_invoice["snapshot"]["total_minor"] == 479000

    artifact = client.get(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/artifact",
        headers=headers,
    )
    assert artifact.status_code == 200
    assert artifact.content.startswith(b"%PDF-1.4")
    sent = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/send",
        headers=headers,
    )
    assert sent.status_code == 200
    history = client.get(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/history",
        headers=headers,
    ).json()
    assert [item["action"] for item in history] == [
        "DRAFT_CREATED",
        "SUBMIT_REVIEW",
        "REVIEW_APPROVED",
        "ISSUE",
        "SEND",
    ]

    payment = client.post(
        "/api/v1/t/timeco/payments",
        json={
            "client_id": chain["client_id"],
            "received_date": "2026-07-31",
            "currency": "GBP",
            "amount_minor": 200000,
            "method": "BANK_TRANSFER",
            "external_reference": "SYNTH-PAY-1",
        },
        headers=headers,
    )
    assert payment.status_code == 201
    allocated = client.post(
        f"/api/v1/t/timeco/payments/{payment.json()['id']}/allocations",
        json={"allocations": [{"invoice_id": invoice["id"], "amount_minor": 200000}]},
        headers=headers,
    )
    assert allocated.status_code == 200
    assert allocated.json()["remaining_minor"] == 0
    partial = client.get(
        f"/api/v1/t/timeco/invoices/{invoice['id']}",
        headers=headers,
    ).json()
    assert partial["status"] == "PARTIALLY_PAID"
    assert partial["outstanding_minor"] == 279000

    credit = client.post(
        f"/api/v1/t/timeco/invoices/{invoice['id']}/credit-notes",
        json={
            "reason": "Service credit",
            "invoice_line_id": issued_invoice["lines"][0]["id"],
            "net_minor": 50000,
            "tax_minor": 10000,
        },
        headers=headers,
    )
    assert credit.status_code == 201
    assert credit.json()["credit_number"].startswith("CN-")
    after_credit = client.get(
        f"/api/v1/t/timeco/invoices/{invoice['id']}",
        headers=headers,
    ).json()
    assert after_credit["outstanding_minor"] == 219000

    reversed_payment = client.post(
        f"/api/v1/t/timeco/payments/{payment.json()['id']}/reverse",
        json={"reason": "Bank returned funds"},
        headers=headers,
    )
    assert reversed_payment.status_code == 200
    assert reversed_payment.json()["payment"]["status"] == "REVERSED"
    after_reversal = client.get(
        f"/api/v1/t/timeco/invoices/{invoice['id']}",
        headers=headers,
    ).json()
    assert after_reversal["outstanding_minor"] == 419000
    outstanding = client.get("/api/v1/t/timeco/accounts/outstanding", headers=headers)
    assert outstanding.status_code == 200
    assert outstanding.json()[0]["outstanding_minor"] == 419000
    payment_history = client.get("/api/v1/t/timeco/payments/history", headers=headers)
    assert payment_history.status_code == 200
    assert payment_history.json()[0]["reversal"]["reason"] == "Bank returned funds"

    with Session(engine) as db:
        assert (
            db.scalar(
                select(func.count(InvoiceSource.id)).where(InvoiceSource.tenant_id.is_not(None))
            )
            == 5
        )
        assert db.scalar(select(InvoiceDocument))
        document = db.scalar(select(Document).where(Document.document_type == "INVOICE_PDF"))
        assert document is not None
        assert db.scalar(select(CreditNote))
        credit_line = db.scalar(select(CreditNoteLine))
        assert credit_line
        assert credit_line.invoice_line_id == uuid.UUID(issued_invoice["lines"][0]["id"])
        assert db.scalar(select(PaymentAllocation))
        assert db.scalar(select(PaymentReversal))
        stored = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(invoice["id"])))
        assert stored is not None
        assert stored.snapshot["total_minor"] == 479000


def test_billing_permissions_tenant_isolation_and_database_guards(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    denied = client.get(
        "/api/v1/t/timeco/legal-entities",
        headers={"X-User-Email": "client-reviewer@timeco.co.uk"},
    )
    assert denied.status_code == 403
    configure_billing(client, chain)
    seed_tenant(engine, "other-billing", "admin@other-billing.test")
    isolated = client.get(
        "/api/v1/t/other-billing/invoices",
        headers={"X-User-Email": "admin@other-billing.test"},
    )
    assert isolated.status_code == 200
    assert isolated.json() == []

    migration = (
        Path(__file__).parents[1] / "migrations" / "versions" / "0006_accounts_billing.py"
    ).read_text(encoding="utf-8")
    assert "FORCE ROW LEVEL SECURITY" in migration
    assert "issued invoice financial contents are immutable" in migration
    assert "financial history is append-only" in migration
    assert "payments may only transition from posted to reversed" in migration
    assert "DEFERRABLE INITIALLY DEFERRED" in migration
    api = (Path(__file__).parents[1] / "app" / "billing_api.py").read_text(encoding="utf-8")
    assert ".with_for_update()" in api
    assert ".order_by(Invoice.id)" in api
