// 실행: node tests/server.test.js [measure]  (연습용 시트. .practice-link 필요)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { link, api, hook, newTab, dropTab, serve } = require('./lib');

const VERSION = Number(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8').match(/^const VERSION = (\d+);/m)[1]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const item = (extra) => ({ id: randomUUID(), at: new Date().toISOString(), cat: '식재료', name: '참기름', urgent: false, sug: false, ...extra });
// 훅 append용 시트 줄
const line = (extra) => ({ ID: randomUUID(), '부탁일시': new Date().toISOString(), '분류': '식재료', '물건': '참기름', '상태': '부탁함', ...extra });
const sorted = (a) => [...a].sort();

// busy, 구글 오류, 네트워크 오류는 다시 보낸다. 두 번 실행되면 결과가 달라지는 훅은 busy만.
const retries = {};
async function send(body, { tries = 10, once = false } = {}) {
  let why;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await api(body);
      if (res.error !== 'busy') return res;
      why = 'busy';
    } catch (e) {
      if (once) throw e;
      why = e.message.startsWith('네트워크') ? 'network' : 'nonJson';
      retries.last = e.message;
    }
    retries[why] = (retries[why] || 0) + 1;
    await sleep(i * 500 + Math.random() * 1000);
  }
  throw new Error(`재시도 ${tries}번 소진 (마지막: ${why})`);
}
async function ok(body, opt) {
  const res = await send(body, opt);
  assert.strictEqual(res.ok, true, '거절됨: ' + res.error);
  return res;
}
const call = (name, t, args) => ok({ hook: name, t, args }, { once: name === 'append' || name === 'reverse' });

// 시트를 머리글 이름으로 읽는다. 저장 여부의 판정은 언제나 이것으로 한다
async function sheet(t) {
  const raw = await call('raw', t);
  const zip = (grid) => grid.map((r) => Object.fromEntries(raw.head.map((h, i) => [h, r[i]])));
  return { head: raw.head, raw, values: zip(raw.values), display: zip(raw.display), formulas: zip(raw.formulas) };
}
const byId = (rows, id) => rows.filter((r) => (r.ID ?? r.id) === id);
const one = (rows, id) => {
  const found = byId(rows, id);
  assert.strictEqual(found.length, 1, `ID 하나에 줄이 ${found.length}개`);
  return found[0];
};

async function withTab(fn) {
  const t = await newTab();
  try {
    await fn(t);
  } finally {
    await dropTab(t).catch(() => console.log('  (탭을 지우지 못함: ' + t + ')'));
  }
}

async function version() {
  let res;
  try {
    res = await api({});
  } catch (e) {
    console.error('버전을 확인하지 못함. 배포가 옛 버전이거나 접속 실패.\n  ' + e.message);
    process.exit(1);
  }
  if (res.v !== VERSION) {
    console.error(`배포가 옛 버전: 저장소 ${VERSION}, 응답 ${res.v ?? '없음'} (ok=${res.ok}, error=${res.error ?? '없음'}). denied면 스크립트 속성 KEY가 .practice-link와 다른 것일 수도 있음`);
    process.exit(1);
  }
}

async function concurrent(t) {
  const items = Array.from({ length: 40 }, (_, i) => item({ name: '물건' + i }));
  // 앞 10건은 같은 ID를 한 번 더 동시에 보낸다
  const arms = [items.slice(0, 20).concat(items.slice(0, 5)), items.slice(20).concat(items.slice(5, 10))];
  const saved = new Set(), failed = [], times = [];
  const started = Date.now();
  await Promise.all(arms.map((arm) => Promise.all(arm.map(async (it) => {
    const from = Date.now();
    try {
      for (let i = 0; ; i++) {
        const res = await ok({ t, add: [it] });
        if (res.saved.includes(it.id)) break;
        assert.ok(i < 3, '응답이 ok인데 saved에도 dropped에도 없는 상태가 반복됨');
        retries.unconfirmed = (retries.unconfirmed || 0) + 1;
      }
      saved.add(it.id);
      times.push(Date.now() - from);
    } catch (e) {
      failed.push(e.message);
    }
  }))));
  times.sort((a, b) => a - b);
  console.log(`  40건+중복 10건: ${(Date.now() - started) / 1000}초, 건당 중앙 ${times[times.length >> 1] / 1000}초, 최대 ${times.at(-1) / 1000}초`);
  console.log('  다시 보낸 횟수:', JSON.stringify(retries));

  const { values } = await sheet(t);
  const count = items.map((it) => byId(values, it.id).length);
  const missing = count.filter((n) => n === 0).length, doubled = count.filter((n) => n > 1).length;
  const lost = [...saved].filter((id) => !byId(values, id).length).length;
  const report = `시트 ${values.length}줄, 누락 ${missing}, 중복 ${doubled}, saved인데 없음 ${lost}, 재시도 소진 ${failed.length}`;
  console.log('  ' + report);
  assert.ok(values.length === 40 && !missing && !doubled && !lost && !failed.length, report + (failed[0] ? ' / ' + failed[0] : ''));
}

async function denied(t) {
  const row = line();
  await call('append', t, { rows: [row] });
  const before = (await sheet(t)).raw;
  const writes = { t, add: [item()], set: [{ id: row.ID, status: '확인함' }] };
  for (const k of [undefined, '', 'wrong-key-wrong-key-wrong-key-00']) {
    for (const body of [{ t }, writes, { hook: 'raw', t }, { hook: 'tab.drop', t }]) {
      assert.deepStrictEqual(await send({ ...body, k }), { ok: false, error: 'denied' });
    }
  }
  const get = await fetch(`https://script.google.com/macros/s/${link().d}/exec`).then((r) => r.json(), () => null);
  assert.deepStrictEqual(get, { ok: false, error: 'denied' }, 'GET이 거절되지 않음');
  assert.deepStrictEqual((await sheet(t)).raw, before, '거절된 요청이 시트를 바꿈');
}

async function validation(t) {
  const good = item(), soon = item({ at: new Date(Date.now() + 12 * 3600e3).toISOString() });
  const far = item({ at: new Date(Date.now() + 3 * 864e5).toISOString() });
  const bad = [
    item({ name: '  ' }), item({ name: '가'.repeat(41) }), item({ cat: '가'.repeat(21) }),
    item({ id: 'short' }), item({ id: 'has_underscore_0001' }), item({ at: '어제' }),
  ];
  const badSet = { id: randomUUID(), status: '보류' };
  const res = await ok({ t, add: [...bad, good, soon, far], set: [badSet] });
  assert.deepStrictEqual(sorted(res.dropped), sorted([...bad.map((b) => b.id), badSet.id]));
  assert.deepStrictEqual(sorted(res.saved), sorted([good.id, soon.id, far.id]));
  const { values } = await sheet(t);
  assert.strictEqual(values.length, 3);
  assert.ok(Math.abs(Date.parse(one(values, far.id)['부탁일시']) - Date.now()) < 600e3, '하루 넘게 미래인 at이 그대로 저장됨');
  assert.ok(Math.abs(Date.parse(one(values, soon.id)['부탁일시']) - Date.parse(soon.at)) < 2000, '하루 안의 미래 at이 바뀜');

  assert.strictEqual((await send({ t, add: Array.from({ length: 51 }, () => item()) })).error, 'bad');
  assert.strictEqual((await send({ t, add: [item()], pad: 'x'.repeat(20001) })).error, 'bad');
  assert.strictEqual((await sheet(t)).values.length, 3, 'bad 요청이 저장됨');
}

async function setTable(t) {
  // [지금 상태, 요청, 응답, 뒤의 상태]
  const table = [
    [null, '확인함', 'dropped'],
    ['지움', '지움', 'saved', '지움'],
    ['지움', '확인함', 'dropped', '지움'],
    ['주문함', '지움', 'saved', '지움'],
    ['보류', '지움', 'saved', '지움'],
    ['확인함', '도착함', 'saved', '도착함'],
    ['', '확인함', 'saved', '확인함'],
    ['주문함', '주문함', 'saved', '주문함'],
    ['', '부탁함', 'saved', ''],
    ['주문함', '확인함', 'dropped', '주문함'],
    ['보류', '확인함', 'dropped', '보류'],
  ];
  const ids = table.map(() => randomUUID());
  await call('append', t, { rows: table.flatMap(([now], i) => (now === null ? [] : [line({ ID: ids[i], '상태': now })])) });
  const set = table.map(([, want], i) => ({ id: ids[i], status: want }));
  const res = await ok({ t, set });
  const { display } = await sheet(t);
  table.forEach(([now, want, answer, after], i) => {
    const label = `${now} → ${want}`;
    assert.strictEqual(res.saved.includes(ids[i]) ? 'saved' : res.dropped.includes(ids[i]) ? 'dropped' : '없음', answer, label);
    if (now !== null) assert.strictEqual(one(display, ids[i])['상태'], after, label);
  });
  const arrivedId = ids[5];
  const first = one((await sheet(t)).values, arrivedId)['도착일'];
  assert.ok(Date.parse(first), '도착함인데 도착일이 비어 있음');
  await ok({ t, set: [{ id: arrivedId, status: '도착함' }] });
  assert.strictEqual(one((await sheet(t)).values, arrivedId)['도착일'], first, '다시 보내니 도착일이 바뀜');
}

async function formulas(t) {
  const texts = ['=1+1', '+82', '-x', '@a', '1/2', '007', "'q", 'TRUE'];
  const items = texts.map((s) => item({ name: s, cat: s }));
  items.push(item({ id: '2026-12-26' }), item({ id: '00000000' }));
  const res = await ok({ t, add: items });
  assert.strictEqual(res.saved.length, items.length);
  await ok({ t, add: items });
  const s = await sheet(t);
  const wrong = [];
  items.forEach((it) => {
    const rows = byId(s.display, it.id), i = s.display.indexOf(rows[0]);
    if (rows.length !== 1) return wrong.push(`ID ${it.id}: 줄 ${rows.length}개 (ID 변환 또는 중복)`);
    for (const [head, sent] of [['ID', it.id], ['물건', it.name], ['분류', it.cat]]) {
      const shown = s.display[i][head], value = s.values[i][head], formula = s.formulas[i][head];
      if (formula) wrong.push(`${head} ${sent}: 수식이 됨`);
      else if (shown === "'" + sent) wrong.push(`${head} ${sent}: '가 글자로 보임`);
      else if (shown !== sent || value !== sent) wrong.push(`${head} ${sent}: 값이 변환됨 (보이는 값 ${shown}, 값 ${typeof value} ${value})`);
    }
    const back = one(res.rows, it.id);
    if (back.name !== it.name || back.cat !== it.cat) wrong.push(`응답 ${it.name}: ${back.name}`);
  });
  assert.deepStrictEqual(wrong, []);
}

async function touched(t) {
  const past = '2026-01-02T03:04:05.000Z';
  const dup = randomUUID();
  const rows = {
    noId: line({ ID: '', '물건': '아이디없음' }),
    upper: line({ ID: dup, '물건': '위' }),
    lower: line({ ID: dup, '물건': '아래' }),
    noDate: line({ '부탁일시': '' }),
    textDate: line({ '부탁일시': '내일쯤' }),
    blank: line({ '상태': '', '도착일': past }),
    unknown: line({ '상태': '보류', '도착일': past }),
    gone: line({ '상태': '지움', '도착일': past }),
    empty: line({ '물건': '', '부탁일시': '' }),
    arrived: line({ '상태': '도착함' }),
    back: line({ '상태': '주문함', '도착일': past }),
  };
  await call('append', t, { rows: Object.values(rows) });
  const res = await ok({ t });
  const s = await sheet(t);
  const at = (name) => one(s.values, rows[name].ID);
  const got = (name) => one(res.rows, rows[name].ID);
  const named = (n) => s.values.find((r) => r['물건'] === n);

  assert.ok(named('아이디없음').ID.length >= 8, 'ID를 채우지 않음');
  assert.strictEqual(named('위').ID, dup);
  assert.ok(named('아래').ID && named('아래').ID !== dup, '겹친 아래쪽 ID가 그대로');
  assert.strictEqual(new Set(res.rows.map((r) => r.id)).size, res.rows.length);
  for (const name of ['noDate', 'textDate']) assert.ok(Date.parse(at(name)['부탁일시']), name + ': 부탁일시를 채우지 않음');
  assert.deepStrictEqual([got('blank').status, at('blank')['상태'], at('blank')['도착일']], ['부탁함', '', '']);
  assert.deepStrictEqual([got('unknown').status, at('unknown')['도착일'], at('gone')['도착일']], ['보류', past, past]);
  assert.strictEqual(res.rows.length, Object.keys(rows).length - 1, '빈 물건 줄의 처리');
  assert.strictEqual(at('empty')['부탁일시'], '');
  assert.ok(Date.parse(at('arrived')['도착일']) && got('arrived').arrived, '도착일을 채우지 않음');
  assert.strictEqual(at('back')['도착일'], '');

  // 시트에서 손으로 상태를 바꿨다가 되돌림
  const id = rows.back.ID;
  await call('edit', t, { id, head: '상태', value: '도착함' });
  assert.ok(one((await ok({ t })).rows, id).arrived);
  await call('edit', t, { id, head: '상태', value: '확인함' });
  const reverted = one((await ok({ t })).rows, id);
  assert.deepStrictEqual([reverted.status, reverted.arrived], ['확인함', '']);
  assert.strictEqual(one((await sheet(t)).values, id)['도착일'], '');

  await call('dropColumn', t, { head: '분류' });
  const after = await ok({ t });
  assert.strictEqual((await sheet(t)).head.at(-1), '분류');
  assert.ok(after.rows.every((r) => r.cat === ''));
}

async function sorted_(t) {
  const rows = ['다', '가', '나'].map((name) => line({ '물건': name }));
  await call('append', t, { rows });
  await call('sort', t, { head: '물건' });
  const res = await ok({ t });
  assert.deepStrictEqual(res.rows.map((r) => r.name), ['가', '나', '다'], '정렬 뒤 부탁이 사라졌다');
  assert.strictEqual((await sheet(t)).head.length, 8, '머리글이 새로 생겼다');
  // 고정을 풀면 머리글도 함께 정렬된다. 위 검사가 고정 덕분에 통과했다는 확인
  await call('sort', t, { head: '물건', frozen: 0 });
  assert.notStrictEqual((await sheet(t)).head[0], 'ID');
}

async function moved(t) {
  const rows = [line({ '물건': '가' }), line({ '물건': '나' }), line({ '물건': '다' })];
  await call('append', t, { rows });
  await call('moveColumn', t, { head: 'ID', to: 5 });
  await call('moveColumn', t, { head: '상태', to: 1 });
  await call('reverse', t);
  const added = item({ name: '새것', urgent: true });
  const res = await ok({ t, add: [added], set: [{ id: rows[0].ID, status: '주문함' }] });
  assert.deepStrictEqual(sorted(res.saved), sorted([added.id, rows[0].ID]));
  const s = await sheet(t);
  assert.deepStrictEqual([s.head.indexOf('ID'), s.head[0]], [5, '상태']);
  assert.deepStrictEqual(s.display.map((r) => r['물건']), ['다', '나', '가', '새것']);
  assert.deepStrictEqual(s.display.map((r) => r['상태']), ['부탁함', '부탁함', '주문함', '부탁함']);
  assert.strictEqual(one(s.values, added.id)['급해요'], true);
}

async function revision(t) {
  const added = item({ sug: true, urgent: true });
  const first = await ok({ t, add: [added] });
  const row = one(first.rows, added.id);
  assert.deepStrictEqual([row.sug, row.urgent, row.status, row.arrived], [true, true, '부탁함', '']);
  const same = await ok({ t, rev: first.rev });
  assert.deepStrictEqual([same.same, same.rows, same.rev], [true, undefined, first.rev]);
  await call('edit', t, { id: added.id, head: '상태', value: '주문함' });
  const changed = await ok({ t, rev: first.rev });
  assert.strictEqual(one(changed.rows, added.id).status, '주문함');
  assert.notStrictEqual(changed.rev, first.rev);
}

async function localhost(t) {
  const { chromium } = require('playwright');
  const { d, k } = link();
  let server = await serve();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(server.url + '/icon.svg');
    const post = (body) => page.evaluate(async ([url, text]) => {
      try {
        return await (await fetch(url, { method: 'POST', body: text })).json();
      } catch (e) {
        return { ok: false, error: e.name };
      }
    }, [`https://script.google.com/macros/s/${d}/exec`, JSON.stringify({ k, ...body })]);
    const added = item();
    let res;
    for (let i = 0; i < 5; i++) {
      res = await post({ t, add: [added] });
      if (res.ok) break;
      await sleep(2000);
    }
    assert.ok(res.ok && res.saved.includes(added.id), 'localhost 출처에서 쓰기 실패: ' + res.error);
    res = await post({ t });
    assert.ok(res.ok && res.rows.some((r) => r.id === added.id), 'localhost 출처에서 읽기 실패: ' + res.error);
    one((await sheet(t)).values, added.id);

    const url = server.url + '/icon.svg';
    await server.close();
    server = null;
    assert.strictEqual(await page.evaluate((u) => fetch(u, { cache: 'no-store' }).then(() => true, () => false), url), false, '닫은 서버가 응답함');
  } finally {
    await browser.close();
    if (server) await server.close();
  }
}

const stats = (a) => {
  a.sort((x, y) => x - y);
  return `중앙 ${a[a.length >> 1] / 1000}초, 최대 ${a.at(-1) / 1000}초`;
};

// 한 건씩 순서대로 잰 왕복 시간. 판정은 flow.test.js가 하므로 출력만 한다
async function latency(t) {
  const items = Array.from({ length: 5 }, (_, i) => item({ name: '시간' + i }));
  const kinds = { '추가 1건': (it) => ({ t, add: [it] }), '상태 변경 1건': (it) => ({ t, set: [{ id: it.id, status: '확인함' }] }), '읽기': () => ({ t }) };
  for (const [label, body] of Object.entries(kinds)) {
    const times = [];
    for (const it of items) {
      const from = Date.now();
      const res = await ok(body(it));
      times.push(Date.now() - from);
      if (label !== '읽기') assert.ok(res.saved.includes(it.id), label + ': saved에 없음');
    }
    console.log(`  ${label}: ${stats(times)}`);
  }
}

async function timed(errors, body) {
  const from = Date.now();
  try {
    const res = await api(body);
    if (!res.ok) errors[res.error] = (errors[res.error] || 0) + 1;
    return [res, Date.now() - from];
  } catch (e) {
    errors[e.message.slice(0, 60)] = (errors[e.message.slice(0, 60)] || 0) + 1;
    return [null, Date.now() - from];
  }
}

// 폰 두 대가 3초 간격으로 10분
async function polling(t) {
  const errors = {}, times = [];
  const end = Date.now() + 10 * 60e3;
  const phone = async () => {
    let rev;
    while (Date.now() < end) {
      const [res, ms] = await timed(errors, { t, rev });
      if (res && res.ok) rev = res.rev;
      times.push(ms);
      await sleep(3000);
    }
  };
  await Promise.all([phone(), phone()]);
  console.log(`  두 대 3초 간격 10분: ${times.length}회, ${stats(times)}, 오류 ${JSON.stringify(errors)}`);
}

async function big(t) {
  const errors = {};
  // 본문 한도(20,000자) 때문에 나눠 넣는다
  for (let i = 0; i < 10; i++) await call('append', t, { rows: Array.from({ length: 50 }, (_, j) => line({ '물건': `물건${i}-${j}` })) });
  assert.strictEqual((await sheet(t)).values.length, 500);
  let rev;
  const kinds = { '읽기(줄 전체)': () => ({ t }), '읽기(same)': () => ({ t, rev }), '쓰기 1건': () => ({ t, add: [item()] }) };
  for (const [label, body] of Object.entries(kinds)) {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const [res, ms] = await timed(errors, body());
      if (res && res.ok) rev = res.rev;
      times.push(ms);
    }
    console.log(`  500줄 ${label}: ${stats(times)}`);
  }
  console.log('  500줄 측정 오류:', JSON.stringify(errors));
}

(async () => {
  await version();
  console.log('통과: 배포 버전 ' + VERSION);
  if (process.argv[2] === 'measure') return Promise.all([withTab(polling), withTab(big)]);

  let failures = 0;
  const run = async (name, fn) => {
    const from = Date.now();
    try {
      await withTab(fn);
      console.log(`통과: ${name} (${(Date.now() - from) / 1000}초)`);
    } catch (e) {
      failures++;
      console.log(`실패: ${name}\n  ${e.message}`);
      if (retries.last) console.log('  마지막 통신 오류: ' + retries.last);
    }
  };
  // 잠금을 함께 쓰므로 동시 40건과 시간 재기는 혼자 돈다
  await run('동시 40건', concurrent);
  await run('왕복 시간', latency);
  await Promise.all([
    run('키 없으면 거절', denied), run('입력 검증', validation), run('상태 변경 표', setTable), run('수식 차단', formulas),
    run('손댄 줄', touched), run('열 이동과 줄 뒤집기', moved), run('시트 정렬', sorted_), run('rev', revision), run('localhost 출처', localhost),
  ]);
  if (failures) {
    console.log(`실패 ${failures}건`);
    process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
