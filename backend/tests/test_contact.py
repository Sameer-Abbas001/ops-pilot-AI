import smtplib
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api.routes import contact


app = FastAPI()
app.include_router(contact.router, prefix="/contact")
client = TestClient(app)
message = {
    "name": "Test operator",
    "email": "operator@example.com",
    "topic": "Bug report",
    "message": "Synthetic contact message.",
}


def test_unconfigured_contact_does_not_claim_delivery(monkeypatch):
    monkeypatch.setattr(contact.settings, "CONTACT_SMTP_HOST", "")
    connect = Mock()
    monkeypatch.setattr(contact.smtplib, "SMTP", connect)

    response = client.post("/contact", json=message)

    assert response.status_code == 503
    connect.assert_not_called()


def test_contact_rejects_empty_message_and_unknown_topic():
    response = client.post("/contact", json={**message, "topic": "Unsupported", "message": "   "})
    assert response.status_code == 422


def test_contact_reports_success_only_after_smtp_acceptance(monkeypatch):
    monkeypatch.setattr(contact.settings, "CONTACT_SMTP_HOST", "relay.example.com")
    monkeypatch.setattr(contact.settings, "CONTACT_EMAIL_FROM", "support@example.com")
    monkeypatch.setattr(contact.settings, "CONTACT_EMAIL_TO", "maintainer@example.com")
    monkeypatch.setattr(contact.settings, "CONTACT_SMTP_SECURITY", "starttls")
    monkeypatch.setattr(contact.settings, "CONTACT_SMTP_USERNAME", "smtp_user")
    monkeypatch.setattr(contact.settings, "CONTACT_SMTP_PASSWORD", SecretStr("test-secret"))
    smtp = Mock()
    monkeypatch.setattr(contact.smtplib, "SMTP", Mock(return_value=smtp))

    response = client.post("/contact", json=message)

    assert response.status_code == 200
    assert response.json() == {"sent": True}
    assert [call[0] for call in smtp.method_calls] == ["starttls", "login", "send_message", "close"]
    email = smtp.send_message.call_args.args[0]
    assert email["Reply-To"] == "operator@example.com"
    assert email["To"] == "maintainer@example.com"
    assert "Synthetic contact message." in email.get_content()

    smtp.send_message.side_effect = smtplib.SMTPDataError(451, b"temporary failure")
    assert client.post("/contact", json=message).status_code == 502
