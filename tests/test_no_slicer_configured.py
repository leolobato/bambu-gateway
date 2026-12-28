"""Without a slicer, 3MF routes explain what is missing."""

import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.mark.parametrize("path", ["/api/print", "/api/parse-3mf"])
def test_3mf_routes_report_missing_slicer(monkeypatch, path):
    monkeypatch.setattr(main, "slicer_client", None)

    resp = TestClient(main.app).post(path, files={"file": ("part.3mf", b"3mf")})

    assert resp.status_code == 400
    assert "ORCASLICER_API_URL" in resp.json()["detail"]
