"""Independent, immutable disclosures edition. No access to portfolios, secrets or ledger."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
from collections import Counter
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from .. import exchange
from ..db import Problem, dump, today
from ..platform_io import lock_exclusive
from . import disclosures, filings, vintages
from .archive import digest, file_revision
from .asof import History, iso, stamp
from .vintages import CAPITAL, ENDS, INPUTS, REPORT

ROOT = "fundamentals"
FILES = ("disclosures.bin", "capital.bin", "manifest.json")
SCHEMA = 2
SOURCES = {
    "公告快照 · Tushare / Qlib": f"{vintages.REPOSITORY}/tree/{vintages.REVISION}",
    "财务指标字段": "https://tushare.pro/document/2?doc_id=79",
    "实际披露日": "https://data.eastmoney.com/bbsj/yysj.html",
    "三表与后续版本": "https://data.eastmoney.com/bbsj/yjbb.html",
    "股本变动": "https://data.eastmoney.com/stockdata/stocklist.html",
}


def validate(records, caps):
    if not len(records) or not len(caps) or records.dtype != REPORT or caps.dtype != CAPITAL:
        raise Problem("历史财报结构异常")
    for field in ("period", "known", "published", "share_day", "begin_known"):
        for n in np.unique(records[field]):
            if n or field not in ("share_day", "begin_known"):
                try:
                    if not 19900101 <= n <= 22001231 or not iso(n):
                        raise Problem("财报日期异常")
                except ValueError:
                    raise Problem("财报日期异常") from None
    if (
        np.any(records["period"] >= records["published"])
        or np.any(records["published"] > records["known"])
        or not np.all(np.isin(records["period"] % 10000, ENDS))
        or np.any(records["share_day"] > records["period"])
        or np.any(records["begin_known"] > records["known"])
        or np.any((records["begin_known"] != 0) != np.isfinite(records["begin_assets"]))
        or np.any((records["share_day"] != 0) != np.isfinite(records["shares"]))
        or np.any(records["shares"] <= 0)
        or not np.all(np.isin(records["source"], [1, 2, 3, 4]))
        or not np.all(np.isin(records["matched"], [0, 1]))
    ):
        raise Problem("财报可用时间早于公告或口径异常")
    if np.any(~np.isfinite(caps["shares"])) or np.any(caps["shares"] <= 0):
        raise Problem("股本必须为正的有限值")
    if (
        not np.all(np.isin(caps["source"], [vintages.CLOSE, vintages.NOTICE, vintages.OBSERVED]))
        or np.any(caps["end"] < 19900101)
        or np.any((caps["notice"] == 0) != (caps["source"] == vintages.CLOSE))
        or np.any((caps["source"] == vintages.CLOSE) & (caps["end"] > vintages.LAST_CLOSE))
    ):
        raise Problem("股本变更缺少公告凭证")
    for d in np.unique(np.r_[caps["end"], caps["notice"]]):
        try:
            if d and (not 19900101 <= d <= 22001231 or not iso(d)):
                raise Problem("股本日期异常")
        except ValueError:
            raise Problem("股本日期异常") from None
    if any(np.any(np.isinf(records[field])) for field in INPUTS):
        raise Problem("财报含无穷值")
    for data, fields in ((records, ["code", "period", "known"]), (caps, ["code", "end", "notice"])):
        if any(not filings.CODE.fullmatch(c.decode()) for c in np.unique(data["code"])):
            raise Problem("财报证券代码错误")
        if len(np.unique(data[fields])) != len(data):
            raise Problem("发现重复的时点数据")
        for c in np.unique(data["document"]):
            if c and not disclosures.ART.fullmatch(c.decode()):
                raise Problem("公告引用格式错误")


def information(records, caps, through, collected):
    groups = Counter(map(int, records["period"]))
    reports = len(np.unique(records[["code", "period"]]))
    return dict(
        through=through,
        collected=collected,
        first=iso(min(groups)),
        latest=iso(max(groups)),
        stocks=len(np.unique(records["code"])),
        periods=len(groups),
        reports=reports,
        versions=len(records),
        additional=len(records) - reports,
        shares=len(caps),
        checked=int(records["matched"].sum()),
        sources=SOURCES,
    )


def write(path, records, caps, through, collected):
    validate(records, caps)
    summary = information(records, caps, through, collected)
    for name, values in zip(FILES[:2], (records, caps), strict=True):
        with (path / name).open("xb") as f:
            if os.name != "nt":
                os.fchmod(f.fileno(), 0o600)
            values.tofile(f)
    metadata = dict(
        schema=SCHEMA,
        snapshot=vintages.SHA,
        summary=summary,
        hashes=[digest(path / f) for f in FILES[:2]],
    )
    data = dump(metadata)
    (path / FILES[2]).write_text(data, encoding="utf-8", newline="\n")
    (path / FILES[2]).chmod(0o600)
    return hashlib.sha256(data.encode()).hexdigest()


def load(folder, key):
    if not re.fullmatch("[0-9a-f]{64}", key):
        raise Problem("财报版本号错误")
    p = folder / key
    if folder.is_symlink() or p.is_symlink() or any((p / n).is_symlink() for n in FILES):
        raise Problem("财报目录异常")
    path = p / FILES[2]
    if path.stat().st_size > 16000 or digest(path) != key:
        raise Problem("财报清单校验失败")
    meta = json.loads(path.read_bytes())
    if meta["schema"] != SCHEMA or meta["snapshot"] != vintages.SHA:
        raise Problem("财报格式已变更，请更新历史财报")
    summary = meta["summary"]
    data = []
    for name, kind, count, sha in zip(
        FILES[:2],
        (REPORT, CAPITAL),
        (summary["versions"], summary["shares"]),
        meta["hashes"],
        strict=True,
    ):
        path = p / name
        if (
            not 1 <= count <= 2_000_000
            or path.stat().st_size != kind.itemsize * count
            or digest(path) != sha
        ):
            raise Problem("财报文件损坏或不全，已暂停基本面研究")
        data.append(np.memmap(path, dtype=kind, mode="r"))
    return data[0], data[1], summary


def attach(tape, folder):
    from .service import current

    root = folder / ROOT
    tape.fingerprint = tape.meta["fingerprint"]
    tape.financial = None
    tape.financial_error = None
    try:
        key = current(root)
        if key:
            r, c, s = load(root, key)
            tape.financial = History(tape, r, c, {**s, "fingerprint": key})
            tape.fingerprint = hashlib.sha256((tape.meta["fingerprint"] + key).encode()).hexdigest()
    except (Problem, ValueError, KeyError, OSError, IndexError, TypeError) as exc:
        tape.financial_error = (
            str(exc) if isinstance(exc, Problem) else "财报库不可读，价格研究仍可使用"
        )
    return tape


def signature(root):
    from .service import current

    try:
        key = current(root)
        if not key:
            return None
        p = root / key
        if p.is_symlink():
            return "invalid"
        return key, [file_revision(p), *(file_revision(p / name) for name in FILES)]
    except (ValueError, OSError):
        return "invalid"


def verify(folder, tape):
    from .service import current

    root = folder / ROOT
    key = current(root)
    if not key or tape.financial is None:
        raise Problem(tape.financial_error or "本机尚无历史财报")
    r, c, s = load(root, key)
    validate(r, c)
    if information(r, c, s["through"], s["collected"]) != s:
        raise Problem("财报清单与离线重算不一致")
    book = tape.financial
    if book.summary.get("fingerprint") != key:
        raise Problem("历史财报在验证期间发生变化，请重新核验")
    ids = book.filings.stock[1:]
    unique = np.unique(ids)
    departed = sum("exit" in tape.assets[j] for j in unique)
    return dict(
        fingerprint=key, market=tape.fingerprint, matched_stocks=len(unique), retired=departed, **s
    )


def periods(through, earlier=None):
    end = date.fromisoformat(through)
    # Include the recently ended quarter if reports have begun appearing. Revisit
    # two complete fiscal years for updates, plus the full gap since the prior sync.
    ends = [
        date(y, mmdd // 100, mmdd % 100)
        for y in range(vintages.FIRST // 10000, end.year + 1)
        for mmdd in ENDS
    ]
    active = [q for q in ends if q < end]
    if earlier is not None:
        start = date.fromisoformat(earlier) - timedelta(days=2 * 366)
        active = [q for q in active if q >= start]
    return [d.isoformat() for d in reversed(active)]


def check_coverage(period, through, tables):
    """Allow just-ended, still-empty quarters. Fail closed on source-wide gaps."""
    age = (date.fromisoformat(through) - date.fromisoformat(period)).days
    grace = {"03-31": 40, "06-30": 70, "09-30": 40, "12-31": 130}[period[5:]]
    if age > grace:
        if min(len(tables[k]) for k in ("income", "cash", "balance", "summary", "calendar")) < 1200:
            raise Problem(f"{period} 财报数量异常，保留已验证版本")
    elif not tables["income"] and any(tables[k] for k in ("summary", "balance", "cash")):
        raise Problem(f"{period} 利润表暂缺，保留已验证版本")


def collect(session, period, step, read=filings.rows):
    tables = {}
    for k in ("calendar", "income", "balance", "cash", "summary"):
        tables[k] = disclosures.by_code(read(session, k, period, step))
    if period >= "2026-09-30" or period == "2025-12-31":
        # Industry-specific balance and cash statements are missing from the
        # general corporate endpoints. Only send full public issuer groups.
        sector = [k for k, r in tables["income"].items() if r.get("ORG_TYPE") != "通用"]
        for k in ("financial_balance", "financial_cash"):
            if period == "2025-12-31" and k == "financial_cash":
                continue
            tables[k] = {}
            for pos in range(0, len(sector), 120):
                tables[k].update(
                    disclosures.by_code(
                        read(session, k, period, step, sector=sector[pos : pos + 120])
                    )
                )
    return tables


def _cache(path, period, fetch):
    # These are computed public rows, not pickles. Resume only complete, hashed blocks.
    file = path / (period + ".part")
    if file.is_symlink():
        raise Problem("财报分段路径异常")
    if file.exists() and 32 < file.stat().st_size < 20_000_000:
        buf = file.read_bytes()
        if hashlib.sha256(buf[32:]).digest() == buf[:32] and (len(buf) - 32) % REPORT.itemsize == 0:
            return np.frombuffer(buf, dtype=REPORT, offset=32)
    data = fetch()
    with tempfile.NamedTemporaryFile(dir=path, delete=False) as f:
        payload = data.tobytes()
        f.write(hashlib.sha256(payload).digest() + payload)
    os.replace(f.name, file)
    return data


def build(root, work, through, step, prior=None, *, reader=filings.rows, all_periods=False):
    end = stamp(date.fromisoformat(through))
    collected = today()
    if prior is None:
        if shutil.disk_usage(root).free < 1_800_000_000:
            raise Problem("首次同步财报需要约 1.8 GB 可用空间")
        file = vintages.download(root, step)
        if digest(file) != vintages.SHA:
            file.unlink()
            raise Problem("财报快照摘要不一致，请重新下载")
        original, caps = vintages.snapshot(file, step)
        old = None
    else:
        old, caps, summary = prior
        if through < summary["through"]:
            raise Problem("财报截止日期将倒退，保留原版本")
        original = old[old["source"] == vintages.PIT]
    previous = summary["through"] if prior is not None else None
    wanted = periods(through, None if all_periods else previous)
    step("核对股本公告与生效日", 22)
    suffix = "full" if not previous else ("deep-" if all_periods else "") + previous
    resume = root / (f"batch-v{SCHEMA}-" + through + "-" + suffix)
    if resume.is_symlink():
        raise Problem("财报暂存路径异常")
    resume.mkdir(mode=0o700, exist_ok=True)
    with exchange.client() as session:
        start = max(2026, int(previous[:4]) - 1 if previous and not all_periods else 2026)
        extra = []
        for year in range(start, int(through[:4]) + 1):
            interval = (f"{year}-01-01", min(through, f"{year}-12-31"))
            extra.extend(reader(session, "shares", interval, step))
        fresh = disclosures.changes(extra, end)
        caps = disclosures.append_only(
            caps,
            fresh,
            stamp(collected),
            shares=True,
            sealed=filings.date_key(previous) if previous else 0,
        )
        basis = disclosures.capital_map(caps)
        parts = []
        annual = {}

        def read(session, k, period, step, **kw):
            if k in ("balance", "financial_balance") and period.endswith("12-31"):
                cache = (k, period, tuple(kw.get("sector", ())))
                if cache not in annual:
                    annual[cache] = list(reader(session, k, period, step, **kw))
                return annual[cache]
            return reader(session, k, period, step, **kw)

        def fetch(period):
            d = filings.date_key(period)
            tables = collect(session, period, step, read)
            check_coverage(period, through, tables)
            y = int(period[:4]) - 1
            if y >= vintages.FIRST // 10000:
                prior_end = f"{y}-12-31"
                tables["begin"] = disclosures.by_code(read(session, "balance", prior_end, step))
                if y >= 2025:
                    sector = [k for k, r in tables["income"].items() if r.get("ORG_TYPE") != "通用"]
                    for pos in range(0, len(sector), 120):
                        tables["begin"].update(
                            disclosures.by_code(
                                read(
                                    session,
                                    "financial_balance",
                                    prior_end,
                                    step,
                                    sector=sector[pos : pos + 120],
                                )
                            )
                        )
            return disclosures.quarter(d, original[original["period"] == d], tables, basis, end)

        for i, q in enumerate(wanted):
            step(f"核对公告与三表 · {q} · {i + 1}/{len(wanted)}", 23 + int(70 * i / len(wanted)))
            parts.append(_cache(resume, q, lambda q=q: fetch(q)))
    records = np.concatenate(parts)
    if old is not None:
        # Never add an orphan backfill to an already sealed historical period.
        # A change with no verifiable, later update date becomes a new observation.
        records = disclosures.append_only(
            old,
            records[records["source"] != vintages.PIT],
            stamp(collected),
            sealed=filings.date_key(previous),
        )
    step("核对报告版本、股本和数据指纹", 94)
    if len(records) < 180_000 or len(caps) < 25_000:
        raise Problem("财务历史明显不全，未发布")
    for q in wanted[:2]:
        grace = 130 if q.endswith("12-31") else 70 if q.endswith("06-30") else 40
        if (date.fromisoformat(through) - date.fromisoformat(q)).days > grace and np.count_nonzero(
            records["period"] == filings.date_key(q)
        ) < 1200:
            raise Problem("近期报告明显缺失，保留原财报库")
    key = write(work, records, caps, through, collected.isoformat())
    return key, resume


def install(root, work, key, tape, step, expected):
    from .service import current

    if current(root) != expected:
        raise Problem("财报库已在其他进程更新")
    target = root / key
    if target.is_symlink():
        raise Problem("财报目标路径异常")
    if target.exists():
        if not target.is_dir() or {p.name for p in target.iterdir()} != set(FILES):
            raise Problem("目标路径包含其他资料")
        for name in FILES:
            os.replace(work / name, target / name)
    else:
        work.rename(target)
    data, caps, summary = load(root, key)
    History(tape, data, caps, summary)
    step("写入已验证的财报版本", 99)
    if current(root) != expected:
        raise Problem("财报库已在其他进程更新")
    with tempfile.NamedTemporaryFile(dir=root, delete=False) as f:
        f.write((key + "\n").encode())
    os.replace(f.name, root / "current")
    return summary


@contextmanager
def exclusive(root: Path):
    lock = root / ".lock"
    if root.is_symlink() or root.is_junction() or lock.is_symlink() or lock.is_junction():
        raise Problem("财报库路径异常")
    root.mkdir(exist_ok=True, mode=0o700)
    if lock.exists() and (not lock.is_file() or lock.stat().st_nlink != 1):
        raise Problem("财报锁文件异常")
    with lock.open("ab") as handle:
        try:
            lock_exclusive(handle)
        except BlockingIOError:
            raise Problem("另一个财报同步正在运行") from None
        yield


def unchanged(root, work, previous, key):
    """Refresh time alone must not fork an otherwise identical, verified dataset."""
    old = root / previous / FILES[2]
    new = work / FILES[2]
    if digest(old) != previous or digest(new) != key:
        return False
    before, after = json.loads(old.read_bytes()), json.loads(new.read_bytes())
    for meta in (before, after):
        meta["summary"].pop("collected")
    return before == after


def refresh(folder, tape, step, *, all_periods=False):
    from .service import current

    root = folder / ROOT
    with exclusive(root):
        previous = current(root)
        prior = None
        if previous:
            try:
                prior = load(root, previous)
            except (OSError, ValueError, KeyError, TypeError):
                step("原财报文件异常，重新核对来源", 0)
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            work = Path(tmp) / "ready"
            work.mkdir(mode=0o700)
            key, resume = build(
                root, work, tape.meta["dates"][-1], step, prior, all_periods=all_periods
            )
            if prior is not None and unchanged(root, work, previous, key):
                if current(root) != previous:
                    raise Problem("财报库已在其他进程更新")
                step("内容未变，沿用已验证的财报版本", 99)
                result = prior[2]
            else:
                result = install(root, work, key, tape, step, previous)
        for p in resume.iterdir():
            if not p.is_symlink() and re.fullmatch(r"\d{4}-\d{2}-\d{2}\.part", p.name):
                p.unlink(missing_ok=True)
        if not any(resume.iterdir()):
            resume.rmdir()
        (root / "indicators.part").unlink(missing_ok=True)
        return result
