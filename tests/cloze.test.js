// 단답형(빈칸) 순수 로직 테스트
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  mulberry32, buildPool, pickQuestion, normalizeAnswer, clozeSegments, blankMask, renderCloze,
  clozeAnswerSegments, gradeCloze, gradeClozeGiveUp, overrideResult, clozeNormalizedLimit, clozeInputMaxLength, synonymVariants, expandAcceptList, timerOptionsFor, getTimerOption,
  HIDDEN_BLANK, hasVisibleCloze, poolCountForTypes, isClozeId, findVariant, applyWrongNote,
  missedVariantsForNote, newRound, recordAnswer, roundSummary, attachCloze, activeWrongNotes,
} from '../js/quiz-core.js';

const near = (a, e, tol, msg) => assert.ok(Math.abs(a - e) <= tol, `${msg}: ${a.toFixed(4)} vs ${e} (±${tol})`);

const C1 = { id: 's-0001-c1', item_id: 's-0001', text: '소를 제기하려는 자는 법원에 {{0}}을 제출하여야 한다.',
  answers: [{ canonical: '소장', accept: ['소장'], len: 2 }] };
const C2 = { id: 's-0002-c1', item_id: 's-0002', text: '{{0}}이란 특정 소송물에 대한 판결절차가 계속된 상태이고 {{0}}은 송달로 생긴다.',
  answers: [{ canonical: '소송계속', accept: ['소송계속'], len: 4 }] };
const C3 = { id: 's-0003-c1', item_id: 's-0003', text: '{{0}}에 대한 {{1}}의 효력.',
  answers: [{ canonical: '변론 집중', accept: ['변론집중'], len: 4 }, { canonical: '주장·증명', accept: ['주장·증명', '주장증명'], len: 5 }] };

function fixture() {
  const ds = { subjects: [{ id: 's', name: 'S', items: [
    { id: 's-0001', no: 1, section: ['A'], answer: '소를 제기하려는 자는 법원에 소장을 제출하여야 한다.', wrongs: [{ id: 's-0001-1', no: '1-1', text: '…피고에게 소장을…' }] },
    { id: 's-0002', no: 2, section: ['A'], answer: 'x', wrongs: [{ id: 's-0002-1', no: '2-1', text: 'y' }, { id: 's-0002-2', no: '2-2', text: 'z' }] },
    { id: 's-0003', no: 3, section: ['B'], answer: 'w', wrongs: [] },
    { id: 's-0004', no: 4, section: ['B'], answer: '단답형 없음', wrongs: [{ id: 's-0004-1', no: '4-1', text: 'v' }] },
  ] }] };
  attachCloze(ds, { items: [C1, C2, C3] });
  return ds;
}

test('정규화: 공백은 모두 무시, 가운뎃점·쉼표·마침표·빗금 통일, NFC', () => {
  assert.equal(normalizeAnswer('  소송 계속 '), '소송계속');
  assert.equal(normalizeAnswer('소\t송\n계\u3000속'), '소송계속', '탭·줄바꿈·전각 공백도 제거');
  assert.equal(normalizeAnswer('주장ㆍ증명'), '주장·증명');
  assert.equal(normalizeAnswer('주장, 증명'), '주장·증명');
  assert.equal(normalizeAnswer('주장/증명'), '주장·증명');
  assert.equal(normalizeAnswer('소장'.normalize('NFD')), '소장', '자모 분리(NFD) 입력도 같게');
  assert.equal(normalizeAnswer(null), '');
});

test('채점: 띄어쓰기만 다른 답은 정답 (저장된 정답은 공백 없음)', () => {
  const q = { answers: C2.answers };
  for (const s of ['소송계속', '소송 계속', ' 소 송 계 속 ', '소송\u00a0계속']) assert.equal(gradeCloze(q, [s]).correct, true, s);
  const q3 = { answers: C3.answers };
  assert.equal(gradeCloze(q3, ['변론집중', '주장 · 증명']).correct, true, '정답 표기에 공백이 있어도 붙여 쓰면 정답');
  assert.equal(gradeCloze(q3, ['변 론 집 중', '주장증명']).correct, true, 'accept 변형');
});

test('채점: 엄격 — 조사·다른 단어·빈 입력은 오답, 빈칸이 여러 개면 모두 맞아야 함', () => {
  const q = { answers: C1.answers };
  assert.equal(gradeCloze(q, ['소장을']).correct, false, '조사 붙이면 오답');
  assert.equal(gradeCloze(q, ['답변서']).correct, false);
  assert.equal(gradeCloze(q, ['   ']).correct, false, '빈 입력');
  assert.equal(gradeCloze(q, []).correct, false);
  const r = gradeCloze({ answers: C3.answers }, ['변론 집중', '주장']);
  assert.equal(r.correct, false);
  assert.deepEqual(r.blanks.map((b) => b.correct), [true, false]);
  assert.equal(r.userText, '변론 집중 / 주장');
  assert.equal(r.feedback, 'wrong-cloze');
  assert.equal(gradeCloze(q, ['소장']).feedback, 'correct');
});

test('채점: 빈칸이 둘이면 한 입력에 답이 모두 들어 있으면 정답 (순서·구분 무관)', () => {
  const q = {
    answers: [
      { canonical: '회복등기', accept: ['회복등기'], len: 4 },
      { canonical: '승낙', accept: ['승낙'], len: 2 },
    ],
  };
  for (const s of ['회복등기 승낙', '회복등기, 승낙', '회복등기,승낙', '승낙 회복등기', '승낙/회복등기', ' 회복 등기 · 승 낙 ']) {
    const r = gradeCloze(q, s);
    assert.equal(r.correct, true, s);
  }
  assert.equal(gradeCloze(q, ['회복등기 승낙']).correct, true, '칸이 하나인 배열');
  assert.equal(gradeCloze(q, ['회복등기', '승낙']).correct, true, '칸별 배열도 이어 붙여 채점');
  assert.equal(gradeCloze(q, ['승낙', '회복등기']).correct, true, '칸 순서가 달라도 정답');
  assert.equal(gradeCloze(q, '회복등기').correct, false, '한 단어만');
  assert.equal(gradeCloze(q, '승낙').correct, false);
  assert.equal(gradeCloze(q, '').correct, false);
  // 한 빈칸의 짧은 답이 다른 빈칸에 포함되어도 한 번만 씀
  const steal = { answers: [
    { canonical: '회복등기', accept: ['회복등기'], len: 4 },
    { canonical: '등기', accept: ['등기'], len: 2 },
  ] };
  assert.equal(gradeCloze(steal, '회복등기').correct, false, '회복등기만으로 등기를 충족하지 않음');
  assert.equal(gradeCloze(steal, '회복등기 등기').correct, true);
  // 같은 답이 두 빈칸이면 두 번 있어야 함
  const dup = { answers: [
    { canonical: '소송', accept: ['소송'], len: 2 },
    { canonical: '소송', accept: ['소송'], len: 2 },
  ] };
  assert.equal(gradeCloze(dup, '소송').correct, false);
  assert.equal(gradeCloze(dup, '소송 소송').correct, true);
  // 문장 전체를 넣는 편법: 한도를 넘으면 오답
  const pad = '가'.repeat(clozeNormalizedLimit(q) + 1);
  const long = gradeCloze(q, `회복등기 승낙 ${pad}`);
  assert.equal(long.correct, false);
  assert.equal(long.tooLong, true);
  assert.ok(clozeInputMaxLength(q) > clozeNormalizedLimit(q));
});

test('채점: 비법인사단·법인 아닌 사단·권리능력 없는 사단은 서로 동의어', () => {
  const q = { answers: [{ canonical: '비법인사단', accept: ['비법인사단'], len: 5 }] };
  for (const s of [
    '비법인사단', '법인 아닌 사단', '법인아닌사단', '법인 아닌사단',
    '권리능력 없는 사단', '권리능력없는사단', ' 권리 능력 없는 사단 ',
  ]) {
    assert.equal(gradeCloze(q, s).correct, true, s);
  }
  assert.equal(gradeCloze(q, '사단').correct, false, '사단만');
  assert.equal(gradeCloze(q, '법인').correct, false, '법인만');
  assert.equal(gradeCloze(q, '비법인').correct, false);
  assert.equal(gradeCloze(q, '권리능력').correct, false);
  const long = { answers: [{ canonical: '비법인사단의 대표자', accept: ['비법인사단의대표자'], len: 8 }] };
  for (const s of ['비법인사단의 대표자', '법인 아닌 사단의 대표자', '권리능력 없는 사단의 대표자']) {
    assert.equal(gradeCloze(long, s).correct, true, s);
  }
  assert.equal(gradeCloze(long, '비법인사단').correct, false, '대표자 없이');
  assert.equal(gradeCloze(long, '법인의 대표자').correct, false);
  const other = { answers: [{ canonical: '소송요건', accept: ['소송요건'], len: 4 }] };
  assert.equal(gradeCloze(other, '비법인사단').correct, false);
  assert.equal(gradeCloze(other, '법인 아닌 사단').correct, false);
  const multi = { answers: [
    { canonical: '비법인사단', accept: ['비법인사단'], len: 5 },
    { canonical: '당사자능력', accept: ['당사자능력'], len: 5 },
  ] };
  assert.equal(gradeCloze(multi, '법인아닌사단 당사자능력').correct, true);
  assert.equal(gradeCloze(multi, '당사자능력 권리능력 없는 사단').correct, true);
  assert.equal(gradeCloze(multi, '권리능력없는사단').correct, false);
  const vars = synonymVariants('비법인사단의대표자');
  assert.ok(vars.includes('법인아닌사단의대표자'));
  assert.ok(vars.includes('권리능력없는사단의대표자'));
  assert.equal(expandAcceptList(['법인 아닌 사단']).sort().join(','),
    ['권리능력없는사단', '법인아닌사단', '비법인사단'].sort().join(','));
});

test('빈칸 표시: 글자 수 표시(공백은 그대로)·글자 수 숨기기(고정 폭)', () => {
  assert.equal(blankMask(C1.answers[0], 'count'), 'OO');
  assert.equal(blankMask(C2.answers[0], 'count'), 'OOOO');
  assert.equal(blankMask(C3.answers[0], 'count'), 'OO OO', '공백은 O로 세지 않고 자리에 공백');
  assert.equal(blankMask(C3.answers[1], 'count'), 'OOOOO', '가운뎃점도 한 글자');
  for (const a of [C1.answers[0], C2.answers[0], C3.answers[0]]) assert.equal(blankMask(a, 'hidden'), HIDDEN_BLANK);
  assert.equal(renderCloze(C1, 'count'), '소를 제기하려는 자는 법원에 OO을 제출하여야 한다.', '조사는 원문 그대로');
  assert.equal(renderCloze(C2, 'count'), 'OOOO이란 특정 소송물에 대한 판결절차가 계속된 상태이고 OOOO은 송달로 생긴다.', '같은 답의 모든 자리를 가림');
  assert.equal(renderCloze(C1, 'hidden'), `소를 제기하려는 자는 법원에 ${HIDDEN_BLANK}을 제출하여야 한다.`);
  assert.deepEqual(clozeSegments('{{0}}과 {{1}}'), [{ blank: 0 }, { text: '과 ' }, { blank: 1 }]);
  assert.equal(clozeAnswerSegments(C1).map((s) => s.text).join(''), '소를 제기하려는 자는 법원에 소장을 제출하여야 한다.');
  assert.deepEqual(clozeAnswerSegments(C1).filter((s) => s.changed).map((s) => s.text), ['소장']);
});

test('단답형만: 단답형이 있는 정지문 중 균등, 숨긴 단답형 제외', () => {
  const pool = buildPool(fixture());
  const rng = mulberry32(5); const c = {}; const N = 30000;
  for (let i = 0; i < N; i++) { const q = pickQuestion(pool, rng, null, 'cloze'); assert.equal(q.type, 'cloze'); c[q.itemId] = (c[q.itemId] || 0) + 1; }
  assert.equal(c['s-0004'], undefined, '단답형 없는 문항은 안 나옴');
  for (const id of ['s-0001', 's-0002', 's-0003']) near(c[id] / N, 1 / 3, 0.012, id);
  const hidden = new Set(['s-0002-c1']);
  for (let i = 0; i < 3000; i++) assert.notEqual(pickQuestion(pool, rng, hidden, 'cloze').itemId, 's-0002');
  assert.equal(poolCountForTypes(pool, 'cloze', hidden), 2);
  assert.equal(poolCountForTypes(pool, 'mixed', hidden), 4);
  assert.throws(() => pickQuestion(pool, rng, new Set(['s-0001-c1', 's-0002-c1', 's-0003-c1']), 'cloze'));
});

test('섞어서: 정지문 균등 → 단답형 있으면 50% 단답형 / 50% OX(그 안에서 기존 50/50)', () => {
  const pool = buildPool(fixture());
  const rng = mulberry32(9); const N = 80000; const s = {};
  for (let i = 0; i < N; i++) {
    const q = pickQuestion(pool, rng, null, 'mixed');
    const k = `${q.itemId}:${q.type === 'cloze' ? 'C' : q.answer}`; s[k] = (s[k] || 0) + 1;
  }
  const item = (id) => ['C', 'O', 'X'].reduce((a, t) => a + (s[`${id}:${t}`] || 0), 0);
  for (const id of ['s-0001', 's-0002', 's-0003', 's-0004']) near(item(id) / N, 0.25, 0.01, `${id} 선택 확률`);
  near(s['s-0001:C'] / item('s-0001'), 0.5, 0.015, 's-0001 단답형 비율');
  near(s['s-0001:O'] / item('s-0001'), 0.25, 0.015, 's-0001 정지문');
  near(s['s-0001:X'] / item('s-0001'), 0.25, 0.015, 's-0001 오지문');
  near(s['s-0003:C'] / item('s-0003'), 0.5, 0.015, '오지문 없는 문항: 단답형 50%');
  assert.equal(s['s-0003:X'], undefined, '오지문 없으면 X 없음');
  assert.equal(s['s-0004:C'], undefined, '단답형 없으면 OX만');
  near(s['s-0004:X'] / item('s-0004'), 0.5, 0.015, '단답형 없는 문항은 기존 50/50');
  // 단답형을 숨긴 문항은 섞어서 모드에서도 OX만
  const hidden = new Set(['s-0001-c1']);
  for (let i = 0; i < 2000; i++) { const q = pickQuestion(pool, rng, hidden, 'mixed'); if (q.itemId === 's-0001') assert.equal(q.type, 'ox'); }
});

test('OX만: 기존 동작과 완전히 같음 (같은 시드 → 같은 결과, type=ox)', () => {
  const pool = buildPool(fixture());
  const r1 = mulberry32(3), r2 = mulberry32(3);
  for (let i = 0; i < 500; i++) {
    const a = pickQuestion(pool, r1); const b = pickQuestion(pool, r2, null, 'ox');
    assert.deepEqual(a, b); assert.equal(a.type, 'ox');
  }
});

test('제한 시간: 60초는 단답형이 포함될 때만, 고를 수 없는 값이면 무제한', () => {
  assert.deepEqual(timerOptionsFor('ox').map((o) => o.id), ['none', '10s', '30s']);
  assert.deepEqual(timerOptionsFor('cloze').map((o) => o.id), ['none', '10s', '30s', '60s']);
  assert.deepEqual(timerOptionsFor('mixed').map((o) => o.id), ['none', '10s', '30s', '60s']);
  assert.equal(getTimerOption('60s', 'cloze').seconds, 60);
  assert.equal(getTimerOption('60s', 'ox').id, 'none');
  assert.equal(getTimerOption('30s', 'ox').seconds, 30);
});

test('시간 초과·모르겠어요 = 오답, 정답으로 인정 = overridden (시간 초과는 인정 불가)', () => {
  const q = { answers: C1.answers };
  const t = gradeClozeGiveUp(q, { timedOut: true });
  assert.equal(t.correct, false); assert.equal(t.timedOut, true);
  const g = gradeClozeGiveUp(q);
  assert.equal(g.gaveUp, true); assert.equal(g.correct, false);
  const w = gradeCloze(q, ['소장을']);
  const o = overrideResult(w);
  assert.equal(o.correct, true); assert.equal(o.overridden, true); assert.equal(o.userText, '소장을');
  assert.equal(overrideResult(t), t, '시간 초과는 그대로');
  const ok = gradeCloze(q, ['소장']);
  assert.equal(overrideResult(ok), ok);
});

test('라운드 요약: 유형별 개수·정답, 인정 횟수', () => {
  let r = newRound(3);
  r = recordAnswer(r, { statementId: 'a', itemId: 'a', kind: 'true', type: 'ox' }, { correct: true, choice: 'O' });
  r = recordAnswer(r, { statementId: 'b-c1', itemId: 'b', kind: 'cloze', type: 'cloze' }, { correct: false });
  r = recordAnswer(r, { statementId: 'c-c1', itemId: 'c', kind: 'cloze', type: 'cloze' }, { correct: true, overridden: true });
  const s = roundSummary(r);
  assert.deepEqual(s.ox, { attempted: 1, correct: 1 });
  assert.deepEqual(s.cloze, { attempted: 2, correct: 1 });
  assert.equal(s.overrides, 1);
  assert.equal(s.correct, 2);
});

test('오답노트: 단답형 오답도 정지문 단위로 모이고, 삭제 확인창에서 단답형 ID 를 찾음', () => {
  const ds = fixture(); const it = ds.subjects[0].items[0];
  assert.ok(isClozeId('s-0001-c1')); assert.ok(!isClozeId('s-0001-1')); assert.ok(!isClozeId(null));
  let n = applyWrongNote(null, { itemId: 's-0001', correct: false, mode: 'normal', variantId: 's-0001-c1', at: 't1' });
  assert.equal(n.last_variant_id, 's-0001-c1'); assert.equal(n.wrong_count, 1);
  n = applyWrongNote(n, { itemId: 's-0001', correct: false, mode: 'normal', variantId: 's-0001-1', at: 't2' });
  assert.equal(n.wrong_count, 2);
  assert.equal(activeWrongNotes({ 's-0001': n }).length, 1);
  assert.deepEqual(findVariant(it, 's-0001-c1'), { id: 's-0001-c1', kind: 'cloze', cloze: C1 });
  assert.equal(findVariant(it, 's-0002-c1'), null, '다른 문항 단답형 ID');
  const attempts = [
    { variant_id: 's-0001-c1', correct: false, created_at: '1' },
    { variant_id: 's-0001-1', correct: false, created_at: '2' },
  ];
  assert.deepEqual(missedVariantsForNote(it, n, attempts).map((v) => v.id), ['s-0001-1', 's-0001-c1']);
  assert.deepEqual(missedVariantsForNote(it, n, attempts, new Set(['s-0001-c1'])).map((v) => v.id), ['s-0001-1']);
  assert.ok(hasVisibleCloze(it)); assert.ok(!hasVisibleCloze(it, new Set(['s-0001-c1'])));
});

test('실제 데이터(data/cloze.json): 빈칸을 채우면 정지문(또는 힌트 구절만 뺀 표시문)이 되고, 정답은 공백 없이 저장', () => {
  const qs = JSON.parse(readFileSync(new URL('../data/questions.json', import.meta.url)));
  const cz = JSON.parse(readFileSync(new URL('../data/cloze.json', import.meta.url)));
  const items = new Map(qs.subjects.flatMap((s) => s.items).map((i) => [i.id, i]));
  assert.ok(cz.items.length >= 600, `단답형 ${cz.items.length}개`);
  const ids = new Set();
  for (const c of cz.items) {
    const it = items.get(c.item_id);
    assert.ok(it, c.item_id);
    assert.match(c.id, new RegExp(`^${c.item_id}-c\\d+$`));
    assert.ok(!ids.has(c.id)); ids.add(c.id);
    const filled = clozeAnswerSegments(c).map((s) => s.text).join('');
    const core = (s) => s.replace(/\s+/g, '');
    const isReduction = (full, prompt) => {
      const f = core(full), p = core(prompt);
      let i = 0;
      for (const ch of p) {
        const j = f.indexOf(ch, i);
        if (j < 0) return false;
        i = j + 1;
      }
      return true;
    };
    assert.ok(isReduction(it.answer, filled), `${c.id} 표시문이 정지문에서 구절을 뺀 것이 아님`);
    if (filled !== it.answer) {
      assert.ok(filled.length < it.answer.length, `${c.id} 표시문이 정지문보다 짧아야 함`);
    }
    for (const a of c.answers) {
      assert.ok(a.accept.length >= 1);
      for (const x of a.accept) {
        assert.ok(!/\s/.test(x), `${c.id} accept 에 공백: "${x}"`);
        assert.equal(x, normalizeAnswer(x), `${c.id} accept 는 정규화된 형태`);
      }
      assert.equal(gradeCloze({ answers: [a] }, [a.canonical]).correct, true, `${c.id} 표시용 정답으로 정답 처리`);
      const digitOk = !/\d/.test(a.canonical)
        || /^\d+(일|주|월|개월|년)$/.test(a.canonical)
        || a.canonical === '제3채무자'
        || !/\d/.test(a.canonical.replace(/제[0-9]+(?:심|순위|자|채무자|취득자|채무)/g, ''));
      assert.ok(digitOk, `${c.id} 숫자 답 "${a.canonical}"`);
      // 정답 노출 방지: 빈칸을 뺀 나머지 문장에 정답이 그대로 보이지 않음
      const visible = normalizeAnswer(c.text.replace(/\{\{\d+\}\}/g, '|'));
      for (const x of a.accept) assert.ok(!visible.includes(x), `${c.id} 정답 "${x}" 노출`);
    }
  }
});

// --- v2.1: 여러 단답형 / 출제 범위 / 판례만 ---
import {
  EXAM_RANGE_OPTIONS, DEFAULT_EXAM_RANGE, resolveExamRange, subjectIdsForExamRange,
  examRangeOfSubject, visibleClozes,
} from '../js/quiz-core.js';

const rangeFixture = () => ({
  subjects: [
    { id: 'civpro1-mid', examRange: 'mid', name: '중간', items: [
      { id: 'civpro1-mid-0001', no: 1, section: ['Ⅰ. A'], answer: '중간 정지문 하나', hash: 'a', is_precedent: false, wrongs: [{ id: 'civpro1-mid-0001-1', no: '1-1', text: '중간 오지문' }] },
    ]},
    { id: 'civpro1-final', examRange: 'final', name: '기말', items: [
      { id: 'civpro1-final-0683', no: 683, section: ['Ⅲ. 당사자'], answer: '채무자는 당사자적격을 상실하지 않는다', hash: 'b', is_precedent: true, wrongs: [{ id: 'civpro1-final-0683-1', no: '683-1', text: '채무자는 당사자적격을 상실한다' }] },
      { id: 'civpro1-final-0684', no: 684, section: ['Ⅲ. 당사자'], answer: '강의에 따르면 처분권주의는 당사자가 결정한다', hash: 'c', is_precedent: false, wrongs: [{ id: 'civpro1-final-0684-1', no: '684-1', text: '법원이 결정한다' }] },
    ]},
  ],
});

test('출제 범위: 기본값은 기말, 기존 prefs에 examRange가 없으면 한 번 기말로 옮김', () => {
  assert.equal(DEFAULT_EXAM_RANGE, 'final');
  assert.deepEqual(resolveExamRange({}), { examRange: 'final', migrated: true });
  assert.deepEqual(resolveExamRange({ subjectId: 'civpro1-mid', sectionKey: 'x' }), { examRange: 'final', migrated: true });
  assert.deepEqual(resolveExamRange({ examRange: 'mid' }), { examRange: 'mid', migrated: false });
  assert.deepEqual(resolveExamRange({ examRange: 'all' }), { examRange: 'all', migrated: false });
});

test('buildPool examRange: 기말/중간/전체', () => {
  const ds = rangeFixture();
  assert.deepEqual(subjectIdsForExamRange(ds, 'final'), ['civpro1-final']);
  assert.equal(buildPool(ds, { examRange: 'final' }).length, 2);
  assert.equal(buildPool(ds, { examRange: 'mid' }).length, 1);
  assert.equal(buildPool(ds, { examRange: 'all' }).length, 3);
  assert.equal(buildPool(ds, { examRange: 'final' })[0].examRange, 'final');
});

test('단답형 여러 개: 단답형만은 빈칸 문항 수 기준 균등, 숨기면 나머지', () => {
  const ds = rangeFixture();
  attachCloze(ds, { items: [
    { id: 'civpro1-final-0683-c1', item_id: 'civpro1-final-0683', text: '채무자는 {{0}}를 상실하지 않는다', answers: [{ canonical: '당사자적격', accept: ['당사자적격'], len: 5 }], is_precedent: true },
    { id: 'civpro1-final-0683-c2', item_id: 'civpro1-final-0683', text: '채무자는 당사자적격을 {{0}}', answers: [{ canonical: '상실하지 않는다', accept: ['상실하지않는다'], len: 8 }], is_precedent: true },
    { id: 'civpro1-final-0684-c1', item_id: 'civpro1-final-0684', text: '강의에 따르면 {{0}}는 당사자가 결정한다', answers: [{ canonical: '처분권주의', accept: ['처분권주의'], len: 5 }], is_precedent: false },
  ]});
  const pool = buildPool(ds, { examRange: 'final' });
  assert.equal(visibleClozes(pool[0]).length, 2);
  assert.equal(poolCountForTypes(pool, 'cloze'), 3);
  assert.equal(poolCountForTypes(pool, 'cloze', null, true), 2);
  const rng = mulberry32(3);
  const counts = {};
  for (let i = 0; i < 6000; i++) {
    const q = pickQuestion(pool, rng, null, 'cloze');
    counts[q.clozeId] = (counts[q.clozeId] || 0) + 1;
  }
  assert.deepEqual(Object.keys(counts).sort(), ['civpro1-final-0683-c1', 'civpro1-final-0683-c2', 'civpro1-final-0684-c1']);
  const n = 6000 / 3;
  for (const k of Object.keys(counts)) assert.ok(Math.abs(counts[k] - n) / n < 0.1, k + ' ' + counts[k]);

  const prec = {};
  const rng2 = mulberry32(9);
  for (let i = 0; i < 4000; i++) {
    const q = pickQuestion(pool, rng2, null, 'cloze', { precedentOnly: true });
    prec[q.clozeId] = (prec[q.clozeId] || 0) + 1;
  }
  assert.equal(prec['civpro1-final-0684-c1'], undefined);
  assert.ok(prec['civpro1-final-0683-c1'] && prec['civpro1-final-0683-c2']);

  const hidden = new Set(['civpro1-final-0683-c1']);
  assert.equal(poolCountForTypes(pool, 'cloze', hidden), 2);
  const rng3 = mulberry32(1);
  for (let i = 0; i < 500; i++) assert.notEqual(pickQuestion(pool, rng3, hidden, 'cloze').clozeId, 'civpro1-final-0683-c1');

  const item = pool[0];
  assert.equal(findVariant(item, 'civpro1-final-0683-c2').kind, 'cloze');
});


test('판례 출처(사건번호·전원합의체 등) 안에는 빈칸이 없고, 본문의 전원합의체는 유지된다', () => {
  const CASE_NO = /\d{2,4}[가-힣]{1,3}\d+/;
  const COURT = /(?:대법원|헌법재판소|서울고등법원|고등법원|특허법원|가정법원|행정법원|회생법원|(?:서울|부산|대구|인천|광주|대전|울산|수원|춘천|청주|전주|창원|제주)?(?:중앙)?지방법원|서울고법|부산고법|대구고법|광주고법|대전고법)/;
  const citationSpans = (text) => {
    const spans = [];
    for (const m of text.matchAll(/\([^()]{0,200}\)/g)) {
      const g = m[0];
      if (CASE_NO.test(g) && (COURT.test(g) || /전원합의체|판결|결정/.test(g))) spans.push([m.index, m.index + g.length]);
    }
    const extra = [
      new RegExp(COURT.source + String.raw`\s+` + CASE_NO.source + String.raw`(?:\s+전원합의체)?(?:\s*(?:판결|결정))?`, 'g'),
      new RegExp(String.raw`(?<![가-힣0-9])` + CASE_NO.source + String.raw`\s+전원합의체(?:\s*(?:판결|결정))?`, 'g'),
    ];
    for (const re of extra) {
      for (const m of text.matchAll(re)) spans.push([m.index, m.index + m[0].length]);
    }
    return spans;
  };
  const overlaps = (s, e, spans) => spans.some(([cs, ce]) => s < ce && e > cs);
  const qs = JSON.parse(readFileSync(new URL('../data/questions.json', import.meta.url)));
  const items = new Map(qs.subjects.flatMap((s) => s.items).map((i) => [i.id, i]));
  const cloze = JSON.parse(readFileSync(new URL('../data/cloze.json', import.meta.url)));
  for (const c of cloze.items) {
    const text = items.get(c.item_id).answer;
    const spans = citationSpans(text);
    for (const a of c.answers) {
      let i = 0;
      while (true) {
        const j = text.indexOf(a.canonical, i);
        if (j < 0) break;
        assert.equal(overlaps(j, j + a.canonical.length, spans), false, `${c.id} "${a.canonical}"`);
        i = j + a.canonical.length;
      }
    }
  }
  const keep = cloze.items.filter((c) => ['civpro1-mid-0354-c1', 'civpro1-mid-0358-c1', 'civpro1-mid-0360-c1'].includes(c.id));
  assert.equal(keep.length, 3);
  assert.ok(keep.every((c) => c.answers[0].canonical === '전원합의체'));
  assert.equal(cloze.items.some((c) => c.id === 'civpro1-final-1006-c1'), false);
  const r1006 = cloze.items.find((c) => c.id === 'civpro1-final-1006-c2');
  assert.ok(r1006);
  assert.deepEqual(r1006.answers.map((a) => a.canonical), ['허위의 주소', '상소기간']);
  const ds = { subjects: qs.subjects };
  attachCloze(ds, cloze);
  const it = ds.subjects[1].items.find((i) => i.id === 'civpro1-final-1006');
  assert.equal(findVariant(it, 'civpro1-final-1006-c1'), null);
  assert.equal(findVariant(it, 'civpro1-final-1006-c2').kind, 'cloze');
});

test('실제 데이터: 비법인사단 동의어가 해당 단답형 모두에서 인정된다', () => {
  const cz = JSON.parse(readFileSync(new URL('../data/cloze.json', import.meta.url)));
  const forms = ['비법인사단', '법인아닌사단', '권리능력없는사단'];
  const has = (s) => forms.some((f) => normalizeAnswer(s).includes(f));
  let n = 0;
  for (const c of cz.items) {
    for (let i = 0; i < c.answers.length; i++) {
      const a = c.answers[i];
      if (!has(a.canonical) && !(a.accept || []).some(has)) continue;
      n += 1;
      const term = forms.find((f) => normalizeAnswer(a.canonical).includes(f));
      assert.ok(term, c.id);
      for (const f of forms) {
        const inputs = c.answers.map((ans, j) => (
          j === i ? normalizeAnswer(ans.canonical).replace(term, f) : ans.canonical
        )).join(' ');
        assert.equal(gradeCloze(c, inputs).correct, true, `${c.id} ← ${f}`);
      }
    }
  }
  assert.ok(n >= 20, `동의어 문항 ${n}`);
});

test('1281: 분쟁의 전제·유효·적절한 수단·확인의 이익이 각각 단답형이다', () => {
  const cz = JSON.parse(readFileSync(new URL('../data/cloze.json', import.meta.url)));
  const by = Object.fromEntries(cz.items.filter((x) => x.item_id === 'civpro1-final-1281').map((x) => [x.id, x]));
  assert.ok(by['civpro1-final-1281-c1']);
  assert.ok(by['civpro1-final-1281-c3']);
  assert.ok(by['civpro1-final-1281-c4']);
  assert.equal(by['civpro1-final-1281-c2'], undefined);
  assert.deepEqual(by['civpro1-final-1281-c1'].answers.map((a) => a.canonical), ['분쟁의 전제']);
  assert.deepEqual(by['civpro1-final-1281-c3'].answers.map((a) => a.canonical), ['유효적절한 수단']);
  assert.equal(by['civpro1-final-1281-c3'].answers[0].len, 7);
  assert.deepEqual(by['civpro1-final-1281-c4'].answers.map((a) => a.canonical), ['확인의 이익']);
  const q = { answers: by['civpro1-final-1281-c3'].answers };
  for (const s of ['유효·적절한 수단', '유효적절한수단', '유효 적절한 수단', '유효·적절한수단']) {
    assert.equal(gradeCloze(q, s).correct, true, s);
  }
  assert.equal(gradeCloze(q, '적절한 수단').correct, false);
  const q4 = { answers: by['civpro1-final-1281-c4'].answers };
  assert.equal(gradeCloze(q4, '확인의 이익').correct, true);
  assert.equal(gradeCloze(q4, '인정된다').correct, false);
  const q99 = cz.items.find((x) => x.id === 'civpro1-final-0992-c1');
  assert.equal(q99.answers[0].canonical, '정당한 상속인');
  assert.equal(gradeCloze({ answers: q99.answers }, '정당한 상속인').correct, true);
  assert.equal(gradeCloze({ answers: q99.answers }, '상속인').correct, false);
});

test('v2.2.4: 복수정답·제외·같은 문항 복수 빈칸', () => {
  const cz = JSON.parse(readFileSync(new URL('../data/cloze.json', import.meta.url)));
  const byId = (id) => cz.items.find((x) => x.id === id);

  const t1475 = byId('civpro1-final-1475-c1');
  assert.deepEqual(t1475.answers.map((a) => a.canonical), ['항소를 취하', '자백']);
  for (const s of ['항소를 취하 자백', '항소취하 자백', '자백 항소취하', '항소를취하,자백']) {
    assert.equal(gradeCloze(t1475, s).correct, true, s);
  }
  assert.equal(gradeCloze(t1475, '항소취하').correct, false, '자백 없이');
  assert.equal(gradeCloze(t1475, '항소 자백').correct, false, '취하 없이');

  const t0993 = byId('civpro1-final-0993-c1');
  assert.deepEqual(t0993.answers.map((a) => a.canonical), ['일부만', '대리할 권한']);
  for (const s of ['일부만 대리할 권한', '일부만 대리권', '대리권 일부만']) {
    assert.equal(gradeCloze(t0993, s).correct, true, s);
  }
  assert.equal(gradeCloze(t0993, '대리권').correct, false, '일부만 없이');

  assert.equal(byId('civpro1-final-1101-c1'), undefined);
  const t1101 = byId('civpro1-final-1101-c2');
  assert.equal(t1101.answers[0].canonical, '제한적 기판력설');

  const t1217 = byId('civpro1-final-1217-c2');
  assert.deepEqual(t1217.answers.map((a) => a.canonical), ['협의']);
  assert.equal((t1217.text.match(/\{\{0\}\}/g) || []).length, 2);
  assert.equal(gradeCloze(t1217, '협의').correct, true);

  const t0715 = byId('civpro1-final-0715-c1');
  assert.deepEqual(t0715.answers.map((a) => a.canonical), ['개인 명의', '당사자표시를 정정']);
  assert.equal(gradeCloze(t0715, '개인 명의 당사자표시를 정정').correct, true);
  assert.equal(gradeCloze(t0715, '개인명의 당사자표시정정').correct, true);
  assert.equal(gradeCloze(t0715, '개인 명의 정정').correct, false);

  const t1241 = byId('civpro1-final-1241-c2');
  assert.deepEqual(t1241.answers.map((a) => a.canonical), ['시효중단', '재판상의 청구', '새로운 방식의 확인소송']);
  assert.equal(gradeCloze(t1241, '시효중단 재판상의 청구 새로운 방식의 확인소송').correct, true);
  assert.equal(gradeCloze(t1241, '소멸시효중단 재판상의청구 새로운방식의확인소송').correct, true);
  assert.equal(gradeCloze(t1241, '시효중단').correct, false);

  const t0945 = byId('civpro1-final-0945-c1');
  assert.equal(t0945.answers[0].canonical, '상속인들 전원');
  assert.equal((t0945.text.match(/\{\{0\}\}/g) || []).length, 2);
  assert.equal(gradeCloze(t0945, '상속인들 전원').correct, true);
  assert.equal(gradeCloze(t0945, '전원').correct, false);
});
