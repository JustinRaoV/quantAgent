"""Contract tests use small, deterministic public-source lookalikes. No external traffic."""

import json
from datetime import datetime, timedelta
from decimal import Decimal as D
from types import SimpleNamespace

import httpx
import pytest
from pydantic import ValidationError

from quantagent import funds as f
from quantagent.db import TZ, today
from quantagent.market import PublicData, Unavailable

A = "513100.SH"
THEN = datetime(2024, 4, 1, tzinfo=TZ)
TS = int(THEN.timestamp() * 1000)
NOTICE = "AN202511111234567"


def public(data):
    def send(request):
        assert request.url.scheme == "https" and request.method == "GET"
        assert not ({"cookie", "authorization"} & set(request.headers))
        if isinstance(data, bytes):
            return httpx.Response(200, content=data)
        return (
            httpx.Response(200, text=data)
            if isinstance(data, str)
            else httpx.Response(200, json=data)
        )

    return PublicData(httpx.MockTransport(send))


def feed(at=THEN.replace(hour=15), **overrides):
    fields = [""] * 83
    base = {
        2: "513100",
        3: "1.10",
        4: "1.02",
        5: "1.05",
        6: "100",
        30: at.strftime("%Y%m%d%H%M%S"),
        33: "1.12",
        34: "1.02",
        35: "1.1/100/10900",
        61: "ETF",
        77: "10.00",
        78: "1.000",
        82: "CNY",
    }
    for k, v in {**base, **overrides}.items():
        fields[int(k)] = str(v)
    fields[1] = "纳指ETF"
    return ('v_sh513100="' + "~".join(fields) + '";\n').encode("gb18030")


def test_snapshot_identity_time_turnover_and_indication():
    q = f.get_snapshot(public(feed()), A)
    assert q.at == THEN.replace(hour=15)
    assert (q.iopv, q.amount, q.lots) == (D(1), D(10900), D(100))
    for part in ({"77": "9.99"}, {"78": ""}, {"78": "0"}, {"77": "--"}):
        assert f.get_snapshot(public(feed(**part)), A).iopv is None
    with pytest.raises(Unavailable, match="代码"):
        f.get_snapshot(public(feed()), "513300.SH")
    with pytest.raises(ValueError, match="快照日期"):
        f.get_snapshot(public(feed(datetime.now(TZ) + timedelta(days=1))), A)


@pytest.mark.parametrize(
    "overrides",
    [
        {"61": "GP"},
        {"82": "USD"},
        {"2": "513300"},
        {"35": "1.10/77/9000"},
        {"35": "1.10/100/999999"},
        {"34": "1.2"},
        {"5": "0"},
        {"6": "1e6"},
    ],
)
def test_snapshot_schema_drift_never_published(overrides):
    with pytest.raises(ValueError):
        f.get_snapshot(public(feed(**overrides)), A)


def nav_text(rows, code="513100"):
    return f'var fS_code = "{code}";var ishb = false;var Data_netWorthTrend = {json.dumps(rows)};'


def test_net_worth_reads_only_literals_and_handles_binary_roundoff():
    script = nav_text([{"x": TS, "y": "3.6128999999999998"}]) + "evil();"
    x = f.net_worth(public(script), A)
    assert x.values[0].day == THEN.date()
    assert x.values[0].value == D("3.6129")
    for mutant in (
        script.replace("513100", "513101"),
        script.replace("false", "true"),
        script * 2,
        script.replace("];", "]+1;"),
        script.replace("3.6128999999999998", "3.612899915"),
        script.replace("3.6128999999999998", "-2"),
        script.replace(str(TS), str(TS + 10)),
        script.replace(str(TS), "true"),
        script.replace(str(TS), "8000000000001"),
        nav_text([{"x": TS, "y": 1}, {"x": TS, "y": 1}]),
        nav_text([{"x": TS + 86400000, "y": 1}, {"x": TS, "y": 2}]),
    ):
        with pytest.raises(ValueError):
            f.net_worth(public(mutant), A)


def test_profiles_match_exact_tracker_and_disclosed_size_date():
    fields = {
        "基金代码": "513100（主代码）",
        "基金全称": "测试ETF",
        "基金类型": "ETF",
        "跟踪标的": "纳斯达克100指数",
        "基金管理人": "基金测试",
        "成立日期/规模": "2020年01月02日 / 10亿份",
        "管理费率": "0.60%（每年）",
        "托管费率": "0.20%（每年）",
        "净资产规模": "1,006.32亿元（截止至：2024年03月31日）份额规模1.23",
    }
    dom = (
        "<table>"
        + "".join(f"<tr><th>{k}</th><td>{v}</td></tr>" for k, v in fields.items())
        + "</table>"
    )
    p = f.profile(public(dom), A)
    assert p.index == "NDX" and p.size == D("1006.32")
    assert p.size_day.isoformat() == "2024-03-31" and p.established == "2020-01-02"
    assert p.manager == "基金测试" and p.fee + p.custody == D(".80")
    assert (
        f.profile(public(dom.replace("纳斯达克100指数", "中证红利低波动指数")), A).index
        == "CSIH30269"
    )
    assert (
        f.profile(public(dom.replace("纳斯达克100指数", "中证红利低波动100指数")), A).index is None
    )
    assert f.profile(public(dom.replace("0.60%（每年）", "--")), A).fee is None
    with pytest.raises(Unavailable):
        f.profile(public(dom), "518880.SH")


def test_announcements_checked_by_code_and_date():
    ok = {
        "notice_date": "2024-04-01",
        "art_code": NOTICE,
        "title": "溢价风险提示",
        "codes": [{"stock_code": "513100"}],
    }
    invalid = [
        ok | {"codes": [{"stock_code": "518880"}]},
        ok | {"art_code": "not-an-id"},
        ok | {"notice_date": str(today() + timedelta(days=1))},
    ]
    seen = []

    def send(req):
        seen.append(req.url.params)
        return httpx.Response(200, json={"data": {"list": [ok, *invalid]}})

    b = f.bulletins(PublicData(httpx.MockTransport(send)), A)
    assert len(b.items) == 1 and b.items[0].code == NOTICE
    assert seen[0]["ann_type"] == "FUND" and seen[0]["stock_list"] == "513100"
    with pytest.raises(Unavailable):
        f.bulletins(public({"data": {"list": invalid}}), A)


def index_data(**extra):
    row = {
        "index_code": "NDX",
        "name": "纳指100",
        "pe": 20,
        "pb": 3.6,
        "ts": TS,
        "date": "04-01",
        "pe_percentile": "0.20",
        "pb_percentile": "0.7601",
        "yeild": "0.0152",
    }
    return {"result_code": 0, "data": {"items": [row | extra]}}


def test_reference_and_history_endpoints_have_to_agree():
    ref = f.index_value(index_data(), "NDX")
    assert ref.pe == 20 and ref.pb_rank == D("76.01") and ref.dividend == D("1.52")
    assert ref.pe_rank == 20 and ref.url.startswith("https://")
    assert f.index_value(index_data(pe=-1), "NDX").pe is None
    for change in (
        {"date": "01-01"},
        {"name": "标普500"},
        {"index_code": "SH000300"},
        {"pe_percentile": 1.3},
    ):
        with pytest.raises((ValidationError, Unavailable)):
            f.index_value(index_data(**change), "NDX")

    def history(url, params):
        assert params == {"day": "all"} and url.endswith("/NDX")
        key = "pe" if "/pe_history/" in url else "pb"
        return {
            "result_code": 0,
            "data": {
                "index_eva_" + key + "_growths": [
                    {"ts": TS - 86400000, key: 2},
                    {"ts": TS, key: getattr(ref, key)},
                ]
            },
        }

    data = f.value_history(SimpleNamespace(_get=history), ref)
    assert data.pe[-1].value == ref.pe and data.pb[-1].value == ref.pb
    with pytest.raises(Unavailable, match="末值"):
        f.value_history(SimpleNamespace(_get=history), ref.model_copy(update={"pe": D("20.01")}))
    with pytest.raises(ValidationError):
        f.Multiples(key="NDX", pe=list(reversed(data.pe)), pb=data.pb, fetched=data.fetched)


def test_gold_and_yields_have_different_units_and_no_equity_metrics():
    def source(header, row):
        return public(
            "<table><tr><th>"
            + "</th><th>".join(header.split())
            + "</th></tr><tr><td>"
            + "</td><td>".join(row.split())
            + "</td></tr></table>"
        )

    metal = source("日期 合约 开盘价 最高价 最低价 收盘价", f"{today()} Au99.99 640 649 631 645.22")
    gold = f.special_value(metal, f.GOLD_KEY)
    assert gold.gold == D("645.22") and gold.pe is None and "sge.com.cn" in gold.url
    bond = source(
        "曲线名称 日期 3月 6月 1年 3年 5年 7年 10年 30年",
        f"中债国债收益率曲线 {today()} 1 1 1 1 1.4231 1 1.6821 1",
    )
    rate = f.special_value(bond, f.BOND_KEY)
    assert rate.five == D("1.4231") and rate.ten == D("1.6821") and rate.pb is None
    assert "chinabond.com.cn" in rate.url
    for key, provider in [(f.GOLD_KEY, bond), (f.BOND_KEY, metal), ("unknown", metal)]:
        with pytest.raises(Unavailable):
            f.special_value(provider, key)
