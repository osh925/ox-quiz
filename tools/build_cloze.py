#!/usr/bin/env python3
"""단답형(빈칸) 데이터 빌드·검증.

입력:  data/questions.json (정지문), data/cloze_source.jsonl (사람이 고른 빈칸 — 편집 대상)
출력:  data/cloze.json (앱이 읽는 파일), data/cloze_report.txt

cloze_source.jsonl 한 줄 = 정지문 1개:
  {"item_id": "...", "hash": "<정지문 hash>", "blanks": [{"answer": "소장", "accept": ["..."]}], "note": "..."}
  또는 {"item_id": "...", "hash": "...", "skip": "사유"}
  clozes[] 안의 한 문항만 빼려면 {"blanks":[...], "skip": "사유"} 를 둔다.
  건너뛴 문항도 번호를 차지해서, 남은 단답형의 id(-c1, -c2, …)가 바뀌지 않는다.
  - answer 는 정지문(그리고 표시문 prompt 가 있으면 그 문장)에 그대로 들어 있는 부분 문자열이어야 함.
    표시문 안의 모든 등장 위치가 빈칸이 됨(정답 노출 방지).
  - 표시문에만 힌트가 되는 구절을 빼려면 clozes[] 항목에 omit: ["뺀 구절"] 또는 prompt: "표시 문장" 을 둔다.
    표시 문장은 정지문에서 구절만 뺀 것이어야 하고, 판례 출처는 그대로 둬야 한다. 정지문·오지문 원문은 바꾸지 않는다.
  - 빈칸은 문항당 3개를 넘지 않는다.
  - accept 는 추가로 인정할 답(동의어 등). 띄어쓰기 변형은 적을 필요 없음: 저장·채점 모두 공백을 전부 제거해 비교.
  - hash 가 현재 정지문 hash 와 다르면 'stale' 로 표시하고 그 항목은 출력에서 빼므로, 문장을 확인하고 hash 를 갱신하세요.
  - 결론 자리에 있는 빈칸이라도, 그 자체가 중요한 법률 개념어이면 그대로 둔다.
    예: 확인의 이익, 미리 청구할 필요, 권리보호이익, 권리보호의 이익, 소의 이익.
    빼야 하는 것은 '적법하다'·'부적법하다'·'인정된다'·'허용되지 않는다'처럼 가부만 묻는 빈칸이다.

  python3 tools/build_cloze.py            # 빌드 + 검증 (오류 있으면 종료코드 1)
  python3 tools/build_cloze.py --import-tsv data/cloze_src/*.tsv   # 작성용 TSV → jsonl (최초 작성 시)
"""
import hashlib, json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QJ, SRC, SRC_FINAL, OUT, REP = ROOT / 'data/questions.json', ROOT / 'data/cloze_source.jsonl', ROOT / 'data/cloze_source_final.jsonl', ROOT / 'data/cloze.json', ROOT / 'data/cloze_report.txt'

PUNCT = str.maketrans({'ㆍ': '·', '‧': '·', '・': '·', '∙': '·', ',': '·', '，': '·', '/': '·', '.': '·'})
def norm(s):
    """채점용 정규화 (js/quiz-core.js normalizeAnswer 와 동일): NFC, 모든 공백 제거, 가운뎃점류·쉼표·마침표·빗금 통일"""
    s = unicodedata.normalize('NFC', s)
    s = re.sub(r'\s+', '', s)
    return s.translate(PUNCT)

# 기한·기간 숫자(허용): 2주, 14일, 1월, 6개월, 1년, 30일 등
DEADLINE = re.compile(r'^\d+(일|주|주일|월|개월|년|시간)$')
# 숫자가 들어 있지만 숫자 자체가 아니라 법률 개념어인 것 (허용)
DIGIT_CONCEPTS = {'제3채무자', '제3자'}
DIGIT_CONCEPT_TOKEN = re.compile(r'제[0-9]+(?:심|순위|자|채무자|취득자|채무)')

# 결론 자리에 나와도 빈칸으로 둘 수 있는 개념어 (가부 판시와 구별).
CONCEPT_OK_IN_CONCLUSION = {
    '확인의이익', '미리청구할필요', '권리보호이익', '권리보호의이익', '소의이익',
}
# 가부만 묻는 빈칸 (출제에서 피함). 위 개념어는 포함하지 않음.
BARE_POLARITY = re.compile(
    r'^(부?적법하다|부?적법|위법하다|위법|'
    r'인정된다|인정되지않는다|인정되지아니한다|'
    r'허용된다|허용되지않는다|허용되지아니한다|'
    r'각하한다|각하하여야한다|기각한다)$'
)

def has_forbidden_digit(a):
    """기한·기간이 아니고, 제3자·제1심 같은 개념어를 뺀 뒤에도 숫자가 남으면 True."""
    n = norm(a)
    if n in DIGIT_CONCEPTS or DEADLINE.match(n):
        return False
    rest = DIGIT_CONCEPT_TOKEN.sub('', a)
    return bool(re.search(r'\d', rest))

# 채점과 같은 전역 동의어 (js/quiz-core.js CLOZE_SYNONYM_GROUPS 와 맞춤)
SYNONYM_GROUPS = [
    ('비법인사단', '법인아닌사단', '권리능력없는사단'),
]

def synonym_variants(s):
    seen = {s} if s else set()
    queue = [s] if s else []
    while queue:
        cur = queue.pop()
        for group in SYNONYM_GROUPS:
            for term in group:
                start = 0
                while True:
                    j = cur.find(term, start)
                    if j < 0:
                        break
                    for alt in group:
                        if alt == term:
                            continue
                        nxt = cur[:j] + alt + cur[j + len(term):]
                        if nxt not in seen:
                            seen.add(nxt)
                            queue.append(nxt)
                    start = j + len(term)
    return seen

def expand_accept(acc):
    out = list(acc)
    for n in list(acc):
        for v in synonym_variants(n):
            if v not in out:
                out.append(v)
    return out

def items():
    d = json.loads(QJ.read_text('utf-8'))
    return {i['id']: i for s in d['subjects'] for i in s['items']}

def import_tsv(paths):
    its = items(); rows = []
    for p in paths:
        for ln in Path(p).read_text('utf-8').splitlines():
            if not ln.strip(): continue
            parts = ln.split('\t')
            iid = 'civpro1-mid-' + parts[0].strip(); spec = parts[1].strip(); note = parts[2].strip() if len(parts) > 2 else ''
            it = its[iid]
            r = {'item_id': iid, 'hash': it['hash']}
            if spec.startswith('!'):
                r['skip'] = spec[1:].strip()
            else:
                r['blanks'] = []
                for b in spec.split('||'):
                    alts = [a.strip() for a in b.split(';') if a.strip()]
                    r['blanks'].append({'answer': alts[0], 'accept': alts[1:]})
                if note: r['note'] = note
            rows.append(r)
    SRC.write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows), 'utf-8')
    print(f'{len(rows)} rows → {SRC}')

def occurrences(text, sub):
    out, i = [], text.find(sub)
    while i >= 0:
        out.append((i, i + len(sub))); i = text.find(sub, i + len(sub))
    return out

# 판례 출처: (대법원 75다634 전원합의체), 대법원 93마524 전원합의체 결정, 97다39216 전원합의체 판결
CASE_NO = re.compile(r"\d{2,4}[가-힣]{1,3}\d+")
COURT = (
    r"(?:대법원|헌법재판소|서울고등법원|고등법원|특허법원|가정법원|행정법원|회생법원|"
    r"(?:서울|부산|대구|인천|광주|대전|울산|수원|춘천|청주|전주|창원|제주)?(?:중앙)?지방법원|"
    r"서울고법|부산고법|대구고법|광주고법|대전고법)"
)

def citation_spans(text):
    """정지문에서 판례 출처(사건번호·법원명·전원합의체·판결/결정 표지)가 차지하는 구간."""
    spans = []
    for m in re.finditer(r"\([^()]{0,200}\)", text):
        g = m.group(0)
        if CASE_NO.search(g) and (re.search(COURT, g) or re.search(r"전원합의체|판결|결정", g)):
            spans.append(m.span())
    for m in re.finditer(rf"{COURT}\s+{CASE_NO.pattern}(?:\s+전원합의체)?(?:\s*(?:판결|결정))?", text):
        spans.append(m.span())
    for m in re.finditer(rf"(?<![가-힣0-9]){CASE_NO.pattern}\s+전원합의체(?:\s*(?:판결|결정))?", text):
        spans.append(m.span())
    spans.sort()
    out = []
    for s, e in spans:
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out

def blank_in_citation(text, answer, spans=None):
    """빈칸 답이 판례 출처 구간에 걸쳐 있으면 True. 본문의 '전원합의체'(대법원의 심판형태)는 해당 없음."""
    if not answer:
        return False
    if spans is None:
        spans = citation_spans(text)
    for s, e in occurrences(text, answer):
        if any(s < ce and e > cs for cs, ce in spans):
            return True
    return False

def load_sources():
    rows = []
    for path in (SRC, SRC_FINAL):
        if not path.exists():
            continue
        for l in path.read_text('utf-8').splitlines():
            if l.strip():
                rows.append(json.loads(l))
    return rows

def expand_entries(r):
    """한 줄에서 단답형 문항 목록을 꺼낸다. blanks(호환) 또는 clozes[{blanks}]."""
    if r.get('clozes'):
        out = []
        for c in r['clozes']:
            e = {'item_id': r['item_id'], 'hash': r.get('hash'), 'blanks': c.get('blanks') or []}
            if c.get('note') or r.get('note'):
                e['note'] = c.get('note') or r.get('note')
            if 'is_precedent' in c:
                e['is_precedent'] = c['is_precedent']
            elif 'is_precedent' in r:
                e['is_precedent'] = r['is_precedent']
            if c.get('skip'):
                e['skip'] = c['skip']
            elif r.get('skip'):
                e['skip'] = r['skip']
            if c.get('omit'):
                e['omit'] = c['omit']
            elif r.get('omit'):
                e['omit'] = r['omit']
            if c.get('prompt'):
                e['prompt'] = c['prompt']
            elif r.get('prompt'):
                e['prompt'] = r['prompt']
            out.append(e)
        return out
    if 'skip' in r:
        return [r]
    return [r]

def apply_omit(full, omits):
    t = full
    for o in omits:
        if not o or o not in t:
            return None, f'omit 구절이 정지문에 없음: {o}'
        t = t.replace(o, '', 1)
    t = re.sub(r'[ \t]{2,}', ' ', t)
    t = re.sub(r' +([,，、])', r'\1', t)
    t = re.sub(r',,', ',', t)
    return t, None

def is_reduction(full, prompt):
    """표시문이 정지문에서 일부 구절만 뺀 것인지 (글자 순서는 유지, 공백·쉼표 정리만 허용)."""
    def core(s):
        return re.sub(r'\s+', '', s)
    f, p = core(full), core(prompt)
    i = 0
    for ch in p:
        j = f.find(ch, i)
        if j < 0:
            return False
        i = j + 1
    return True

def citations_kept(full, prompt):
    for s, e in citation_spans(full):
        cite = full[s:e]
        if cite not in prompt:
            return False
    return True

def build():
    its = items()
    raw = load_sources()
    src = []
    for r in raw:
        src.extend(expand_entries(r))
    errors, warns, stale, out, skipped = [], [], [], [], []
    seen_items, seen_qid = set(), set()
    seq = {}  # item_id -> next cloze index
    multi_occ, deadline, multi_blank = [], [], []
    for r in src:
        iid = r['item_id']
        seen_items.add(iid)
        it = its.get(iid)
        if not it: errors.append(f'{iid}: questions.json 에 없는 정지문'); continue
        if r.get('hash') != it['hash']:
            stale.append(f'{iid}: 정지문이 바뀜 (source hash {r.get("hash")} ≠ 현재 {it["hash"]}) — 문장을 확인하고 hash 를 갱신하세요'); continue
        if 'skip' in r:
            # 문항 단위 skip 은 번호를 쓰지 않음. 개별 단답형 skip 은 번호를 남겨 뒤 id 를 지킨다.
            if r.get('blanks'):
                qn = seq.get(iid, 0) + 1
                seq[iid] = qn
                skipped.append((f"{iid}-c{qn}", r['skip']))
                if '결론' in r['skip'] or '가부' in r['skip']:
                    only_concept = r['blanks'] and all(
                        norm(b.get('answer') or '') in CONCEPT_OK_IN_CONCLUSION for b in r['blanks']
                    )
                    if only_concept:
                        warns.append(f"{iid}-c{qn}: 확인의 이익·미리 청구할 필요·권리보호이익 같은 개념어 빈칸을 결론이라는 이유만으로 빼지 마세요")
            else:
                skipped.append((iid, r['skip']))
            continue
        full = it['answer']
        text = full
        if r.get('omit') or r.get('prompt'):
            if r.get('omit'):
                text, err = apply_omit(full, r['omit'] if isinstance(r['omit'], list) else [r['omit']])
                if err: errors.append(f'{iid}: {err}'); continue
            if r.get('prompt'):
                text = r['prompt']
            if not is_reduction(full, text):
                errors.append(f'{iid}: prompt/omit 결과가 정지문에서 구절을 뺀 것이 아님'); continue
            if not citations_kept(full, text):
                errors.append(f'{iid}: 표시문에서 판례 출처가 빠지거나 바뀜'); continue
        cites = citation_spans(full)
        prompt_cites = citation_spans(text)
        if len(r['blanks']) > 3:
            errors.append(f'{iid}: 빈칸이 {len(r["blanks"])}개 — 최대 3개'); continue
        spans, answers = [], []
        for bi, b in enumerate(r['blanks']):
            a = b['answer']
            if not a or a != a.strip(): errors.append(f'{iid}: 빈 답/앞뒤 공백 "{a}"'); continue
            if a not in full:
                errors.append(f'{iid}: 답 "{a}" 이(가) 정지문의 부분 문자열이 아님'); continue
            occ = occurrences(text, a)
            if not occ: errors.append(f'{iid}: 답 "{a}" 이(가) 표시문에 없음'); continue
            if blank_in_citation(full, a, cites) or blank_in_citation(text, a, prompt_cites):
                errors.append(f'{iid}: 판례 출처 안에 빈칸 "{a}" 을(를) 둘 수 없음'); continue
            if re.search(r'\d', a) and has_forbidden_digit(a):
                errors.append(f'{iid}: 숫자 답 "{a}" (기한·기간·제3자·제1심 등 개념어 외 숫자는 금지)')
            elif re.search(r'\d', a) and DEADLINE.match(norm(a)):
                deadline.append(f'{iid}: {a}')
            elif re.search(r'\d', a):
                deadline.append(f'{iid}: {a} (제3자·제1심 등)')
            if len(occ) > 1: multi_occ.append(f'{iid}: "{a}" ×{len(occ)} (모두 빈칸)')
            spans += [(s, e, bi) for s, e in occ]
            acc = []
            for x in [a] + b.get('accept', []):
                n = norm(x)
                if n and n not in acc: acc.append(n)
            acc = expand_accept(acc)
            answers.append({'canonical': a, 'accept': acc, 'len': len(re.sub(r'\s+', '', a))})
        if len(answers) != len(r['blanks']): continue
        for a in answers:
            n = norm(a['canonical'])
            if n in CONCEPT_OK_IN_CONCLUSION:
                continue
            if BARE_POLARITY.match(n):
                warns.append(f'{iid}: 가부만 묻는 빈칸 "{a["canonical"]}" — 개념어(확인의 이익, 미리 청구할 필요, 권리보호이익 등)가 아니면 피하세요')
        spans.sort()
        overlap = False
        for (s1, e1, _), (s2, e2, _) in zip(spans, spans[1:]):
            if s2 < e1: errors.append(f'{iid}: 빈칸이 서로 겹침'); overlap = True; break
        if overlap: continue
        tpl, pos = [], 0
        for s, e, bi in spans:
            tpl.append(text[pos:s].replace('{', '｛')); tpl.append('{{%d}}' % bi); pos = e
        tpl.append(text[pos:])
        template = ''.join(tpl)
        visible = norm(re.sub(r'\{\{\d+\}\}', '', template))
        qn = seq.get(iid, 0) + 1
        seq[iid] = qn
        qid = f'{iid}-c{qn}'
        if qid in seen_qid:
            errors.append(f'{qid}: 중복 id'); continue
        seen_qid.add(qid)
        for a in answers:
            for x in a['accept']:
                if x in visible: warns.append(f'{qid}: 빈칸을 뺀 문장에 답 "{x}" 이(가) 여전히 보임 (정답 노출 가능)')
        if len(answers) > 1: multi_blank.append(f'{qid}: ' + ' / '.join(a['canonical'] for a in answers))
        is_prec = r['is_precedent'] if 'is_precedent' in r else bool(it.get('is_precedent'))
        rec = {'id': qid, 'item_id': iid, 'text': template, 'answers': answers,
               'is_precedent': is_prec,
               'hash': hashlib.sha1(template.encode()).hexdigest()[:8]}
        if r.get('note'): rec['note'] = r['note']
        out.append(rec)
    mid_ids = [i for i in its if i.startswith('civpro1-mid-')]
    fin_ids = [i for i in its if i.startswith('civpro1-final-')]
    missing_mid = [i for i in mid_ids if i not in seen_items]
    missing_final = [i for i in fin_ids if i not in seen_items]
    missing = missing_mid  # 중간은 전항 커버가 원칙, 기말은 OX-only 허용
    sources = []
    if SRC.exists(): sources.append('data/cloze_source.jsonl')
    if SRC_FINAL.exists(): sources.append('data/cloze_source_final.jsonl')
    data = {'schemaVersion': 2, 'source': sources, 'count': len(out), 'items': out}
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', 'utf-8')

    L = [f'단답형 빌드 리포트', f'정지문 {len(its)} · 소스 {len(src)} · 출제 가능 {len(out)} · 건너뜀 {len(skipped)} · stale {len(stale)} · 소스 없음 {len(missing)}',
         f'빈칸 2개 문항 {len(multi_blank)} · 기한·기간 숫자 답 {len(deadline)} · 같은 답이 여러 번 나와 모두 빈칸 {len(multi_occ)}', '']
    def sec(title, xs):
        L.append(f'## {title} ({len(xs)})'); L.extend('  ' + x for x in xs); L.append('')
    sec('오류', errors); sec('경고', warns); sec('stale (정지문 변경)', stale); sec('중간 소스 없음', missing_mid); sec('기말 소스 없음(OX만 출제)', missing_final)
    reasons = {}
    for _, why in skipped: reasons[why] = reasons.get(why, 0) + 1
    sec('건너뜀 사유별', [f'{n}건 — {w}' for w, n in sorted(reasons.items(), key=lambda x: -x[1])])
    sec('건너뜀 목록', [f'{i}: {w}' for i, w in skipped])
    sec('기한·기간 숫자 답', deadline); sec('빈칸 2개', multi_blank); sec('여러 번 등장(모두 빈칸)', multi_occ)
    borderline = [f"{r['item_id']}: {r['note']}" for r in src if r.get('note') and 'skip' not in r]
    sec('경계 사례 (검토 메모)', borderline)
    REP.write_text('\n'.join(L), 'utf-8')
    print('\n'.join(L[:3]))
    for x in errors + warns + stale: print('!', x)
    return 1 if errors or stale else 0


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--import-tsv':
        import_tsv(sys.argv[2:])
    else:
        # 출처 검출 자기 점검
        sample = "상소기간이 진행되지 않는다(대법원 75다634 전원합의체)."
        assert blank_in_citation(sample, "전원합의체")
        assert blank_in_citation(sample, "75다634")
        assert not blank_in_citation("판례 변경은 원칙적으로 전원합의체에서 하여야 한다.", "전원합의체")
        assert norm('확인의 이익') in CONCEPT_OK_IN_CONCLUSION
        assert not BARE_POLARITY.match(norm('확인의 이익'))
        assert not BARE_POLARITY.match(norm('미리 청구할 필요'))
        assert BARE_POLARITY.match(norm('부적법하다'))
        assert BARE_POLARITY.match(norm('인정된다'))
        sys.exit(build())
