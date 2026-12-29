"""Rules for adding features without coupling the calculations to the web framework."""

import ast
from pathlib import Path

from quantagent import __version__
from scripts.package_web import check_version

PACKAGE = Path(__file__).resolve().parents[1] / "quantagent"


def test_business_logic_is_independent_of_the_delivery_layer():
    forbidden = {"api", "server", "__main__", "fastapi", "starlette", "uvicorn", "scripts", "tests"}
    violations = []
    for file in PACKAGE.rglob("*.py"):
        rel = file.relative_to(PACKAGE)
        if rel.parts[0] in {"api", "server.py", "__main__.py"}:
            continue
        source = ast.parse(file.read_bytes(), filename=str(rel))
        for node in ast.walk(source):
            if isinstance(node, ast.ImportFrom) and node.module not in (None, "quantagent"):
                names = [node.module]
            elif isinstance(node, ast.Import | ast.ImportFrom):
                names = [entry.name for entry in node.names]
            else:
                continue
            for name in names:
                if name.removeprefix("quantagent.").split(".")[0] in forbidden:
                    violations.append((str(rel), node.lineno, name))
    assert not violations


def test_release_and_source_use_one_version():
    check_version("v" + __version__)
