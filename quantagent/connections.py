"""Explicit, allowlisted hand-off to installed clients. No password or cookie interface."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

from .db import Problem

CLIENTS = {
    "guojin": ("国金全能行 Mac", "cn.com.gjzq.macstock", "1290615465"),
    "mac": ("信达证券金融终端 Mac", "com.xdzq.Mac2022", "1662421671"),
    "mac_direct": ("信达证券金融终端 Mac · 官网版", "com.xdzq.Mac2023", None),
    "ths": ("同花顺 Mac", "cn.com.10jqka.macstockPro", "1247341465"),
}


def supports_clients() -> bool:
    return sys.platform == "darwin"


def clients():
    """List only these clients. Never enumerate the user's applications."""
    found = []
    if supports_clients():
        script = (
            'ObjC.import("AppKit"); JSON.stringify('
            + json.dumps([v[1] for v in CLIENTS.values()])
            + ".filter(id => !$.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id).isNil()))"
        )
        try:
            result = subprocess.run(
                ["/usr/bin/osascript", "-l", "JavaScript", "-e", script],
                timeout=4,
                check=True,
                capture_output=True,
            )
            found = json.loads(result.stdout)
        except (ValueError, OSError, subprocess.SubprocessError):
            pass
    return {
        k: {
            "name": name,
            "installed": bundle in found,
            "store": f"https://apps.apple.com/cn/app/id{store}"
            + ("?mt=12" if k == "guojin" else "")
            if store
            else None,
        }
        for k, (name, bundle, store) in CLIENTS.items()
    }


def launch(client: str):
    if client not in CLIENTS or not supports_clients():
        raise Problem("请在本机打开支持的官方 Mac 客户端")
    try:
        subprocess.run(
            ["/usr/bin/open", "-b", CLIENTS[client][1]],
            timeout=6,
            check=True,
            capture_output=True,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise Problem("未能打开此客户端，请检查是否已安装官方 Mac 版本") from exc
    return {"opened": True}


def vision_available():
    return (
        sys.platform == "darwin" and Path("/usr/bin/swift").exists() and bool(shutil.which("xcrun"))
    )
