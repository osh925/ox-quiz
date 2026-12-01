"""판례가 아닌 지문에서 '～에 따르면' 근거 도입부를 제거한다.

- 강의·통설 등 도입부는 그냥 떼고 본문만 남긴다.
- 조문 도입부(「민사소송법 제51조에 따르면」 등)는 조문 번호가 내용이므로
  '～는/은' 으로 바꿔 주어로 남긴다. 본문의 의미는 바꾸지 않는다.
- '판례의 태도에 따르면' / '판례에 따르면' 은 그대로 둔다.

build_dataset 가 정지문·오지문에 같이 적용하므로 하이라이트용 접두어가 맞는다.
"""
from __future__ import annotations
import re

LECTURE_LEADS = (
    "강의에 따르면 ",
    "강의내용에 따르면 ",
    "강의 내용에 따르면 ",
    "강의에 의하면 ",
    "교수님 설명에 따르면 ",
    "교수님의 설명에 따르면 ",
    "통설에 따르면 ",
    "다수설에 따르면 ",
    "학설에 따르면 ",
)

# 법령명 제N조(의N)? (제N항)? (본문)? (제N호)? 에 따르면
STATUTE_LEAD = re.compile(
    r"^(?P<head>.+?제[0-9]+조의?[0-9]*(?: 제[0-9]+항)?(?: 본문)?(?: 제[0-9]+호)?)에 따르면(?P<sp>\s*)"
)


def _eun_neun(preceding: str) -> str:
    """앞 글자의 받침 유무로 '은'/'는'을 고른다. 숫자(조의2 등)는 는."""
    for ch in reversed(preceding):
        o = ord(ch)
        if 0xAC00 <= o <= 0xD7A3:
            jong = (o - 0xAC00) % 28
            return "은" if jong else "는"
        if ch.isdigit():
            return "는"
    return "는"


def strip_attribution(text: str) -> tuple[str, str | None]:
    """(새 문장, 'lecture'|'statute'|None). 바꿀 것이 없으면 원문 그대로."""
    if not text:
        return text, None
    for lead in LECTURE_LEADS:
        if text.startswith(lead):
            return text[len(lead):], "lecture"
    m = STATUTE_LEAD.match(text)
    if m:
        head = m.group("head")
        new = head + _eun_neun(head) + m.group("sp") + text[m.end():]
        return new, "statute"
    return text, None


def apply_to_item(item: dict) -> dict:
    """questions.json 항목의 정지문·오지문 문장을 고치고 hash 를 다시 계산한다. id 는 유지."""
    import hashlib

    def h8(s: str) -> str:
        return hashlib.sha1(s.encode("utf-8")).hexdigest()[:8]

    answer, _ = strip_attribution(item["answer"])
    item["answer"] = answer
    item["hash"] = h8(answer)
    for w in item.get("wrongs") or []:
        wt, _ = strip_attribution(w["text"])
        w["text"] = wt
        w["hash"] = h8(wt)
    return item


if __name__ == "__main__":
    assert strip_attribution("강의에 따르면 당사자확정은 문제이다.") == ("당사자확정은 문제이다.", "lecture")
    assert strip_attribution("판례의 태도에 따르면 피고는 승소한다.")[1] is None
    a, k = strip_attribution("민법 제762조에 따르면 태아는 이미 출생한 것으로 본다.")
    assert k == "statute" and a.startswith("민법 제762조는 "), a
    b, k = strip_attribution("민사소송법 제260조 제1항에 따르면 원고가 신청할 수 있다.")
    assert k == "statute" and b.startswith("민사소송법 제260조 제1항은 "), b
    c, k = strip_attribution("집합건물의 소유 및 관리에 관한 법률 제23조의2에 따르면 관리단은 법인이다.")
    assert k == "statute" and "제23조의2는 " in c, c
    d, k = strip_attribution("민사소송법 제55조 제1항 본문에 따르면 미성년자는 법정대리인에 의하여 소송행위를 한다.")
    assert k == "statute" and d.startswith("민사소송법 제55조 제1항 본문은 "), d
    print("self-check ok")
