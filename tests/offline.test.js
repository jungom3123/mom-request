// 실행: node tests/offline.test.js  (연습용 시트. flow.test.js와 함께 돌리지 않는다)
// 조건 2: 끊긴 채 부탁해도 연결되면 저장되고, 동시에 보내도 누락과 중복이 0건이다
const assert = require('assert');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');

const { d, k } = link();
const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');
const APP = '**/script.google.com/**';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WAITING = /^연결되면 보낼게요 \(\d+개\)$/;

async function until(check, what, ms = 90000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < end, '시간 초과: ' + what);
    await sleep(500);
  }
}

// 저장 여부는 시트로 판정한다
async function sheet(tab) {
  const raw = await hook('raw', tab);
  assert.ok(raw.ok, 'raw 실패: ' + raw.error);
  return raw.display.map((r) => Object.fromEntries(raw.head.map((h, i) => [h, r[i]])));
}

const outbox = (page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((x) => x.startsWith('outbox:'));
  return key ? JSON.parse(localStorage.getItem(key)) : { add: [], set: [] };
});

const s = (page, i) => page.locator('.screen').nth(i);
async function ask(page, name) {
  await s(page, 0).getByRole('button', { name: /식재료/ }).click();
  await s(page, 1).getByText(name, { exact: true }).click();
  await s(page, 1).getByRole('button', { name: /^다음/ }).click();
  await s(page, 2).getByText('아들에게 부탁하기').click();
}

let browser, server, port;

// 일부러 끊은 동안(state.cut) 브라우저가 찍는 "리소스를 불러오지 못함"만 콘솔 오류에서 뺀다
async function mom() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => { navigator.share = async (data) => { window.shared = data.text; }; });
  const state = { cut: false, errors: [], skipped: 0 };
  context.on('page', (page) => {
    page.on('pageerror', (e) => state.errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      if (state.cut && /Failed to load resource|net::ERR_/.test(m.text())) state.skipped++;
      else state.errors.push('console: ' + m.text());
    });
  });
  return { context, state };
}

const tests = [
  { name: '가. 인터넷이 끊긴 채 부탁해도 연결되면 저장된다', async fn(tab) {
    const { context, state } = await mom();
    const page = await context.newPage();
    const first = page.waitForResponse((r) => r.url().includes('script.googleusercontent.com'));
    await page.goto(appUrl(server.url + '/', { tab }));
    await first;
    await sleep(500);
    state.cut = true;
    await context.setOffline(true);
    await ask(page, '참기름');
    await s(page, 0).getByText('연결되면 보낼게요 (1개)').waitFor({ timeout: 5000 });
    await s(page, 0).locator('.row', { hasText: '참기름' }).getByText('아직 안 보냄').waitFor({ timeout: 5000 });
    assert.deepStrictEqual(await sheet(tab), []);
    await context.setOffline(false);
    await s(page, 0).getByText(WAITING).waitFor({ state: 'detached', timeout: 60000 });
    state.cut = false;
    assert.deepStrictEqual((await sheet(tab)).map((r) => [r['물건'], r['상태']]), [['참기름', '부탁함']]);
    assert.strictEqual(await s(page, 0).getByText('아직 안 보냄').count(), 0);
    return [{ context, state }];
  } },

  { name: '나. 서버를 끈 채 다시 열어 부탁하고 닫아도, 연결된 새 페이지에서 저장된다', async fn(tab) {
    const { context, state } = await mom();
    let page = await context.newPage();
    await page.goto(appUrl(server.url + '/', { tab }));
    // 앱이 스스로 등록한 서비스 워커가 맡을 때까지
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    state.cut = true;
    await context.route(APP, (route) => route.abort());
    await server.close();
    assert.strictEqual(await page.evaluate(() => fetch('not-cached.txt').then(() => 'ok', () => 'fail')), 'fail');
    await page.reload();
    await s(page, 0).getByRole('button', { name: /식재료/ }).waitFor({ timeout: 10000 });
    await ask(page, '들기름');
    await s(page, 0).getByText('연결되면 보낼게요 (1개)').waitFor({ timeout: 10000 });
    assert.strictEqual((await outbox(page)).add.length, 1);
    await page.close();
    assert.deepStrictEqual(await sheet(tab), []);

    server = await serve(port);
    await context.unroute(APP);
    state.cut = false;
    page = await context.newPage();
    await page.goto(appUrl(server.url + '/', { tab }));
    await until(async () => (await outbox(page)).add.length === 0, '보관함 비우기');
    assert.deepStrictEqual((await sheet(tab)).map((r) => r['물건']), ['들기름']);
    return [{ context, state }];
  } },

  { name: '다. 두 폰이 같은 순간에 보내고 응답 하나가 끊겨도 ID마다 한 줄', async fn(tab) {
    const phones = [await mom(), await mom()];
    const pages = [];
    // 한쪽은 서버에 닿은 뒤 응답만 끊는다. 가로채기는 페이지를 열기 전에 걸어야 서비스 워커가 맡은 뒤에도 걸린다
    let losing = false, lost = 0;
    await phones[1].context.route(APP, async (route) => {
      if (!losing) return route.continue();
      try {
        const sending = (route.request().postDataJSON().add || []).length;
        await route.fetch();
        if (sending) lost++;
        await route.abort();
      } catch {} // 끝나서 컨텍스트가 닫히는 중이면 조용히 넘어간다
    });
    for (const { context } of phones) {
      const page = await context.newPage();
      await page.goto(appUrl(server.url + '/', { tab }));
      await s(page, 0).getByRole('button', { name: /식재료/ }).click();
      await s(page, 1).getByText(pages.length ? '소고기' : '돼지고기', { exact: true }).click();
      await s(page, 1).getByRole('button', { name: /^다음/ }).click();
      pages.push(page);
    }
    losing = true;
    phones[1].state.cut = true;
    await Promise.all(pages.map((p) => s(p, 2).getByText('아들에게 부탁하기').click()));
    const ids = [];
    for (const page of pages) {
      const id = await page.evaluate(() => Sync.rows().find((r) => r.name === '돼지고기' || r.name === '소고기')?.id);
      assert.ok(id);
      ids.push(id);
    }
    await until(() => lost > 0, '응답 끊기');
    assert.strictEqual((await outbox(pages[1])).add.length, 1, '응답을 못 받았는데 보관함에서 빠졌다');
    losing = false;
    for (const page of pages) await until(async () => (await outbox(page)).add.length === 0, '보관함 비우기');
    phones[1].state.cut = false;
    const lines = await sheet(tab);
    assert.deepStrictEqual(lines.map((r) => r.ID).sort(), [...ids].sort(), '누락 또는 중복');
    return phones;
  } },
];

(async () => {
  server = await serve();
  port = Number(new URL(server.url).port);
  browser = await chromium.launch();
  let failed = 0;
  try {
    for (const t of tests) {
      const tab = await newTab();
      const from = Date.now();
      try {
        const phones = await t.fn(tab);
        for (const { state } of phones) assert.deepStrictEqual(state.errors, []);
        const skipped = phones.reduce((n, p) => n + p.state.skipped, 0);
        console.log(`ok   ${t.name} (${((Date.now() - from) / 1000).toFixed(1)}초, 끊은 동안의 불러오기 오류 ${skipped}건 뺌)`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${t.name}\n  ${mask(e.message).split('\n').slice(0, 10).join('\n  ')}`);
      } finally {
        for (const c of browser.contexts()) await c.close();
        await dropTab(tab).catch(() => console.log('  (탭을 지우지 못함: ' + tab + ')'));
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(failed ? failed + '개 실패' : 'OK');
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.error(mask(e.stack)); process.exit(1); });
