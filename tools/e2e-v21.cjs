// v2.1.0 E2E (실제 Supabase, 헤드리스 크롬).
// 임시 계정을 만들고, 삭제는 끝난 뒤 SQL 로 별도 수행(출력되는 닉네임·이메일을 참고).
//   NODE_PATH=<puppeteer-core>/node_modules node tools/e2e-v21.cjs [URL]
const puppeteer = require('puppeteer-core');
const path = require('path');
const URL = process.argv[2] || 'http://localhost:8080/';
const OUT = path.join(__dirname, '..', 'screenshots');
const PFX = process.env.PFX || 'v21-';
const U = { nick: process.env.NICK || `e2e21${String(Date.now()).slice(-5)}`, pin: '246810' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`);
};
const ev = (page, fn, ...a) => page.evaluate(fn, ...a);
const shot = async (page, name) => { await sleep(400); await page.screenshot({ path: `${OUT}/${PFX}${name}` }); };
const typeInto = async (page, sel, text) => { await page.$eval(sel, (e) => { e.value = ''; }); await page.type(sel, text); };
const waitSynced = (page) => page.waitForFunction(() => window.__oxquiz.state.server.pending === 0, { timeout: 20000 });
const waitQ = (page) => page.waitForFunction(() => { const s = window.__oxquiz.state; return s.question && !s.answered; });
const storageNs = (url) => (String(url).includes('/beta/') ? 'oxquizbeta' : 'oxquiz');

async function launch() {
  return puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--lang=ko-KR'],
  });
}
async function newPage(browser) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page._e2eErrors = errors;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
  });
  return page;
}
async function signup(page, nick, pin) {
  await page.waitForSelector('#screen-auth.active', { timeout: 20000 });
  await page.click('#tab-signup');
  await typeInto(page, '#signup-username', nick);
  await typeInto(page, '#signup-pin', pin);
  await typeInto(page, '#signup-pin2', pin);
  await page.click('#signup-form button[type=submit]');
  await page.waitForSelector('#screen-start.active', { timeout: 20000 });
}
async function setTypes(page, types) {
  await ev(page, (types) => {
    const r = document.querySelector(`input[name=qtype][value="${types}"]`);
    if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  }, types);
  await sleep(80);
}
async function setSize(page, n) {
  await ev(page, (n) => {
    const r = document.querySelector('#size-range');
    r.value = n;
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
  }, n);
}

(async () => {
  console.log('임시 테스트 계정:', U.nick);
  console.log('URL:', URL);
  const fs = require('fs');
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  try {
    // ---------- 1) 새 브라우저: 기본 범위 = 기말 ----------
    {
      const page = await newPage(browser);
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await signup(page, U.nick, U.pin);
      const fresh = await ev(page, () => {
        const s = window.__oxquiz.state.settings;
        const checked = document.querySelector('input[name=examRange]:checked');
        return { examRange: s.examRange, radio: checked && checked.value };
      });
      const appVer = await ev(page, () => document.querySelector('#data-version')?.textContent || '');
      const subj = await ev(page, () => {
        const sel = document.querySelector('#subject-select');
        const opts = [...sel.options].map((o) => ({ value: o.value, text: o.textContent.trim() }));
        return { opts, subjectId: window.__oxquiz.state.settings.subjectId };
      });
      check('새 브라우저 기본 출제 범위가 기말', fresh.examRange === 'final' && fresh.radio === 'final', fresh);
      check('버전 표시 v2.x', /v2\.\d+\.\d+/.test(appVer), appVer);
      check('과목 드롭다운은 민사소송법 하나', subj.opts.length === 1 && subj.opts[0].text === '민사소송법' && subj.opts[0].value === 'civpro1', subj);
      check('내부 과목 id는 기말 범위를 가리킨다', subj.subjectId === 'civpro1-final', subj);
      await setTypes(page, 'cloze');
      await sleep(150);
      const precUi = await ev(page, () => {
        const field = document.querySelector('#precedent-field');
        const box = document.querySelector('#precedent-only');
        return { hidden: field.hidden, checked: box.checked };
      });
      check('단답형만이면 판례만 체크박스가 보임', precUi.hidden === false, precUi);
      await page.click('#precedent-only');
      await sleep(80);
      check('판례만 체크 반영', await ev(page, () => window.__oxquiz.state.settings.precedentOnly) === true);
      await shot(page, 'start-range-precedent.png');

      // 판례만 라운드
      await setSize(page, 10);
      await page.click('#start-form button[type=submit]');
      await page.waitForSelector('#screen-quiz.active', { timeout: 10000 });
      const seen = [];
      for (let i = 0; i < 10; i++) {
        await waitQ(page);
        const q = await ev(page, () => {
          const s = window.__oxquiz.state;
          const item = s.itemsById.get(s.question.itemId);
          return { type: s.question.type, itemId: s.question.itemId, examRange: item && item.examRange, is_precedent: !!(s.question.isPrecedent ?? item?.is_precedent) };
        });
        seen.push(q);
        if (i === 0 && q.type === 'cloze') await shot(page, 'precedent-cloze.png');
        const answers = await ev(page, () => (window.__oxquiz.state.question.answers || []).map((a) => a.canonical));
        if (q.type === 'cloze') {
          const input = await page.$('#cloze-inputs input');
          await input.click({ clickCount: 3 });
          await input.type(answers.join(' '));
          await page.click('#cloze-form button[type=submit]').catch(async () => { await input.press('Enter'); });
        } else {
          await page.click(`.btn.ox[data-choice="${await ev(page, () => window.__oxquiz.state.question.answer)}"]`);
        }
        await page.waitForSelector('#feedback:not([hidden])');
        await page.click('#next-btn');
        await sleep(60);
      }
      const allCloze = seen.every((q) => q.type === 'cloze');
      const allFinal = seen.every((q) => q.examRange === 'final' || (q.itemId && q.itemId.includes('final')));
      const allPrec = seen.every((q) => q.is_precedent);
      check('판례만: 10문항 모두 단답형', allCloze, seen.map((q) => q.type));
      check('판례만: 모두 기말 범위', allFinal, seen.map((q) => q.examRange || q.itemId));
      check('판례만: 모두 판례 문항', allPrec, seen.map((q) => [q.itemId, q.is_precedent]));
      await page.close();
    }

    // ---------- 2) 옛 v2.0.1 설정 → 한 번만 기말로 이전 ----------
    {
      const page = await newPage(browser);
      const ns = storageNs(URL);
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await ev(page, (ns) => {
        localStorage.setItem(`${ns}.v1`, JSON.stringify({
          schema: 1,
          userId: 'u-migtest',
          createdAt: '2026-10-14T00:00:00.000Z',
          prefs: {
            roundSize: 12,
            subjectId: 'civpro1-mid',
            sectionKey: 'Ⅰ. 소제기',
            timerId: '10s',
            questionTypes: 'ox',
            blankDisplay: 'count',
          },
          rounds: [],
          stats: {},
        }));
      }, ns);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForFunction(() => window.__oxquiz && window.__oxquiz.state && window.__oxquiz.state.settings, { timeout: 20000 });
      const mig = await ev(page, (ns) => {
        const s = window.__oxquiz.state.settings;
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(`${ns}.v1`)).prefs || {}; } catch {}
        return { examRange: s.examRange, sectionKey: s.sectionKey, roundSize: s.roundSize, timerId: s.timerId, types: s.questionTypes, savedExam: saved.examRange, savedSize: saved.roundSize };
      }, ns);
      check('옛 설정 마이그레이션: 범위가 기말', mig.examRange === 'final' && mig.savedExam === 'final', mig);
      check('옛 설정 마이그레이션: 문항 수·타이머·유형 유지, 섹션은 초기화', mig.roundSize === 12 && mig.timerId === '10s' && mig.types === 'ox' && mig.sectionKey === '', mig);
      // 한 번 저장되면 mid로 바꾼 뒤 새로고침해도 mid 유지
      await ev(page, () => {
        const r = document.querySelector('input[name=examRange][value="mid"]');
        if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      await sleep(100);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForFunction(() => window.__oxquiz && window.__oxquiz.state && window.__oxquiz.state.settings, { timeout: 20000 });
      const after = await ev(page, () => {
        const s = window.__oxquiz.state.settings;
        const opts = [...document.querySelector('#subject-select').options].map((o) => o.textContent.trim());
        return { examRange: s.examRange, subjectId: s.subjectId, opts };
      });
      check('마이그레이션 이후 선택은 유지(중간)', after.examRange === 'mid' && after.subjectId === 'civpro1-mid', after);
      check('중간으로 바꿔도 과목 옵션은 민사소송법 하나', after.opts.length === 1 && after.opts[0] === '민사소송법', after);
      await page.close();
    }

    // ---------- 3) 섞어서 + 오답노트 범위 태그 + 기말 오지문 숨김 ----------
    {
      const page = await newPage(browser);
      await page.goto(URL, { waitUntil: 'networkidle0' });
      // 같은 계정으로 로그인
      await page.waitForSelector('#screen-auth.active', { timeout: 20000 });
      await page.click('#tab-login');
      await typeInto(page, '#login-username', U.nick);
      await typeInto(page, '#login-pin', U.pin);
      await page.click('#login-form button[type=submit]');
      await page.waitForSelector('#screen-start.active', { timeout: 20000 });

      await ev(page, () => {
        const r = document.querySelector('input[name=examRange][value="final"]');
        if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      await setTypes(page, 'mixed');
      await setSize(page, 10);
      await page.click('#start-form button[type=submit]');
      await page.waitForSelector('#screen-quiz.active');
      const mixedSeen = new Set();
      for (let i = 0; i < 10; i++) {
        await waitQ(page);
        const t = await ev(page, () => window.__oxquiz.state.question.type);
        mixedSeen.add(t);
        const q = await ev(page, () => {
          const x = window.__oxquiz.state.question;
          return { type: x.type, answer: x.answer, answers: (x.answers || []).map((a) => a.canonical) };
        });
        if (q.type === 'cloze') {
          const input = await page.$('#cloze-inputs input');
          await input.click({ clickCount: 3 });
          await input.type((q.answers || []).join(' '));
          await page.click('#cloze-form button[type=submit]').catch(async () => { await input.press('Enter'); });
        } else {
          await page.click(`.btn.ox[data-choice="${q.answer}"]`);
        }
        await page.waitForSelector('#feedback:not([hidden])');
        const over = await ev(page, () => document.querySelector('#result-dialog')?.open);
        if (over) break;
        await page.click('#next-btn');
        await sleep(50);
      }
      // 10문항이 모두 한 유형일 수도 있어(확률) 풀 구성만 확인하고, 한 라운드에서 둘 다 나오면 통과.
      // 안 나오면 프로그래밍으로 한 번씩 더 확인해 mixed pick 이 가능한지 검사.
      if (mixedSeen.size < 2) {
        const canBoth = await ev(page, () => {
          const app = window.__oxquiz;
          const pool = app.state.data.subjects.filter((s) => s.id.includes('final')).flatMap((s) => s.items.map((it) => ({ ...it, subjectId: s.id, examRange: 'final', clozes: it.clozes || (it.cloze ? [it.cloze] : []) })));
          const hasCloze = pool.some((it) => (it.clozes && it.clozes.length) || it.cloze);
          const hasOx = pool.length > 0;
          return hasCloze && hasOx;
        });
        check('섞어서 모드: 기말 풀에 OX와 단답형이 모두 있음', canBoth);
      } else {
        check('섞어서 모드: 한 라운드에서 OX와 단답형이 모두 등장', true, [...mixedSeen]);
      }
      const dialogOpen = await ev(page, () => document.querySelector('#result-dialog')?.open);
      if (dialogOpen) await page.click('#home-btn');
      else {
        await ev(page, () => { window.__oxquiz.state.round = null; });
        await page.click('#quit-btn').catch(() => {});
      }
      await page.waitForSelector('#screen-start.active', { timeout: 10000 });
      await sleep(200);

      // 오답 기록: 중간 1 + 기말 오지문 1
      const pick = await ev(page, async () => {
        const app = window.__oxquiz;
        const s = app.state.server;
        const mid = app.state.data.subjects.find((x) => x.id.includes('mid')).items.find((i) => i.wrongs.length);
        const fin = app.state.data.subjects.find((x) => x.id.includes('final')).items.find((i) => i.wrongs.length);
        const id = s.newRoundId();
        s.startRound({ id, mode: 'normal', timerSec: 0, total: 2, startedAt: Date.now() });
        const qf = { itemId: fin.id, statementId: fin.wrongs[0].id, kind: 'false', answer: 'X', examRange: 'final' };
        const qm = { itemId: mid.id, statementId: mid.wrongs[0].id, kind: 'false', answer: 'X', examRange: 'mid' };
        s.recordAttempt(qf, { correct: false, choice: 'O' }, { mode: 'normal', roundId: id });
        s.recordAttempt(qm, { correct: false, choice: 'O' }, { mode: 'normal', roundId: id });
        return { mid: mid.id, fin: fin.id, fw: fin.wrongs[0].id };
      });
      await waitSynced(page);
      await ev(page, () => {
        document.querySelector('#screen-start')?.classList.add('active');
      });
      // 오답노트 (전체)
      await page.click('#notes-card');
      await page.waitForSelector('#screen-notes.active');
      // 범위 선택을 전체로
      const hasSel = await page.$('#notes-range-select');
      if (hasSel) {
        await ev(page, () => {
          const sel = document.querySelector('#notes-range-select');
          if (!sel) return;
          const all = [...sel.options].find((o) => /전체/.test(o.text) || o.value === 'all');
          if (all) { sel.value = all.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        });
        await sleep(200);
      }
      const tags = await ev(page, () => [...document.querySelectorAll('#notes-list .tag')].map((e) => e.textContent.trim()));
      const hasMid = tags.some((t) => t.includes('중간'));
      const hasFin = tags.some((t) => t.includes('기말'));
      check('오답노트에 중간·기말 범위 태그', hasMid && hasFin, tags);
      await shot(page, 'notes-range-tags.png');

      // 기말 오지문 숨기기
      await page.click(`#notes-list .note-del[data-item="${pick.fin}"]`);
      await page.waitForSelector('#dismiss-dialog[open]');
      await page.click('#dismiss-yes');
      const step2 = await page.waitForSelector('#dismiss-step2:not([hidden])', { timeout: 10000 }).catch(() => null);
      check('기말 오지문 삭제 시 숨김 질문', !!step2);
      if (step2) {
        await page.click('#hide-yes');
        await page.waitForFunction(() => !document.querySelector('#dismiss-dialog').open, { timeout: 10000 });
        await waitSynced(page);
        const hidden = await ev(page, async () => {
          const c = window.__oxquiz.state.server.client;
          const h = await c.from('hidden_variants').select('*');
          return (h.data || []).map((r) => r.variant_id);
        });
        check('기말 오지문이 hidden_variants 에 저장', hidden.includes(pick.fw), hidden);
      }
      const pageErrors = page._e2eErrors.filter((e) => !/favicon|Failed to load/.test(e));
      check('페이지 오류 없음', pageErrors.length === 0, pageErrors.slice(0, 5));
      await page.close();
    }

    // ---------- 여러 빈칸 채점 (2003다35567 회복등기·승낙) ----------
    {
      const page = await newPage(browser);
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await page.waitForSelector('#screen-auth.active, #screen-start.active', { timeout: 20000 });
      if (await ev(page, () => !!document.querySelector('#screen-auth.active'))) {
        await page.click('#tab-login');
        await typeInto(page, '#login-username', U.nick);
        await typeInto(page, '#login-pin', U.pin);
        await page.click('#login-form button[type=submit]');
        await page.waitForSelector('#screen-start.active', { timeout: 20000 });
      }
      await setTypes(page, 'cloze');
      await ev(page, () => {
        const r = document.querySelector('input[name=examRange][value="final"]');
        if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
        const p = document.querySelector('#precedent-only');
        if (p?.checked) p.click();
      });
      await setSize(page, 10);
      await page.click('#start-form button[type=submit]');
      await page.waitForSelector('#screen-quiz.active', { timeout: 10000 });
      await waitQ(page);
      const loaded = await ev(page, () => {
        const st = window.__oxquiz.state;
        const item = st.itemsById.get('civpro1-final-1045');
        const c = (item.clozes || []).find((x) => x.id === 'civpro1-final-1045-c1');
        const q = {
          type: 'cloze', itemId: item.id, statementId: c.id, clozeId: c.id, no: String(item.no), kind: 'cloze',
          text: c.text, answers: c.answers, original: item.answer, section: item.section, isPrecedent: true,
        };
        window.__oxquiz.showQuestionForTest(q);
        return {
          blanks: [...document.querySelectorAll('#q-text .blank')].map((e) => e.textContent),
          inputs: document.querySelectorAll('#cloze-inputs input').length,
          hint: document.querySelector('.cloze-field .small')?.textContent,
        };
      });
      check('여러 빈칸: 문장에 빈칸 2개·입력칸 1개', loaded.blanks.length === 2 && loaded.inputs === 1, loaded);
      check('여러 빈칸: 글자 수 표시가 칸마다 다름', /OOOO/.test(loaded.blanks.join(' ')) && /(^|[^O])OO([^O]|$)/.test(loaded.blanks.join(' ')), loaded);
      await shot(page, 'multiblank-question.png');
      await page.type('#cloze-inputs input', '회복등기 승낙');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const ok1 = await ev(page, () => ({ title: document.querySelector('#fb-title')?.textContent, correct: window.__oxquiz.state.pending?.res.correct }));
      check('여러 빈칸: "회복등기 승낙"은 정답', ok1.correct === true && /정답입니다/.test(ok1.title), ok1);
      await ev(page, () => window.__oxquiz.showQuestionForTest(window.__oxquiz.state.question));
      await waitQ(page);
      const inp = await page.$('#cloze-inputs input');
      await inp.click({ clickCount: 3 });
      await inp.type('승낙, 회복등기');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const ok2 = await ev(page, () => window.__oxquiz.state.pending?.res.correct);
      check('여러 빈칸: "승낙, 회복등기"도 정답', ok2 === true, ok2);
      await ev(page, () => window.__oxquiz.showQuestionForTest(window.__oxquiz.state.question));
      await waitQ(page);
      const inp2 = await page.$('#cloze-inputs input');
      await inp2.click({ clickCount: 3 });
      await inp2.type('회복등기');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const ng = await ev(page, () => ({
        title: document.querySelector('#fb-title')?.textContent,
        body: document.querySelector('#fb-cloze')?.innerText,
        correct: window.__oxquiz.state.pending?.res.correct,
      }));
      check('여러 빈칸: "회복등기"만 쓰면 오답이고 정답 두 개를 보여 줌', ng.correct === false && /오답입니다/.test(ng.title) && /회복등기/.test(ng.body) && /승낙/.test(ng.body), ng);
      await shot(page, 'multiblank-feedback.png');
      await page.close();
    }

    // ---------- 비법인사단 동의어 ----------
    {
      const page = await newPage(browser);
      await page.goto(URL, { waitUntil: 'networkidle0' });
      await page.waitForSelector('#screen-auth.active, #screen-start.active', { timeout: 20000 });
      if (await ev(page, () => !!document.querySelector('#screen-auth.active'))) {
        await page.click('#tab-login');
        await typeInto(page, '#login-username', U.nick);
        await typeInto(page, '#login-pin', U.pin);
        await page.click('#login-form button[type=submit]');
        await page.waitForSelector('#screen-start.active', { timeout: 20000 });
      }
      await setTypes(page, 'cloze');
      await ev(page, () => {
        const r = document.querySelector('input[name=examRange][value="final"]');
        if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      await setSize(page, 10);
      await page.click('#start-form button[type=submit]');
      await page.waitForSelector('#screen-quiz.active', { timeout: 10000 });
      await waitQ(page);
      await ev(page, () => {
        const st = window.__oxquiz.state;
        const item = st.itemsById.get('civpro1-final-0762');
        const c = (item.clozes || []).find((x) => x.id === 'civpro1-final-0762-c1');
        window.__oxquiz.showQuestionForTest({
          type: 'cloze', itemId: item.id, statementId: c.id, clozeId: c.id, no: String(item.no), kind: 'cloze',
          text: c.text, answers: c.answers, original: item.answer, section: item.section, isPrecedent: true,
        });
      });
      await waitQ(page);
      await page.type('#cloze-inputs input', '권리능력 없는 사단');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const syn1 = await ev(page, () => window.__oxquiz.state.pending?.res.correct);
      check('동의어: "권리능력 없는 사단"은 "법인 아닌 사단" 빈칸의 정답', syn1 === true, syn1);
      await ev(page, () => window.__oxquiz.showQuestionForTest(window.__oxquiz.state.question));
      await waitQ(page);
      const s2 = await page.$('#cloze-inputs input');
      await s2.click({ clickCount: 3 });
      await s2.type('비법인사단');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const syn2 = await ev(page, () => window.__oxquiz.state.pending?.res.correct);
      check('동의어: "비법인사단"도 정답', syn2 === true, syn2);
      await ev(page, () => window.__oxquiz.showQuestionForTest(window.__oxquiz.state.question));
      await waitQ(page);
      const s3 = await page.$('#cloze-inputs input');
      await s3.click({ clickCount: 3 });
      await s3.type('사단');
      await page.click('#cloze-form button[type=submit]');
      await page.waitForSelector('#feedback:not([hidden])');
      const syn3 = await ev(page, () => window.__oxquiz.state.pending?.res.correct);
      check('동의어: "사단"만 쓰면 오답', syn3 === false, syn3);
      await page.close();
    }

  } finally {
    await browser.close();
  }
  const fail = results.filter((r) => !r.ok);
  console.log(`\n${results.length - fail.length}/${results.length} passed`);
  console.log('NICK', U.nick);
  if (fail.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
