"""Centralized configuration and structured logging for the PillSathi backend."""

from __future__ import annotations

import base64
import json
import logging
import os
import sys
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from pydantic import BaseModel, Field, field_validator

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env", override=False)

SupabaseKeyKind = Literal[
    "missing",
    "secret",
    "service_role_jwt",
    "publishable",
    "anon_jwt",
    "unknown",
]


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_csv(value: str | None, default: list[str]) -> list[str]:
    if not value or not value.strip():
        return default
    return [item.strip() for item in value.split(",") if item.strip()]


def classify_supabase_key(key: str) -> SupabaseKeyKind:
    """Classify a Supabase API key without ever exposing its value."""
    cleaned = (key or "").strip()
    if not cleaned:
        return "missing"
    if cleaned.startswith("sb_secret_"):
        return "secret"
    if cleaned.startswith("sb_publishable_"):
        return "publishable"
    if cleaned.count(".") == 2:
        try:
            payload_b64 = cleaned.split(".")[1]
            payload_b64 += "=" * (-len(payload_b64) % 4)
            claims = json.loads(base64.urlsafe_b64decode(payload_b64))
            role = claims.get("role")
            if role == "service_role":
                return "service_role_jwt"
            if role == "anon":
                return "anon_jwt"
        except Exception:
            return "unknown"
    return "unknown"


def is_privileged_supabase_key(key: str) -> bool:
    """Return True only when the key is a server secret or legacy service_role JWT."""
    return classify_supabase_key(key) in {"secret", "service_role_jwt"}


class Settings(BaseModel):
    """Typed, centralized application settings loaded from environment variables."""

    app_name: str = Field(default_factory=lambda: os.getenv("APP_NAME", "pillsathi-api").strip())
    app_env: str = Field(default_factory=lambda: os.getenv("APP_ENV", "development").strip())
    debug: bool = Field(default_factory=lambda: _parse_bool(os.getenv("DEBUG"), False))
    log_level: str = Field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO").strip().upper())
    log_json: bool = Field(default_factory=lambda: _parse_bool(os.getenv("LOG_JSON"), True))
    host: str = Field(default_factory=lambda: os.getenv("HOST", "0.0.0.0").strip())
    port: int = Field(default_factory=lambda: int(os.getenv("PORT", "8000").strip()))

    cors_origins: list[str] = Field(
        default_factory=lambda: _parse_csv(
            os.getenv("CORS_ORIGINS"),
            [
                "http://localhost:3000",
                "http://127.0.0.1:3000",
                "http://localhost:5173",
                "http://127.0.0.1:5173",
            ],
        )
    )

    max_upload_size_bytes: int = Field(
        default_factory=lambda: int(os.getenv("MAX_UPLOAD_SIZE_BYTES", str(10 * 1024 * 1024)).strip())
    )
    min_upload_size_bytes: int = Field(
        default_factory=lambda: int(os.getenv("MIN_UPLOAD_SIZE_BYTES", "1024").strip())
    )
    local_upload_dir: Path = Field(
        default_factory=lambda: BACKEND_DIR / os.getenv("LOCAL_UPLOAD_DIR", "storage/uploads").strip()
    )

    # Supabase (server-side only; backend operations strictly require SUPABASE_SERVICE_ROLE_KEY)
    supabase_url: str = Field(default_factory=lambda: os.getenv("SUPABASE_URL", "").strip().rstrip("/"))
    supabase_anon_key: str = Field(default_factory=lambda: os.getenv("SUPABASE_ANON_KEY", "").strip())
    supabase_service_role_key: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    )
    supabase_storage_bucket: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_STORAGE_BUCKET", "prescriptions").strip()
    )
    supabase_patients_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_PATIENTS_TABLE", "patients").strip()
    )
    supabase_prescriptions_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_PRESCRIPTIONS_TABLE", "prescriptions").strip()
    )
    supabase_medicines_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_MEDICINES_TABLE", "medicines").strip()
    )
    supabase_verification_logs_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_VERIFICATION_LOGS_TABLE", "verification_logs").strip()
    )
    supabase_translations_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_TRANSLATIONS_TABLE", "translations").strip()
    )
    supabase_audio_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_AUDIO_TABLE", "medication_audio").strip()
    )
    supabase_extractions_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_EXTRACTIONS_TABLE", "prescription_extractions").strip()
    )
    supabase_verifications_table: str = Field(
        default_factory=lambda: os.getenv("SUPABASE_VERIFICATIONS_TABLE", "prescription_verifications").strip()
    )

    # AI Provider Settings (strictly server-side)
    vision_provider: Literal["auto", "gemini", "synthetic_demo"] = Field(
        default_factory=lambda: os.getenv("VISION_PROVIDER", "auto").strip().lower()  # type: ignore[arg-type]
    )
    gemini_api_key: str = Field(default_factory=lambda: os.getenv("GEMINI_API_KEY", "").strip())
    gemini_model: str = Field(default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip())
    gemini_fallback_models: list[str] = Field(
        default_factory=lambda: _parse_csv(
            os.getenv("GEMINI_FALLBACK_MODELS"),
            ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
        )
    )
    gemini_tts_model: str = Field(
        default_factory=lambda: os.getenv("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts").strip()
    )

    translation_provider: Literal["auto", "sarvam", "gemini", "synthetic_demo"] = Field(
        default_factory=lambda: os.getenv("TRANSLATION_PROVIDER", "auto").strip().lower()  # type: ignore[arg-type]
    )
    sarvam_api_key: str = Field(default_factory=lambda: os.getenv("SARVAM_API_KEY", "").strip())
    sarvam_base_url: str = Field(
        default_factory=lambda: os.getenv("SARVAM_BASE_URL", "https://api.sarvam.ai").strip().rstrip("/")
    )
    sarvam_tts_model: str = Field(
        default_factory=lambda: os.getenv("SARVAM_TTS_MODEL", "bulbul:v4-flash").strip()
    )
    sarvam_tts_speaker: str = Field(
        default_factory=lambda: os.getenv("SARVAM_TTS_SPEAKER", "gokul_ta_narration").strip()
    )
    sarvam_tts_codec: Literal["mp3", "wav"] = Field(
        default_factory=lambda: os.getenv("SARVAM_TTS_CODEC", "mp3").strip().lower()  # type: ignore[arg-type]
    )
    sarvam_tts_sample_rate: int = Field(
        default_factory=lambda: int(os.getenv("SARVAM_TTS_SAMPLE_RATE", "22050").strip())
    )
    sarvam_tts_pace: float = Field(
        default_factory=lambda: float(os.getenv("SARVAM_TTS_PACE", "0.95").strip())
    )
    sarvam_tts_streaming: bool = Field(
        default_factory=lambda: _parse_bool(os.getenv("SARVAM_TTS_STREAMING"), False)
    )

    voice_provider: Literal["auto", "elevenlabs", "sarvam", "gemini", "placeholder"] = Field(
        default_factory=lambda: os.getenv("VOICE_PROVIDER", "auto").strip().lower()  # type: ignore[arg-type]
    )
    elevenlabs_enabled: bool = Field(
        default_factory=lambda: _parse_bool(os.getenv("ELEVENLABS_ENABLED"), True)
    )
    elevenlabs_api_key: str = Field(default_factory=lambda: os.getenv("ELEVENLABS_API_KEY", "").strip())
    elevenlabs_voice_id: str = Field(default_factory=lambda: os.getenv("ELEVENLABS_VOICE_ID", "").strip())
    elevenlabs_model_id: str = Field(
        default_factory=lambda: os.getenv("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2").strip()
    )
    elevenlabs_base_url: str = Field(
        default_factory=lambda: os.getenv("ELEVENLABS_BASE_URL", "https://api.elevenlabs.io").strip().rstrip("/")
    )

    enable_synthetic_demo_data: bool = Field(
        default_factory=lambda: _parse_bool(os.getenv("ENABLE_SYNTHETIC_DEMO_DATA"), True)
    )
    ai_timeout_seconds: float = Field(
        default_factory=lambda: float(os.getenv("AI_TIMEOUT_SECONDS", "30.0").strip())
    )
    tts_timeout_seconds: float = Field(
        default_factory=lambda: float(os.getenv("TTS_TIMEOUT_SECONDS", "12.0").strip())
    )
    tts_max_retries: int = Field(
        default_factory=lambda: int(os.getenv("TTS_MAX_RETRIES", "1").strip())
    )

    # Email / Resend Reminder Settings (server-side only)
    resend_api_key: str = Field(default_factory=lambda: os.getenv("RESEND_API_KEY", "").strip())
    resend_from_email: str = Field(
        default_factory=lambda: os.getenv("RESEND_FROM_EMAIL", "PillSathi <onboarding@resend.dev>").strip()
    )
    reminder_to_email: str = Field(
        default_factory=lambda: os.getenv("REMINDER_TO_EMAIL", "").strip()
    )
    frontend_base_url: str = Field(
        default_factory=lambda: os.getenv("FRONTEND_BASE_URL", "http://localhost:3000").strip().rstrip("/")
    )

    @field_validator(
        "app_name",
        "app_env",
        "log_level",
        "host",
        "supabase_url",
        "supabase_anon_key",
        "supabase_service_role_key",
        "supabase_storage_bucket",
        "supabase_patients_table",
        "supabase_prescriptions_table",
        "supabase_medicines_table",
        "supabase_verification_logs_table",
        "supabase_translations_table",
        "supabase_audio_table",
        "supabase_extractions_table",
        "supabase_verifications_table",
        "gemini_api_key",
        "gemini_model",
        "gemini_tts_model",
        "sarvam_api_key",
        "sarvam_base_url",
        "sarvam_tts_model",
        "sarvam_tts_speaker",
        "elevenlabs_api_key",
        "elevenlabs_voice_id",
        "elevenlabs_model_id",
        "elevenlabs_base_url",
        "resend_api_key",
        "resend_from_email",
        "reminder_to_email",
        "frontend_base_url",
        mode="before",
    )
    @classmethod
    def _strip_string_env_values(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("supabase_url", "sarvam_base_url", "elevenlabs_base_url", "frontend_base_url", mode="after")
    @classmethod
    def _strip_trailing_slash(cls, value: str) -> str:
        return value.rstrip("/")

    @property
    def supabase_enabled(self) -> bool:
        """Enable Supabase repository only when URL and server service-role key are configured."""
        return bool(self.supabase_url and self.supabase_service_role_key)

    @property
    def supabase_api_key(self) -> str:
        """Strictly use SUPABASE_SERVICE_ROLE_KEY on the backend; never fall back to anon."""
        return self.supabase_service_role_key

    @property
    def supabase_key_kind(self) -> SupabaseKeyKind:
        return classify_supabase_key(self.supabase_service_role_key)

    def get_startup_diagnostics(self) -> dict[str, object]:
        """Return safe credential presence and role classification diagnostics without secrets."""
        return {
            "supabaseUrlConfigured": bool(self.supabase_url),
            "supabaseServiceRoleKeyPresent": bool(self.supabase_service_role_key),
            "supabaseServiceRoleKeyKind": self.supabase_key_kind,
            "supabaseServiceRoleKeyPrivileged": is_privileged_supabase_key(
                self.supabase_service_role_key
            ),
            "supabaseAnonKeyPresent": bool(self.supabase_anon_key),
            "supabaseStorageBucket": self.supabase_storage_bucket,
            "geminiApiKeyPresent": bool(self.gemini_api_key),
            "sarvamApiKeyPresent": bool(self.sarvam_api_key),
            "sarvamTtsModel": self.sarvam_tts_model,
            "sarvamTtsSpeaker": self.sarvam_tts_speaker,
            "elevenlabsEnabled": self.elevenlabs_enabled,
            "elevenlabsApiKeyPresent": bool(self.elevenlabs_api_key),
            "elevenlabsVoiceIdPresent": bool(self.elevenlabs_voice_id),
            "resendApiKeyPresent": bool(self.resend_api_key),
            "reminderToEmailConfigured": bool(self.reminder_to_email),
        }


class StructuredJsonFormatter(logging.Formatter):
    """Formats log records as single-line JSON for observability."""

    _RESERVED_KEYS = {
        "args",
        "asctime",
        "created",
        "exc_info",
        "exc_text",
        "filename",
        "funcName",
        "levelname",
        "levelno",
        "lineno",
        "module",
        "msecs",
        "message",
        "msg",
        "name",
        "pathname",
        "process",
        "processName",
        "relativeCreated",
        "stack_info",
        "thread",
        "threadName",
        "taskName",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key not in self._RESERVED_KEYS and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


def configure_logging(settings: Settings | None = None) -> None:
    """Configure root logger once using application settings."""
    cfg = settings or get_settings()
    root_logger = logging.getLogger()
    root_logger.setLevel(getattr(logging, cfg.log_level, logging.INFO))

    handler = logging.StreamHandler(sys.stdout)
    if cfg.log_json:
        handler.setFormatter(StructuredJsonFormatter())
    else:
        handler.setFormatter(
            logging.Formatter("%(asctime)s | %(levelname)s | %(name)s | %(message)s")
        )

    root_logger.handlers.clear()
    root_logger.addHandler(handler)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
