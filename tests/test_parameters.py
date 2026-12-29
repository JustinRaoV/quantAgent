import json
from copy import deepcopy

import pytest

from examples.first_strategy import build
from quantagent.backtest import simulate
from quantagent.db import Problem
from quantagent.parameters import MAX_BYTES, StudyFile, read
from scripts.sample_market import create
from tests.test_studies import ITEM


def test_sample_replicates_a_complete_study_after_roundtrip(tmp_path):
    history = create(tmp_path)
    s = build(history)
    raw = StudyFile(study=s).model_dump_json(indent=2)
    verified = read(raw)
    assert verified.study == s
    assert not any(k in raw for k in ['"account"', '"trades"', '"id"', '"curve"', '"fingerprint"'])
    original = simulate(s, history)
    assert original["sessions"] > 600
    assert len(original["decisions"]) >= 30
    assert simulate(verified.study, history) == original
    assert all(t["day"] > t["signal_day"] for t in original["trades"])
    assert not (tmp_path / "invest.sqlite3").exists()
    with pytest.raises(ValueError, match="空白临时目录"):
        create(tmp_path)


def test_parameters_schema_and_defaults():
    doc = {"format": "quantagent.study/v1", "study": ITEM}
    parsed = read(json.dumps(doc))
    assert parsed.study.fee_bps == 2
    assert parsed.study.parts[0].mode == "hold"
    assert read(parsed.model_dump_json()) == parsed
    assert StudyFile.model_json_schema()["additionalProperties"] is False


@pytest.mark.parametrize(
    "field,value",
    [
        ("account", "资金账户"),
        ("trades", []),
        ("api_key", "test-only"),
        ("start", 1704067200),
        ("end", "2099-12-31"),
        ("capital", "1.9999"),
        ("name", "a\u202eitem"),
        ("name", "a\nitem"),
        ("parts", []),
    ],
)
def test_invalid_study_rejected(field, value):
    item = deepcopy(ITEM)
    item[field] = value
    with pytest.raises(Problem):
        read(json.dumps({"format": "quantagent.study/v1", "study": item}))


@pytest.mark.parametrize(
    "content",
    [
        '{"format":"quantagent.study/v1","study":{},"study":{}}',
        '{"format":"quantagent.study/v2","study":{}}',
        '{"format":"quantagent.study/v1","study":{"start":null}}',
        "[]" * MAX_BYTES,
        "[" * 16000,
        "null",
    ],
)
def test_duplicate_fields_unknown_versions_and_corrupt_files_rejected(content):
    with pytest.raises(Problem):
        read(content)
