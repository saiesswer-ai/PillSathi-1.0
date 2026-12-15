"""Tests for Daily Guide morning reminder email sending via Resend."""

from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app


def _make_email_client(tmp_path: Path, *, resend_api_key: str = "re_test_key") -> TestClient:
    settings = Settings(
        app_env="test",
        log_json=False,
        local_upload_dir=tmp_path / "uploads",
        enable_synthetic_demo_data=True,
        supabase_url="",
        supabase_anon_key="",
        supabase_service_role_key="",
        resend_api_key=resend_api_key,
        resend_from_email="PillSathi <onboarding@resend.dev>",
        reminder_to_email="reminder@example.com",
        frontend_base_url="http://localhost:3000",
    )
    return TestClient(create_app(settings))


def test_send_daily_guide_email_requires_verified_prescription(client: TestClient) -> None:
    list_resp = client.get("/api/prescriptions")
    assert list_resp.status_code == 200
    prescriptions = list_resp.json()
    unverified = next(rx for rx in prescriptions if not rx["verified"])

    resp = client.post(f"/api/prescriptions/{unverified['id']}/send-daily-guide-email")
    assert resp.status_code == 403
    assert resp.json()["errorCode"] == "verification_required"


def test_send_daily_guide_email_requires_resend_api_key(tmp_path: Path) -> None:
    with _make_email_client(tmp_path, resend_api_key="") as local_client:
        prescriptions = local_client.get("/api/prescriptions").json()
        verified = next(rx for rx in prescriptions if rx["verified"])

        resp = local_client.post(f"/api/prescriptions/{verified['id']}/send-daily-guide-email")
        assert resp.status_code == 503
        assert resp.json()["errorCode"] == "provider_unavailable"


def test_send_daily_guide_email_success_includes_morning_meds_and_link(
    tmp_path: Path,
    monkeypatch,
) -> None:
    captured_requests: list[dict[str, object]] = []

    class MockAsyncClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, headers: dict[str, str], json: dict[str, object]):
            captured_requests.append({"url": url, "headers": headers, "json": json})
            return httpx.Response(200, json={"id": "email_12345"})

    monkeypatch.setattr("backend.services.email.httpx.AsyncClient", MockAsyncClient)

    with _make_email_client(tmp_path) as local_client:
        prescriptions = local_client.get("/api/prescriptions").json()
        verified = next(rx for rx in prescriptions if rx["verified"])

        custom_url = f"http://localhost:3000/daily-guide/{verified['id']}"
        resp = local_client.post(
            f"/api/prescriptions/{verified['id']}/send-daily-guide-email",
            json={"dailyGuideUrl": custom_url},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["sent"] is True
        assert body["emailId"] == "email_12345"
        assert body["to"] == "reminder@example.com"
        assert body["dailyGuideUrl"] == custom_url
        assert body["medicineCount"] >= 1

        assert len(captured_requests) == 1
        sent_payload = captured_requests[0]["json"]
        assert sent_payload["from"] == "PillSathi <onboarding@resend.dev>"
        assert sent_payload["to"] == ["reminder@example.com"]
        assert custom_url in sent_payload["html"]
        assert custom_url in sent_payload["text"]

        morning_meds = [
            med["medicineName"]
            for med in verified["medications"]
            if med["schedule"]["morning"]["enabled"]
        ]
        for med_name in morning_meds:
            assert med_name in sent_payload["html"]
            assert med_name in sent_payload["text"]
