"""Email reminder routes for the Daily Guide."""

from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from backend.dependencies import AppContainer, get_container
from backend.exceptions import PrescriptionNotFoundError, VerificationRequiredError
from backend.schemas.prescription import PrescriptionRecord

router = APIRouter(prefix="/api/prescriptions", tags=["Email"])


class SendDailyGuideEmailRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    toEmail: Optional[str] = Field(default=None, max_length=320)
    dailyGuideUrl: Optional[str] = Field(default=None, max_length=1000)
    prescription: Optional[PrescriptionRecord] = None


class SendDailyGuideEmailResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sent: bool
    emailId: str
    to: str
    subject: str
    medicineCount: int
    dailyGuideUrl: str


@router.post("/{prescription_id}/send-daily-guide-email", response_model=SendDailyGuideEmailResponse)
async def send_daily_guide_email(
    prescription_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
    payload: SendDailyGuideEmailRequest | None = None,
) -> SendDailyGuideEmailResponse:
    """Send a morning medicine reminder email with a link to the Daily Guide."""
    body = payload or SendDailyGuideEmailRequest()

    record = await container.repository.get_prescription(prescription_id)
    if record is None:
        if body.prescription is not None and body.prescription.id == prescription_id:
            record = body.prescription
        else:
            raise PrescriptionNotFoundError(
                f'Prescription "{prescription_id}" not found.'
            )

    if not record.verified or record.status != "verified":
        raise VerificationRequiredError(
            "Daily Guide reminder emails can only be sent for clinician-verified prescriptions."
        )

    result = await container.email_service.send_daily_guide_reminder(
        record,
        to_email=body.toEmail,
        daily_guide_url=body.dailyGuideUrl,
    )
    return SendDailyGuideEmailResponse(**result)
