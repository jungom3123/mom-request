// 실행: node tests/access.test.js  (연습용 시트. 커밋한 뒤에 돌려야 기록 검사가 뜻이 있다)
// 조건 5: 로그인 없이 쓰고, 키가 없으면 읽기와 쓰기가 모두 거절되고, 키는 저장소에 없다
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');

const ROOT = path.join(__dirname, '..');
const { d, k } = link();
const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');
const DENIED = '초대 링크가 맞지 않아요. 링크를 다시 받아 주세요.';
const SECRET = '비밀물건';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// git이 실패하면 오류에 명령줄(값 포함)이 실리므로 값 없는 오류로 바꾼다
function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    throw new Error(`git ${args[0]} 실패 (${e.status})`);
  }
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const tab = await newTab();
  const errors = [];
  // 새 컨텍스트는 쿠키가 하나도 없는 브라우저다
  const fresh = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => { navigator.share = async (data) => { window.shared = data.text; }; });
    context.on('page', (page) => {
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    });
    return context;
  };
  const open = async (context, url) => { const page = await context.newPage(); await page.goto(url); return page; };
  const s = (page, i) => page.locator('.screen').nth(i);
  const sheet = async () => (await hook('raw', tab)).display;
  try {
    // 1. 저장소에 키와 배포 ID가 없다. 값은 메시지에 찍지 않는다
    const files = git(['ls-files']).split('\n').filter(Boolean);
    for (const [label, value] of [['키', k], ['배포 ID', d]]) {
      assert.ok(value && value.length >= 20, label + ' 값이 너무 짧아 검사가 뜻이 없다');
      const found = files.filter((f) => { try { return fs.readFileSync(path.join(ROOT, f)).includes(value); } catch { return false; } });
      assert.ok(found.length === 0, `${label}가 든 파일: ${found.join(', ')}`);
      assert.ok(git(['log', '--all', '--oneline', '-S' + value]) === '', label + '가 커밋 기록에 있다');
    }
    assert.strictEqual(git(['check-ignore', '.practice-link']).trim(), '.practice-link');
    console.log(`ok   저장소 파일 ${files.length}개와 커밋 기록에 키와 배포 ID가 없음`);

    // 2. 링크가 없으면 요청이 없고 첫 화면이 지금과 같다
    let context = await fresh();
    let asked = 0;
    context.on('request', (r) => { if (/script\.google(usercontent)?\.com/.test(r.url())) asked++; });
    let page = await open(context, server.url + '/');
    await sleep(8000);
    assert.strictEqual(asked, 0, '링크 없이 요청을 보냈다');
    assert.deepStrictEqual(await s(page, 0).evaluate((e) => [...e.querySelector('.body').children].map((c) => c.className)), ['list']);
    assert.strictEqual(await s(page, 0).locator('h2, .notice').count(), 0);
    await context.close();
    console.log('ok   링크가 없으면 요청 0건, 새 요소 없음');

    // 3. 쿠키 없는 브라우저에서 엄마 링크로 로그인 없이 읽고 쓴다
    await hook('append', tab, { rows: [{ ID: randomUUID(), '부탁일시': new Date().toISOString(), '분류': '식재료', '물건': SECRET, '상태': '부탁함' }] });
    context = await fresh();
    page = await open(context, appUrl(server.url + '/', { role: 'mom', tab }));
    await s(page, 0).locator('.row', { hasText: SECRET }).waitFor({ timeout: 40000 });
    await s(page, 0).getByRole('button', { name: /식재료/ }).click();
    await s(page, 1).getByText('참기름', { exact: true }).click();
    await s(page, 1).getByRole('button', { name: /^다음/ }).click();
    await s(page, 2).getByText('아들에게 부탁하기').click();
    await page.waitForFunction(() => Sync.pending === 0, null, { timeout: 40000 });
    assert.strictEqual(new URL(page.url()).origin, server.url, '다른 화면(로그인)으로 갔다');
    assert.strictEqual((await sheet()).length, 2);
    await page.close();
    console.log('ok   쿠키 없는 브라우저에서 엄마 링크로 읽고 씀');

    // 4. 틀린 키: 앞서 받아 둔 사본이 남아 있어도 시트 내용이 하나도 보이지 않고 쓰기도 안 된다
    const before = JSON.stringify(await sheet());
    // 거절 응답을 받기 전(인터넷이 끊긴 동안)에도 앞서 받아 둔 사본을 보이지 않는다
    const mark = errors.length;
    await context.setOffline(true);
    page = await context.newPage();
    await page.goto(appUrl(server.url + '/', { role: 'mom', tab, k: 'wrong-' + 'key'.repeat(12) }));
    await s(page, 0).getByRole('button', { name: /식재료/ }).waitFor({ timeout: 5000 });
    assert.strictEqual(await page.getByText(SECRET).count(), 0, '거절 응답 전에 시트 내용이 보인다');
    await page.close();
    await context.setOffline(false);
    // 일부러 끊은 동안 브라우저가 찍는 불러오기 오류만 뺀다
    errors.push(...errors.splice(mark).filter((e) => !e.startsWith('console: Failed to load resource')));
    for (const role of ['son', 'mom']) { // 아들 먼저: 엄마가 만드는 안 보낸 줄(시트 내용이 아님)이 섞이지 않게
      for (const [what, ctx] of [['처음 연 폰', await fresh()], ['사본이 있는 폰', context]]) {
        page = await open(ctx, appUrl(server.url + '/', { role, tab, k: 'wrong-' + 'key'.repeat(12) }));
        await s(page, 0).getByText(DENIED).waitFor({ timeout: 40000 });
        const hidden = async (where) => assert.strictEqual(await page.getByText(SECRET).count(), 0, `${role} ${what}: ${where}에 시트 내용이 보인다`);
        await hidden('첫 화면');
        await s(page, 0).getByText('지난 부탁').click();
        await hidden('지난 부탁');
        assert.strictEqual(await page.locator('#log tbody tr').count(), 0);
        await page.locator('#log .back').click();
        if (role === 'mom') {
          await s(page, 0).getByRole('button', { name: /식재료/ }).click();
          await s(page, 1).getByText('소고기', { exact: true }).click();
          await s(page, 1).getByRole('button', { name: /^다음/ }).click();
          await s(page, 2).getByText('아들에게 부탁하기').click();
          await s(page, 0).getByText(DENIED).waitFor({ timeout: 5000 });
          await sleep(5000);
        }
        await page.close();
      }
    }
    assert.strictEqual(JSON.stringify(await sheet()), before, '틀린 키로 시트가 바뀌었다');
    console.log('ok   틀린 키는 안내만 보이고 읽기와 쓰기가 모두 안 됨');

    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } finally {
    await browser.close();
    await server.close();
    await dropTab(tab).catch(() => console.log('탭을 지우지 못함: ' + tab));
  }
})().catch((e) => { console.error(mask(e.stack)); process.exit(1); });
