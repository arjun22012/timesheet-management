import json
import smtplib
import socket
import ssl
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from email.message import EmailMessage
from pathlib import Path

from fastapi import HTTPException, status

from app.config import Settings


class _ForceIPv4:
    """Temporarily force AF_INET lookups (Railway often lacks IPv6 routes)."""

    def __enter__(self) -> "_ForceIPv4":
        self._original = socket.getaddrinfo

        def ipv4_only(
            host: str | None,
            port: str | int | None,
            family: int = 0,
            type: int = 0,
            proto: int = 0,
            flags: int = 0,
        ):  # noqa: A002 - match socket.getaddrinfo signature
            return self._original(host, port, socket.AF_INET, type, proto, flags)

        socket.getaddrinfo = ipv4_only  # type: ignore[assignment]
        return self

    def __exit__(self, *args: object) -> None:
        socket.getaddrinfo = self._original  # type: ignore[assignment]


@dataclass(frozen=True)
class Mail:
    recipient: str
    subject: str
    text: str


@dataclass(frozen=True)
class MailDelivery:
    """Outcome of an outbound mail attempt."""

    sent: bool
    preview_path: str | None = None
    error: str | None = None


class Mailer:
    def __init__(self, settings: Settings):
        self.settings = settings

    def send(self, mail: Mail) -> str | None:
        """Send mail or raise HTTPException. Returns local preview path for file backend."""
        result = self.deliver(mail, raise_on_error=True)
        return result.preview_path

    def deliver(self, mail: Mail, *, raise_on_error: bool = False) -> MailDelivery:
        """Best-effort send. Optionally raise; otherwise return error details."""
        if self.settings.mail_backend == "file":
            return MailDelivery(sent=True, preview_path=self._write_preview(mail))

        try:
            backend = self.settings.mail_backend
            if backend == "resend":
                self._send_resend(mail)
            elif backend == "brevo":
                self._send_brevo(mail)
            elif backend == "webhook":
                self._send_webhook(mail)
            else:
                self._send_smtp(mail)
            return MailDelivery(sent=True)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - surface provider errors to operators
            detail = f"Failed to send email via {self.settings.mail_backend}: {exc}"
            if raise_on_error:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=detail,
                ) from exc
            return MailDelivery(sent=False, error=detail)

    def _send_smtp(self, mail: Mail) -> None:
        message = EmailMessage()
        sender = (self.settings.smtp_from or self.settings.smtp_username or "").strip()
        if not sender:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing SMTP from address)",
            )
        message["From"] = f"{self.settings.app_name} <{sender}>"
        message["To"] = mail.recipient
        message["Subject"] = mail.subject
        message.set_content(mail.text)
        assert self.settings.smtp_host is not None

        username = (self.settings.smtp_username or "").strip()
        # Gmail app passwords are often pasted with spaces.
        password = (self.settings.smtp_password or "").replace(" ", "")
        context = ssl.create_default_context()
        host = self.settings.smtp_host
        port = self.settings.smtp_port
        last_error: Exception | None = None

        attempts: list[tuple[str, int, bool]] = []
        if self.settings.smtp_starttls:
            attempts.append((host, port, True))
            # Fallback used by many cloud hosts when 587 is filtered.
            if port == 587:
                attempts.append((host, 465, False))
        else:
            attempts.append((host, port, False))

        for attempt_host, attempt_port, use_starttls in attempts:
            try:
                with _ForceIPv4():
                    if use_starttls:
                        with smtplib.SMTP(attempt_host, attempt_port, timeout=30) as client:
                            client.ehlo()
                            client.starttls(context=context)
                            client.ehlo()
                            if username and password:
                                client.login(username, password)
                            client.send_message(message)
                    else:
                        with smtplib.SMTP_SSL(
                            attempt_host, attempt_port, timeout=30, context=context
                        ) as client:
                            if username and password:
                                client.login(username, password)
                            client.send_message(message)
                return
            except Exception as exc:  # noqa: BLE001 - try next transport
                last_error = exc
                continue
        assert last_error is not None
        raise last_error

    def _send_resend(self, mail: Mail) -> None:
        api_key = (self.settings.resend_api_key or "").strip()
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing WORKFORCE_RESEND_API_KEY)",
            )
        sender = (self.settings.smtp_from or self.settings.smtp_username or "").strip()
        if not sender:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing From address)",
            )
        payload = {
            "from": f"{self.settings.app_name} <{sender}>",
            "to": [mail.recipient],
            "subject": mail.subject,
            "text": mail.text,
        }
        request = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                # Some edge WAFs reject the default Python-urllib user agent (CF 1010).
                "User-Agent": f"{self.settings.app_name}/1.0 (+https://gft-connect.pages.dev)",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.status >= 300:
                    body = response.read().decode("utf-8", errors="replace")
                    raise RuntimeError(f"Resend HTTP {response.status}: {body}")
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Resend HTTP {exc.code}: {body}") from exc

    def _send_brevo(self, mail: Mail) -> None:
        """Brevo HTTPS API — verified sender email only; no custom domain required."""
        api_key = (self.settings.brevo_api_key or "").strip()
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing WORKFORCE_BREVO_API_KEY)",
            )
        sender = (self.settings.smtp_from or self.settings.smtp_username or "").strip()
        if not sender:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing From address)",
            )
        payload = {
            "sender": {"name": self.settings.app_name, "email": sender},
            "to": [{"email": mail.recipient}],
            "subject": mail.subject,
            "textContent": mail.text,
        }
        request = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": f"{self.settings.app_name}/1.0 (+https://gft-connect.pages.dev)",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.status >= 300:
                    body = response.read().decode("utf-8", errors="replace")
                    raise RuntimeError(f"Brevo HTTP {response.status}: {body}")
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Brevo HTTP {exc.code}: {body}") from exc

    def _send_webhook(self, mail: Mail) -> None:
        """POST JSON to a relay (e.g. Google Apps Script Web App using GmailApp)."""
        url = (self.settings.mail_webhook_url or "").strip()
        if not url:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Outbound mail is not configured (missing WORKFORCE_MAIL_WEBHOOK_URL)",
            )
        sender = (self.settings.smtp_from or self.settings.smtp_username or "").strip()
        payload: dict[str, object] = {
            "to": mail.recipient,
            "subject": mail.subject,
            "text": mail.text,
            "from": sender or None,
            "app": self.settings.app_name,
        }
        secret = (self.settings.mail_webhook_secret or "").strip()
        if secret:
            payload["secret"] = secret
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": f"{self.settings.app_name}/1.0 (+https://gft-connect.pages.dev)",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                if response.status >= 300:
                    body = response.read().decode("utf-8", errors="replace")
                    raise RuntimeError(f"Mail webhook HTTP {response.status}: {body}")
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Mail webhook HTTP {exc.code}: {body}") from exc

    def _write_preview(self, mail: Mail) -> str:
        outbox = Path(self.settings.mail_outbox_path)
        outbox.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        safe_recipient = "".join(char if char.isalnum() else "_" for char in mail.recipient)
        path = outbox / f"{timestamp}-{safe_recipient}.eml"
        path.write_text(
            f"To: {mail.recipient}\nSubject: {mail.subject}\n\n{mail.text}\n",
            encoding="utf-8",
        )
        return str(path)
