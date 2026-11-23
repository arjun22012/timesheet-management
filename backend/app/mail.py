import smtplib
from dataclasses import dataclass
from datetime import UTC, datetime
from email.message import EmailMessage
from pathlib import Path

from fastapi import HTTPException, status

from app.config import Settings


@dataclass(frozen=True)
class Mail:
    recipient: str
    subject: str
    text: str


class Mailer:
    def __init__(self, settings: Settings):
        self.settings = settings

    def send(self, mail: Mail) -> str | None:
        if self.settings.mail_backend == "file":
            return self._write_preview(mail)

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
        try:
            if self.settings.smtp_starttls:
                with smtplib.SMTP(self.settings.smtp_host, self.settings.smtp_port, timeout=20) as client:
                    client.ehlo()
                    client.starttls()
                    client.ehlo()
                    self._login(client)
                    client.send_message(message)
            else:
                with smtplib.SMTP_SSL(
                    self.settings.smtp_host, self.settings.smtp_port, timeout=20
                ) as client:
                    self._login(client)
                    client.send_message(message)
        except Exception as exc:  # noqa: BLE001 - surface provider errors to operators
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to send email via SMTP: {exc}",
            ) from exc
        return None

    def _login(self, client: smtplib.SMTP) -> None:
        if self.settings.smtp_username and self.settings.smtp_password:
            client.login(self.settings.smtp_username, self.settings.smtp_password)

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
