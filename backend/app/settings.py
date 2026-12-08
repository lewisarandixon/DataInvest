"""User settings (API keys, YouTube channel list) stored in data/settings.json, editable from the Data page.
Environment variables of the same name in upper case override the file (e.g. YOUTUBE_API_KEY)."""
from __future__ import annotations

import json
import os
import threading

from .config import DATA_DIR

PATH = DATA_DIR / "settings.json"
_lock = threading.Lock()

# Major crypto YouTube channels (by @handle). Editable on the Data page.
DEFAULT_CHANNELS = [
    "@CoinBureau", "@intothecryptoverse", "@AltcoinDaily", "@CryptoBanterGroup", "@InvestAnswers",
    "@DataDash", "@CryptosRUs", "@TheMoonCarl", "@Bankless", "@aantonop", "@BitcoinMagazine",
    "@CryptoCasey", "@LarkDavis", "@ElliotradesOfficial", "@CTOLARSSON",
]
DEFAULTS: dict = {"youtube_api_key": "", "fred_api_key": "", "sec_user_agent": "", "youtube_channels": DEFAULT_CHANNELS}
# sec_user_agent holds a name and contact email for SEC EDGAR, so it is masked like the keys.
SECRET_KEYS = ("youtube_api_key", "fred_api_key", "sec_user_agent")


def load() -> dict:
    data = dict(DEFAULTS)
    try:
        data.update(json.loads(PATH.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        pass
    return data


def get(key: str):
    env = os.environ.get(key.upper())
    return env if env else load().get(key, DEFAULTS.get(key))


def save(changes: dict) -> dict:
    with _lock:
        data = load()
        for k, v in changes.items():
            if k in DEFAULTS:
                data[k] = v
        PATH.parent.mkdir(parents=True, exist_ok=True)
        PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return data


def public() -> dict:
    """Settings safe to send to the browser: secrets are masked, with a flag for whether they're set."""
    data = load()
    out = {k: v for k, v in data.items() if k not in SECRET_KEYS}
    for k in SECRET_KEYS:
        val = get(k) or ""
        out[k] = {"set": bool(val), "hint": f"…{val[-4:]}" if len(val) > 8 else "", "from_env": bool(os.environ.get(k.upper()))}
    return out
