// 실행: node tests/sync.test.js [번호...]  (연습용 시트. .practice-link 필요)
const assert = require('assert');
const { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');

const APP = '**/script.google.com/**';
const ITEM = { cat: '식재료', name: '참기름', urgent: false, sug: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, what, ms = 40000) {
  const end = Date.now() + ms;
  let why;
  for (;;) {
    try {
      if (await check()) return;
    } catch (e) {
      why = e.message;
    }
    assert.ok(Date.now() < end, `시간 초과: ${what}${why ? ' (' + why + ')' : ''}`);
    await sleep(300);
  }
}

// 저장 여부는 시트로 판정한다
async function sheet(tab) {
  const raw = await hook('raw', tab);
  assert.ok(raw.ok, 'raw 실패: ' + raw.error);
  return raw.display.map((r) => Object.fromEntries(raw.head.map((h, i) => [h, r[i]])));
}

// 보관함. 키와 배포 ID가 든 link 항목은 꺼내지 않는다
const box = (page, tab) => page.evaluate((tab) => {
  const key = Object.keys(localStorage).find((k) => k.startsWith('outbox:') && k.endsWith(tab ? ':' + tab : ''));
  return key ? JSON.parse(localStorage.getItem(key)) : { add: [], set: [] };
}, tab);
const sync = (page) => page.evaluate(() => ({ rows: Sync.rows(), pending: Sync.pending, status: Sync.status }));
const add = (page) => page.evaluate((item) => { Sync.add([item]); return Sync.rows().at(-1).id; }, ITEM);
const set = (page, id, status) => page.evaluate(([id, status]) => Sync.set([id], status), [id, status]);
const visibility = (page, state) => page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
const online = (page) => page.evaluate(() => dispatchEvent(new Event('online')));

const cut = (page) => page.route(APP, (route) => route.abort());
// 서버에는 닿고 응답만 끊는다
const loseResponse = (page) => page.route(APP, async (route) => {
  // 검사가 끝나 컨텍스트가 닫히는 중이면 조용히 넘어간다
  try {
    await route.fetch();
    await route.abort();
  } catch {}
});
// 조건에 맞는 첫 요청의 응답을 붙잡아 둔다
async function hold(page, match = () => true) {
  let release, body, held = false;
  const gate = new Promise((r) => { release = r; });
  await page.route(APP, async (route) => {
    if (held || !match(route.request().postDataJSON())) return route.continue();
    held = true;
    const response = await route.fetch();
    body = await response.json();
    held = 'ready';
    await gate;
    await route.fulfill({ response });
  });
  return { ready: () => until(() => held === 'ready', '응답 붙잡기'), release, body: () => body };
}

// 요청 수와 끝난 수. script.google.com이 첫 요청이고 리다이렉트 뒤 주소가 응답이다
function watch(page) {
  const net = { sent: 0, open: 0, done: 0, bodies: [] };
  const ours = (r) => /script\.google(usercontent)?\.com/.test(r.url());
  page.on('request', (r) => {
    if (!ours(r)) return;
    net.open++;
    if (r.url().includes('script.google.com')) { net.sent++; net.bodies.push(r.postData() || ''); }
  });
  page.on('requestfinished', (r) => {
    if (!ours(r)) return;
    net.open--;
    if (!r.redirectedTo()) net.done++;
  });
  page.on('requestfailed', (r) => { if (ours(r)) { net.open--; net.done++; } });
  net.idle = async () => { await until(() => net.open === 0, '요청 끝나기'); await sleep(300); };
  net.more = async (n) => { const to = net.done + n; await until(() => net.done >= to, `응답 ${n}번`); await net.idle(); };
  return net;
}

let browser, server;

// 검사마다 새 컨텍스트. 탭은 서버에 닿는 검사만 만든다
async function run({ name, fn, tab: needsTab = true, cuts = false }) {
  const tab = needsTab ? await newTab() : undefined;
  const context = await browser.newContext();
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error' || cuts || m.location().url.endsWith('favicon.ico')) return;
      errors.push('console: ' + m.text());
    });
  });
  const open = async ({ path = '/_bare', before, tab: t = tab, k } = {}) => {
    const page = await context.newPage();
    const net = watch(page);
    if (before) await before(page);
    await page.goto(appUrl(server.url + path, { tab: t, k }));
    return { page, net };
  };
  try {
    await fn({ tab, context, open });
    assert.deepStrictEqual(errors, []);
  } finally {
    await context.close();
    if (tab) await dropTab(tab).catch(() => console.log('  (탭을 지우지 못함: ' + tab + ')'));
  }
}

const tests = [
  { name: '1. 링크가 없으면 아무것도 하지 않는다', tab: false, async fn({ context }) {
    const page = await context.newPage();
    const net = watch(page);
    await page.clock.install();
    const names = () => page.evaluate(() => Object.getOwnPropertyNames(window));
    await page.goto(server.url + '/icon-192.png');
    const before = await names();
    await page.goto(server.url + '/_bare');
    assert.deepStrictEqual((await names()).filter((n) => !before.includes(n)), ['Sync']);
    const got = await page.evaluate((item) => {
      Sync.add([item]);
      Sync.set(['aaaaaaaa'], '지움');
      dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
      return { linked: Sync.linked, rows: Sync.rows(), pending: Sync.pending };
    }, ITEM);
    assert.deepStrictEqual(got, { linked: false, rows: [], pending: 0 });
    await page.clock.runFor(15000);
    await sleep(500);
    assert.strictEqual(net.sent, 0);
    assert.strictEqual(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  } },

  { name: '2. add가 시트에 한 줄로 저장된다 (keepalive)', async fn({ tab, open }) {
    // fetch를 감싸 keepalive로 보냈는지 본다
    const { page } = await open({ before: (p) => p.addInitScript(() => {
      const real = fetch;
      window.fetch = (url, init) => { window.keepalive = init.keepalive; return real(url, init); };
    }) });
    assert.deepStrictEqual(await page.evaluate(() => [Sync.linked, Sync.role]), [true, 'mom']);
    const id = await add(page);
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    const rows = await sheet(tab);
    assert.deepStrictEqual(rows.map((r) => [r.ID, r['물건'], r['상태']]), [[id, '참기름', '부탁함']]);
    const mine = (await sync(page)).rows;
    assert.deepStrictEqual(mine.map((r) => [r.id, r.pending]), [[id, false]]);
    assert.strictEqual(await page.evaluate(() => window.keepalive), true, 'keepalive 없이 보냈다');
  } },

  { name: '3. 끊긴 채 넣은 부탁은 새로 고침 뒤에도 남고 연결되면 저장된다', cuts: true, async fn({ tab, open }) {
    const a = await open({ before: cut });
    const b = await open({ before: cut });
    const first = await add(a.page);
    await until(async () => (await sync(a.page)).status === 'offline', 'offline');
    assert.deepStrictEqual((await sync(a.page)).rows.map((r) => [r.id, r.status, r.pending]), [[first, '부탁함', true]]);
    // 같은 브라우저의 다른 창이 보관함을 덮어쓰면 안 된다
    const second = await add(b.page);
    await a.page.reload();
    assert.deepStrictEqual((await box(a.page, tab)).add.map((x) => x.id), [first, second]);
    assert.strictEqual((await sync(a.page)).pending, 2);
    await b.page.close();
    await a.page.unroute(APP);
    await online(a.page);
    await until(async () => (await sync(a.page)).pending === 0, '보관함 비우기');
    assert.deepStrictEqual((await sheet(tab)).map((r) => r.ID).sort(), [first, second].sort());
  } },

  { name: '4. 응답만 끊겨 다시 보내도 한 줄', cuts: true, async fn({ tab, open }) {
    const { page } = await open({ before: loseResponse });
    const id = await add(page);
    await until(async () => (await sheet(tab)).length === 1, '서버에 저장');
    assert.strictEqual((await box(page, tab)).add.length, 1);
    await page.unroute(APP, undefined);
    await online(page);
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    assert.deepStrictEqual((await sheet(tab)).map((r) => r.ID), [id]);
  } },

  { name: '5. 지워진 줄의 상태 변경은 dropped로 빠진다', async fn({ tab, open }) {
    const { page } = await open();
    const id = await add(page);
    await until(async () => (await sync(page)).pending === 0, '저장');
    assert.ok((await hook('remove', tab, { id })).found);
    await set(page, id, '확인함');
    await until(async () => { const s = await sync(page); return s.pending === 0 && s.rows.length === 0; }, 'dropped 처리');
    assert.deepStrictEqual(await sheet(tab), []);
  } },

  { name: '6. 틀린 키면 멈추고 보낼 것은 남는다', async fn({ tab, open }) {
    const { page, net } = await open({ k: 'wrong-key', before: (p) => p.clock.install() });
    await until(async () => (await sync(page)).status === 'denied', 'denied');
    await net.idle();
    const sent = net.sent;
    await add(page);
    await online(page);
    await visibility(page, 'visible');
    await page.clock.runFor(120000);
    await sleep(500);
    assert.strictEqual(net.sent, sent);
    assert.strictEqual((await box(page, tab)).add.length, 1);
    assert.strictEqual((await sync(page)).status, 'denied');
  } },

  { name: '7. 늦게 온 읽기 응답이 방금 누른 것을 되돌리지 않는다', async fn({ tab, open }) {
    const { page, net } = await open();
    const id = await add(page);
    await until(async () => (await sync(page)).pending === 0, '저장');
    // 붙잡을 응답에 옛 줄 목록이 실리게, 읽기를 멈춘 사이 시트를 바꾼다
    await visibility(page, 'hidden');
    await net.idle();
    assert.ok((await hook('append', tab, { rows: [{ ID: randomUUID(), '부탁일시': new Date().toISOString(), '분류': '식재료', '물건': '들기름', '상태': '부탁함' }] })).ok);
    const read = await hold(page, (body) => !body.set.length && !body.add.length);
    await visibility(page, 'visible');
    await read.ready();
    assert.strictEqual(read.body().rows.find((r) => r.id === id).status, '부탁함', '붙잡은 응답에 옛 상태가 없다');
    const now = await page.evaluate((id) => {
      window.seen = [];
      Sync.onchange = () => seen.push(Sync.rows()[0]?.status);
      Sync.set([id], '확인함');
      return Sync.rows()[0].status;
    }, id);
    assert.strictEqual(now, '확인함');
    read.release();
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    assert.ok((await page.evaluate(() => seen)).every((s) => s === '확인함'), '앞 상태로 돌아갔다');
    assert.strictEqual((await sheet(tab))[0]['상태'], '확인함');
  } },

  { name: '8. 전송 중에 또 바꾼 값이 남는다', async fn({ tab, open }) {
    const { page } = await open();
    const id = await add(page);
    await until(async () => (await sync(page)).pending === 0, '저장');
    const sending = await hold(page, (body) => body.set.length > 0);
    await set(page, id, '확인함');
    await sending.ready();
    await set(page, id, '주문함');
    sending.release();
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    assert.strictEqual((await sheet(tab))[0]['상태'], '주문함');
  } },

  { name: '9. 보내기 전에 지운 부탁은 시트에 생기지 않는다', cuts: true, async fn({ tab, open }) {
    const { page, net } = await open();
    await net.more(1);
    // 읽기가 진행 중인 동안 넣은 것은 아직 어떤 요청에도 실리지 않았다
    const read = await hold(page);
    await read.ready();
    const id = await add(page);
    await set(page, id, '지움');
    assert.deepStrictEqual(await box(page, tab), { add: [], set: [] });
    assert.deepStrictEqual((await sync(page)).rows, []);
    read.release();
    await net.more(2);
    assert.ok(net.bodies.every((b) => !b.includes(id)), '지운 것을 보냈다');

    // 끊긴 채 넣고 지운 것도 연결 뒤에 줄이 생기지 않는다
    await page.unroute(APP);
    await cut(page);
    const offline = await add(page);
    await until(async () => (await sync(page)).status === 'offline', 'offline');
    await set(page, offline, '지움');
    assert.deepStrictEqual((await box(page, tab)).add, []);
    assert.deepStrictEqual((await sync(page)).rows, []);
    await page.unroute(APP);
    await online(page);
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    assert.deepStrictEqual(await sheet(tab), []);
  } },

  { name: '9-1. 응답만 끊긴 부탁을 지우면 되살아나지 않는다', cuts: true, async fn({ tab, open }) {
    const { page, net } = await open({ before: loseResponse });
    const id = await add(page);
    await until(async () => (await sheet(tab)).length === 1, '서버에 저장');
    await set(page, id, '지움');
    assert.deepStrictEqual((await sync(page)).rows, []);
    await page.unroute(APP);
    await online(page);
    await until(async () => (await sync(page)).pending === 0, '보관함 비우기');
    await net.more(1);
    assert.deepStrictEqual((await sheet(tab)).map((r) => r['상태']), ['지움']);
    assert.deepStrictEqual((await sync(page)).rows, []);
  } },

  { name: '10. 가려지면 읽기를 멈추고 보낼 것은 보낸다', async fn({ tab, open }) {
    const { page, net } = await open({ before: (p) => p.clock.install() });
    await net.more(1);
    await visibility(page, 'hidden');
    await net.idle();
    let sent = net.sent;
    await page.clock.runFor(35000);
    await sleep(500);
    assert.strictEqual(net.sent, sent, '가려졌는데 읽었다');
    await add(page);
    await until(async () => (await sync(page)).pending === 0, '가려진 채 전송');
    await net.idle();
    assert.strictEqual(net.sent, sent + 1);
    assert.strictEqual((await sheet(tab)).length, 1);
    await page.clock.runFor(35000);
    await sleep(500);
    assert.strictEqual(net.sent, sent + 1);
    sent = net.sent;
    await visibility(page, 'visible');
    await sleep(300);
    assert.strictEqual(net.sent, sent + 1, '다시 보일 때 바로 읽지 않았다');
    await net.idle();
  } },

  { name: '11. 실패하면 5, 10, 20, 40, 60, 60초, 성공하면 3초', tab: false, cuts: true, async fn({ open }) {
    let reply = null;
    const answer = (route) => (reply === null ? route.abort() : route.fulfill({ body: reply, headers: { 'access-control-allow-origin': '*' } }));
    const { page, net } = await open({ before: async (p) => {
      await p.clock.install();
      await p.clock.pauseAt(Date.now() + 1000);
      await p.route(APP, answer);
    } });
    const step = async (seconds, status) => {
      await net.idle();
      assert.strictEqual((await sync(page)).status, status);
      const sent = net.sent;
      await page.clock.runFor(seconds * 1000 - 100);
      await sleep(200);
      assert.strictEqual(net.sent, sent, `${seconds}초 전에 보냈다`);
      await page.clock.runFor(200);
      await until(() => net.sent === sent + 1, `${seconds}초 뒤에 보내지 않았다`, 3000);
    };
    await until(() => net.sent === 1, '첫 요청');
    for (const s of [5, 10, 20, 40]) await step(s, 'offline');
    reply = '{"ok":false,"error":"busy"}';
    await step(60, 'offline');
    reply = '<html>오류</html>';
    await step(60, 'error');
    reply = '{"ok":true,"saved":[],"dropped":[],"rev":"x","rows":[]}';
    await step(60, 'error');
    await step(3, 'ok');
    await net.idle();
  } },

  { name: '12. onchange는 바뀌었을 때만', async fn({ tab, open }) {
    const { page, net } = await open();
    const id = await add(page);
    await until(async () => (await sync(page)).pending === 0, '저장');
    await net.more(1);
    const count = () => page.evaluate(() => { const n = changes; changes = 0; return n; });
    await page.evaluate(() => { window.changes = 0; Sync.onchange = () => changes++; });
    await net.more(3);
    assert.strictEqual(await count(), 0);
    assert.ok((await hook('edit', tab, { id, head: '물건', value: '들기름' })).found);
    await until(async () => (await sync(page)).rows[0].name === '들기름', '고친 값');
    await net.more(1);
    assert.strictEqual(await count(), 1);
    const arrived = await page.evaluate((id) => { Sync.set([id], '도착함'); return Sync.rows()[0].arrived; }, id);
    assert.ok(arrived, '응답 전에 도착일이 없다');
    await until(async () => (await sync(page)).pending === 0, '도착 저장');
    await net.more(1);
    await count();
    await net.more(3);
    assert.strictEqual(await count(), 0);
  } },

  { name: '13. 탭이 다른 링크의 보관함은 섞이지 않는다', cuts: true, async fn({ tab, open }) {
    const other = await newTab();
    try {
      const a = await open({ before: cut });
      await add(a.page);
      await a.page.close();
      const b = await open({ tab: other });
      await b.net.more(2);
      assert.deepStrictEqual((await sync(b.page)).rows, []);
      assert.strictEqual((await sync(b.page)).pending, 0);
      assert.deepStrictEqual(await sheet(other), []);
      assert.strictEqual((await box(b.page, tab)).add.length, 1);
      // 링크 없이 열면 마지막 링크를 쓴다
      await b.page.goto(server.url + '/_bare#d=../x&k=1');
      await b.page.reload();
      assert.strictEqual(await b.page.evaluate(() => Sync.linked), true);
      await b.net.more(1);
    } finally {
      await dropTab(other);
    }
  } },

  { name: '14. 카카오톡이면 바깥 브라우저 주소를 만든다', tab: false, cuts: true, async fn({ context, open }) {
    const page = await context.newPage();
    await page.goto(server.url + '/_bare');
    const got = await page.evaluate(() => {
      const href = 'https://example.com/app/#d=abc&k=1&r=mom';
      return [Sync.externalUrl('Mozilla KAKAOTALK 10', href), Sync.externalUrl('Mozilla Chrome', href),
        Sync.externalUrl('Mozilla KAKAOTALK 10', 'https://example.com/app/')];
    });
    assert.deepStrictEqual(got, ['kakaotalk://web/openExternal?url=https%3A%2F%2Fexample.com%2Fapp%2F%23d%3Dabc%26k%3D1%26r%3Dmom', null, null]);
    const kakao = await browser.newContext({ userAgent: 'Mozilla/5.0 KAKAOTALK 10' });
    try {
      const p = await kakao.newPage();
      // kakaotalk:// 이동은 끝나지 않으므로 goto는 문서를 받는 데까지만 기다린다
      await p.goto(appUrl(server.url + '/_bare', { k: 'wrong-key' }), { waitUntil: 'commit' });
      // 넘어가지 않으면 그 자리에서 그대로 동작한다
      await until(() => p.evaluate(() => window.Sync.status === 'denied'), '그대로 동작');
      assert.strictEqual(await p.evaluate(() => sessionStorage.length), 1);
      // 같은 세션에서는 다시 넘기지 않아 load까지 끝난다
      await p.reload({ timeout: 10000 });
    } finally {
      await kakao.close();
    }
  } },

  { name: '15. 서버를 꺼도 서비스 워커로 열린다', tab: false, cuts: true, async fn({ context }) {
    const own = await serve();
    const page = await context.newPage();
    try {
      await page.goto(own.url + '/');
      await page.evaluate(async () => {
        await navigator.serviceWorker.register('sw.js');
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r));
        }
      });
    } finally {
      await own.close();
    }
    assert.strictEqual(await page.evaluate(() => fetch('not-cached.txt').then(() => 'ok', () => 'fail')), 'fail');
    await page.reload();
    assert.strictEqual(await page.locator('.screen').count(), 3);
    assert.ok(await page.locator('.screen').first().isVisible());
    assert.deepStrictEqual(await page.evaluate(() => Promise.all(['sync.js', 'suggest.js'].map((f) => fetch(f).then((r) => r.ok)))), [true, true]);
    // 초대 링크 모양의 주소도 열린다
    await page.goto(own.url + '/?from=link#d=abc');
    assert.strictEqual(await page.locator('.screen').count(), 3);
  } },

  { name: '16. 모양이 다른 응답이 와도 멈추지 않는다', async fn({ tab, open }) {
    const odd = [{ ok: true }, { ok: true, saved: [], dropped: [], rows: 'x' }];
    const { page } = await open({ before: (p) => p.route(APP, (route) => (odd.length
      ? route.fulfill({ json: odd.shift(), headers: { 'access-control-allow-origin': '*' } }) : route.continue())) });
    const id = await add(page);
    await until(async () => !(await box(page, tab)).add.length, '보관함 비우기');
    assert.deepStrictEqual((await sheet(tab)).map((r) => r.ID), [id]);
  } },

  { name: '17. 시트가 그대로여도 날이 바뀌면 다시 그린다', async fn({ open }) {
    const { page, net } = await open({ before: (p) => p.clock.install() });
    await net.more(1);
    await page.evaluate(() => { window.changes = 0; Sync.onchange = () => changes++; });
    await page.clock.fastForward(24 * 3600e3);
    await net.more(2);
    assert.strictEqual(await page.evaluate(() => changes), 1);
  } },

  { name: '18. 응답 없는 요청은 30초에 끊고 다시 보낸다', async fn({ tab, open }) {
    let seen = 0;
    const { page } = await open({ before: (p) => p.route(APP, (route) => (seen++ ? route.continue() : undefined)) });
    const id = await add(page);
    await until(async () => !(await box(page, tab)).add.length, '보관함 비우기', 60000);
    assert.deepStrictEqual((await sheet(tab)).map((r) => r.ID), [id]);
  } },

  { name: '19. 열린 탭에서 새 초대 링크를 열면 그 링크로 연결된다', async fn({ tab, open }) {
    const follow = (page) => page.evaluate((hash) => { location.hash = hash; }, appUrl('', { tab }));
    const { page } = await open({ k: 'wrong-key' });
    await until(async () => (await sync(page)).status === 'denied', 'denied');
    const id = await add(page);
    await follow(page);
    await until(async () => !(await box(page, tab)).add.length, '새 링크로 보내기');
    assert.deepStrictEqual((await sheet(tab)).map((r) => r.ID), [id]);

    const own = await browser.newContext();
    try {
      const alone = await own.newPage();
      await alone.goto(server.url + '/_bare');
      assert.strictEqual(await alone.evaluate(() => Sync.linked), false);
      await follow(alone);
      await until(() => alone.evaluate(() => Sync.linked), '링크 없던 탭의 연결');
    } finally {
      await own.close();
    }
  } },
];

(async () => {
  const only = process.argv.slice(2);
  const number = (t) => t.name.split('.')[0];
  // 오래 걸리는 것부터 시작해 전체 시간을 줄인다
  const slow = ['12', '18', '5', '8', '7'];
  const rank = (t) => (slow.includes(number(t)) ? slow.indexOf(number(t)) : slow.length);
  const queue = tests.filter((t) => !only.length || only.includes(number(t))).sort((x, y) => rank(x) - rank(y));
  const started = Date.now();
  const { d, k } = link();
  const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');
  let failed = 0;
  server = await serve();
  browser = await chromium.launch();
  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let t; (t = queue.shift());) {
        const from = Date.now();
        try {
          await run(t);
          console.log(`ok   ${t.name} (${((Date.now() - from) / 1000).toFixed(1)}초)`);
        } catch (e) {
          failed++;
          console.log(`FAIL ${t.name}\n  ${mask(e.message).split('\n').slice(0, 12).join('\n  ')}`);
        }
      }
    }));
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`${failed ? failed + '개 실패' : 'OK'} (${((Date.now() - started) / 1000).toFixed(1)}초)`);
  process.exitCode = failed ? 1 : 0;
})();
