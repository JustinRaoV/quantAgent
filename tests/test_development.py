"""The preview can never reuse the configured personal directory."""

import os
from pathlib import Path
from unittest.mock import patch

import pytest

from quantagent.db import Database, setting
from scripts import develop


@pytest.mark.parametrize("sample", [False, True])
def test_preview_is_disposable_and_uses_no_user_settings(tmp_path, monkeypatch, sample):
    private = tmp_path / "personal"
    private.mkdir()
    sentinel = private / "untouched"
    sentinel.write_text("unchanged")
    monkeypatch.setattr(os, "environ", os.environ.copy())
    monkeypatch.setenv("QUANTAGENT_HOME", str(private))
    monkeypatch.setenv("QUANTAGENT_LOCAL_URL", "http://localhost:1234")
    monkeypatch.setenv("QUANTAGENT_MODEL_DIR", str(private))
    monkeypatch.delenv("QUANTAGENT_NO_MODEL", raising=False)
    visited = []

    def inspect(book, port, no_open, print_url, *, web, preview):
        visited.append(book)
        assert port == 0 and no_open and not print_url
        assert preview == ("sample" if sample else "empty")
        assert Path(os.environ["QUANTAGENT_HOME"]) == book
        assert private not in (book, *book.parents)
        assert book.stat().st_mode & 0o077 == 0
        assert web.parent == book.parent
        assert Path(os.environ["QUANTAGENT_MODEL_DIR"]).parent == book.parent
        assert not os.environ["QUANTAGENT_LOCAL_URL"]
        assert os.environ["QUANTAGENT_NO_MODEL"] == "1"
        with Database(book).txn() as c:
            assert setting(c, "practice") is True
        assert (book / "universe").exists() == sample

    with (
        patch("scripts.develop.subprocess.run"),
        patch("scripts.develop.sys.addaudithook") as attach,
        patch("quantagent.__main__.serve", inspect),
    ):
        develop.run(sample, True, False)
        assert attach.called == sample
    assert len(visited) == 1 and not visited[0].parent.exists()
    assert list(private.iterdir()) == [sentinel] and sentinel.read_text() == "unchanged"


def test_sample_blocks_remote_market_requests():
    for event in ("socket.connect", "socket.sendto", "socket.getaddrinfo"):
        with pytest.raises(PermissionError):
            develop.no_remote_market(event, ())
    develop.no_remote_market("socket.bind", ())
