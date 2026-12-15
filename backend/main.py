"""FastAPI application entry point for the PillSathi backend."""

from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from pathlib import Path
import sys

# Ensure repository root is importable when running `uvicorn main:app` from `backend/`.
_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.config import Settings, configure_logging, get_settings
from backend.database.repository import SupabasePrescriptionRepository
from backend.dependencies import build_container
from backend.exceptions import PillSathiError
from backend.routes import (
    audio_router,
    caregiver_router,
    email_router,
    prescriptions_router,
    translation_router,
    upload_router,
    verification_router,
)
from backend.schemas.prescription import HealthCheckResponse, ProviderDiagnostics

logger = logging.getLogger(__name__)


def _log_startup_diagnostics(cfg: Settings) -> None:
    diagnostics = cfg.get_startup_diagnostics()
    logger.info("Startup credential diagnostics", extra=diagnostics)
    if cfg.supabase_enabled and not diagnostics["supabaseServiceRoleKeyPrivileged"]:
        logger.warning(
            "SUPABASE_SERVICE_ROLE_KEY is not a privileged server secret or service_role JWT; "
            "private Storage uploads and RLS-protected tables will be rejected.",
            extra={
                "key_kind": diagnostics["supabaseServiceRoleKeyKind"],
                "bucket": diagnostics["supabaseStorageBucket"],
            },
        )


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the PillSathi FastAPI application."""
    cfg = settings or get_settings()
    configure_logging(cfg)
    _log_startup_diagnostics(cfg)

    application = FastAPI(
        title="PillSathi Healthcare Accessibility API",
        version="0.1.0",
        description=(
            "Clinician-verified prescription extraction, localization, and spoken "
            "medication guidance backend."
        ),
    )

    application.state.container = build_container(cfg)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.middleware("http")
    async def structured_request_logging(request: Request, call_next):
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        logger.info(
            "HTTP request processed",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            },
        )
        return response

    @application.exception_handler(PillSathiError)
    async def handle_pillsathi_error(_request: Request, exc: PillSathiError) -> JSONResponse:
        logger.warning(
            "Domain error raised",
            extra={
                "error_code": exc.error_code,
                "status_code": exc.status_code,
                "provider": exc.provider,
                "detail": exc.message,
            },
        )
        content: dict[str, object] = {
            "detail": exc.message,
            "errorCode": exc.error_code,
        }
        if exc.provider:
            content["provider"] = exc.provider
        if exc.upstream_status_code is not None:
            content["upstreamStatusCode"] = exc.upstream_status_code
        if exc.request_id:
            content["requestId"] = exc.request_id
        if exc.retryable is not None:
            content["retryable"] = exc.retryable
        return JSONResponse(status_code=exc.status_code, content=content)

    @application.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled server exception", extra={"error": str(exc)})
        return JSONResponse(
            status_code=500,
            content={
                "detail": "An unexpected internal server error occurred.",
                "errorCode": "internal_server_error",
            },
        )

    @application.get("/health", response_model=HealthCheckResponse, tags=["Health"])
    @application.get("/api/health", response_model=HealthCheckResponse, tags=["Health"])
    async def health_check(request: Request) -> HealthCheckResponse:
        container = request.app.state.container
        repo_ok = await container.repository.ping()
        is_supabase = isinstance(container.repository, SupabasePrescriptionRepository)
        storage_ok: bool | None = None
        if is_supabase and repo_ok:
            try:
                await container.repository.verify_storage_bucket()
                storage_ok = True
            except PillSathiError:
                storage_ok = False

        settings_obj = container.settings
        if settings_obj.vision_provider == "synthetic_demo":
            vision_name = "synthetic_demo"
        elif settings_obj.gemini_api_key:
            vision_name = "gemini"
        else:
            vision_name = "gemini (unconfigured)"

        if settings_obj.translation_provider == "synthetic_demo":
            translation_name = "synthetic_demo"
        elif settings_obj.translation_provider == "gemini":
            translation_name = "gemini" if settings_obj.gemini_api_key else "gemini (unconfigured)"
        elif settings_obj.sarvam_api_key:
            translation_name = "sarvam+gemini" if (settings_obj.translation_provider == "auto" and settings_obj.gemini_api_key) else "sarvam"
        elif settings_obj.translation_provider == "sarvam":
            translation_name = "sarvam (unconfigured)"
        elif settings_obj.gemini_api_key:
            translation_name = "gemini"
        else:
            translation_name = "synthetic_demo"

        if settings_obj.voice_provider == "placeholder":
            voice_name = "placeholder"
        elif settings_obj.voice_provider == "gemini":
            voice_name = "gemini" if settings_obj.gemini_api_key else "gemini (unconfigured)"
        elif settings_obj.voice_provider == "elevenlabs":
            voice_name = (
                "elevenlabs"
                if (settings_obj.elevenlabs_api_key and settings_obj.elevenlabs_voice_id)
                else "elevenlabs (unconfigured)"
            )
        elif settings_obj.voice_provider == "sarvam":
            voice_name = "sarvam" if settings_obj.sarvam_api_key else "sarvam (unconfigured)"
        elif settings_obj.sarvam_api_key:
            parts = ["sarvam"]
            if (
                settings_obj.elevenlabs_enabled
                and settings_obj.elevenlabs_api_key
                and settings_obj.elevenlabs_voice_id
            ):
                parts.append("elevenlabs")
            if settings_obj.gemini_api_key:
                parts.append("gemini")
            voice_name = "+".join(parts)
        elif (
            settings_obj.elevenlabs_enabled
            and settings_obj.elevenlabs_api_key
            and settings_obj.elevenlabs_voice_id
        ):
            voice_name = "elevenlabs+gemini" if settings_obj.gemini_api_key else "elevenlabs"
        elif settings_obj.gemini_api_key:
            voice_name = "gemini"
        else:
            voice_name = "placeholder"

        overall_ok = repo_ok and (storage_ok is not False)
        return HealthCheckResponse(
            status="ok" if overall_ok else "degraded",
            service=settings_obj.app_name,
            mode="api",
            timestamp=datetime.now(timezone.utc).isoformat(),
            supabaseConfigured=settings_obj.supabase_enabled,
            databaseConnected=repo_ok,
            storageBucketAccessible=storage_ok,
            repository="supabase" if is_supabase else "in_memory",
            providers=ProviderDiagnostics(
                vision=vision_name,
                translation=translation_name,
                voice=voice_name,
            ),
            corsOrigins=settings_obj.cors_origins,
        )

    application.include_router(upload_router)
    application.include_router(prescriptions_router)
    application.include_router(caregiver_router)
    application.include_router(verification_router)
    application.include_router(translation_router)
    application.include_router(audio_router)
    application.include_router(email_router)

    return application


app = create_app()
