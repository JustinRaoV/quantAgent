"""Dated industry joins and same-close cross-sectional controls, shared by research and trades."""

from __future__ import annotations

import hashlib
import json
from bisect import bisect_left
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Literal

import numpy as np

from ..db import Problem

Control = Literal["none", "size", "industry", "industry_size"]
PROTOCOL = json.loads(Path(__file__).with_name("protocol.json").read_text(encoding="utf-8"))
ARCHIVE = Path(__file__).with_name("industry.json")
INDUSTRY_SHA = hashlib.sha256(ARCHIVE.read_bytes()).hexdigest()


@lru_cache(maxsize=1)
def archive():
    """Snapshots are separate maps. A deletion or correction never alters yesterday's map."""
    snapshots = []
    members = {}
    for record in json.loads(ARCHIVE.read_text(encoding="utf-8")):
        for group, codes in record["changes"].items():
            for code in codes.split():
                if group == "0":
                    del members[int(code)]
                else:
                    members[int(code)] = int(group)
        if len(members) != record["members"]:
            raise Problem("行业分类快照与公布数量不符")
        keys = np.asarray(sorted(members))
        rows = np.asarray([members[c] for c in keys])
        public = {k: v for k, v in record.items() if k != "changes"}
        snapshots.append((public, keys, rows))
    dates = tuple(v[0]["issued"] for v in snapshots)
    if dates != tuple(sorted(set(dates))):
        raise Problem("行业分类公告的时间顺序有误")
    return dates, snapshots


def edition(day):
    dates, snapshots = archive()
    j = bisect_left(dates, day.isoformat()) - 1
    if j < 0:
        raise Problem("信号日前没有行业分类公告，请调整起始日")
    info, keys, values = snapshots[j]
    days = (day - date.fromisoformat(info["issued"])).days
    if days > PROTOCOL["max_industry_days"]:
        raise Problem("最近的行业分类已超过三年，请先更新行业档案")
    return {**info, "age": days}, keys, values


def codes_at(market, i):
    codes = market.numbers.copy()
    for j, (stop, s) in market.aliases.items():
        if i < stop:
            codes[j] = int(s[:6])
    return codes


def industry(day, codes):
    """Use only historical numeric codes and a release known strictly before this signal."""
    info, keys, values = edition(day)
    pos = np.minimum(np.searchsorted(keys, codes), len(keys) - 1)
    return info, np.where(keys[pos] == codes, values[pos], 0)


def robust(x):
    """Symmetric scaled MAD winsorization with a percentile fallback for discrete fields."""
    middle = np.median(x)
    width = PROTOCOL["winsor_mad"] * 1.4826 * np.median(np.abs(x - middle))
    if width > 0:
        return np.clip(x, middle - width, middle + width)
    tail = PROTOCOL["fallback_tail"]
    low, high = np.quantile(x, [tail, 1 - tail])
    return np.clip(x, low, high) if low < high else x.copy()


@dataclass
class Controls:
    mode: Control
    groups: np.ndarray | None = None
    cap: np.ndarray | None = None

    def transform(self, values, field):
        """Equal-weight OLS via partial regression. Residuals are standardized before ranking.

        When both exposures are used, demean log(cap) AND x in each industry before
        fitting their common slope. Size cannot be tested against itself.
        """
        if self.mode == "none":
            return values
        result = np.full(len(values), np.nan)
        good = np.isfinite(values)
        size = self.mode in ("size", "industry_size")
        sector = self.mode in ("industry", "industry_size")
        if size:
            if field == "market_cap":
                return result
            if self.cap is None:
                raise Problem("中性化缺少当时的总市值")
            good &= np.isfinite(self.cap) & (self.cap > 0)
        if sector:
            if self.groups is None:
                raise Problem("缺少当日行业分类")
            good &= self.groups > 0
            counts = np.bincount(self.groups[good], minlength=100)
            good &= counts[self.groups] >= PROTOCOL["min_group"]
        if np.count_nonzero(good) < PROTOCOL["min_group"]:
            return result
        groups = self.groups[good] if sector else np.zeros(good.sum(), dtype=int)
        counts = np.bincount(groups)[groups]

        def within(v):
            return v - np.bincount(groups, weights=v)[groups] / counts

        x = robust(values[good].astype(float))
        sd = x.std()
        if not np.isfinite(sd) or sd <= 0:
            return result
        residual = within((x - x.mean()) / sd)
        if size:
            z = within(np.log(self.cap[good]))
            norm = z @ z
            if norm > 1e-12:
                residual -= z * ((z @ residual) / norm)
        scale = residual.std()
        if scale > 1e-9 and np.isfinite(scale):
            # Preserve analytical ties despite floating point round-off in demeaning.
            result[good] = np.round(residual / scale, 11)
        return result
