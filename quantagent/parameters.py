"""Portable research inputs. Parsing a file never loads prices, runs a study or writes a ledger."""

import json
import re
from decimal import Decimal, DecimalException
from typing import Literal

from pydantic import ConfigDict, ValidationError

from .db import Problem
from .equity.spec import Basket, Mandate
from .studies import Study
from .types import Model

MAX_BYTES = 256 * 1024


class StudyFile(Model):
    model_config = ConfigDict(json_schema_extra={"required": ["format", "study"]})
    format: Literal["quantagent.study/v1"] = "quantagent.study/v1"
    study: Study | Mandate | Basket


def _decimal(raw: str) -> Decimal:
    v = Decimal(raw)
    if not v.is_finite() or abs(v.adjusted()) > 32:
        raise Problem("策略文件中的数字超出支持范围。")
    return v


def _fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise Problem("参数文件包含重复字段，请保留唯一的设置。")
        if (
            key in {"start", "end", "not_before"}
            and value is not None
            and (not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value))
        ):
            raise Problem("参数文件的日期请使用 YYYY-MM-DD。")
        if (
            key == "name"
            and isinstance(value, str)
            and re.search(r"[\r\n\t\u202a-\u202e\u2066-\u2069]", value)
        ):
            raise Problem("策略名称含有不支持的控制字符。")
        if isinstance(value, str):
            value.encode("utf-8")
        result[key] = value
    return result


def read(content: str) -> StudyFile:
    """Validate the complete document and normalize defaults with the engine's own models."""
    try:
        if len(content.encode("utf-8")) > MAX_BYTES:
            raise Problem("策略文件不能超过 256 KB。")
        doc = json.loads(
            content.lstrip("\ufeff"),
            object_pairs_hook=_fields,
            parse_float=_decimal,
            parse_constant=_decimal,
        )
        if not isinstance(doc, dict) or doc.get("format") != "quantagent.study/v1":
            raise Problem("仅支持 QuantAgent v1 策略参数文件。")
        return StudyFile.model_validate(doc)
    except Problem:
        raise
    except ValidationError:
        raise Problem("参数不符合规则，请检查标的、日期、资金、权重和多余字段。") from None
    except (ValueError, OverflowError, RecursionError, DecimalException):
        raise Problem("无法读取策略文件，请检查 UTF-8 编码和 JSON 格式。") from None


if __name__ == "__main__":
    print(json.dumps(StudyFile.model_json_schema(), indent=2, ensure_ascii=False))
