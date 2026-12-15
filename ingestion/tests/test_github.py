import json

import pytest
import requests

from metrics_fabric.github import GitHub, UpstreamError


class Response:
    def __init__(self, status=200, body=b"", headers=None):
        self.status_code, self.content, self.headers = status, body, headers or {}

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def iter_content(self, chunk_size):
        yield self.content


def client():
    return GitHub("1", "2", "unused-offline", "synthetic", ["reports.example.test"])


def test_download_has_no_github_auth_or_redirect_bypass(monkeypatch, tmp_path):
    seen = []

    def get(url, **kwargs):
        seen.append(kwargs)
        return Response(body=b'{"day":"2026-01-01"}')

    monkeypatch.setattr(requests, "get", get)
    c = client()
    try:
        c._safe_download("https://reports.example.test/part?secret=synthetic", tmp_path / "part")
        assert seen[0]["allow_redirects"] is False
        assert "headers" not in seen[0] and "auth" not in seen[0]
        for url in ["http://reports.example.test/x", "https://evil.example/x",
                    "https://user@reports.example.test/x"]:
            with pytest.raises(ValueError):
                c._safe_download(url, tmp_path / "part")
        monkeypatch.setattr(requests, "get", lambda *a, **k:
                            Response(302, headers={"Location": "https://evil.example/x"}))
        with pytest.raises(ValueError):
            c._safe_download("https://reports.example.test/start", tmp_path / "part")
    finally:
        c.close()


def test_oversized_and_truncated_downloads_removed(monkeypatch, tmp_path):
    c = client()
    target = tmp_path / "part"
    try:
        c.max_download_bytes = 2
        monkeypatch.setattr(requests, "get", lambda *a, **k: Response(body=b"123"))
        with pytest.raises(ValueError):
            c._safe_download("https://reports.example.test/x", target)
        assert not target.exists()
        c.max_download_bytes = 10
        monkeypatch.setattr(requests, "get", lambda *a, **k:
                            Response(body=b"123", headers={"Content-Length": "5"}))
        with pytest.raises(UpstreamError):
            c._safe_download("https://reports.example.test/x", target)
        assert not target.exists()
    finally:
        c.close()


def test_expired_link_reacquires_manifest_and_rejects_private_fields(monkeypatch, tmp_path):
    c = client()
    manifests = []
    downloads = []

    def api(*args, **kwargs):
        manifests.append(True)
        return {"download_links": ["https://reports.example.test/x"],
                "report_start_day": "2026-01-01", "report_end_day": "2026-01-01"}

    def download(url, target):
        downloads.append(True)
        if len(downloads) == 1:
            raise UpstreamError(403, "download")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text('{"day":"2026-01-01","user_id":1}', encoding="utf-8")

    monkeypatch.setattr(c, "_api", api)
    monkeypatch.setattr(c, "_safe_download", download)
    try:
        rows, manifest = c.report("users", "2026-01-01", tmp_path)
        assert len(manifests) == 2 and rows[0]["user_id"] == 1
        assert manifest["api_version"] == "2026-03-10"
        assert "download_links" not in json.loads((tmp_path / "manifest.json").read_text())

        def private(url, target):
            target.write_text('{"day":"2026-01-01","user_id":1,"prompt":"rejected synthetic"}')

        monkeypatch.setattr(c, "_safe_download", private)
        with pytest.raises(ValueError, match="removed"):
            c.report("users", "2026-01-01", tmp_path)
        assert not (tmp_path / "part-0000.ndjson").exists()
    finally:
        c.close()


def test_api_uses_version_and_redacts_errors(monkeypatch):
    c = client()
    calls = []

    def request(method, url, **kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return Response(429, headers={"Retry-After": "0"})
        return Response(body=b'{"usageItems":[]}')

    monkeypatch.setattr(c, "installation_token", lambda: "synthetic-not-a-secret")
    monkeypatch.setattr(c.session, "request", request)
    monkeypatch.setattr("metrics_fabric.github.time.sleep", lambda _: None)
    try:
        assert c.billing("2026-01-01") == {"usageItems": []}
        assert len(calls) == 2
        assert calls[0]["headers"]["X-GitHub-Api-Version"] == "2026-03-10"
        assert calls[0]["allow_redirects"] is False
        c.billing("2026-01-01", "synthetic", organization="org-a", cost_center_id="none")
        assert calls[-1]["params"] == {"year": 2026, "month": 1, "day": 1,
                                      "user": "synthetic", "organization": "org-a", "cost_center_id": "none"}
        monkeypatch.setattr(c.session, "request", lambda *a, **k:
                            Response(400, body=b"private-synthetic-response-body"))
        with pytest.raises(UpstreamError) as error:
            c.billing("2026-01-01")
        assert "private" not in str(error.value)
    finally:
        c.close()
