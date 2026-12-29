"""Independent audit of the local export. Only the Python standard library is needed."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import statistics
from collections import defaultdict
from datetime import date
from pathlib import Path


def check(condition, what):
    if not condition:
        raise ValueError("复核失败 · " + what)


def near(value, expected, what, tol=0.000012):
    check(math.isclose(float(value), float(expected), rel_tol=0, abs_tol=tol), what)


def read_table(folder, n):
    (path,) = folder.glob(f"{n:02}_*.csv")
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def canonical(data):
    return json.dumps(
        data, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(",", ":")
    ).encode()


def hashof(data):
    return hashlib.sha256(data).hexdigest()


def integrity(folder):
    files = set()
    for line in (folder / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        h, fn = line.split("  ", 1)
        p = folder / fn
        check(p.name == fn and not p.is_symlink() and fn not in files, "无效清单")
        check(hashof(p.read_bytes()) == h, fn)
        files.add(fn)
    must = {"index.html", "cycle.json", "sources.json", "protocol.json", "verify.py", "研究说明.md"}
    check(must <= files, "缺少文件")
    check({p.name for p in folder.glob("*.csv")} <= files, "数据表未签入清单")
    data = json.loads((folder / "cycle.json").read_bytes())
    identity = data.pop("id")
    check(hashof(canonical(data)) == identity, "研究指纹")
    data["id"] = identity
    src = json.loads((folder / "sources.json").read_bytes())
    check(len(src) == data["sourceCount"] and hashof(canonical(src)) == data["sources"], "源指纹")
    raw = (folder / "protocol.json").read_bytes()
    check(data["protocol"] == hashof(raw), "规则指纹")
    spec = json.loads(raw)
    check({k: v[1] for k, v in spec["plans"].items()} == data["plans"], "规则配比")
    check(spec["capital"] == data["capital"], "本金")
    html = (folder / "index.html").read_text(encoding="utf-8")
    payload = html.split('application/json" id="study">', 1)[1].split("</script>", 1)[0]
    check(json.loads(payload) == data, "网页使用的分析结果")
    return data


def replay(x, capital=1):
    values = [capital]
    high = capital
    dd = 0
    for v in x:
        end = values[-1] * (1 + v / 100)
        check(end > 0 and math.isfinite(end), "净值")
        high = max(high, end)
        dd = min(dd, 100 * (end / high - 1))
        values.append(end)
    return values, dd


def compound(values, n):
    return 100 * ((values[-1] / values[0]) ** (n / (len(values) - 1)) - 1)


def portfolio_checks(folder, d):
    plan = defaultdict(dict)
    for row in read_table(folder, 1):
        plan[row["方案ID"]][row["资产ID"]] = float(row["权重%"])
    check(plan == d["plans"], "导出权重")
    asset = read_table(folder, 2)
    stamps = [r["月份"] for r in asset]
    check(stamps == d["months"], "月收益起点")
    check(
        all(int(m[:4]) * 12 + int(m[5:]) == 2006 * 12 + i + 1 for i, m in enumerate(stamps)),
        "连续月数",
    )
    cpi = [float(asset[0]["上月CPI"]), *(float(r["本月CPI"]) for r in asset)]
    check(cpi == d["cpi"], "物价水平")
    ledger = defaultdict(dict)
    for r in read_table(folder, 3):
        ledger[r["方案ID"]][r["月份"]] = r
    paths = {}
    for i, r in enumerate(asset):
        near(cpi[i], r["上月CPI"], "CPI 月度衔接")
        for key, base in [
            ("gold", "goldUSD"),
            ("us7", "us7USD"),
            ("us20", "us20USD"),
            ("ndx", "xndx"),
        ]:
            local = 100 * ((1 + float(r[base]) / 100) * (1 + float(r["fx"]) / 100) - 1)
            near(float(r[key]), local, key + " 本币", 1e-8)
        for k in d["monthly"]:
            near(r[k], d["monthly"][k][i], k + " 月度表", 1e-10)
    cap = d["capital"]
    for k, w in plan.items():
        near(sum(w.values()), 100, "权重和")
        check(min(w.values()) >= 0, "空头")
        x = [math.fsum(float(r[a]) * p / 100 for a, p in w.items()) for r in asset]
        for i, v in enumerate(x):
            near(v, asset[i][k], k + " " + stamps[i], 1e-8)
        paths[k] = x
        v, dd = replay(x, cap)
        real = [z * cpi[0] / level for z, level in zip(v, cpi, strict=True)]
        row = d["windows"]["all"]["rows"][k]
        near(compound(v, 12), row["cagr"], k + " 年化")
        near(dd, row["drawdown"], k + " 最大回撤")
        near(statistics.stdev(x) * math.sqrt(12), row["vol"], k + " 波动")
        near(compound(real, 12), row["real"], k + " 实际年化")
        near(v[-1], row["final"], k + " 期末", 0.011)
        near(real[-1], row["realFinal"], k + " 购买力", 0.011)
        for i, m in enumerate(stamps, 1):
            r = ledger[k][m]
            near(v[i], r["名义元"], k + " 月结", 0.011)
            near(real[i], r["实际元"], k + " 月末购买力", 0.011)
            near(100 * (v[i] / max(v[: i + 1]) - 1), r["回撤%"], k + " 月末回撤")
        for horizon in d["stats"][k]["rolling"]:
            h = horizon["h"]
            for vals, minimum, losses in [(v, "minimum", "loss"), (real, "realMin", "realLoss")]:
                windows = [compound(vals[j : j + h + 1], 12) for j in range(len(vals) - h)]
                near(min(windows), horizon[minimum], k + " 最差持有期")
                check(
                    sum(y < 0 for y in windows) == horizon[losses] and len(windows) == horizon["n"],
                    k + " 亏损次数",
                )
    for tag in ("events", "windows"):
        for w in d[tag].values():
            a, b = stamps.index(w["first"]), stamps.index(w["last"]) + 1
            for k, x in paths.items():
                value, dd = replay(x[a:b])
                near(100 * (value[-1] - 1), w["rows"][k]["total"], "分段收益 " + k)
                near(dd, w["rows"][k]["drawdown"], "分段回撤 " + k)
    for r in read_table(folder, 4):
        k = r["ID"]
        a, b = stamps.index(r["起始月"]), stamps.index(r["截止月"]) + 1
        v, dd = replay(d["monthly"][k][a:b], cap)
        near(v[-1], r["期末元"], "导出区间金额", 0.011)
        near(dd, r["最大回撤%"], "导出区间回撤")
        if b - a >= 12:
            near(compound(v, 12), r["年化%"], "导出年化")
    yield10 = {q["月份"]: q for q in read_table(folder, 12) if q["期限年"] == "10"}
    for i, r in enumerate(read_table(folder, 8)):
        a = i * 3
        check(stamps[a + 2] == r["季度末"], "季度末")
        if i:
            for y, bp in [("中债%", "中债10年曲线变动bp"), ("美债%", "美债变动bp")]:
                near(
                    (float(yield10[stamps[a + 2]][y]) - float(yield10[stamps[a - 1]][y])) * 100,
                    r[bp],
                    "十年利率",
                )
        else:
            check(r["中债10年曲线变动bp"] == "", "首季缺去年末数据")
        for k, x in paths.items():
            near((replay(x[a : a + 3])[0][-1] - 1) * 100, r[k], k + " 单季")
    for z in d["tests"]:
        spread = [
            (a - b) * 12 for a, b in zip(paths[z["candidate"]], paths[z["control"]], strict=True)
        ]
        near(statistics.mean(spread), z["difference"], "配对差")
    return len(paths) * len(asset)


def execution_checks(folder, d):
    returns = defaultdict(list)
    for row in read_table(folder, 21):
        returns[row["回放指纹"]].append(float(row["月收益%"]))
    source = d["validation"]
    books = read_table(folder, 20)
    check(len(returns) == len(books), "账户对应")
    for row in books:
        r = returns[row["回放指纹"]]
        check(len(r) == int(row["月数"]), "实测月数")
        path, dd = replay(r, d["capital"])
        near(path[-1], row["期末元"], "模拟金额", 0.06)
        near(compound(path, 12), row["年化%"], "模拟年化")
        check(float(row["逐日回撤%"]) <= dd + 0.00002, "逐日回撤")
        p = source["navs"]["ndx"]["latest"]
        gap = int(row["期末513100份数"]) * (p["close"] - p["nav"])
        near(gap, row["按净值重估差额元"], "期末溢价", 0.011)
        near(path[-1] - gap, row["重估后期末元"], "净值重估", 0.06)
        check(float(row["成本元"]) >= 0, "交易成本")
    for row in read_table(folder, 22):
        near((float(row["市价"]) / float(row["同日净值"]) - 1) * 100, row["事后价差%"], "同日价差")
    for w in source["stitched"].values():
        for k1, k2 in [("monthly", "metrics"), ("exchangeMonthly", "exchange")]:
            p, dd = replay(w[k1], d["capital"])
            near(p[-1], w[k2]["final"], "接续期末", 0.011)
            near(dd, w[k2]["drawdown"], "接续回撤")
    exposures = defaultdict(list)
    for row in read_table(folder, 29):
        exposures[row["回放指纹"]].append(row)
    for row in books:
        held = exposures[row["回放指纹"]]
        near(sum(float(x["目标%"]) for x in held), 100, "目标配平", 0.001)
        near(sum(float(x["日均%"]) for x in held), 100, "日均仓位", 0.001)
        near(sum(float(x["盈亏元"]) for x in held) + d["capital"], row["期末元"], "盈亏配平", 0.08)
    entries = read_table(folder, 30)
    check(len(entries) == 6 * (83 + 59 + 35) == len({x["回放指纹"] for x in entries}), "独立账户")
    for e in entries:
        v = float(e["期末元"])
        h = int(e["持有月数"])
        i = d["months"].index(e["首月"])
        check(d["months"][i + h - 1] == e["末月"], "独立持有时间")
        near(v * d["cpi"][i] / d["cpi"][i + h], e["实际元"], "到期购买力", 0.01)
        near(100 * ((v / d["capital"]) ** (12 / h) - 1), e["年化%"], "到期年化")
        check(float(e["最低资产元"]) <= min(v, d["capital"]), "期间最低资产")
    return len(books), len(entries)


def check_joint(folder, d):
    rows = read_table(folder, 33)
    calendar = d["months"]
    seen = set()
    for row in rows:
        t = calendar.index(row["起始月"])
        h = int(row["持有月数"])
        basis = row["年化口径"]
        check(basis in ("名义", "实际") and h in (12, 36, 60, 120, 180), "同跌核对口径")
        check(calendar[t + h - 1] == row["到期月"], "同跌核对日期")
        seen.add((t, h, basis))
        returns = {}
        for k in ["ndx", "gold", "cn7", "us7", *d["order"]]:
            ratio = math.prod(1 + x / 100 for x in d["monthly"][k][t : t + h])
            if basis == "实际":
                ratio /= d["cpi"][t + h] / d["cpi"][t]
            returns[k] = 100 * (ratio ** (12 / h) - 1)
            near(returns[k], row[k], "同跌核对 " + k)
        if returns["ndx"] < 0:
            label = "两者都亏" if returns["gold"] < 0 else "只有纳指亏"
        else:
            label = "只有黄金亏" if returns["gold"] < 0 else "两者都没亏"
        check(row["到期盈亏"] == label, "同跌分组")
    check(
        len(seen) == len(rows) == 2 * sum(len(calendar) - h + 1 for h in (12, 36, 60, 120, 180)),
        "同跌起投次数",
    )


def check_lots(folder, d):
    """Cross-check signal-date budgets in integer fen, shares, NAV and reference restarts."""
    modes = ("差额取整", "目标取整", "合并预算")
    quotes = read_table(folder, 34)
    stamps = d["months"][-94:]
    capital = d["capital"]
    check(len(quotes) == 2 * len(stamps), "两种静态取整")
    for i, r in enumerate(quotes):
        check(r["月末"][:7] == stamps[i // 2] and r["取整"] == modes[1 + i % 2], "静态取整日期")
        f, t = (round(float(r[k]) * 100) for k in ("五年每手元", "十年每手元"))
        check(min(f, t) >= 100000, "国债手价异常")
        n, m = int(r["五年手数"]), int(r["十年手数"])
        near(r["合计元"], (n * f + m * t) / 100, "国债取整金额")
        a, b = capital * 15, capital * 40
        if i % 2 == 0:
            check((n, m) == (a // f, b // t), "单项预算")
            continue
        check(
            f == round(float(quotes[i - 1]["五年每手元"]) * 100)
            and t == round(float(quotes[i - 1]["十年每手元"]) * 100),
            "两法价格",
        )
        options = []
        for x in range((a + b) // f + 1):
            for y in range((a + b - x * f) // t + 1):
                u, v = a - x * f, b - y * t
                if abs(u) < f and abs(v) < t:
                    options.append((u * u + u * v + v * v, y, x))
        check(min(options)[1:] == (m, n), "合并预算枚举")
    v = d["validation"]
    for no in [35, 36]:
        rows = read_table(folder, no)
        check(len(rows) == (12 if no == 35 else 531), "取整对照组数")
        keys = set()
        for r in rows:
            start, end = r["起月"], r["止月"]
            h = stamps.index(end) - stamps.index(start) + 1
            freq = {"每月": "monthly", "每季": "quarterly"}[r["周期"]]
            stress = int(r["成本倍数"])
            check(stress in (1, 2) and r["取整"] in modes, "取整对照方式")
            keys.add((start, end, freq, stress, r["取整"]))
            if no == 35:
                check(h == 94, "取整全期")
                baseline = v["cadence"]["weather"][freq]
                if stress == 2:
                    baseline = baseline["stress"]
                    final = baseline["ending"]
                else:
                    final = baseline["metrics"]["final"]
                draw, cost = baseline["max_drawdown"], baseline["trade_cost"]
            else:
                check(h == int(r["月数"]) and freq == "monthly" and stress == 1, "取整独立月数")
                base = v["starts"]["weather"][str(h)][stamps.index(start)]
                final, draw, cost = base["final"], base["drawdown"], base["cost"]
            if r["取整"] == modes[0]:
                for k, z in [("期末元", final), ("日回撤百分比", draw), ("成本元", cost)]:
                    near(r[k], z, "取整复现 " + k)
            near(
                100 * ((float(r["期末元"]) / capital) ** (12 / h) - 1), r["年化百分比"], "取整年化"
            )
            avg = float(r["国债均仓百分比"])
            near(avg, float(r["五年均仓百分比"]) + float(r["十年均仓百分比"]), "均仓配平")
            check(abs(avg - 55) <= float(r["债仓平均绝对偏离百分点"]) + 0.00001, "平均偏离")
        check(len(keys) == len(rows), "取整对照重复")


def verify(folder):
    d = integrity(folder)
    n = portfolio_checks(folder, d)
    m, entries = execution_checks(folder, d)
    check_joint(folder, d)
    check_lots(folder, d)
    for row in read_table(folder, 13):
        us, cn = map(float, [row["美债原币一年%"], row["中债持有一年%"]])
        near(100 * ((1 + cn / 100) / (1 + us / 100) - 1), row["打平汇率变动%"], "汇率打平", 0.00003)
    for row in read_table(folder, 32):
        days = (
            date.fromisoformat(row["月末收益率日期"]) - date.fromisoformat(row["收益率日期"])
        ).days
        start = float(row["3个月起始收益率%"])
        end = float(row["月末3个月利率%"])
        near(
            (start * 91 - end * (91 - days)) / (365 + end * (91 - days) / 100),
            row["月度持有回报%"],
            "91 天短券",
        )
    a = d["prior"]["annual"]
    if a:
        for e in a["events"]:
            i, j = e["first"] - a["first"], e["last"] - a["first"] + 1
            for k, r in e["rows"].items():
                path, dd = replay(a["yearly"][k][i:j])
                near(compound(path, 1), r["cagr"], "年度旁证")
                near(dd, r["drawdown"], "年末回撤")
    return f"已核对 {n} 个组合月、{m} 个模拟账户、{entries} 次独立起投、国债整手试算、配比、购买力、汇率、回撤和结果指纹。"


if __name__ == "__main__":
    print(verify(Path(__file__).resolve().parent))
