// 실행: node tests/design.test.js  (연습용 시트. 화면은 shots/에 찍는다)
// 조건 4의 화면: 90일 기록에서 떨어질 물건이 첫 화면에 뜬다
// 조건 6: 폭 320~430px에서 design.md 기준을 지킨다
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { link, hook, newTab, dropTab, serve, appUrl } = require('./lib');
const { suggest } = require('../suggest.js');

const ROOT = path.join(__dirname, '..');
const { d, k } = link();
const mask = (text) => String(text).split(d).join('<d>').split(k).join('<k>');
const WIDTHS = [320, 360, 390, 430];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();

// design.md에 적힌 토큰만 쓰는지 (새 값은 기준 문서부터 고친다)
function checkCss() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const [root] = css.match(/:root\s*\{[^}]*\}/);
  const doc = fs.readFileSync(path.join(ROOT, 'design.md'), 'utf8').split('\n');
  const tokens = [...root.matchAll(/(--[\w-]+)\s*:\s*(#\w+|\d+px)\s*;/g)];
  assert.ok(tokens.length > 10);
  assert.deepStrictEqual(tokens.filter(([, name, value]) => !doc.some((l) => l.startsWith(`| \`${name}\` | \`${value}\` |`))).map((m) => m[0]), [], 'design.md와 다른 토큰');
  // :root 밖에서는 색, 글자 크기, 높이, 모서리를 숫자로 적지 않는다
  const raw = css.replace(root, '').match(/#[0-9a-fA-F]{3,8}\b|(rgba?|hsla?)\([^)]*\)|(font-size|min-height|max-width|border-radius)\s*:\s*[\d.][^;}]*/g) || [];
  assert.deepStrictEqual(raw, [], '토큰을 거치지 않은 값');
  const spacing = [...css.matchAll(/[;{\s]((?:margin|padding|gap|row-gap|column-gap)(?:-[a-z]+)?)\s*:\s*([^;}]+)/g)];
  assert.ok(spacing.length > 10);
  const odd = spacing.filter((m) => !m[2].trim().split(/\s+/).every((v) => /^(0|auto|var\(--(s[123]|side)\))$/.test(v)));
  assert.deepStrictEqual(odd.map((m) => m[1] + ': ' + m[2]), [], '새 간격 값');
  assert.ok(!/innerHTML/.test(html), 'innerHTML');
}

// 90일 기록: 14일 간격. 오늘 ±3일 안에 다시 떨어진다
const LONG = '아주긴이름의물건'.repeat(5);
const SUGGESTED = [
  { cat: '화장품', name: '스킨', days: [82, 68, 54, 40, 26, 12] },
  { cat: '기타', name: '긴제안물건'.repeat(8), days: [40, 26, 12] },
  { cat: '', name: '건전지 ', days: [40, 26, 12] }, // 시트에 손으로 적은 줄: 분류가 없고 이름 뒤에 빈칸
];
const TOO_LONG = { cat: '기타', name: '넘는이름'.repeat(10) + '넘', days: [40, 26, 12] }; // 서버가 받지 않는 41자
const OLD = { cat: '식재료', name: '꽃게 간장', days: [41, 27, 13] }; // 폰의 옛 기록에만 있다

const history = [...SUGGESTED, TOO_LONG].flatMap(({ cat, name, days }) => days.map((n) => (
  { ID: randomUUID(), '부탁일시': ago(n + 1), '분류': cat, '물건': name, '상태': '도착함', '도착일': ago(n) })));
const line = (cat, name, status, more = {}) => ({ ID: randomUUID(), '부탁일시': ago(2), '분류': cat, '물건': name, '상태': status, ...more });
const now = [
  line('식재료', '참기름', '부탁함', { '급해요': true }),
  line('식재료', '들기름', '확인함'),
  line('기타', LONG, '주문함', { '급해요': true }),
  line('화장품', '로션', '도착함', { '도착일': ago(0) }),
  line('화장품', '샴푸', '보류'),
];
const log = [...OLD.days].reverse().map((n) => ({ at: ago(n), items: [{ cat: OLD.cat, name: OLD.name }] })); // 앱처럼 최신이 맨 앞

// 보이는 버튼 52px 이상, 글자 16px 이상, 가로 넘침 없음
const problems = (page) => page.evaluate(() => {
  const root = document.querySelector('dialog[open]') || document.querySelector('.screen:not([inert])');
  const out = [];
  const name = (e) => e.tagName.toLowerCase() + '.' + e.className + ' ' + (e.textContent || '').slice(0, 20);
  const tip = document.querySelector('.tip:not([hidden])'); // 사용법의 글은 화면 밖, 맨 위에 따로 있다
  for (const e of [root, ...root.querySelectorAll('*'), ...(tip ? [tip, ...tip.querySelectorAll('*')] : [])]) {
    const box = e.getBoundingClientRect();
    if (!box.width) continue;
    if (e.tagName === 'BUTTON' && box.height < 52) out.push('낮은 버튼: ' + name(e));
    const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || e.tagName === 'INPUT';
    if ([...e.childNodes].some((n) => n.nodeType === 3 && /^(null|undefined)$/.test(n.textContent.trim()))) out.push('빈 값이 글자로 보임: ' + name(e));
    if (text && parseFloat(getComputedStyle(e).fontSize) < 16) out.push('작은 글자: ' + name(e));
    if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push('화면 밖: ' + name(e));
    if (e.tagName !== 'INPUT' && e.clientWidth && e.scrollWidth > e.clientWidth + 1) out.push('넘침: ' + name(e));
  }
  // 사용법의 글은 화면 안에 있고 누를 곳을 가리지 않는다
  if (tip) {
    const band = tip.getBoundingClientRect();
    if (band.top < -0.5 || band.bottom > innerHeight + 0.5) out.push('사용법 글이 화면 밖');
    const lit = GUIDE.find((g) => g.on()).lit.map((q) => root.querySelector(q)?.getBoundingClientRect()).filter((r) => r?.height);
    if (!lit.length) out.push('사용법이 밝게 남긴 곳이 없음');
    if (lit.some((r) => r.top < band.bottom - 0.5)) out.push('사용법 글이 누를 곳을 가림');
  }
  // 표의 상태는 모든 줄에서 같은 자리에 온다
  for (const t of root.querySelectorAll('table')) {
    const ends = new Set([...t.querySelectorAll('.chip')].map((e) => Math.round(e.getBoundingClientRect().right)));
    if (ends.size > 1) out.push('상태 자리가 줄마다 다름: ' + [...ends].join(', '));
  }
  return out;
});

(async () => {
  checkCss();
  console.log('ok   CSS의 토큰이 design.md와 같고, 토큰을 거치지 않은 값이 없음');
  const due = suggest([...history.map((r) => ({ cat: r['분류'], name: r['물건'], at: r['부탁일시'], arrived: r['도착일'], status: r['상태'] })),
    ...log.map((e) => ({ ...e.items[0], at: e.at }))], new Date()).map((x) => x.name);
  assert.deepStrictEqual(due.sort(), [...SUGGESTED, TOO_LONG, OLD].map((x) => x.name).sort(), '씨앗 기록이 제안을 만들지 않는다');

  fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  const server = await serve();
  const browser = await chromium.launch();
  const tab = await newTab();
  const errors = [];
  const open = async ({ role, k: key, linked = true }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await context.addInitScript((log) => {
      navigator.share = async (data) => { window.shared = data.text; };
      if (!localStorage.getItem('log')) localStorage.setItem('log', log);
    }, JSON.stringify(log));
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(linked ? appUrl(server.url + '/', { role, tab, k: key }) : server.url + '/');
    return page;
  };
  const s = (page, i) => page.locator('.screen').nth(i);
  const shot = (page, file) => page.screenshot({ path: path.join(ROOT, 'shots', file + '.png') });
  const found = [];
  const check = async (page, what, tall) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await sleep(400);
      found.push(...(await problems(page)).map((p) => `${what} ${width}px ${p}`));
      await shot(page, `${what}-${width}`);
      // 화면 안에서 굴려야 보이는 아래쪽까지
      if (tall && (width === 320 || width === 390)) {
        await page.setViewportSize({ width, height: 1600 });
        await sleep(100);
        await shot(page, `${what}-${width}-full`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(400);
  };
  try {
    for (let i = 0; i < history.length + now.length; i += 40) {
      assert.ok((await hook('append', tab, { rows: [...history, ...now].slice(i, i + 40) })).ok);
    }

    // 링크가 없으면 옛 기록이 있어도 제안하지 않는다
    const alone = await open({ linked: false });
    assert.strictEqual(await s(alone, 0).locator('h2').count(), 0);
    await alone.context().close();

    const mom = await open({ role: 'mom' });
    await s(mom, 0).locator('.row', { hasText: '참기름' }).waitFor({ timeout: 40000 });
    await s(mom, 0).getByRole('heading', { name: '살 때가 된 것' }).waitFor({ timeout: 5000 });
    const card = (name) => s(mom, 0).locator('.card', { hasText: name });
    for (const x of [...SUGGESTED, OLD]) await card(x.name).waitFor({ timeout: 5000 });
    assert.strictEqual(await card(TOO_LONG.name).count(), 0, '보내면 버려질 물건을 제안했다');
    // 도착한 물건의 날짜는 부탁한 날이 아니라 도착한 날이다
    const day = new Date(ago(12));
    await card('스킨').getByText(`${day.getMonth() + 1}/${day.getDate()} 도착함`, { exact: true }).waitFor({ timeout: 5000 });
    // 부탁한 것에는 언제 부탁했는지가 보인다
    const asked = new Date(ago(2));
    assert.strictEqual(await s(mom, 0).locator('tbody', { hasText: '참기름' }).locator('.day').innerText(), `${asked.getMonth() + 1}/${asked.getDate()}`);
    await check(mom, 'mom-home', true);
    await s(mom, 0).getByRole('button', { name: '사용법', exact: true }).click();
    // 사용법은 지금 화면의 안내만 보여 주고, 엄마가 직접 넘어가면 그 화면의 안내로 바뀐다
    const said = [];
    const guide = async (what) => {
      const title = await mom.locator('.tip h2').innerText({ timeout: 2000 });
      assert.ok(title && !said.includes(title), '화면이 바뀌었는데 안내가 그대로: ' + what);
      said.push(title);
      await check(mom, what);
    };
    await guide('mom-help-1');
    await s(mom, 0).locator('.card.cat', { hasText: '건강' }).click();
    await guide('mom-help-2');
    await s(mom, 1).getByText('홍삼', { exact: true }).click();
    await guide('mom-help-3');
    await mom.goBack();
    await guide('mom-help-4');
    await s(mom, 0).locator('.card.cat', { hasText: '기타' }).click();
    await guide('mom-help-5');
    await s(mom, 1).getByRole('button', { name: /^다음/ }).click();
    await guide('mom-help-6');
    // 안내를 따라 고른 물건은 실제로 담기고, 안내를 그만 봐도 남는다
    const kept = () => mom.evaluate(() => [cart.map((c) => c.name), JSON.parse(localStorage.cart).map((c) => c.name), st.screen]);
    assert.deepStrictEqual(await kept(), [['홍삼'], ['홍삼'], 2]);
    await mom.locator('.tip button').click();
    await mom.locator('.tip').waitFor({ state: 'hidden', timeout: 2000 });
    assert.deepStrictEqual(await kept(), [['홍삼'], ['홍삼'], 2]);
    // 부탁을 보내면 안내가 끝난다
    await s(mom, 2).getByRole('button', { name: '홍삼 빼기' }).click();
    await s(mom, 2).getByRole('button', { name: '고르러 가기' }).click();
    await s(mom, 0).getByRole('button', { name: '사용법', exact: true }).click();
    await mom.locator('.tip').waitFor({ timeout: 2000 });
    await mom.evaluate(() => { cart = [{ cat: '건강', name: '파스', urgent: false }]; const add = Sync.add; Sync.add = () => { Sync.add = add; }; return send(); });
    await mom.locator('.tip').waitFor({ state: 'hidden', timeout: 2000 });
    assert.strictEqual(await mom.evaluate(() => window.shared.includes('파스') && cart.length), 0);
    await mom.evaluate(() => { delete window.shared; });

    // 누르면 담기고 다시 누르면 빠진다
    await card(OLD.name).click();
    await card(OLD.name).and(mom.locator('[aria-pressed="true"]')).waitFor({ timeout: 2000 });
    await s(mom, 0).getByRole('button', { name: '담은 것 보기 (1개)' }).waitFor({ timeout: 2000 });
    await card(OLD.name).click();
    assert.strictEqual(await card(OLD.name).getAttribute('aria-pressed'), 'false');

    // 제안 말고 분류 화면에서 담아도 제안으로 보낸다
    await s(mom, 0).locator('.card.cat', { hasText: '화장품' }).click();
    await s(mom, 1).locator('.card', { hasText: '스킨' }).click(); // 줄에 지난 날짜가 함께 있다
    await s(mom, 1).getByText('선크림', { exact: true }).click();
    await check(mom, 'mom-items');
    await s(mom, 1).getByRole('button', { name: /^다음/ }).click();
    await check(mom, 'mom-confirm');
    await mom.goBack();
    await mom.goBack();
    await s(mom, 0).getByText('지난 부탁').click();
    await mom.locator('#log tbody tr').first().waitFor();
    await check(mom, 'mom-log', true);
    await mom.locator('#log .back').click();

    const son = await open({ role: 'son' });
    await s(son, 0).locator('.row', { hasText: '참기름' }).waitFor({ timeout: 40000 });
    await check(son, 'son-home', true);

    const no = await open({ role: 'mom', k: 'wrong-' + 'key'.repeat(12) });
    await s(no, 0).locator('.notice').waitFor({ timeout: 40000 });
    await check(no, 'denied');
    assert.deepStrictEqual(found, []);
    console.log('ok   화면 일곱 개 × 폭 네 개: 버튼 52px, 글자 16px, 가로 넘침 없음');

    await card('건전지').click();
    await s(mom, 0).getByRole('button', { name: '담은 것 보기 (3개)' }).click();
    await s(mom, 2).getByText('아들에게 부탁하기').click();
    await mom.waitForFunction(() => Sync.pending === 0, null, { timeout: 40000 });
    const raw = await hook('raw', tab);
    const sent = raw.display.map((r) => Object.fromEntries(raw.head.map((h, i) => [h, r[i]]))).slice(history.length + now.length);
    assert.deepStrictEqual(sent.map((r) => [r['물건'], r['분류'], r['제안']]).sort(),
      [['건전지', '기타', 'TRUE'], ['선크림', '화장품', 'FALSE'], ['스킨', '화장품', 'TRUE']]);
    // 보낸 물건은 진행 중이라 제안에서 빠진다
    for (const name of ['스킨', '건전지']) assert.strictEqual(await card(name).count(), 0, '방금 부탁한 물건을 또 제안한다: ' + name);
    console.log('ok   90일 기록의 제안이 첫 화면에 뜨고, 제안 표시가 시트에 저장됨');

    assert.deepStrictEqual(errors, []);
    console.log('OK');
  } finally {
    await browser.close();
    await server.close();
    await dropTab(tab).catch(() => console.log('탭을 지우지 못함: ' + tab));
  }
})().catch((e) => { console.error(mask(e.stack)); process.exit(1); });
