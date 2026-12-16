// 실행: node test.js  (전체 흐름 확인 + shots/ 에 화면 캡처)
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path');

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  await page.addInitScript(() => { navigator.share = async d => { window.shared = d.text; }; });
  await page.goto('file://' + path.join(__dirname, 'index.html'));
  const shot = n => page.waitForTimeout(450).then(() => page.screenshot({ path: path.join(__dirname, 'shots', n + '.png') }));
  const s = i => page.locator('.screen').nth(i);

  await s(0).getByText('식재료').click();
  await s(1).getByText('참기름').click();
  await s(1).getByText('올리브 오일').click();
  await page.goBack();
  await s(0).getByText('화장품').click();
  await s(1).getByText('선크림').click();
  await page.goBack();
  await s(0).getByText('기타').click();
  await s(1).locator('input').fill('건전지');
  await s(1).getByText('담기').click();
  await shot('2b-etc');
  assert.strictEqual((await s(1).boundingBox()).x, 0); // 입력 후 화면이 옆으로 밀리지 않는지

  // 닫았다 열어도 담은 것이 남아있는지
  await page.reload();
  await shot('1-home');
  await s(0).getByText('담은 것 보기 (4개)').click();
  await s(2).locator('.row', { hasText: '참기름' }).getByText('급해요').click();
  await shot('3-confirm');
  // 누르는 곳은 모두 높이 52px 이상 (design.md)
  assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('button')]
    .filter(b => b.offsetHeight && b.offsetHeight < 52).map(b => b.textContent)), []);
  await s(2).getByText('아들에게 부탁하기').click();

  const d = new Date(), today = `${d.getMonth() + 1}/${d.getDate()}`;
  assert.strictEqual(await page.evaluate(() => window.shared),
    `🛒 엄마가 부탁해요 (${today})\n\n🚨 급해요\n- 참기름\n\n식재료\n- 올리브 오일\n\n화장품\n- 선크림\n\n기타\n- 건전지`);
  assert.strictEqual(await page.evaluate(() => localStorage.cart), '[]');

  await s(0).getByText('식재료').click();
  assert.strictEqual(await s(1).locator('.card', { hasText: '참기름' }).locator('.chip.done').innerText(), `✓ ${today} 부탁함`);
  await s(1).getByText('들기름').click();
  await shot('2-items');

  // 지난 부탁: 날짜 | 항목 | 지우기
  await page.goBack();
  await s(0).getByText('지난 부탁').click();
  const cells = page.locator('#log tbody tr').first().locator('td');
  assert.strictEqual(await cells.nth(0).innerText(), today);
  assert.strictEqual(await cells.nth(1).innerText(), '참기름, 올리브 오일, 선크림, 건전지');
  await shot('4-log');
  page.once('dialog', d => d.accept());
  await cells.nth(2).locator('button').click();
  assert.strictEqual(await page.locator('#log tbody tr').count(), 0);
  await shot('4b-log-empty');
  assert.strictEqual(await page.locator('#logBody .empty').count(), 1); // 빈 화면 안내
  await page.locator('#log .cta').click(); // 빈 화면의 다음 행동 버튼
  await s(0).getByText('식재료').click();
  assert.strictEqual(await s(1).locator('.chip.done').count(), 0); // 내역을 지우면 날짜 칩도 사라짐

  // 공유 창을 그냥 닫으면 담은 것이 그대로
  await page.evaluate(() => { navigator.share = async () => { throw new DOMException('', 'AbortError'); }; });
  await s(1).getByText('다음').click();
  await s(2).getByText('아들에게 부탁하기').click();
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.cart).length), 1);

  // 화면이 가로로 넘치지 않는지
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.screen *')].every(e => e.scrollWidth <= innerWidth)));
  await browser.close();
  console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
