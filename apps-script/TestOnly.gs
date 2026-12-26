/** 테스트 훅. 연습용 스크립트에만 붙여 넣는다. 키 확인은 Code.gs가 이미 했다. */
function testHook_(req) {
  const tab = String(req.t), args = req.args || {};
  if (tab.indexOf('t-') !== 0) return { ok: false, error: 'bad' };

  return locked_(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(tab);
    if (req.hook === 'tab.new') { create_(tab); return { ok: true }; }
    if (req.hook === 'tab.drop') { if (sheet) ss.deleteSheet(sheet); return { ok: true }; }
    if (!sheet) return { ok: false, error: 'bad' };

    const head = head_(sheet), last = sheet.getLastRow();
    const body = () => sheet.getRange(2, 1, last - 1, head.length);
    const column = (h) => head.indexOf(h) + 1;
    const find = (id) => read_(sheet).rows.find((r) => r.id === id);
    // 날짜 열의 글자는 날짜로 읽히면 날짜로 넣는다
    const value = (h, v) => ((h === '부탁일시' || h === '도착일') && v && !isNaN(Date.parse(v)) ? new Date(v) : v);

    switch (req.hook) {
      case 'raw': {
        const range = last > 1 ? body() : null;
        return {
          ok: true,
          head: head,
          values: range ? range.getValues().map((r) => r.map((v) => (isDate_(v) ? v.toISOString() : v))) : [],
          display: range ? range.getDisplayValues() : [],
          formulas: range ? range.getFormulas() : [],
        };
      }
      case 'append':
        append_(sheet, args.rows.map((row) => {
          const out = {};
          Object.keys(row).forEach((h) => { out[h] = value(h, row[h]); });
          return out;
        }), read_(sheet));
        return { ok: true };
      case 'edit': {
        const row = find(args.id);
        if (row) sheet.getRange(row.n, column(args.head)).setValue(cell_(value(args.head, args.value)));
        return { ok: true, found: !!row };
      }
      case 'remove': {
        const row = find(args.id);
        if (row) sheet.deleteRow(row.n);
        return { ok: true, found: !!row };
      }
      case 'reverse':
        if (last > 2) {
          const range = body();
          range.setValues(range.getValues().reverse().map((r) => r.map(cell_)));
        }
        return { ok: true };
      case 'sort':
        if ('frozen' in args) sheet.setFrozenRows(args.frozen);
        sheet.sort(column(args.head));
        return { ok: true };
      case 'moveColumn': {
        const from = column(args.head);
        // moveColumns의 목적지는 옮기기 전 기준이라 오른쪽으로 갈 때 하나를 더한다
        if (from !== args.to) sheet.moveColumns(sheet.getRange(1, from), args.to > from ? args.to + 1 : args.to);
        return { ok: true };
      }
      case 'dropColumn':
        if (column(args.head)) sheet.deleteColumn(column(args.head));
        return { ok: true };
      default:
        return { ok: false, error: 'bad' };
    }
  });
}
