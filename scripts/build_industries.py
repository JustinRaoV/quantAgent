"""Rebuild the dated CSRC/CAPCO A-share industry map from the published PDFs.

    python scripts/build_industries.py /path/to/public-pdfs --check

Download official attachments using the URLs in industry.json, saving e.g. 2015Q3.pdf.
No account data, constituents from a later period or present-day names are required.
"""

import argparse
import hashlib
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

DEST = Path(__file__).resolve().parents[1] / "quantagent" / "equity" / "industry.json"


def extract(key, source):
    text = subprocess.check_output(["pdftotext", "-layout", str(source), "-"]).decode()
    rows, group = [], 0
    for line in text.splitlines():
        if not (m := re.search(r"(?<!\d)(\d{6})(?!\d)", line)):
            continue
        if len(re.findall(r"(?<!\d)(\d{6})(?!\d)", line)) != 1:
            raise ValueError(f"{key} 非单行股票代码")
        if key <= "2021Q3":
            # Sorted by major industry, with merged cells and repeated headings on new pages.
            if industry := re.search(r"\b(\d{2})\b", line[: m.start()]):
                if group > int(industry[1]):
                    raise ValueError(f"{key} 旧版行业大类次序错误")
                group = int(industry[1])
        else:
            # A newer classification and file layout. Codes are only used within each date.
            industry = re.search(r"\b[A-Z]\b.*?\b(\d{2})\b", line[m.end() :])
            group = int(industry[1]) if industry else 0
        if not 1 <= group <= 99:
            raise ValueError(f"{key} 无法识别行业")
        if re.fullmatch(r"(?:6[08]|00|30)\d{4}", m[1]):
            rows.append((m[1], group))
    counts = Counter(code for code, _ in rows)
    conflicts = sorted(code for code, n in counts.items() if n > 1)
    if conflicts != (["603026"] if key == "2017Q1" else []):
        raise ValueError(f"{key} 发现未复核的重复证券代码")
    return {code: g for code, g in rows if code not in conflicts}, conflicts


def build(folder, documents):
    out = []
    last = {}
    for key, metadata in sorted(documents.items()):
        pdf = folder / f"{key}.pdf"
        if hashlib.sha256(pdf.read_bytes()).hexdigest() != metadata["sha"]:
            raise ValueError(f"{key} 文档摘要不一致")
        current, excluded = extract(key, pdf)
        if len(current) < 2200 or len(set(current.values())) < 60:
            raise ValueError(f"{key} 分类明显不全")
        updates = defaultdict(list)
        for code in sorted(last.keys() | current.keys()):
            if current.get(code) != last.get(code):
                updates[current.get(code, 0)].append(code)
        out.append(
            dict(
                quarter=key,
                **{k: metadata[k] for k in ("issued", "page", "url", "sha")},
                members=len(current),
                excluded=excluded,
                changes={str(k): " ".join(v) for k, v in sorted(updates.items())},
            )
        )
        last = current
    return json.dumps(out, ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    source = DEST.read_text(encoding="utf-8")
    result = build(args.folder, {r["quarter"]: r for r in json.loads(source)})
    if args.check:
        if result != source:
            parser.error("分类版本与源文件不同")
    else:
        DEST.write_text(result, encoding="utf-8", newline="\n")
    print("行业分类与来源文件一致")
