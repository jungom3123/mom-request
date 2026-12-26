// 실행: node tests/suggest.test.js  (제안 계산식. 정답 E는 가상 기록 생성기가 갖고 있다)
const assert = require('assert');
const { suggest } = require('../suggest.js');

const date = n => new Date(2026, 0, 1 + n, 12); // n일째 현지 정오
const ymd = n => { const d = date(n), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const rec = (name, r, extra) => ({ cat: '식재료', name, r, status: '도착함', sug: false, ...extra });

// 물리 시뮬레이션: 쓰기 시작 = max(도착, 앞의 것이 떨어진 날), E = 시작 + 주기.
// 앞의 세 번은 떨어진 날 부탁하고, 네 번째부터는 E − early에 부탁한다.
function simulate(name, period, last, { ship, early = 0, sugAfter = false } = {}) {
  const records = [], cycles = [];
  for (let r = 0, empty = 0, i = 0; r <= last; i++) {
    const a = r + (ship || 0);
    const E = Math.max(a, empty) + period;
    const next = i + 1 >= 3 ? E - early : E;
    records.push(rec(name, r, { sug: sugAfter && i >= 3, ...(ship === undefined ? {} : { a }) }));
    if (i >= 2) cycles.push({ E, from: r, to: next });
    r = next; empty = E;
  }
  return { name, records, cycles };
}

// 부탁일을 직접 적는 경우. 다음 부탁일이 E다.
const fromDays = (name, days) => ({
  name,
  records: days.map(r => rec(name, r)),
  cycles: days.slice(2, -1).map((r, k) => ({ E: days[k + 3], from: r, to: days[k + 3] })),
});

// 그날의 모습. 하루 관찰은 그날 부탁하기 전이므로 앞 날까지의 기록만 준다
// (그날 부탁까지 주면 "제안이 뜬 날 바로 부탁함"의 제안을 볼 수 없다).
const snapshot = (records, day, iso) => records.filter(x => x.r < day).map(({ r, a, ...x }) => {
  const arrived = a !== undefined && a <= day ? date(a) : '';
  return {
    ...x, at: iso ? date(r).toISOString() : date(r),
    arrived: iso && arrived ? arrived.toISOString() : arrived,
    status: a !== undefined && a > day ? '주문함' : x.status,
  };
});

// 하루씩 넘기며 물건별로 제안이 떠 있는 날을 모은다
function watch(records, last, iso) {
  const seen = {};
  for (let day = 0; day <= last; day++)
    for (const s of suggest(snapshot(records, day, iso), iso ? date(day).toISOString() : date(day)))
      (seen[`${s.cat}/${s.name}`] ||= []).push({ day, due: s.due });
  return seen;
}

// 기간 안에서 볼 수 있는 주기마다 check(그 주기에 떠 있던 날, E). 검증한 수가 0이면 실패
function each({ name, cycles }, seen, last, check) {
  const judged = cycles.filter(c => c.E - 1 <= last);
  assert.ok(judged.length >= 1, `${name}: 검증한 주기 없음`);
  for (const c of judged) check((seen[`식재료/${name}`] || []).filter(s => s.day > c.from && s.day <= c.to), c.E);
}

const exact = item => each(item, watch(item.records, 89), 89, (days, E) => {
  assert.strictEqual(days[0]?.day, E - 3, `${item.name}: E=${E}`);
  assert.strictEqual(days[0].due, ymd(E));
});

// 1. 정확히 7, 14, 30일
const regular = [7, 14, 30].map(p => simulate(`정확히 ${p}일`, p, 89));
regular.forEach(exact);

// 2. 14일 ±1
const wobbly = fromDays('14일 ±1', [13, 15, 14, 15, 13, 14].reduce((d, g) => [...d, d.at(-1) + g], [0]));
each(wobbly, watch(wobbly.records, 89), 89, (days, E) => {
  assert.ok(days.some(s => s.day >= E - 3 && s.day <= E - 1), `±1: E=${E}에 안 뜸`);
  assert.ok(days[0].day >= E - 5, `±1: E=${E}보다 ${E - days[0].day}일 먼저 뜸`);
});

// 3. 들쭉날쭉: 평균 15(30+15−3=42), 평균 17(50+17−3=64)
const random = [0, 5, 30, 50].map(r => rec('들쭉날쭉', r));
const randomDays = watch(random, 89)['식재료/들쭉날쭉'].map(s => s.day);
assert.strictEqual(randomDays.find(d => d > 30), 42);
assert.strictEqual(randomDays.find(d => d > 50), 64);

// 4. 2번뿐
assert.deepStrictEqual(watch([rec('두번', 0), rec('두번', 14)], 89), {});

// 5. 진행 중: 마지막 부탁(42일째)이 끝까지 주문함
const pending = [0, 14, 28, 42].map(r => rec('진행 중', r, r === 42 ? { status: '주문함' } : {}));
assert.ok(watch(pending, 89)['식재료/진행 중'].every(s => s.day <= 42));
for (const status of ['부탁함', '확인함', '주문함'])
  assert.deepStrictEqual(suggest(snapshot([0, 14, 28].map(r => rec('x', r)).concat(rec('x', 30, { status })), 39), date(39)), []);

// 6. 제안대로 부탁
for (const [period, last] of [[14, 89], [14, 364], [30, 364]])
  for (const ship of [0, 1, 3, 5])
    for (const early of [3, 0]) {
      const item = simulate(`${period}일 배송${ship} E-${early}`, period, last, { ship, early, sugAfter: true });
      each(item, watch(item.records, last), last, (days, E) => {
        const first = days[0]?.day;
        assert.ok(first >= E - 3 && first <= E - 1, `${item.name} (${last + 1}일): E=${E}, 처음 ${first}`);
      });
    }

// 7. 지움이 끼어 있어도 1번과 같다
const base = simulate('지움 낀 14일', 14, 89);
exact({ ...base, records: base.records.concat([7, 21, 35, 49, 63].map(r => rec(base.name, r, { status: '지움' }))) });

// 섞어 줘도 물건별 결과가 같다. cat이 다르면 이름이 같아도 다른 물건
const other = regular[1].records.map(x => ({ ...x, cat: '화장품' }));
const mixed = watch([...regular.flatMap(i => i.records), ...wobbly.records, ...random, ...other], 89);
for (const item of [...regular, wobbly])
  assert.deepStrictEqual(mixed[`식재료/${item.name}`], watch(item.records, 89)[`식재료/${item.name}`]);
assert.deepStrictEqual(mixed['화장품/정확히 14일'], mixed['식재료/정확히 14일']);

// Date든 ISO 글자든 같다
const shipped = simulate('배송', 14, 89, { ship: 3, early: 3, sugAfter: true }).records;
assert.deepStrictEqual(watch(shipped, 89, true), watch(shipped, 89));

// 빈 배열, status 없는 옛 기록(끝난 기록으로 본다), 읽히지 않는 at, 빈 arrived
assert.deepStrictEqual(suggest([], date(0)), []);
const old = [0, 14, 28].map(r => ({ cat: '기타', name: '건전지', at: date(r).toISOString() }));
const oldResult = [{ cat: '기타', name: '건전지', due: ymd(42) }];
assert.deepStrictEqual(suggest(old, date(39)), oldResult);
assert.deepStrictEqual(suggest(old.concat(['', null, '?'].map(at => ({ cat: '기타', name: '건전지', at }))), date(39)), oldResult);
assert.deepStrictEqual(suggest(old.map(x => ({ ...x, arrived: null })), date(39)), oldResult);

// 받기 전에 또 부탁한 것처럼 도착일이 뒤면 부탁일 기준. 입력은 고치지 않는다
const late = [28, 0, 14].map(r => Object.freeze(rec('늦은 도착', r, { at: date(r), arrived: date(40) })));
assert.deepStrictEqual(suggest(Object.freeze(late), date(40)), [{ cat: '식재료', name: '늦은 도착', due: ymd(42) }]);

// 오늘이 마지막 시작일 이하면 제안하지 않는다. 그리고 T ± 3까지만
const short = [0, 3, 6].map(r => rec('짧은', r, { at: date(r) }));
assert.deepStrictEqual([6, 7, 12, 13].map(d => suggest(short, date(d)).length), [0, 1, 1, 0]);

// 같은 날 부탁은 하나로, 결과는 T가 이른 순, 같으면 이름순
const sorted = [['나', 10], ['다', 8], ['가', 10]].flatMap(([name, p]) =>
  [0, p, p, 2 * p].map(r => rec(name, r, { at: date(r) })));
assert.deepStrictEqual(suggest(sorted, date(27)).map(s => s.name), ['다', '가', '나']);

console.log('OK');
