"""Packaged resources take precedence over a developer checkout."""

from pathlib import Path

package = Path(__file__).resolve().parents[1]
WEB = package / "static"
QMT_HELPER = package / "integrations" / "qmt_statement.py"
if not WEB.is_dir():
    WEB = package.parent / "web" / "dist"
    QMT_HELPER = package.parent / "scripts" / "qmt_statement.py"
