"""Preview, check and import CSV statements atomically."""

from __future__ import annotations

import csv
import hashlib
import io

from pydantic import ValidationError

from .analytics import portfolio
from .db import Problem, audit, dump, rows
from .ledger import account, add_entry, instrument, mark, validate
from .types import CATEGORIES, KINDS, Account, Entry, Instrument, Price

FIELDS = {
    "ref": "流水号",
    "day": "日期",
    "account": "账户",
    "currency": "币种",
    "kind": "类型",
    "symbol": "代码",
    "name": "名称",
    "category": "资产类别",
    "quantity": "数量",
    "price": "单价",
    "cost": "单位成本",
    "amount": "金额",
    "fee": "费用",
    "destination": "转入账户",
    "received": "到账金额",
    "maturity": "到期日",
    "note": "备注",
}
QUOTE_FIELDS = {"day": "日期", "symbol": "代码", "price": "单价", "source": "来源"}


def csv_text(data, fields):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(fields.values())
    for row in data:
        line = []
        for k in fields:
            value = str(row.get(k) if row.get(k) is not None else "")
            # Guard formula interpretation in desktop spreadsheets.
            if value.lstrip().startswith(("=", "+", "-", "@", "＋", "－", "＝", "＠")):
                value = "'" + value
            line.append(value)
        writer.writerow(line)
    return "\ufeff" + output.getvalue()


def export(c):
    result = rows(
        c,
        """SELECT e.*,a.name AS account,a.currency,d.name AS destination,
                          i.name,i.category,i.maturity
                   FROM entries e JOIN accounts a ON e.account=a.id
                   LEFT JOIN instruments i ON i.symbol=e.symbol
                   LEFT JOIN accounts d ON d.id=e.destination
                   WHERE e.voided IS NULL ORDER BY e.day,e.id""",
    )
    for item in result:
        item["category"] = CATEGORIES.get(item["category"])
        item["kind"] = KINDS[item["kind"]]
    return csv_text(result, FIELDS)


def parse_csv(text: str, prices=False):
    if len(text.encode("utf8")) > 3_000_000:
        raise Problem("单个文件上限为 3 MB，请分批导入")
    source = io.StringIO(text.lstrip("\ufeff"), newline="")
    reader = csv.reader(source, strict=True)
    fields = QUOTE_FIELDS if prices else FIELDS
    translations = {v: k for k, v in fields.items()}
    try:
        header = [translations.get(h.strip(), h.strip()) for h in next(reader, [])]
        required = {"symbol", "day", "price"} if prices else {"ref", "day", "account", "kind"}
        if (
            len(header) != len(set(header))
            or not required.issubset(header)
            or not set(header) <= set(fields)
        ):
            raise Problem("表头与模板不符，请检查是否缺列、重复或使用了错误的模板。")
        parsed = []
        for line in reader:
            if not any(cell.strip() for cell in line):
                continue
            if len(parsed) >= 10000:
                raise Problem("单次导入最多 10,000 行")
            if len(line) != len(header):
                raise Problem(f"第 {reader.line_num} 行列数不符")
            row = {k: v.strip() for k, v in zip(header, line, strict=True) if v.strip()}
            if not required.issubset(row):
                raise Problem(f"第 {reader.line_num} 行缺少必填项")
            parsed.append((reader.line_num, row))
    except csv.Error as exc:
        raise Problem(f"CSV 第 {reader.line_num} 行格式有误") from exc
    if not parsed:
        raise Problem("请提供至少一条数据")
    return parsed


def error_text(exc: ValidationError):
    error = exc.errors(include_input=False, include_url=False)[0]
    name = ".".join(str(i) for i in error["loc"])
    msg = error["msg"].removeprefix("Value error, ")
    return f"{FIELDS.get(name, name)} {msg if any(ord(i) > 127 for i in msg) else '字段内容、类型或精度不符'}".strip()


def import_csv(db, text: str, *, prices=False, confirm: str | None = None):
    """Always exercise the real write path. Preview rolls it back."""
    data = parse_csv(text, prices)
    with db.txn(write=True, preview=not confirm) as c:
        revision = c.execute("SELECT IFNULL(MAX(id),0) FROM log").fetchone()[0]
        token = hashlib.sha256(dump([text, prices, revision]).encode()).hexdigest()
        if confirm and token != confirm:
            raise Problem("文件或账本已变化，请重新预览")
        accounts = {a["name"]: a for a in rows(c, "SELECT * FROM accounts")}
        assets = {a["symbol"]: a for a in rows(c, "SELECT * FROM instruments")}
        new_accounts = []
        new_assets = []
        sample = []
        inserted = 0
        price_keys = set()
        try:
            if not prices:
                for n, row in data:  # noqa: B007 - used to report import errors
                    name = row["account"]
                    if name not in accounts:
                        if not row.get("currency"):
                            raise Problem("新账户须指定币种")
                        acc = Account(name=name, currency=row["currency"])
                        accounts[name] = acc.model_dump() | {"id": account(c, acc)}
                        new_accounts.append(name)
                    currency = accounts[name]["currency"]
                    if row.get("currency", currency) != currency:
                        raise Problem("账户币种不一致")
                    if not row.get("symbol"):
                        if any(row.get(k) for k in ("name", "category", "maturity")):
                            raise Problem("标的信息缺少代码")
                        continue
                    s = row["symbol"].upper()
                    category = {v: k for k, v in CATEGORIES.items()}.get(
                        row.get("category"), row.get("category")
                    )
                    if s not in assets:
                        item = Instrument(
                            symbol=s,
                            name=row.get("name"),
                            category=category,
                            currency=currency,
                            maturity=row.get("maturity"),
                        )
                        instrument(c, item)
                        new_assets.append(s)
                        assets[s] = item.model_dump(mode="json")
                    known = assets[s]
                    if (category and known["category"] != category) or any(
                        k in row and row[k] != known[k] for k in ("name", "maturity")
                    ):
                        raise Problem("标的名称、资产类别或到期日与现有记录冲突")
            for n, row in data:
                if prices:
                    p = Price.model_validate(row)
                    if (p.symbol, p.day) in price_keys:
                        raise Problem("同一标的同日存在多条价格记录")
                    price_keys.add((p.symbol, p.day))
                    added = mark(c, p)
                else:
                    payload = {k: v for k, v in row.items() if k in Entry.model_fields}
                    if dest := row.get("destination"):
                        if dest not in accounts:
                            raise Problem("请先创建转入账户，或在同一文件中提供该账户的记录")
                        payload["destination"] = accounts[dest]["id"]
                    payload["kind"] = {v: k for k, v in KINDS.items()}.get(row["kind"], row["kind"])
                    payload["account"] = accounts[row["account"]]["id"]
                    entry = Entry.model_validate(payload)
                    _, added = add_entry(c, entry, check=False)
                inserted += int(added)
                if len(sample) < 8:
                    sample.append({"line": n, "row": row, "new": added})
        except (ValidationError, Problem) as exc:
            msg = error_text(exc) if isinstance(exc, ValidationError) else str(exc)
            raise Problem(f"第 {n} 行 · {msg}") from exc
        validate(c)
        view = portfolio(c)
        if confirm and inserted:
            audit(c, "csv.prices" if prices else "csv.entries", {"count": inserted})
        return {
            "inserted": inserted,
            "skipped": len(data) - inserted,
            "accounts": new_accounts,
            "assets": new_assets,
            "preview": sample,
            "token": token,
            "value": view["value"],
            "gaps": view["gaps"],
            "committed": bool(confirm),
        }
