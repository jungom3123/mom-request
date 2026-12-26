// 시트 동기화 (SPEC §4.3, §4.4, §6). 화면은 그리지 않는다.
// index.html과 전역 공간이 같아서 전역에는 Sync 하나만 낸다
(() => {
  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

  const valid = (c) => (c && c.d && /^[A-Za-z0-9_-]+$/.test(c.d) && c.k ? c : null);
  const parse = (hash) => {
    const p = new URLSearchParams(hash.slice(1));
    return valid({ d: p.get('d'), k: p.get('k'), r: p.get('r'), t: p.get('t') });
  };

  function externalUrl(ua, href) {
    const i = href.indexOf('#');
    return /KAKAOTALK/i.test(ua) && i >= 0 && parse(href.slice(i))
      ? 'kakaotalk://web/openExternal?url=' + encodeURIComponent(href) : null;
  }

  const Sync = window.Sync = {
    linked: false, role: 'mom', status: 'ok', pending: 0, rows: () => [], add() {}, set() {}, onchange: null, externalUrl,
  };

  // 열린 탭에서 초대 링크를 열면 # 뒤만 바뀌고 페이지는 다시 읽히지 않는다
  addEventListener('hashchange', () => { if (parse(location.hash)) location.reload(); });

  const fromUrl = parse(location.hash);
  const link = fromUrl || valid(read('link'));
  if (!link) return;
  if (fromUrl) write('link', link);

  const space = link.t ? `${link.d}:${link.t}` : link.d;
  const ROWS = 'rows:' + space, OUTBOX = 'outbox:' + space;
  // 다른 키로 받아 둔 사본은 쓰지 않는다
  let copy = read(ROWS);
  if (!copy || copy.k !== link.k) copy = { rows: [] };
  let box = { add: [], set: [] };
  let stored = true;
  // 같은 브라우저의 다른 창이 넣은 것을 덮어쓰지 않게 매번 다시 읽는다. 저장이 안 되는 곳에서는 메모리가 기준이다
  const load = () => {
    if (stored) box = read(OUTBOX) || box;
    return box;
  };
  const keep = () => { stored = write(OUTBOX, box); };

  function rows() {
    const { add, set } = load();
    const byId = new Map(copy.rows.map((r) => [r.id, { ...r, pending: false }]));
    add.forEach(({ tried, ...a }) => {
      if (!byId.has(a.id)) byId.set(a.id, { ...a, status: '부탁함', arrived: '', pending: true });
    });
    set.forEach((s) => {
      const r = byId.get(s.id);
      if (!r) return;
      r.status = s.status;
      if (s.status === '도착함' && !r.arrived) r.arrived = s.at;
    });
    return Array.from(byId.values()).filter((r) => r.status !== '지움');
  }

  Sync.linked = true;
  Sync.role = link.r === 'son' ? 'son' : 'mom';
  Sync.status = navigator.onLine ? 'ok' : 'offline';
  Sync.rows = rows;
  Object.defineProperty(Sync, 'pending', { get: () => load().add.length + box.set.length });

  // 날짜: 시트가 그대로여도 날이 바뀌면 제안과 "오늘 도착"이 달라진다
  const signature = () => JSON.stringify([rows(), Sync.status, Sync.pending, new Date().toDateString()]);
  let last = signature();
  function notify() {
    const now = signature();
    if (now === last) return;
    last = now;
    if (Sync.onchange) Sync.onchange();
  }

  Sync.add = (items, at = new Date().toISOString()) => {
    load().add.push(...items.map((i) => ({
      id: crypto.randomUUID(), at, cat: i.cat, name: i.name, urgent: !!i.urgent, sug: !!i.sug,
    })));
    keep();
    notify();
    send();
  };

  Sync.set = (ids, status) => {
    load();
    const at = new Date().toISOString();
    ids.forEach((id) => {
      box.set = box.set.filter((s) => s.id !== id);
      if (status === '지움') {
        const added = box.add.find((a) => a.id === id);
        if (added) {
          box.add = box.add.filter((a) => a !== added);
          // 한 번이라도 보낸 것은 응답만 끊겨 시트에 있을 수 있으므로 지움도 보낸다
          if (!added.tried) return;
        }
      }
      box.set.push({ id, status, at });
    });
    keep();
    notify();
    send();
  };

  let busy = false, again = false, timer, fails = 0;
  async function send() {
    if (busy) { again = true; return; }
    clearTimeout(timer);
    load();
    if (Sync.status === 'denied' || (!box.add.length && !box.set.length && document.visibilityState !== 'visible')) return;
    busy = true;
    again = false;

    const add = box.add.slice(0, 50);
    // 아직 실리지 않는 부탁의 상태를 먼저 보내면 서버가 없는 줄로 보고 버린다
    const later = new Set(box.add.slice(50).map((a) => a.id));
    const set = box.set.filter((s) => !later.has(s.id)).slice(0, 50);
    if (add.length) {
      add.forEach((a) => { a.tried = true; });
      keep();
    }

    let res = {};
    try {
      const response = await fetch(`https://script.google.com/macros/s/${link.d}/exec`, {
        method: 'POST',
        keepalive: true,
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          k: link.k,
          rev: copy.rev,
          add: add.map(({ tried, ...a }) => a),
          set: set.map(({ id, status }) => ({ id, status })),
          t: link.t || undefined,
        }),
      });
      const text = await response.text();
      try { res = JSON.parse(text) || {}; } catch {}
      // 모양이 다른 응답을 그대로 쓰면 전송이 멈추거나 깨진 사본이 저장된다
      if (res.ok && ![res.saved, res.dropped, res.same ? [] : res.rows].every(Array.isArray)) res = {};
      Sync.status = res.ok ? 'ok' : res.error === 'denied' ? 'denied' : 'error';
    } catch {
      Sync.status = 'offline';
    }

    if (res.ok) {
      // 확인된 ID 가운데 보낸 값 그대로인 것만 뺀다. 전송 중에 바꾼 값은 남는다
      const done = new Set([...res.saved, ...res.dropped]);
      const sent = new Set([...add, ...set].map((x) => JSON.stringify(x)));
      const left = (list) => list.filter((x) => !(done.has(x.id) && sent.has(JSON.stringify(x))));
      load();
      box = { add: left(box.add), set: left(box.set) };
      keep();
      if (res.rows) {
        copy = { k: link.k, rev: res.rev, rows: res.rows };
        write(ROWS, copy);
      }
    }

    fails = res.ok ? 0 : fails + 1;
    busy = false;
    if (again) send();
    else if (Sync.status !== 'denied') timer = setTimeout(send, res.ok ? 3000 : [5, 10, 20, 40, 60][Math.min(fails, 5) - 1] * 1000);
    notify();
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') send(); });
  addEventListener('online', send);
  // 첫 로드의 pageshow는 아래의 첫 전송과 겹치므로 뒤로 가기로 되살아난 때만
  addEventListener('pageshow', (e) => { if (e.persisted) send(); });

  const external = externalUrl(navigator.userAgent, location.href);
  try {
    if (external && !sessionStorage.getItem('kakao')) {
      sessionStorage.setItem('kakao', '1');
      location.href = external;
    }
  } catch {}

  send();
})();
