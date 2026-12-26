// 실행: node tests/flow.test.js  (연습용 시트. 동시 쓰기를 하는 테스트와 함께 돌리지 않는다)
// 조건 1: 부탁 → 확인 → 주문 → 도착이 두 폰에서 이어지고 각각 15초 안에 보인다
const assert = require('assert');
const { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');

const { d, k } = link();
const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const tab = await newTab();
  const errors = [];
  const open = async (role) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => {
      navigator.share = async (data) => { window.shared = data.text; };
      window.notices = [];
      new MutationObserver(() => document.querySelectorAll('.notice').forEach((e) => window.notices.push(e.textContent)))
        .observe(document, { childList: true, subtree: true });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(role + ' pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(role + ' console: ' + m.text()); });
    await page.goto(appUrl(server.url + '/', { role, tab }));
    return page;
  };
  try {
    const mom = await open('mom'), son = await open('son');
    const s = (page, i) => page.locator('.screen').nth(i);
    const row = (page) => s(page, 0).locator('.row', { hasText: '참기름' });
    // 아들 화면은 상태마다 묶음이 다르다
    const inGroup = (title) => s(son, 0).locator('section', { has: son.getByRole('heading', { name: title, exact: true }) })
      .locator('.row', { hasText: '참기름' });
    // 누르기 직전부터 상대 화면에 보일 때까지
    const step = async (what, press, seen) => {
      const from = Date.now();
      await press();
      await seen.waitFor({ timeout: 40000 });
      const took = Date.now() - from;
      console.log(`  ${what}: ${(took / 1000).toFixed(1)}초`);
      assert.ok(took <= 15000, `${what}: 15초를 넘었다 (${took}ms)`);
    };

    await s(son, 0).getByRole('heading', { name: '부탁받은 것' }).waitFor({ timeout: 5000 });
    await s(mom, 0).getByText('식재료').click();
    await s(mom, 1).getByText('참기름').click();
    await s(mom, 1).getByRole('button', { name: /^다음/ }).click();

    await step('① 부탁 → 아들 화면의 새 부탁',
      () => s(mom, 2).getByText('아들에게 부탁하기').click(),
      inGroup('새 부탁'));
    // 연결된 뒤의 부탁은 폰의 옛 기록에 쓰지 않는다
    assert.strictEqual(await mom.evaluate(() => localStorage.log || '[]'), '[]');
    assert.strictEqual(await mom.evaluate(() => localStorage.cart), '[]');

    await step('② 확인 → 엄마 화면에 확인함',
      () => s(son, 0).getByRole('button', { name: '새 부탁 1개 확인' }).click(),
      row(mom).getByText('확인함', { exact: true }));
    assert.strictEqual(await inGroup('살 것').count(), 1);
    assert.strictEqual(await s(son, 0).getByText('새 부탁').count(), 0);

    // 연달아 눌러도 같은 자리에 새로 생긴 "도착했어요"까지 눌리면 안 된다 (되돌리기가 없다)
    // 터치에서는 두 번째 누르기도 한 번 누르기로 올 수 있어 따로 한 번 더 누른다
    await step('③ 주문 → 엄마 화면에 주문함',
      async () => {
        await row(son).getByRole('button', { name: '주문했어요' }).dblclick();
        await row(son).locator('.step').click();
      },
      row(mom).getByText('주문함', { exact: true }));
    await inGroup('주문한 것').getByRole('button', { name: '도착했어요' }).waitFor({ timeout: 1000 });

    await step('④ 도착 → 엄마 화면에 ✓ 도착함',
      () => row(son).getByRole('button', { name: '도착했어요' }).click(),
      row(mom).getByText('✓ 도착함', { exact: true }));
    assert.strictEqual(await inGroup('오늘 도착한 것').count(), 1);
    assert.strictEqual(await row(son).locator('button').count(), 0);

    const raw = await hook('raw', tab);
    assert.strictEqual(raw.display.length, 1);
    const line = Object.fromEntries(raw.head.map((h, i) => [h, raw.display[0][i]]));
    assert.strictEqual(line['물건'], '참기름');
    assert.strictEqual(line['상태'], '도착함');
    assert.ok(line['도착일'], '도착일이 비었다');
    // 두 번 눌러도 같은 자리로 올라온 다른 물건의 버튼까지 눌리면 안 된다
    assert.ok((await hook('append', tab, { rows: ['돼지고기', '소고기'].map((name, i) => (
      { ID: randomUUID(), '부탁일시': new Date(Date.now() - (2 - i) * 6e4).toISOString(), '분류': '식재료', '물건': name, '상태': '주문함' })) })).ok);
    const other = (name) => s(son, 0).locator('.row', { hasText: name });
    await other('소고기').waitFor({ timeout: 40000 });
    await other('돼지고기').getByRole('button', { name: '도착했어요' }).dblclick();
    await son.waitForFunction(() => Sync.pending === 0, null, { timeout: 40000 });
    const both = await hook('raw', tab);
    assert.deepStrictEqual(both.display.map((r) => ['물건', '상태'].map((h) => r[both.head.indexOf(h)])),
      [['참기름', '도착함'], ['돼지고기', '도착함'], ['소고기', '주문함']]);
    // 자리가 다른 버튼은 쉬지 않고 이어 눌러도 모두 반영된다. 아래부터 눌러야 남은 버튼이 움직이지 않는다
    const quick = ['들기름', '꽃게 간장', '올리브 오일'];
    assert.ok((await hook('append', tab, { rows: quick.map((name, i) => (
      { ID: randomUUID(), '부탁일시': new Date(Date.now() - (9 - i) * 6e4).toISOString(), '분류': '식재료', '물건': name, '상태': '확인함' })) })).ok);
    await other('올리브 오일').waitFor({ timeout: 40000 });
    for (const name of [...quick].reverse()) await other(name).getByRole('button', { name: '주문했어요' }).click();
    await son.waitForFunction(() => Sync.pending === 0, null, { timeout: 40000 });
    const many = await hook('raw', tab);
    assert.deepStrictEqual(many.display.slice(-3).map((r) => ['물건', '상태'].map((h) => r[many.head.indexOf(h)])),
      quick.map((name) => [name, '주문함']));
    // 연결이 정상이면 누를 때마다 "연결되면 보낼게요"가 떴다 사라지지 않는다
    for (const page of [mom, son]) assert.deepStrictEqual(await page.evaluate(() => window.notices), []);
    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } finally {
    await browser.close();
    await server.close();
    await dropTab(tab).catch(() => console.log('탭을 지우지 못함: ' + tab));
  }
})().catch((e) => { console.error(mask(e.stack)); process.exit(1); });
