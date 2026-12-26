// 제안 계산 (SPEC §7). 순수 함수이고 시계를 읽지 않는다.
// index.html의 전역 이름과 겹치지 않게 도우미는 모두 함수 안에 둔다.
function suggest(records, today) {
  // 현지 달력 날짜 → 일 단위 정수. 빈 값은 new Date에 넣으면 1970년이 되므로 먼저 거른다
  const day = v => {
    const d = v ? new Date(v) : null;
    return d && !isNaN(d) ? Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5 : null;
  };
  const now = day(today);
  const items = new Map();
  for (const { cat, name, at, arrived, status, sug } of records) {
    const r = day(at);
    if (r === null || status === '지움') continue;
    const key = JSON.stringify([cat, name]);
    if (!items.has(key)) items.set(key, { cat, name, pending: false, days: new Map() });
    const item = items.get(key);
    if (['부탁함', '확인함', '주문함'].includes(status)) item.pending = true;
    // 같은 날 부탁은 하나로: sug는 하나라도 참, 도착일은 모두 있을 때만 가장 이른 것
    const a = day(arrived), same = item.days.get(r);
    item.days.set(r, same
      ? { r, sug: same.sug || !!sug, a: same.a === null || a === null ? null : Math.min(same.a, a) }
      : { r, sug: !!sug, a });
  }

  const out = [];
  for (const { cat, name, pending, days } of items.values()) {
    if (pending) continue;
    const list = [...days.values()].sort((x, y) => x.r - y.r);
    // 도착일 기준은 모두 도착일이 있고, 어느 것도 다음 부탁일보다 늦지 않을 때만
    const useArrived = list.every((x, i) => x.a !== null && !(x.a >= list[i + 1]?.r));
    const start = x => useArrived ? x.a : x.r;
    const g = [];
    const mean = () => Math.round(g.reduce((s, n) => s + n, 0) / g.length);
    let b = start(list[0]);
    for (const x of list.slice(1)) {
      // 제안을 보고 산 것, 다 떨어지기 전에 산 것은 간격에 넣지 않고 시작일만 민다
      if ((x.sug && g.length >= 2) || x.r - b < 1) b = Math.max(start(x), b + mean());
      else { g.push(x.r - b); b = start(x); }
    }
    if (g.length < 2) continue;
    const T = b + mean();
    if (now > b && now >= T - 3 && now <= T + 3) out.push({ cat, name, T });
  }
  return out
    .sort((x, y) => x.T - y.T || x.name.localeCompare(y.name, 'ko'))
    .map(({ cat, name, T }) => ({ cat, name, due: new Date(T * 864e5).toISOString().slice(0, 10) }));
}

if (typeof module !== 'undefined') module.exports = { suggest };
