"""Separate, read-only research for pre-listing histories. Never synthesize an order tape."""

import hashlib
import json
from pathlib import Path

_BASE = Path(__file__).resolve().parent
RAW = (_BASE / "protocol.json").read_bytes()
PROTOCOL = json.loads(RAW)
PROTOCOL_ID = hashlib.sha256(RAW).hexdigest()
START, END = PROTOCOL["start"], PROTOCOL["end"]
CAPITAL = PROTOCOL["capital"]
PLANS = {k: v[1] for k, v in PROTOCOL["plans"].items()}


def add(month: str, delta: int = 1) -> str:
    y, m = month.split("-")
    year, offset = divmod(12 * int(y) + int(m) - 1 + delta, 12)
    return f"{year:04}-{offset + 1:02}"


def months(first: str, last: str) -> list[str]:
    result = []
    while first <= last:
        result.append(first)
        first = add(first)
    return result
