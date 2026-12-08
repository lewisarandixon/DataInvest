"""YouTube Data API v3: channel subscriber / view snapshots. Needs a free API key (Google Cloud console ->
enable "YouTube Data API v3" -> Credentials -> API key). Each channel lookup costs 1 quota unit of 10,000/day.
The API only returns *current* totals, so history accumulates from the day the key is added."""
from __future__ import annotations

from .http import get

URL = "https://www.googleapis.com/youtube/v3/channels"


def channel_stats(api_key: str, handles: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    errors: list[str] = []
    for h in handles:
        h = h.strip()
        if not h:
            continue
        params = {"part": "statistics,snippet", "key": api_key}
        if h.startswith("UC") and len(h) == 24:
            params["id"] = h
        else:
            params["forHandle"] = h if h.startswith("@") else f"@{h}"
        r = get(URL, params=params)
        if r.status_code in (400, 403):
            raise ValueError(f"YouTube API {r.status_code}: {r.text[:200]}")
        items = r.json().get("items") or []
        if not items:
            errors.append(h)
            continue
        st, sn = items[0]["statistics"], items[0]["snippet"]
        out[h] = {
            "title": sn.get("title", h),
            "subs": float(st["subscriberCount"]) if not st.get("hiddenSubscriberCount") else None,
            "views": float(st.get("viewCount", 0)),
            "videos": float(st.get("videoCount", 0)),
        }
    if errors and not out:
        raise ValueError(f"YouTube: no channels found for {errors}")
    return out
