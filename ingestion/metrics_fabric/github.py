"""Narrow GitHub App client. No PAT fallback, browser credentials, or content APIs."""
from __future__ import annotations

import json
import re
import random
import time
from datetime import datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import jwt
import requests

from .core import exact_json, metadata_only, normalize_parts, parse_ndjson

API_VERSION = "2026-03-10"
REPORTS = {"enterprise", "users", "repos", "user-teams"}


class UpstreamError(RuntimeError):
    def __init__(self, status: int, category: str):
        super().__init__(f"GitHub request failed ({category}, HTTP {status})")
        self.status = status
        self.category = category


class GitHub:
    def __init__(self, app_id: str, installation_id: str, private_key: str,
                 enterprise: str, download_hosts: list[str], max_attempts: int = 4,
                 max_download_bytes: int = 256 * 1024 * 1024):
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", enterprise):
            raise ValueError("Invalid enterprise slug")
        if not app_id.isdigit() or not installation_id.isdigit():
            raise ValueError("App and installation IDs must be numeric strings")
        if not download_hosts or any("://" in h or "/" in h or "*" in h for h in download_hosts):
            raise ValueError("Configure exact approved HTTPS download hostnames")
        self.app_id, self.installation_id, self.private_key = app_id, installation_id, private_key
        self.enterprise = enterprise
        self.download_hosts = {h.lower() for h in download_hosts}
        self.max_attempts, self.max_download_bytes = max_attempts, max_download_bytes
        self.session = requests.Session()
        self.token = ""
        self.expires = 0.0
        self.prefix = f"/enterprises/{quote(enterprise, safe='')}"

    def close(self) -> None:
        self.session.close()

    def _headers(self, bearer: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {bearer}", "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": API_VERSION, "User-Agent": "copilot-metrics-fabric/1.0"}

    def _wait(self, response: requests.Response, attempt: int) -> None:
        delay = min(60.0, 2.0 ** attempt + random.uniform(0, 0.25))
        retry = response.headers.get("Retry-After")
        if retry:
            try:
                delay = float(retry)
            except ValueError:
                delay = parsedate_to_datetime(retry).timestamp() - time.time()
        elif response.headers.get("X-RateLimit-Remaining") == "0":
            delay = float(response.headers.get("X-RateLimit-Reset", time.time())) - time.time()
        if delay > 120:
            raise UpstreamError(response.status_code, "rate_limit_retry_later")
        time.sleep(max(0.1, delay))

    def _api(self, path: str, *, method: str = "GET", bearer: str | None = None,
             params: dict[str, Any] | None = None) -> dict[str, Any] | None:
        if not path.startswith(self.prefix + "/") and path != f"/app/installations/{self.installation_id}/access_tokens":
            raise ValueError("Endpoint is outside the approved enterprise/authentication boundary")
        for attempt in range(self.max_attempts):
            token = bearer if bearer is not None else self.installation_token()
            try:
                response = self.session.request(method, "https://api.github.com" + path,
                                                headers=self._headers(token), params=params,
                                                timeout=(15, 120), allow_redirects=False)
            except requests.RequestException:
                if attempt + 1 == self.max_attempts:
                    raise UpstreamError(0, "transport") from None
                time.sleep(2 ** attempt + random.uniform(0, 0.25))
                continue
            with response:
                if response.status_code == 401 and bearer is None and attempt + 1 < self.max_attempts:
                    self.expires = 0
                    continue
                retryable = response.status_code == 429 or response.status_code >= 500 or (
                    response.status_code == 403 and ("Retry-After" in response.headers or
                                                   response.headers.get("X-RateLimit-Remaining") == "0"))
                if retryable and attempt + 1 < self.max_attempts:
                    self._wait(response, attempt)
                    continue
                if response.status_code == 204:
                    return None
                if response.status_code != 200 and not (method == "POST" and response.status_code == 201):
                    raise UpstreamError(response.status_code, "api")
                try:
                    body = json.loads(response.content, parse_float=Decimal)
                except (ValueError, UnicodeError):
                    raise UpstreamError(response.status_code, "invalid_json") from None
                if not isinstance(body, dict):
                    raise UpstreamError(response.status_code, "invalid_response")
                return body
        raise UpstreamError(0, "retry_exhausted")

    def installation_token(self) -> str:
        if self.token and time.time() < self.expires - 300:
            return self.token
        now = int(time.time())
        signed = jwt.encode({"iat": now - 60, "exp": now + 540, "iss": self.app_id},
                            self.private_key, algorithm="RS256")
        # Installation already selected by operator; no broad discovery privilege.
        body = self._api(f"/app/installations/{self.installation_id}/access_tokens",
                         method="POST", bearer=signed)
        if not body or not isinstance(body.get("token"), str) or not isinstance(body.get("expires_at"), str):
            raise UpstreamError(201, "invalid_token_response")
        self.token = body["token"]
        self.expires = datetime.fromisoformat(body["expires_at"].replace("Z", "+00:00")).timestamp()
        return self.token

    def _safe_download(self, url: str, target: Path) -> None:
        # A fresh session carries no GitHub Authorization or cookies to blob hosts.
        for redirect in range(5):
            parsed = urlsplit(url)
            if parsed.scheme != "https" or parsed.hostname not in self.download_hosts or parsed.username or parsed.password or parsed.port not in (None, 443):
                raise ValueError("Unapproved report download destination")
            try:
                response = requests.get(url, stream=True, timeout=(15, 120), allow_redirects=False)
            except requests.RequestException:
                raise UpstreamError(0, "download_transport") from None
            with response:
                if response.status_code in (301, 302, 303, 307, 308):
                    location = response.headers.get("Location")
                    if not location:
                        raise UpstreamError(response.status_code, "invalid_redirect")
                    url = urljoin(url, location)
                    continue
                if response.status_code != 200:
                    raise UpstreamError(response.status_code, "download")
                target.parent.mkdir(parents=True, exist_ok=True)
                count = 0
                try:
                    with target.open("wb") as stream:
                        for chunk in response.iter_content(chunk_size=65536):
                            count += len(chunk)
                            if count > self.max_download_bytes:
                                raise ValueError("Report part exceeds byte limit")
                            stream.write(chunk)
                    if response.headers.get("Content-Length") and count != int(response.headers["Content-Length"]):
                        target.unlink(missing_ok=True)
                        raise UpstreamError(200, "truncated_download")
                except (requests.RequestException, OSError):
                    target.unlink(missing_ok=True)
                    raise UpstreamError(0, "download_io") from None
                except ValueError:
                    target.unlink(missing_ok=True)
                    raise ValueError("Invalid or oversized report download") from None
                return
        raise UpstreamError(0, "redirect_limit")

    def report(self, family: str, day: str, directory: Path, *, latest: bool = False) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        if family not in REPORTS or (latest and family not in {"enterprise", "users"}):
            raise ValueError("Unsupported report family/window")
        suffix = f"{family}-28-day/latest" if latest else f"{family}-1-day"
        path = self.prefix + "/copilot/metrics/reports/" + suffix
        # Reacquire every signed part together if one expires.
        for refresh in range(2):
            manifest = self._api(path, params=None if latest else {"day": day})
            if manifest is None:
                raise UpstreamError(204, "report_not_processed")
            links = manifest.get("download_links")
            start = manifest.get("report_start_day", manifest.get("day", day))
            end = manifest.get("report_end_day", manifest.get("day", day))
            if not isinstance(links, list) or not links or len(links) != len(set(links)) or len(links) > 1000:
                raise ValueError("Invalid report download manifest")
            if not isinstance(start, str) or not isinstance(end, str) or start > day or end < day:
                raise ValueError("Manifest does not cover requested day")
            parts = []
            hashes = []
            downloaded = []
            try:
                for index, link in enumerate(links):
                    if not isinstance(link, str):
                        raise ValueError("Invalid report link")
                    target = directory / f"part-{index:04d}.ndjson"
                    self._safe_download(link, target)
                    downloaded.append(target)
                    with target.open("rb") as stream:
                        records = list(parse_ndjson(stream))
                    parts.append(records)
                    import hashlib
                    hashes.append(hashlib.sha256(target.read_bytes()).hexdigest())
                rows = normalize_parts(parts, len(links), start, end, family)
                safe = {"family": family, "start": start, "end": end, "parts": len(links),
                        "part_sha256": hashes, "api_version": API_VERSION, "window": 28 if latest else 1}
                (directory / "manifest.json").write_text(exact_json(safe), encoding="utf-8")
                return rows, safe
            except (ValueError, UnicodeError):
                for target in downloaded:
                    target.unlink(missing_ok=True)
                raise ValueError("Rejected metadata report; downloaded parts removed") from None
            except UpstreamError as error:
                if error.status not in (401, 403, 404) or refresh == 1:
                    raise
        raise UpstreamError(0, "expired_links")

    def billing(self, day: str, user: str | None = None, *, organization: str | None = None,
                cost_center_id: str | None = None) -> dict[str, Any]:
        parsed = datetime.fromisoformat(day).replace(tzinfo=timezone.utc)
        params: dict[str, Any] = {"year": parsed.year, "month": parsed.month, "day": parsed.day}
        if user:
            params["user"] = user
        if organization is not None:
            params["organization"] = organization
        if cost_center_id is not None:
            params["cost_center_id"] = cost_center_id
        result = self._api(self.prefix + "/settings/billing/ai_credit/usage", params=params)
        if result is None:
            raise UpstreamError(204, "billing_not_available")
        metadata_only(result)
        return result
