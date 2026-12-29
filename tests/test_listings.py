"""An unavailable exchange directory must never look like a clean negative search."""

from io import BytesIO
from zipfile import ZipFile

import httpx

from quantagent import listings


def sample_tables():
    sh = "staticDate=2026-12-21 23:00:04\n"
    sh += "".join(f'_t.push({{val:"{i:06d}",val2:"其他"}})\n' for i in range(500))
    sh += '_t.push({val:"518880",val2:"黄金ETF华安"})\n_t.push({val:"501300",val2:"美元债LOF"})'
    rows = [
        ("证券代码", "证券简称"),
        *((str(i), "其他ETF") for i in range(150000, 150500)),
        ("159577", "美国50ETF汇添富"),
    ]
    sheet = (
        "<worksheet><sheetData>"
        + "".join(f"<row><c><t>{code}</t></c><c><t>{name}</t></c></row>" for code, name in rows)
        + "</sheetData></worksheet>"
    )
    sz = BytesIO()
    with ZipFile(sz, "w") as z:
        z.writestr("xl/worksheets/sheet1.xml", sheet)
    return {listings.SH: sh.encode(), listings.SZ: sz.getvalue()}


def test_report_downloads_only_complete_fixed_exchange_directories():
    tables = sample_tables()
    seen = []

    def download(req):
        assert req.method == "GET" and not req.content
        assert not req.headers.get("Authorization") and not req.headers.get("cookie")
        seen.append(str(req.url))
        return httpx.Response(200, content=tables[str(req.url)])

    out = listings.report(transport=httpx.MockTransport(download))
    assert seen == [listings.SH, listings.SZ]
    sh, sz = out["markets"]
    assert sh["count"] == 502 and sh["etf_count"] == 1
    assert sh["samples"] == ["518880.SH"]
    assert sh["hits"] == [{"code": "501300.SH", "label": "美元债LOF"}]
    assert sz["hits"] == [{"code": "159577.SZ", "label": "美国50ETF汇添富"}]
    assert sz["count"] == sz["etf_count"] == 501


def test_report_distinguishes_error_from_no_match_and_rejects_duplicates():
    tables = sample_tables()

    def download(req):
        return httpx.Response(200, content=tables[str(req.url)])

    tables[listings.SH] = tables[listings.SH].replace(b"518880", b"501300")
    sh, sz = listings.report(transport=httpx.MockTransport(download))["markets"]
    assert "error" in sh and "hits" not in sh and len(sz["hits"]) == 1
    tables[listings.SH] = sample_tables()[listings.SH].replace("美元".encode(), "其他".encode())
    tables[listings.SZ] = b"not an xlsx"
    sh, sz = listings.report(transport=httpx.MockTransport(download))["markets"]
    assert sh["hits"] == [] and "error" in sz and "hits" not in sz
    sh, sz = listings.report(
        transport=httpx.MockTransport(
            lambda req: httpx.Response(302, headers={"Location": "http://localhost/"})
        )
    )["markets"]
    assert all("error" in m and "hits" not in m for m in (sh, sz))
