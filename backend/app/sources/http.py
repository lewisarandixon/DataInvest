"""Shared HTTP session with polite retries/backoff."""
from __future__ import annotations

import time

import requests

_session: requests.Session | None = None


def session() -> requests.Session:
    global _session
    if _session is None:
        s = requests.Session()
        s.headers["User-Agent"] = "personal-investing-dashboard/0.1"
        _session = s
    return _session


def get(url: str, *, params: dict | None = None, timeout: int = 60, retries: int = 4) -> requests.Response:
    delay = 2.0
    last: Exception | None = None
    for _ in range(retries):
        try:
            r = session().get(url, params=params, timeout=timeout)
            if r.status_code == 429 or r.status_code >= 500:
                retry_after = r.headers.get("Retry-After")
                time.sleep(float(retry_after) if retry_after and retry_after.isdigit() else delay)
                delay *= 2
                continue
            return r
        except requests.RequestException as e:  # network blip
            last = e
            time.sleep(delay)
            delay *= 2
    if last:
        raise last
    return r  # type: ignore[possibly-undefined]
