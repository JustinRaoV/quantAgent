"""Small deterministic synthetic market for exercising charts and the ETF research loop."""

from math import cos, sin
from pathlib import Path

from quantagent.history import History
from quantagent.markets import MarketBook
from tests.screen_seed import fund, seed


def prices(symbol, rows):
    # Codes exercise the same lookup paths as the real app. Neither the bars
    # nor the business-day calendar are historical observations.
    phase = int(symbol[:6]) % 23
    level = 120.0 if symbol == "511010.SH" else float(rows[0]["close"])
    movement = 0.15 if symbol == "511010.SH" else 1.0
    for i, row in enumerate(rows):
        yesterday = rows[i - 1]["close"] if i else level
        close = round(
            level
            * (
                1
                + movement
                * (
                    0.00014 * i
                    + 0.06 * sin(i / 28 + phase)
                    + 0.016 * cos(i / 5 + phase)
                    + 0.003 * sin(1.57 * i)
                )
            ),
            3,
        )
        opening = round(float(yesterday) * (1 + movement * 0.002 * sin(i + phase)), 3)
        row.update(
            open=str(opening),
            close=str(close),
            high=str(round(max(opening, close) * (1 + movement * 0.004), 3)),
            low=str(round(min(opening, close) * (1 - movement * 0.004), 3)),
            volume=round(row["volume"] * (1 + cos(i / 5 + phase) * 0.4)),
        )
    return rows


def create(folder: Path) -> History:
    if folder.is_symlink() or any(folder.iterdir()):
        raise ValueError("合成行情只能在空白临时目录中生成。")
    market = seed(
        folder,
        days_back=1245,
        series=prices,
        extra=(
            fund("511010.SH", "国债ETF示例", "", rawTracker="国债指数"),
            fund("510300.SH", "宽基ETF示例", "000300", rawTracker="沪深300指数"),
        ),
    )
    history = History(folder)
    book = MarketBook(None, history)
    for symbol, item in market.symbols().items():
        if item["kind"] == "etf":
            market.prepare(symbol, book)
    return history
