/**
 * 엄마의 부탁 웹 앱. 실제 스크립트에 들어가는 파일은 이것 하나다.
 * @OnlyCurrentDoc
 */
const VERSION = 3;
const TAB = '부탁';
const HEADS = ['ID', '부탁일시', '분류', '물건', '급해요', '제안', '상태', '도착일'];
const STEPS = ['부탁함', '확인함', '주문함', '도착함'];
const GONE = '지움';
// ponytail: 잠정값. 폰이 요청을 끊는 30초에서 왕복 시간을 뺀 것보다 작아야 한다. 측정 뒤 조정.
const LOCK_MS = 20000;

function doGet() {
  return json_({ ok: false, error: 'denied' });
}

function doPost(e) {
  try {
    return json_(handle_(e));
  } catch (err) {
    if (err.message === 'busy') return json_({ ok: false, error: 'busy' });
    throw err;
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(e) {
  const bad = { ok: false, error: 'bad' };
  const body = e && e.postData && e.postData.contents;
  if (!body || body.length > 20000) return bad;
  let req;
  try { req = JSON.parse(body); } catch (err) { return bad; }
  if (!req || typeof req !== 'object') return bad;

  const key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key || req.k !== key) return { ok: false, error: 'denied' };

  // 훅 파일(TestOnly.gs)이 없으면 hook과 t는 없는 것과 같다
  const test = typeof testHook_ === 'function';
  if (test && req.hook) return testHook_(req);
  const tab = test && /^t-/.test(req.t) ? req.t : TAB;

  const add = req.add || [], set = req.set || [];
  if (!Array.isArray(add) || !Array.isArray(set) || add.length > 50 || set.length > 50) return bad;

  const dropped = [];
  const valid = (list, check) => list.map((item) => {
    const ok = check(item);
    if (!ok && item && typeof item.id === 'string') dropped.push(item.id);
    return ok;
  }).filter(Boolean);
  const now = new Date();
  const adds = valid(add, (a) => checkAdd_(a, now));
  const sets = valid(set, checkSet_);

  let saved = [];
  let page;
  if (adds.length || sets.length) {
    const done = write_(tab, adds, sets);
    saved = done.saved;
    dropped.push.apply(dropped, done.dropped);
    page = done.page; // 확인하려고 다시 읽은 것을 응답에 그대로 쓴다
  } else {
    page = open_(tab) || locked_(() => make_(tab));
  }

  const rows = load_(page.sheet, page.t);
  const rev = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(rows), Utilities.Charset.UTF_8)
    .map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  const res = { ok: true, v: VERSION, saved: saved, dropped: Array.from(new Set(dropped)), rev: rev };
  if (req.rev === rev) res.same = true;
  else res.rows = rows;
  return res;
}

function isId_(id) {
  return typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id);
}

function checkAdd_(a, now) {
  if (!a || !isId_(a.id) || typeof a.name !== 'string' || typeof a.cat !== 'string' || typeof a.at !== 'string') return null;
  const name = a.name.trim(), cat = a.cat.trim(), at = new Date(a.at);
  if (!name || name.length > 40 || !cat || cat.length > 20 || isNaN(at.getTime())) return null;
  return {
    id: a.id, name: name, cat: cat, urgent: a.urgent === true, sug: a.sug === true,
    at: at.getTime() > now.getTime() + 864e5 ? now : at,
  };
}

function checkSet_(s) {
  return s && isId_(s.id) && (s.status === GONE || STEPS.indexOf(s.status) >= 0) ? { id: s.id, status: s.status } : null;
}

// 앱에서 온 변경은 앞으로만 간다 (SPEC §5.3)
function decide_(now, want) {
  if (now === GONE) return want === GONE ? 'saved' : 'dropped';
  if (want === GONE) return 'write';
  const from = now === '' ? 0 : STEPS.indexOf(now), to = STEPS.indexOf(want);
  if (from < 0 || from > to) return 'dropped';
  return from === to ? 'saved' : 'write';
}

function locked_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_MS)) throw new Error('busy');
  try {
    SpreadsheetApp.flush(); // 잠금 전에 읽어 둔 값이 남지 않게
    return fn();
  } finally {
    SpreadsheetApp.flush(); // 다음 실행이 잠금을 얻기 전에 쓰기를 내보낸다
    lock.releaseLock();
  }
}

function head_(sheet) {
  const n = sheet.getLastColumn();
  return n ? sheet.getRange(1, 1, 1, n).getDisplayValues()[0] : [];
}

// 탭과 내용을 읽는다. 탭이나 머리글이 없으면 null
function open_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) return null;
  const t = read_(sheet);
  return HEADS.every((h) => t.col[h] >= 0) ? { sheet: sheet, t: t } : null;
}

// 잠금 안에서만 부른다
function make_(name) {
  const sheet = create_(name);
  return { sheet: sheet, t: read_(sheet) };
}

// 잠금 안에서만 부른다
function create_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  HEADS.forEach((h) => {
    if (head_(sheet).indexOf(h) >= 0) return;
    const c = sheet.getLastColumn() + 1;
    if (c > sheet.getMaxColumns()) sheet.insertColumnAfter(sheet.getMaxColumns());
    sheet.getRange(1, c).setValue(h);
    const col = sheet.getRange(2, c, sheet.getMaxRows() - 1);
    if (h === '부탁일시' || h === '도착일') col.setNumberFormat('yyyy-mm-dd hh:mm:ss');
    else if (h !== '급해요' && h !== '제안') col.setNumberFormat('@');
    if (h === '상태') {
      col.setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(STEPS.concat(GONE), true).setAllowInvalid(true).build());
    }
  });
  sheet.setFrozenRows(1); // 고정하지 않으면 시트를 정렬할 때 머리글이 데이터 사이로 내려간다
  return sheet;
}

// 글자는 앞에 '를 붙여 쓴다. 수식 실행과 숫자·날짜 변환을 막고, '는 칸의 값에 남지 않는다.
function cell_(v) {
  return typeof v === 'string' && v !== '' ? "'" + v : v;
}

function isDate_(v) {
  return v instanceof Date && !isNaN(v.getTime());
}

function yes_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function read_(sheet) {
  const range = sheet.getDataRange(), values = range.getValues(), shown = range.getDisplayValues();
  const col = {};
  HEADS.forEach((h) => { col[h] = shown[0].indexOf(h); });
  const rows = values.slice(1).map((v, i) => {
    const d = shown[i + 1];
    return {
      n: i + 2, id: d[col.ID], cat: d[col['분류']], name: d[col['물건']], status: d[col['상태']],
      at: v[col['부탁일시']], arrived: v[col['도착일']], urgent: yes_(v[col['급해요']]), sug: yes_(v[col['제안']]),
    };
  });
  return { col: col, head: shown[0], rows: rows };
}

function put_(sheet, row, col, value) {
  sheet.getRange(row, col + 1).setValue(cell_(value));
}

// 머리글 위치대로 줄을 만들어 한 번에 쓴다. t는 방금 읽은 내용, records는 {머리글: 값}
// 호출 수를 줄이려고 서식은 열을 만들 때 건 것을 그대로 쓴다
function append_(sheet, records, t) {
  if (!records.length) return;
  const head = t.head, start = t.rows.length + 2, n = records.length;
  const max = sheet.getMaxRows(), short = start + n - 1 - max;
  if (short > 0) {
    sheet.insertRowsAfter(max, short);
    ['ID', '분류', '물건', '상태'].forEach((h) => sheet.getRange(max + 1, t.col[h] + 1, short).setNumberFormat('@'));
  }
  // 열 전체에 걸면 빈 줄에도 FALSE가 생기므로 쓰는 줄에만 건다. 두 열이 붙어 있으면 한 번에
  const a = Math.min(t.col['급해요'], t.col['제안']), b = Math.max(t.col['급해요'], t.col['제안']);
  if (b - a === 1) sheet.getRange(start, a + 1, n, 2).insertCheckboxes();
  else [a, b].forEach((c) => sheet.getRange(start, c + 1, n).insertCheckboxes());
  sheet.getRange(start, 1, n, head.length)
    .setValues(records.map((r) => head.map((h) => (h in r ? cell_(r[h]) : ''))));
}

function write_(name, adds, sets) {
  return locked_(() => {
    const page = open_(name) || make_(name);
    const sheet = page.sheet;
    let t = page.t;
    const dropped = [];
    let saved = [];
    // 다시 읽어 확인되지 않으면 한 번 더. add는 ID로 거르고 set은 앞으로만 가므로 반복해도 안전하다
    for (let round = 0; round < 2; round++) {
      const ids = new Set(t.rows.map((r) => r.id));
      const fresh = adds.filter((a) => !ids.has(a.id) && ids.add(a.id));
      let next = t.rows.length + 2;
      append_(sheet, fresh.map((a) => ({
        ID: a.id, '부탁일시': a.at, '분류': a.cat, '물건': a.name, '급해요': a.urgent, '제안': a.sug, '상태': STEPS[0],
      })), t);
      fresh.forEach((a) => t.rows.push({ n: next++, id: a.id, name: a.name, status: STEPS[0], arrived: '' }));

      const want = new Map();
      sets.forEach((s) => {
        const row = t.rows.find((r) => r.id === s.id && r.name);
        const action = row ? decide_(row.status, s.status) : 'dropped';
        if (action === 'dropped') {
          if (round === 0) dropped.push(s.id);
          return;
        }
        if (action === 'write') {
          put_(sheet, row.n, t.col['상태'], s.status);
          row.status = s.status;
          if (s.status === '도착함' && !isDate_(row.arrived)) {
            row.arrived = new Date();
            put_(sheet, row.n, t.col['도착일'], row.arrived);
          }
        }
        want.set(s.id, row.status);
      });

      SpreadsheetApp.flush();
      t = read_(sheet);
      const added = adds.filter((a) => t.rows.some((r) => r.id === a.id));
      const changed = Array.from(want.keys()).filter((id) => t.rows.some((r) => r.id === id && r.status === want.get(id)));
      saved = Array.from(new Set(added.map((a) => a.id).concat(changed)));
      if (added.length === adds.length && changed.length === want.size) break;
    }
    return { saved: saved, dropped: dropped, page: { sheet: sheet, t: t } };
  });
}

// 사람이 손댄 줄에서 고칠 칸 (SPEC §4.2). [줄, 머리글, 값]
function repairs_(rows, now) {
  const seen = new Set(), out = [];
  rows.forEach((r) => {
    if (!r.name) return;
    if (!r.id || seen.has(r.id)) out.push([r.n, 'ID', (r.id = Utilities.getUuid())]);
    seen.add(r.id);
    if (!isDate_(r.at)) out.push([r.n, '부탁일시', now]);
    if (r.status === '도착함') {
      if (!isDate_(r.arrived)) out.push([r.n, '도착일', now]);
    } else if ((r.status === '' || STEPS.indexOf(r.status) >= 0) && r.arrived !== '') {
      out.push([r.n, '도착일', '']);
    }
  });
  return out;
}

// 응답에 실을 줄. 고칠 것이 있으면 잠금을 잡고 다시 읽어 고친다
function load_(sheet, t) {
  if (repairs_(t.rows, new Date()).length) {
    t = locked_(() => {
      const fresh = read_(sheet);
      repairs_(fresh.rows, new Date()).forEach((f) => put_(sheet, f[0], fresh.col[f[1]], f[2]));
      SpreadsheetApp.flush();
      return read_(sheet);
    });
  }
  const iso = (v) => (isDate_(v) ? v.toISOString() : '');
  return t.rows.filter((r) => r.name).map((r) => ({
    id: r.id, at: iso(r.at), cat: r.cat, name: r.name, urgent: r.urgent, sug: r.sug,
    status: r.status || STEPS[0], arrived: iso(r.arrived),
  }));
}
