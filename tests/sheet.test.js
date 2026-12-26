// 실행: node tests/sheet.test.js  (연습용 시트)
// 조건 3: 시트에서 직접 고쳐도 앱에 반영되고, 줄을 지우거나 순서를 바꿔도 앱이 깨지지 않는다
const assert = require('assert');
const { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');

const { d, k } = link();
const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');
const md = (date) => { const x = new Date(date); return `${x.getMonth() + 1}/${x.getDate()}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, what, ms = 60000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < end, '시간 초과: ' + what);
    await sleep(500);
  }
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const tab = await newTab();
  const errors = [];
  const run = async (name, args) => {
    const res = await hook(name, tab, args);
    assert.ok(res.ok && res.found !== false, name + ' 실패: ' + res.error);
    return res;
  };
  const sheet = async () => {
    const raw = await run('raw');
    return raw.display.map((r) => Object.fromEntries(raw.head.map((h, i) => [h, r[i]])));
  };
  const open = async (role) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => { navigator.share = async (data) => { window.shared = data.text; }; });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(role + ' pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(role + ' console: ' + m.text()); });
    await page.goto(appUrl(server.url + '/', { role, tab }));
    return page;
  };
  try {
    const at = new Date().toISOString();
    const oil = randomUUID(), soy = randomUUID();
    await run('append', { rows: [
      { ID: oil, '부탁일시': at, '분류': '식재료', '물건': '참기름', '상태': '부탁함' },
      { ID: soy, '부탁일시': at, '분류': '식재료', '물건': '들기름', '상태': '부탁함' },
    ] });
    const mom = await open('mom'), son = await open('son');
    const s = (page, i) => page.locator('.screen').nth(i);
    const row = (page, name) => s(page, 0).locator('.row', { hasText: name });
    const chip = (page, name, text) => row(page, name).getByText(text, { exact: true });
    const asked = (name) => s(son, 0).locator('section', { has: son.getByRole('heading', { name: '새 부탁', exact: true }) })
      .locator('.row', { hasText: name });
    await chip(mom, '참기름', '부탁함').waitFor({ timeout: 40000 });

    // 시트에서 고친 것이 15초 안에 보인다
    const reflect = async (what, change, seen, state) => {
      await change();
      const from = Date.now();
      await seen.waitFor({ state, timeout: 40000 });
      const took = Date.now() - from;
      console.log(`  ${what}: ${(took / 1000).toFixed(1)}초`);
      assert.ok(took <= 15000, `${what}: 15초를 넘었다 (${took}ms)`);
    };
    const edit = (id, head, value) => () => run('edit', { id, head, value });

    await reflect('앞으로 (주문함)', edit(oil, '상태', '주문함'), chip(mom, '참기름', '주문함'));
    await reflect('뒤로 (확인함)', edit(oil, '상태', '확인함'), chip(mom, '참기름', '확인함'));
    await reflect('도착함', edit(oil, '상태', '도착함'), chip(mom, '참기름', '도착함'));
    // 도착일이 어제면 첫 화면에서 빠지고, 되돌렸다가 다시 도착하면 새 도착일로 그날 다시 보인다
    await reflect('도착일을 어제로', edit(oil, '도착일', new Date(Date.now() - 864e5).toISOString()), row(mom, '참기름'), 'detached');
    await reflect('다시 주문함', edit(oil, '상태', '주문함'), chip(mom, '참기름', '주문함'));
    await reflect('다시 도착함', edit(oil, '상태', '도착함'), chip(mom, '참기름', '도착함'));
    assert.strictEqual(md((await run('raw')).values[0][7]), md(new Date()), '새 도착일이 아니다');

    // 기타에 치던 글자는 상대의 변경이 와도 남는다
    await s(mom, 0).getByRole('button', { name: /기타/ }).click();
    await s(mom, 1).locator('input').pressSequentially('건전');
    await run('edit', { id: soy, head: '상태', value: '확인함' });
    await chip(mom, '들기름', '확인함').waitFor({ state: 'attached', timeout: 40000 });
    assert.strictEqual(await s(mom, 1).locator('input').inputValue(), '건전');
    assert.ok(await s(mom, 1).locator('input').evaluate((e) => e === document.activeElement), '입력칸에서 초점이 빠졌다');
    await mom.goBack();

    // 물건 카드의 날짜 칩은 가장 최근 기록의 상태를 따른다
    await s(mom, 0).getByRole('button', { name: /식재료/ }).click();
    const card = (name) => s(mom, 1).locator('.card', { hasText: name });
    await card('참기름').getByText(`${md(at)} 도착함`, { exact: true }).waitFor({ timeout: 5000 });
    await card('들기름').getByText(`${md(at)} 확인함`, { exact: true }).waitFor({ timeout: 5000 });
    await mom.goBack();

    // 줄 지우기, 순서 뒤집기
    await reflect('줄 지움', () => run('remove', { id: oil }), row(son, '참기름'), 'detached');
    await run('reverse');

    // 손으로 넣은 줄: ID 없음, 모르는 상태, 물건만 있는 빈 칸
    const odd = randomUUID();
    await run('append', { rows: [
      { '분류': '화장품', '물건': '로션', '상태': '부탁함', '부탁일시': at },
      { ID: odd, '분류': '화장품', '물건': '샴푸', '상태': '보류', '부탁일시': at },
      { '물건': '건전지' },
    ] });
    await row(son, '샴푸').waitFor({ timeout: 40000 });
    for (const name of ['로션', '건전지']) await asked(name).waitFor({ timeout: 20000 });
    const unknown = row(son, '샴푸').getByText('보류', { exact: true });
    await unknown.waitFor({ timeout: 5000 });
    assert.strictEqual(await unknown.evaluate((e) => e.classList.contains('chip')), false);
    assert.strictEqual(await row(son, '샴푸').locator('button').count(), 0);

    // 그 뒤에도 부탁과 상태 변경이 된다
    await s(mom, 0).getByRole('button', { name: /식재료/ }).click();
    await s(mom, 1).getByText('소고기', { exact: true }).click();
    await s(mom, 1).getByRole('button', { name: /^다음/ }).click();
    await s(mom, 2).getByText('아들에게 부탁하기').click();
    await asked('소고기').waitFor({ timeout: 40000 });
    await s(son, 0).getByRole('button', { name: /^새 부탁 \d+개 확인$/ }).click();
    await chip(mom, '소고기', '확인함').waitFor({ timeout: 40000 });

    // 지난 부탁: 같은 분에 보낸 것이 한 묶음, 폰의 옛 기록은 날짜순으로 섞인다
    const before = new Date(Date.now() - 30 * 864e5).toISOString();
    await mom.evaluate((at) => localStorage.setItem('log', JSON.stringify([{ at, items: [{ cat: '식재료', name: '꽃게 간장' }, { cat: '화장품', name: '앰플' }] }])), before);
    await mom.reload();
    await chip(mom, '소고기', '확인함').waitFor({ timeout: 40000 });
    await s(mom, 0).getByText('지난 부탁').click();
    const lines = mom.locator('#log tbody'); // 묶음 하나가 tbody 하나다
    await until(async () => (await lines.count()) >= 3, '묶음 셋');
    const old = lines.last().locator('td');
    assert.strictEqual(await old.nth(0).innerText(), md(before));
    assert.strictEqual(await old.nth(1).innerText(), '꽃게 간장, 앰플');
    const group = lines.filter({ hasText: '샴푸' });
    for (const name of ['들기름', '로션', '샴푸']) assert.strictEqual(await group.getByText(name).count(), 1, name);
    // 표가 열린 채로 시트를 고치면 다시 그린다
    await reflect('지난 부탁 표', () => run('edit', { id: soy, head: '상태', value: '주문함' }), group.getByText('주문함', { exact: true }));

    // 앱에서 지우기: 시트의 줄은 남고 상태가 지움, 아들 목록에서 사라진다
    const count = (await sheet()).length;
    const names = ['들기름', '로션', '샴푸'];
    mom.once('dialog', (dialog) => dialog.accept());
    await group.getByRole('button', { name: /지우기$/ }).click();
    const from = Date.now();
    for (const name of names) await row(son, name).waitFor({ state: 'detached', timeout: 40000 });
    console.log(`  앱에서 지움 → 아들 화면: ${((Date.now() - from) / 1000).toFixed(1)}초`);
    assert.ok(Date.now() - from <= 15000, '지움이 15초를 넘었다');
    assert.strictEqual(await lines.filter({ hasText: '샴푸' }).count(), 0);
    const after = await sheet();
    assert.strictEqual(after.length, count);
    for (const name of names) assert.strictEqual(after.find((r) => r['물건'] === name)['상태'], '지움', name);

    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } finally {
    await browser.close();
    await server.close();
    await dropTab(tab).catch(() => console.log('탭을 지우지 못함: ' + tab));
  }
})().catch((e) => { console.error(mask(e.stack)); process.exit(1); });
