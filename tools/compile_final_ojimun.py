#!/usr/bin/env python3
"""data/final_ojimun_edits.tsv → data/final_ojimun_source.jsonl

TSV 한 줄: no <tab> type <tab> before <tab> after
  - before 는 해당 정지문에 정확히 한 번 나와야 함.
  - after 로 바꾼 문장이 원문과 달라야 함.
  - 같은 no 가 여러 줄이면 sub 가 1, 2, … 로 붙음.
  - 빈 줄과 # 로 시작하는 줄은 무시.
"""
from __future__ import annotations
import json, sys
from pathlib import Path
from collections import defaultdict

ROOT = Path(__file__).resolve().parent.parent
STM = ROOT / "data/src/final_statements_work.json"
EDITS = ROOT / "data/final_ojimun_edits.tsv"
OUT = ROOT / "data/final_ojimun_source.jsonl"

def main() -> int:
    items = {i["no"]: i["text"] for i in json.loads(STM.read_text("utf-8"))}
    rows = []
    errors = []
    for ln, line in enumerate(EDITS.read_text("utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 4:
            errors.append(f"{ln}: 칸이 부족함: {line[:80]!r}")
            continue
        no_s, typ, before, after = parts[0].strip(), parts[1].strip(), parts[2], parts[3]
        try:
            no = int(no_s)
        except ValueError:
            errors.append(f"{ln}: 번호 아님 {no_s!r}")
            continue
        src = items.get(no)
        if src is None:
            errors.append(f"{ln}: 정지문 {no} 없음")
            continue
        if not typ:
            errors.append(f"{ln}: 변형 유형 없음")
            continue
        c = src.count(before)
        if c != 1:
            errors.append(f"{ln}: #{no} 부분문자열 {before!r} 가 {c}번 등장")
            continue
        text = src.replace(before, after, 1)
        if text == src:
            errors.append(f"{ln}: #{no} 치환 결과가 원문과 같음")
            continue
        rows.append((no, typ, before, after, text, ln))

    by = defaultdict(list)
    for r in rows:
        by[r[0]].append(r)
    missing = sorted(set(items) - set(by))
    out_lines = []
    for no in sorted(by):
        for sub, r in enumerate(by[no], 1):
            typ, before, after, text = r[1], r[2], r[3], r[4]
            rec = {"no": no, "sub": sub, "text": text, "point": {"type": typ, "change": f"{before} → {after}"}}
            out_lines.append(json.dumps(rec, ensure_ascii=False))
    OUT.write_text("\n".join(out_lines) + ("\n" if out_lines else ""), "utf-8")
    print(f"정지문 {len(items)} · 편집 {len(rows)}줄 · 오지문 있는 정지문 {len(by)} · 아직 없음 {len(missing)}")
    if missing:
        # compact ranges
        ranges, start, prev = [], missing[0], missing[0]
        for n in missing[1:]:
            if n == prev + 1:
                prev = n
            else:
                ranges.append(f"{start}-{prev}" if start != prev else str(start))
                start = prev = n
        ranges.append(f"{start}-{prev}" if start != prev else str(start))
        print("미작성:", ", ".join(ranges))
    if errors:
        print(f"오류 {len(errors)}건")
        print("\n".join(errors[:40]))
        if len(errors) > 40:
            print(f"… +{len(errors)-40}")
        return 1
    print(f"→ {OUT.relative_to(ROOT)}")
    return 0

if __name__ == "__main__":
    sys.exit(main())
