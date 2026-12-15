"""Resend email reminder service for PillSathi Daily Guide."""

from __future__ import annotations

import html
import logging
from typing import Iterable

import httpx

from backend.config import Settings
from backend.exceptions import ProviderUnavailableError
from backend.schemas.prescription import MedicationItem, PrescriptionRecord

logger = logging.getLogger(__name__)

_FOOD_LABELS: dict[str, str] = {
    "before_food": "Before food",
    "after_food": "After food",
    "with_food": "With food",
    "empty_stomach": "Empty stomach",
    "any_time": "Any time",
    "unspecified": "As directed",
}


def _select_morning_medications(medications: Iterable[MedicationItem]) -> tuple[list[MedicationItem], bool]:
    """Return morning-scheduled medicines, or all medicines if none are morning-specific."""
    med_list = list(medications)
    morning_meds = [med for med in med_list if med.schedule.morning.enabled]
    if morning_meds:
        return morning_meds, True
    return med_list, False


def _format_dose_summary(med: MedicationItem, morning_only: bool) -> str:
    unit = "capsule" if med.pillShape == "capsule" else "tablet"
    if morning_only and med.schedule.morning.enabled:
        count = med.schedule.morning.pillCount or 1
        unit_label = unit if count == 1 else f"{unit}s"
        return f"Morning: {count} {unit_label}"
    return med.dosage or med.timing or "As directed"


def _build_email_bodies(
    record: PrescriptionRecord,
    guide_url: str,
) -> tuple[str, str, str, int]:
    """Build subject, HTML body, plain-text body, and medicine count."""
    selected_meds, has_morning = _select_morning_medications(record.medications)
    patient_name = record.patientName.strip() or "Patient"
    heading = "Morning Medicine Reminder" if has_morning else "Today's Medicine Reminder"
    subject = f"PillSathi {heading} — {patient_name}"

    html_items: list[str] = []
    text_items: list[str] = []

    for idx, med in enumerate(selected_meds, start=1):
        med_title = f"{med.medicineName} {med.strength}".strip()
        dose_summary = _format_dose_summary(med, has_morning)
        food_label = _FOOD_LABELS.get(med.foodInstruction, "As directed")
        note = med.specialInstructions.strip()

        note_html = (
            f'<p style="margin:6px 0 0;color:#475569;font-size:14px;">'
            f'<strong>Note:</strong> {html.escape(note)}</p>'
            if note
            else ""
        )
        html_items.append(
            f'<li style="margin-bottom:14px;padding:14px 16px;border:1px solid #E2DDD3;'
            f'border-radius:10px;background:#FAF9F6;">'
            f'<div style="font-size:17px;font-weight:700;color:#0F2744;">'
            f'{idx}. {html.escape(med_title)}</div>'
            f'<div style="margin-top:6px;font-size:14px;color:#0D7377;font-weight:600;">'
            f'{html.escape(dose_summary)} &bull; {html.escape(food_label)}</div>'
            f'{note_html}'
            f'</li>'
        )

        text_line = f"{idx}. {med_title} — {dose_summary} ({food_label})"
        if note:
            text_line += f" | Note: {note}"
        text_items.append(text_line)

    if not html_items:
        html_items.append(
            '<li style="padding:12px;border:1px solid #E2DDD3;border-radius:10px;background:#FAF9F6;">'
            'Open your Daily Guide to view your verified medication schedule.</li>'
        )
        text_items.append("Open your Daily Guide to view your verified medication schedule.")

    safe_patient = html.escape(patient_name)
    safe_url = html.escape(guide_url, quote=True)
    safe_heading = html.escape(heading)

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background-color:#FAF9F6;font-family:Arial,Helvetica,sans-serif;color:#0F2744;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E2DDD3;border-radius:14px;padding:28px;">
    <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0D7377;">
      PillSathi Daily Guide
    </p>
    <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3;color:#0F2744;">
      {safe_heading}
    </h1>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">
      Hello <strong>{safe_patient}</strong>, here are your medicines to take this morning.
      After taking each medicine, open your Daily Guide to mark it as taken.
    </p>
    <ul style="list-style:none;margin:0 0 24px;padding:0;">
      {''.join(html_items)}
    </ul>
    <div style="text-align:center;margin:24px 0 18px;">
      <a href="{safe_url}"
         style="display:inline-block;background-color:#0D7377;color:#FFFFFF;text-decoration:none;
                font-size:16px;font-weight:700;padding:14px 28px;border-radius:10px;">
        Open Daily Guide &amp; Fill Tracker
      </a>
    </div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#64748B;word-break:break-all;">
      Direct link: <a href="{safe_url}" style="color:#0D7377;">{safe_url}</a>
    </p>
  </div>
</body>
</html>"""

    text_body = (
        f"PillSathi {heading}\n\n"
        f"Hello {patient_name},\n"
        f"Here are your medicines to take this morning:\n\n"
        + "\n".join(text_items)
        + f"\n\nOpen your Daily Guide to take your medicine and fill the tracker:\n{guide_url}\n"
    )

    return subject, html_body, text_body, len(selected_meds)


class EmailService:
    """Sends Daily Guide morning medication reminders via Resend."""

    RESEND_EMAILS_URL = "https://api.resend.com/emails"

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def send_daily_guide_reminder(
        self,
        record: PrescriptionRecord,
        *,
        to_email: str | None = None,
        daily_guide_url: str | None = None,
    ) -> dict[str, object]:
        """Send a morning medication reminder email with a link to the Daily Guide."""
        api_key = self._settings.resend_api_key
        if not api_key:
            raise ProviderUnavailableError(
                "Email reminders are not configured on the server (missing RESEND_API_KEY).",
                provider="resend",
                retryable=False,
            )

        recipient = (to_email or self._settings.reminder_to_email).strip()
        if not recipient:
            raise ProviderUnavailableError(
                "No recipient email address is configured for Daily Guide reminders.",
                provider="resend",
                retryable=False,
            )

        guide_url = (
            daily_guide_url or f"{self._settings.frontend_base_url}/daily-guide/{record.id}"
        ).strip()

        subject, html_body, text_body, medicine_count = _build_email_bodies(record, guide_url)

        payload = {
            "from": self._settings.resend_from_email or "PillSathi <onboarding@resend.dev>",
            "to": [recipient],
            "subject": subject,
            "html": html_body,
            "text": text_body,
        }

        try:
            async with httpx.AsyncClient(timeout=self._settings.ai_timeout_seconds) as client:
                response = await client.post(
                    self.RESEND_EMAILS_URL,
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    },
                    json=payload,
                )
        except httpx.HTTPError as exc:
            logger.warning(
                "Resend email request failed",
                extra={"prescription_id": record.id, "error": str(exc)},
            )
            raise ProviderUnavailableError(
                f"Failed to reach Resend email service: {exc}",
                provider="resend",
                retryable=True,
            ) from exc

        if response.status_code >= 400:
            detail = response.text[:300]
            logger.warning(
                "Resend API returned error",
                extra={
                    "prescription_id": record.id,
                    "status_code": response.status_code,
                    "detail": detail,
                },
            )
            raise ProviderUnavailableError(
                f"Resend email service returned status {response.status_code}: {detail}",
                provider="resend",
                upstream_status_code=response.status_code,
                retryable=response.status_code >= 500,
            )

        data = response.json()
        email_id = str(data.get("id", ""))
        logger.info(
            "Daily Guide reminder email sent",
            extra={
                "prescription_id": record.id,
                "email_id": email_id,
                "to": recipient,
                "medicine_count": medicine_count,
            },
        )
        return {
            "sent": True,
            "emailId": email_id,
            "to": recipient,
            "subject": subject,
            "medicineCount": medicine_count,
            "dailyGuideUrl": guide_url,
        }
