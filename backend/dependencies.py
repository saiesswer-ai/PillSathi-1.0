"""FastAPI dependency container for PillSathi services and repository."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request

from backend.config import Settings
from backend.database.repository import PrescriptionRepository, create_repository
from backend.services.email import EmailService
from backend.services.plan_builder import PatientPlanBuilder
from backend.services.translation import TranslationService
from backend.services.vision import VisionService
from backend.services.voice import VoiceService


@dataclass
class AppContainer:
    settings: Settings
    repository: PrescriptionRepository
    vision_service: VisionService
    translation_service: TranslationService
    voice_service: VoiceService
    plan_builder: PatientPlanBuilder
    email_service: EmailService


def build_container(settings: Settings) -> AppContainer:
    """Wire centralized settings into repository and service instances."""
    return AppContainer(
        settings=settings,
        repository=create_repository(settings),
        vision_service=VisionService(settings),
        translation_service=TranslationService(settings),
        voice_service=VoiceService(settings),
        plan_builder=PatientPlanBuilder(),
        email_service=EmailService(settings),
    )


def get_container(request: Request) -> AppContainer:
    """FastAPI dependency returning the wired application container."""
    return request.app.state.container
