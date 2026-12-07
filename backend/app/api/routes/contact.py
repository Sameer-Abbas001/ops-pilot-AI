from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, EmailStr, Field

from logger import logger
from settings import settings

router = APIRouter()


class ContactMessage(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)
    email: EmailStr = Field(max_length=254)
    topic: Literal["Integration help", "Bug report", "Feature request", "Production readiness"]
    message: str = Field(min_length=1, max_length=4000)


@router.post("")
def send_contact_message(payload: ContactMessage) -> dict[str, bool]:
    host = settings.CONTACT_SMTP_HOST.strip()
    sender = settings.CONTACT_EMAIL_FROM.strip()
    recipient = settings.CONTACT_EMAIL_TO.strip()
    username = settings.CONTACT_SMTP_USERNAME
    password = settings.CONTACT_SMTP_PASSWORD.get_secret_value()
    security = settings.CONTACT_SMTP_SECURITY
    if not all((host, sender, recipient)) or bool(username) != bool(password) or (username and security == "none"):
        raise HTTPException(503, "Email delivery is unavailable. You can open your email app to send your message.")

    email = EmailMessage()
    email["From"] = sender
    email["To"] = recipient
    email["Reply-To"] = str(payload.email)
    email["Subject"] = f"Ops-Pilot contact | {payload.topic}"
    email.set_content(f"Name: {payload.name}\nReply email: {payload.email}\n\n{payload.message}")

    try:
        context = ssl.create_default_context()
        if security == "ssl":
            smtp = smtplib.SMTP_SSL(host, settings.CONTACT_SMTP_PORT, timeout=8, context=context)
        else:
            smtp = smtplib.SMTP(host, settings.CONTACT_SMTP_PORT, timeout=8)
        try:
            if security == "starttls":
                smtp.starttls(context=context)
            if username:
                smtp.login(username, password)
            smtp.send_message(email, from_addr=sender, to_addrs=[recipient])
        finally:
            smtp.close()
    except OSError as exc:
        logger.warning("Contact delivery failed (%s)", type(exc).__name__)
        raise HTTPException(502, "The mail server did not accept the message. Try again or open your email app.") from exc

    return {"sent": True}
