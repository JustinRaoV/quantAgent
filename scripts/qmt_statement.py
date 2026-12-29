r"""Read one authorized Windows MiniQMT session. No login or trading methods.

Run with the Python / XtQuant environment supplied by the broker:
    python qmt_statement.py "D:\MiniQMT\userdata_mini"
Copy the resulting personal TSV to the Mac for review. Delete it after use.
"""

import os
import re
import secrets
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

BEIJING = timezone(timedelta(hours=8))


class Incomplete(ValueError):
    pass


def amount(value):
    result = Decimal(str(value))
    if not result.is_finite() or result < 0 or result > Decimal("99999999999999.99"):
        raise Incomplete("金额无效，未导出。")
    if result != result.quantize(Decimal(".01")):
        raise Incomplete("余额精度异常，请直接核对终端。")
    return result


def snapshot(client, account, alias, when):
    """Only include a reconciliation draft, never the broker's account number."""
    if (
        not alias
        or len(alias) > 60
        or re.search(r"[\x00-\x1f]|\d{6}", alias)
        or account.account_id in alias
    ):
        raise Incomplete("仅填写工作台账户别名，不能包含资金账号。")

    def verify(record):
        if not record or (record.account_id, record.account_type) != (
            account.account_id,
            account.account_type,
        ):
            raise Incomplete("查询结果缺失或账户不符。")

    asset = client.query_stock_asset(account)
    verify(asset)
    positions = client.query_stock_positions(account)
    if not isinstance(positions, (list, tuple)):
        raise Incomplete("持仓查询未完成，不能推断为空仓。")
    cash = amount(asset.cash)
    balance = cash + amount(asset.frozen_cash)
    market = amount(asset.market_value)
    if balance + market != amount(asset.total_asset) or (not positions and market):
        raise Incomplete("可用、冻结与总资产无法核平，请直接核对终端。")
    lines = [
        f"QuantAgent-XtQuant\t{when.isoformat(timespec='seconds')}\t账户 {alias}",
        f"资金余额\t{balance:.2f}",
        f"可用资金\t{cash:.2f}",
        "证券代码\t持仓数量\t可卖数量",
    ]
    seen = set()
    for row in positions:
        verify(row)
        symbol = row.stock_code
        if not re.fullmatch(r"(?:5\d{5}\.SH|1\d{5}\.SZ)", symbol):
            continue
        if symbol in seen or not (0 <= row.can_use_volume <= row.volume):
            raise Incomplete("持仓重复或可用数量不正确。")
        if row.volume != int(row.volume) or row.can_use_volume != int(row.can_use_volume):
            raise Incomplete("沪深持仓数量应为整数。")
        lines.append(f"{symbol}\t{int(row.volume)}\t{int(row.can_use_volume)}")
        seen.add(symbol)
    after = client.query_stock_asset(account)
    verify(after)
    if (amount(after.cash), amount(after.frozen_cash)) != (cash, balance - cash):
        raise Incomplete("读取期间资金发生变化，请待稳定后重试。")
    return "\n".join(lines) + "\n"


def main():
    if sys.platform != "win32" or len(sys.argv) != 2 or not Path(sys.argv[1]).is_dir():
        raise Incomplete("请在已获授权的 Windows MiniQMT 电脑上指定本人终端的 userdata_mini 目录。")

    from xtquant import xtconstant
    from xtquant.xttrader import XtQuantTrader, XtQuantTraderCallback
    from xtquant.xttype import StockAccount

    print("只读导出沪深持仓核对表。请先在券商终端登录，不要在此输入资金账号或密码。")
    client = XtQuantTrader(sys.argv[1], secrets.randbelow(2**30) + 1)
    client.register_callback(XtQuantTraderCallback())
    client.start()
    try:
        if client.connect() != 0:
            raise Incomplete("连接失败，请检查授权、客户端和目录。")
        ids = [
            str(item.account_id)
            for item in client.query_account_status() or []
            if item.account_type == xtconstant.SECURITY_ACCOUNT
            and item.status == xtconstant.ACCOUNT_STATUS_OK
            and item.account_id
        ]
        if not ids:
            raise Incomplete("没有状态正常的普通证券账户。")
        for index, identifier in enumerate(ids, 1):
            print(
                index, "普通证券账户 · 尾号", identifier[-4:] if len(identifier) > 4 else "已隐藏"
            )
        index = int(input("选择本次读取的序号 ")) - 1
        if not 0 <= index < len(ids):
            raise Incomplete("未选择有效账户。")
        alias = input("对应的工作台别名（例如 信达证券） ").strip()
        account = StockAccount(ids[index], "STOCK")
        if client.subscribe(account) != 0:
            raise Incomplete("无法订阅该账户。")
        now = datetime.now(BEIJING)
        content = snapshot(client, account, alias, now)
    finally:
        client.stop()
    path = Path(f"holdings-{now:%Y%m%d-%H%M%S}.tsv")
    os.umask(0o077)
    with path.open("x", encoding="utf-8-sig", newline="") as output:
        output.write(content)
    print(f"已生成 {path.name}。文件含私人持仓，请妥善保管，导入核对后删除。")


if __name__ == "__main__":
    try:
        main()
    except Incomplete as error:
        sys.exit(str(error))
    except ImportError:
        sys.exit("请使用券商提供的 XtQuant 环境。")
    except Exception:
        # A broker exception may include the account ID or local profile path.
        sys.exit("导出失败，请核对终端版本、授权与账户状态，或直接使用持仓表。")
