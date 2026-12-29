"""Package the checked frontend, CLI and API together. No private or market data inputs."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import tomllib
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from quantagent import __version__

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "web" / "dist"
WHEEL = f"quantagent-{__version__}-py3-none-any.whl"
ARCHIVE = "QuantAgent-Web.zip"
DATA = {
    "schema.sql",
    "vision.swift",
    "equity/factors.json",
    "equity/industry.json",
    "equity/protocol.json",
    "allocation/protocol.json",
    "allocation/cycles/protocol.json",
    "allocation/cycles/sge.json",
}


def check_version(tag: str | None = None):
    metadata = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    versions = {__version__, metadata["project"]["version"]}
    for name in ("package.json", "package-lock.json"):
        versions.add(json.loads((ROOT / "web" / name).read_bytes())["version"])
    if len(versions) != 1 or (tag and tag != "v" + __version__):
        raise ValueError("Tag, Python, npm and lock file versions must match.")


def check_wheel(path: Path):
    required = {f"quantagent/{item}" for item in DATA} | {
        "quantagent/api/__init__.py",
        "quantagent/integrations/qmt_statement.py",
        "quantagent/static/index.html",
        "quantagent/static/assets/manifest.webmanifest",
        "quantagent/static/assets/icon-180.png",
        "quantagent/static/assets/icon-192.png",
        "quantagent/static/assets/icon-512.png",
        "quantagent/static/assets/licenses.txt",
        "quantagent/static/assets/inter-license.txt",
        f"quantagent-{__version__}.dist-info/entry_points.txt",
        f"quantagent-{__version__}.dist-info/licenses/LICENSE",
    }
    with ZipFile(path) as wheel:
        names = set(wheel.namelist())
        if required - names:
            raise ValueError(f"Missing release files: {sorted(required - names)}")
        if len(names) != len(wheel.infolist()) or wheel.testzip() is not None:
            raise ValueError("Invalid wheel entries.")
        for name in names - required:
            item = PurePosixPath(name)
            if item.is_absolute() or any(part.startswith(".") for part in item.parts):
                raise ValueError("Invalid package path")
            if item.parts[0] == f"quantagent-{__version__}.dist-info" and item.name in {
                "METADATA",
                "RECORD",
                "WHEEL",
            }:
                continue
            if name.startswith("quantagent/") and item.suffix == ".py":
                code = ROOT / name
                if (
                    code.is_file()
                    and not code.is_symlink()
                    and code.read_bytes() == wheel.read(name)
                ):
                    continue
            if name.startswith("quantagent/static/assets/") and re.fullmatch(
                r"[A-Za-z0-9_.$-]+\.(?:js|css|woff2|svg)", item.name
            ):
                continue
            raise ValueError(f"Unexpected release file: {name}")
        html = wheel.read("quantagent/static/index.html").decode()
        refs = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
        if (
            not any(ref.endswith(".js") for ref in refs)
            or not any(ref.endswith(".css") for ref in refs)
            or any("quantagent/static" + ref not in names for ref in refs)
        ):
            raise ValueError("Invalid application entry point.")


def bundle(stage: Path):
    wheel = stage / WHEEL
    requirements = stage / "requirements.txt"
    subprocess.run(
        [
            "uv",
            "export",
            "--locked",
            "--no-dev",
            "--no-emit-project",
            "--no-header",
            "--no-annotate",
            "--format",
            "requirements.txt",
            "--output-file",
            str(requirements),
        ],
        check=True,
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
    )
    subprocess.run(["uv", "build", "--wheel", "--out-dir", str(stage)], check=True, cwd=ROOT)
    check_wheel(wheel)
    compose = (ROOT / "compose.yaml").read_bytes()
    if compose.count(b"PACKAGE: source") != 1:
        raise ValueError("Docker build path changed. Check the release smoke test.")
    setup = (ROOT / "web/setup.html").read_text(encoding="utf-8")
    setup = setup.replace("{{wheel}}", WHEEL).replace("{{version}}", __version__)
    setup = setup.replace("<!-- logo -->", (ROOT / "web/src/mark.svg").read_text(encoding="utf-8"))
    if WHEEL not in setup or "<svg " not in setup:
        raise ValueError("The offline installation page was not rendered.")
    contents = {
        "开始使用.html": setup.encode("utf-8"),
        "compose.yaml": compose.replace(b"PACKAGE: source", b"PACKAGE: release"),
        ".dockerignore": (ROOT / ".dockerignore").read_bytes(),
        "Dockerfile": (ROOT / "Dockerfile").read_bytes(),
        "LICENSE": (ROOT / "LICENSE").read_bytes(),
        "README.md": (ROOT / "docs/install.md").read_bytes(),
        "dist/requirements.txt": requirements.read_bytes(),
        f"dist/{WHEEL}": wheel.read_bytes(),
    }
    # Stable order, dates and permissions on all build hosts.
    with ZipFile(stage / ARCHIVE, "w") as archive:
        for filename, content in sorted(contents.items()):
            entry = ZipInfo("QuantAgent-Web/" + filename)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, content, compress_type=ZIP_DEFLATED, compresslevel=9)
    files = (wheel, stage / ARCHIVE)
    sums = "".join(
        f"{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}\n" for file in files
    )
    (stage / "SHA256SUMS").write_bytes(sums.encode("ascii"))
    return (*files, stage / "SHA256SUMS")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--tag", help="Require a matching version tag")
    args = parser.parse_args()
    check_version(args.tag)
    if not (SITE / "index.html").is_file():
        parser.error("Build web/dist first with ./scripts/check core.")
    args.output.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=args.output) as temp:
        for artifact in bundle(Path(temp)):
            artifact.replace(args.output / artifact.name)
            print(artifact.name)


if __name__ == "__main__":
    main()
