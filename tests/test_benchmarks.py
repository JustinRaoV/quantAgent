"""Deterministic public-format data. No network or account access."""

import os
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantagent import benchmarks as m
from quantagent import funds as f
from quantagent.api import create_app
from quantagent.db import now, today
from quantagent.history import History
from quantagent.market import Unavailable
from quantagent.markets import MarketBook
from quantagent.model import LocalModel
from quantagent.worker import Worker
from tests.test_funds import public
from tests.test_studies import AUTH, HOST, TOKEN, Provider

DATE = date(2024, 5, 6)
VALUES = ["4.1", "4.2", "4.3", "4.4", "4.5", "4.6"]


def treasury(day=DATE, values=VALUES):
    fields = "".join(f"<d:{name}>{v}</d:{name}>" for name, v in zip(m.FIELDS, values, strict=False))
    return f"""<entry><content><m:properties>
    <d:NEW_DATE>{day.isoformat()}T00:00:00</d:NEW_DATE>{fields}
    </m:properties></content></entry>"""


def xml(*rows):
    return f"""<feed xmlns="urn:test" xmlns:d="urn:data" xmlns:m="urn:meta">
    <title>DailyTreasuryYieldCurveRateData</title>{"".join(rows)}</feed>"""


def test_public_treasury_xml_preserves_tenors_and_decimal_scale():
    result = m.us_rates(public(xml(treasury())), DATE.year, DATE)
    assert result == {DATE: list(map(Decimal, VALUES))}


@pytest.mark.parametrize(
    "body",
    [
        "bad XML",
        xml(treasury()).replace("YieldCurveRate", "RealYieldCurveRate"),
        xml(treasury(), treasury()),
        xml(treasury(DATE + timedelta(days=1))),
        xml(treasury(values=VALUES[:5])),
        xml(treasury()).replace("NEW_DATE", "MISSING"),
        xml(treasury()).replace(">4.4<", ">NaN<"),
        '<!DOCTYPE y [<!ENTITY e "bogus">]>' + xml(treasury()).replace("4.4", "&e;"),
    ],
)
def test_wrong_curve_and_bad_feeds_do_not_pass(body):
    with pytest.raises(Unavailable):
        m.us_rates(public(body), DATE.year, DATE)


def test_year_boundary_supports_retrieving_long_history(monkeypatch):
    class FixedTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2024, 1, 3, 12, tzinfo=tz)

    calls = []

    def rates(provider, year, end):
        calls.append(year)
        return {
            date(year, 1, 1) + timedelta(days=i): VALUES for i in range(365 if year == 2023 else 2)
        }

    monkeypatch.setattr(m, "datetime", FixedTime)
    monkeypatch.setattr(m, "us_rates", rates)
    series = m.fetch(None, "UST")
    assert calls == [2024, 2023]
    assert series.points[-1].day == date(2024, 1, 2)
    assert 360 <= len(series.points) <= 367
    assert "value_month=202401" in series.url


def points(key, length=45, count=None, gap=1, days_ago=0):
    return [
        m.Row(
            day=DATE - timedelta(days=(length - 1 - i) * gap + days_ago),
            values=["4.30"] * (count or len(m.COLUMNS[key])),
        )
        for i in range(length)
    ]


def curve(key, **kwargs):
    return m.Curve(key=key, points=points(key, **kwargs), fetched=now())


def test_curve_integrity_wrong_scale_dates_lines_and_timezones():
    for kwargs in [{"count": 1}, {"gap": 20}, {"gap": 0}]:
        with pytest.raises(ValidationError):
            curve("UST", **kwargs)
    for key, bad in (("UST", 500), ("CGB5Y", "-5.001"), ("USDCNY", "1.000000009"), ("AU9999", 0)):
        data = points(key)
        data[0].values[0] = Decimal(bad)
        with pytest.raises(ValidationError):
            m.Curve(key=key, points=data, fetched=now())
    for stamp in ("2024-05-06T02:00:00+00:00", "2024-05-07T10:00:00"):
        with pytest.raises(ValidationError):
            m.Curve(key="UST", points=points("UST"), fetched=stamp)
    assert m.Curve(key="UST", points=points("UST"), fetched=datetime(2024, 5, 6, 21, tzinfo=UTC))


def test_fx_missing_or_misidentified_currency():
    rows = [
        {"symbol": "FX.USD", "day": (today() - timedelta(days=i)).isoformat(), "price": "7.0123"}
        for i in range(1, 61)
    ]

    def load(items):
        return m.fetch(SimpleNamespace(fetch=lambda *a, **kw: items), "USDCNY")

    series = load(rows)
    assert series.points[-1].values == [Decimal("7.0123")] and series.url == m.ECB
    for broken in (
        rows[21:],
        rows[:15],
        [*rows, rows[0]],
        [{**rows[0], "symbol": "FX.EUR"}, *rows[1:]],
    ):
        with pytest.raises(Unavailable):
            load(broken)
    with pytest.raises(Unavailable):
        m.fetch(None, "UNSUPPORTED")


def test_domestic_history_requests_do_not_lose_paged_gold_quotes(monkeypatch):
    calls = []

    def domestic(provider, key, start, end):
        calls.append((key, start, end))
        assert key == "CGB5Y" or (end - start).days == 23
        return {
            start + timedelta(days=i): ["3.50"] * len(m.COLUMNS[key])
            for i in range((end - start).days + 1)
        }

    monkeypatch.setattr(m, "domestic_curve", domestic)
    gold = m.fetch(None, "AU9999")
    assert len(calls) == 4 and len(gold.points) == 96
    assert "inst_ids=Au99.99" in gold.url
    bond = m.fetch(None, "CGB5Y")
    assert len(calls) == 5 and len(bond.points) == 365
    assert "qxId=hzsylqx" in bond.url and m.COLUMNS["CGB5Y"][2] == "3 年"


def test_newer_curve_is_never_replaced_by_same_size_cached_vintage(db):
    book = MarketBook(None, History(db.folder))
    first, latest = curve("CGB5Y", days_ago=1), curve("CGB5Y")
    book.save("macro", "CGB5Y", first)
    path = book._file("macro", "CGB5Y")
    before = path.stat()
    assert book.cached("macro", "CGB5Y") == first
    book.save("macro", "CGB5Y", latest)
    assert path.stat().st_size == before.st_size
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert book.cached("macro", "CGB5Y") == latest
    with pytest.raises(Unavailable):
        book.save("macro", "CGB5Y", first)


def test_curves_and_etf_reference_use_newest_only_with_verified_basis(db):
    book = MarketBook(None, History(db.folder))
    for key in ("AU9999", "CGB5Y"):
        first = curve(key, days_ago=1)
        assert book.reference(key, []) is None
        book.save("macro", key, first)
        assert book.reference(key, []).day == DATE - timedelta(days=1)
        old = f.Reference(
            key=key,
            day=DATE,
            fetched=now(),
            **({"gold": 500} if key == "AU9999" else {"five": "1.2", "ten": "1.3"}),
        )
        book.save("reference", key, old)
        assert book.reference(key, []) == old
        book.save("macro", key, curve(key))
        with pytest.raises(Unavailable):
            book.save("macro", key, first)
        with pytest.raises(Unavailable):
            book.save("macro", key, curve(key, length=30))
        dropped = curve(key)
        dropped.points.pop(-15)
        with pytest.raises(Unavailable):
            book.save("macro", key, dropped)
        assert len(book.context()["series"][key]["points"]) == 45
        assert book.context()["series"][key]["labels"] == m.COLUMNS[key]
        with pytest.raises(ValidationError):
            f.Reference(**old.model_dump(exclude_none=True), pe=12)
    assert not book.context()["issues"]
    book._file("macro", "CGB5Y").write_text("not valid")
    assert list(book.context()["series"]) == ["AU9999"] and book.context()["issues"]


def test_public_context_read_never_goes_online_and_partial_failure_is_explicit(db, monkeypatch):
    calls = []

    def fetch(provider, key):
        calls.append(key)
        if key == "USDCNY":
            raise Unavailable("测试数据暂缺")
        return curve(key)

    monkeypatch.setattr(m, "fetch", fetch)
    worker = Worker(db, LocalModel(enabled=False), Provider())
    app = create_app(db, TOKEN, worker=worker, start_worker=False)
    url = "/api/markets/context"
    with TestClient(app, base_url=HOST) as client:
        assert client.get(url).status_code == 401
        assert client.post(url, json={}).status_code == 401
        client.headers.update(AUTH)
        assert client.get(url).json() == {"series": {}, "issues": []}
        assert client.post(url, json={"key": "unknown"}).status_code == 422
        assert not calls
        result = client.post(url, json={}).json()
        assert len(result["updated"]) == 3 and len(result["issues"]) == 1
        assert "USDCNY" in result["issues"][0]
        data = client.get(url).json()["series"]
        assert set(data) == {"AU9999", "CGB5Y", "UST"}
        assert sorted(calls) == sorted(m.COLUMNS)
        assert data["UST"]["points"][-1]["values"] == ["4.30"] * 6
