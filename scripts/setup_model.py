"""Optional installer for the local Apple Silicon inference bundle."""

import hashlib
import os
import platform
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from quantagent.model import BUILD, CACHE, WEIGHTS  # noqa: E402


def check(path, digest):
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            raise SystemExit(f"{path.name} 校验失败，未启用。")


def download(url, name, digest):
    path = CACHE / name
    if not path.exists():
        with tempfile.NamedTemporaryFile(delete=False, dir=CACHE) as tmp:
            partial = Path(tmp.name)
            try:
                with urllib.request.urlopen(url, timeout=120) as response:
                    while chunk := response.read(2**20):
                        tmp.write(chunk)
                        if tmp.tell() % (128 * 2**20) == 0:
                            print(f"{name} · {tmp.tell() // 2**20} MiB", flush=True)
                tmp.flush()
                check(partial, digest)
                os.replace(partial, path)
            finally:
                partial.unlink(missing_ok=True)
    else:
        check(path, digest)
    return path


def main():
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit("内置推理包适用于 Apple Silicon。其他机器请连接本地兼容模型。")
    os.umask(0o077)
    CACHE.mkdir(exist_ok=True, parents=True)
    archive = download(
        f"https://github.com/ggml-org/llama.cpp/releases/download/{BUILD}/llama-{BUILD}-bin-macos-arm64.tar.gz",
        f"llama-{BUILD}.tar.gz",
        "f01bef18b55019669e17deb988bbc14b56b5efb300d2a01c4774ded8579d39c6",
    )
    download(
        "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/"
        + WEIGHTS,
        WEIGHTS,
        "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    )
    with tempfile.TemporaryDirectory(dir=CACHE) as temp, tarfile.open(archive) as bundle:
        bundle.extractall(temp, filter="data")
        source = Path(temp) / f"llama-{BUILD}"
        dest = CACHE / source.name
        dest.mkdir(exist_ok=True)
        for item in source.iterdir():
            if item.name in ("LICENSE", "llama-server") or item.name.endswith(".dylib"):
                os.replace(item, dest / item.name)
    print("本地模型和推理包校验完成。")


if __name__ == "__main__":
    main()
