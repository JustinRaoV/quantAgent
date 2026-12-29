"""Local sign-in. A launch link is disposable, and a passphrase is strictly opt-in."""

from __future__ import annotations

import os
import secrets
import tempfile
from pathlib import Path
from threading import RLock
from time import monotonic

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from .db import Problem
from .platform_io import private_directory

LIFETIME = 300
LIMIT = 5
CREDENTIAL_FILE = ".unlock"


def set_password(folder: Path, value: str):
    if not 12 <= len(value) <= 128 or not value.strip():
        raise Problem("请使用 12 至 128 个字符的个人口令。")
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not private_directory(folder):
        raise Problem("请使用仅当前用户可访问的数据目录。")
    digest = PasswordHasher().hash(value)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        tmp.write(digest.encode())
    try:
        os.replace(tmp.name, folder / CREDENTIAL_FILE)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


class SignIn:
    """One active link, one serialized verifier and no persistent browser credentials."""

    def __init__(self, folder: Path, *, preview: bool = False):
        self.preview = preview
        self.file = folder / CREDENTIAL_FILE
        self._lock = RLock()
        self._code = ""
        self._expiry = 0.0
        self._attempts = 0
        self._resume = 0.0

    @property
    def configured(self) -> bool:
        return not self.preview and self.file.is_file() and not self.file.is_symlink()

    def configure(self, value: str, current: str = ""):
        """Allow initial enrolment from an unlocked tab. A reset requires the local CLI."""
        with self._lock:
            if self.preview:
                raise Problem("预览不能设置个人口令。")
            if self.file.exists() and not self.accept(current, ticket=False):
                raise Problem("当前口令不正确。忘记口令时可从本机终端重置。")
            set_password(self.file.parent, value)
            self._code = ""
            self._attempts = 0
            self._resume = 0.0

    def issue(self) -> str:
        with self._lock:
            self._code = secrets.token_urlsafe(18)
            self._expiry = monotonic() + LIFETIME
            return self._code

    def accept(self, value: str, *, ticket: bool) -> bool:
        if not value or len(value) > 128:
            return False
        with self._lock:
            now = monotonic()
            if ticket:
                if self._expiry <= now or not secrets.compare_digest(
                    self._code.encode(), value.encode()
                ):
                    return False
                self._code = ""
                self._expiry = 0.0
                return True
            if now < self._resume:
                raise Problem("尝试次数过多，请稍后再试，或在本机重新生成登录链接。")
            if not self.configured:
                return False
            try:
                PasswordHasher().verify(self.file.read_text(encoding="utf-8"), value)
            except (VerificationError, InvalidHashError, OSError, UnicodeError):
                self._attempts += 1
                if self._attempts >= LIMIT:
                    self._resume = monotonic() + 60
                    self._attempts = 0
                return False
            self._attempts = 0
            return True
