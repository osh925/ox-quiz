// 판례가 아닌 지문에서 강의/조문 근거 도입부와 '제○조는/은' 주어를 쓰지 않는다 (v2.1.2).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listCourses, courseIdOfSubject, subjectIdForCourseAndRange } from '../js/quiz-core.js';

const root = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(root, '../data/questions.json'), 'utf8'));
const cloze = JSON.parse(readFileSync(join(root, '../data/cloze.json'), 'utf8'));

const LECTURE = /^(강의|강의내용|강의 내용|교수님|통설|다수설|학설).{0,16}(에 따르면|에 의하면)/;
const STATUTE_TTARUM = /제[0-9].{0,60}에 따르면/;
const LAW = '(국가를 당사자로 하는 소송에 관한 법률|집합건물의 소유 및 관리에 관한 법률|채무자 회생 및 파산에 관한 법률|소송촉진 등에 관한 특례법|민사소송 등 인지법|소액사건심판법|민사소송규칙|대한민국헌법|비송사건절차법|민사소송법|민사집행법|행정소송법|부동산등기법|법원조직법|가사소송법|중재법|신탁법|상법|민법)';
const STATUTE_LEAD = new RegExp('^' + LAW + '\\s+제[0-9]+조');
const STATUTE_SUBJECT = new RegExp('^' + LAW + '\\s+제[0-9]+조.{0,40}(은|는)\\s');

function eachText(fn) {
  for (const s of data.subjects) {
    for (const it of s.items) {
      for (const t of [it.answer, ...it.wrongs.map((w) => w.text)]) fn(it, t);
    }
  }
}

test('비판례 정지문·오지문에 강의/조문 근거 도입부가 없다', () => {
  eachText((it, t) => {
    assert.equal(LECTURE.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
    if (!it.is_precedent) {
      assert.equal(STATUTE_TTARUM.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
    }
  });
});

test('법령명 + 제○조는/은 으로 시작하는 주어 인용이 없다', () => {
  eachText((it, t) => {
    if (t.startsWith('판례')) return;
    assert.equal(STATUTE_LEAD.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
    assert.equal(STATUTE_SUBJECT.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
  });
});

test('기말 판례 417개의 도입부(판례의 태도에 따르면)는 유지된다', () => {
  const fin = data.subjects.find((s) => s.id === 'civpro1-final');
  const n = fin.items.filter((i) => i.is_precedent && i.answer.startsWith('판례의 태도에 따르면')).length;
  assert.equal(n, 417);
});

test('중간 문항 수는 그대로이고 기말은 1659–1837이 추가된다', () => {
  const mid = data.subjects.find((s) => s.id === 'civpro1-mid');
  const fin = data.subjects.find((s) => s.id === 'civpro1-final');
  assert.equal(mid.items.length, 682);
  assert.equal(mid.items.reduce((n, i) => n + i.wrongs.length, 0), 780);
  assert.equal(fin.items.length, 1155);
  assert.equal(fin.items.reduce((n, i) => n + i.wrongs.length, 0), 1002);
  assert.equal(mid.items[0].id, 'civpro1-mid-0001');
  assert.equal(mid.items.at(-1).id, 'civpro1-mid-0682');
  assert.equal(fin.items[0].id, 'civpro1-final-0683');
  assert.equal(fin.items.at(-1).id, 'civpro1-final-1837');
});

test('단답형 지문도 같은 규칙을 따르고, 정답이 조문 번호가 아니다', () => {
  const art = /제[0-9]+조/;
  for (const c of cloze.items) {
    const shown = c.text.replace(/\{\{\d+\}\}/g, '빈칸');
    assert.equal(LECTURE.test(shown), false, c.id);
    if (!c.is_precedent) {
      assert.equal(STATUTE_TTARUM.test(c.text), false, c.id);
      assert.equal(STATUTE_LEAD.test(shown), false, c.id);
    }
    for (const a of c.answers) {
      assert.equal(art.test(a.canonical), false, `${c.id} ${a.canonical}`);
      for (const x of a.accept || []) assert.equal(art.test(x), false, `${c.id} ${x}`);
    }
  }
});

test('과목 드롭다운용 묶음은 민사소송법 하나이고 내부 id는 mid/final을 유지한다', () => {
  const courses = listCourses(data);
  assert.equal(courses.length, 1);
  assert.equal(courses[0].id, 'civpro1');
  assert.equal(courses[0].name, '민사소송법');
  assert.deepEqual([...courses[0].subjectIds].sort(), ['civpro1-final', 'civpro1-mid']);
  assert.equal(courseIdOfSubject({ id: 'civpro1-mid' }), 'civpro1');
  assert.equal(subjectIdForCourseAndRange(data, 'civpro1', 'final'), 'civpro1-final');
  assert.equal(subjectIdForCourseAndRange(data, 'civpro1', 'mid'), 'civpro1-mid');
});
