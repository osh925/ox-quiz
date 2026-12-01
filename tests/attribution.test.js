// 판례가 아닌 지문에서 '～에 따르면' 근거 도입부를 쓰지 않는다 (v2.1.1).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const root = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(root, '../data/questions.json'), 'utf8'));
const cloze = JSON.parse(readFileSync(join(root, '../data/cloze.json'), 'utf8'));

const LECTURE = /^(강의|강의내용|강의 내용|교수님|통설|다수설|학설).{0,16}(에 따르면|에 의하면)/;
const STATUTE = /제[0-9].{0,40}에 따르면/;

test('비판례 정지문·오지문에 강의/조문 근거 도입부가 없다', () => {
  for (const s of data.subjects) {
    for (const it of s.items) {
      for (const t of [it.answer, ...it.wrongs.map((w) => w.text)]) {
        assert.equal(LECTURE.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
        if (!it.is_precedent) {
          assert.equal(STATUTE.test(t), false, `${it.id}: ${t.slice(0, 80)}`);
        }
      }
    }
  }
});

test('기말 판례 347개의 도입부(판례의 태도에 따르면)는 유지된다', () => {
  const fin = data.subjects.find((s) => s.id === 'civpro1-final');
  const n = fin.items.filter((i) => i.is_precedent && i.answer.startsWith('판례의 태도에 따르면')).length;
  assert.equal(n, 347);
});

test('중간 범위 문항 ID·본문은 이 변경의 영향을 받지 않는다 (강의/조문 도입부가 원래 없음)', () => {
  const mid = data.subjects.find((s) => s.id === 'civpro1-mid');
  assert.equal(mid.items.length, 682);
  assert.equal(mid.items.reduce((n, i) => n + i.wrongs.length, 0), 780);
  for (const it of mid.items) {
    assert.equal(LECTURE.test(it.answer), false);
  }
});

test('단답형 지문도 같은 규칙을 따른다', () => {
  for (const c of cloze.items) {
    assert.equal(LECTURE.test(c.text.replace(/\{\{\d+\}\}/g, '빈칸')), false, c.id);
    if (!c.is_precedent) {
      assert.equal(STATUTE.test(c.text), false, c.id);
    }
  }
});
