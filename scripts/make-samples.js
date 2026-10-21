// 가상 샘플 파일 만들기: node scripts/make-samples.js
// js/sample-data.js 의 자료를 실제 양식과 같은 모양의 .xlsx 로 씁니다(값·모델·품번·고객사는 전부 지어낸 것).
//  · 재고현황 — 날짜마다 시트 하나인 현장 재고 체크 통합문서(빈 양식·주차 집계 시트 포함)
//  · 고객사 발주서 — 포털(SRM) 납입지시 목록 모양(한 행 = 1대)
//  · 생산실적 — 표준 형식
// 방금 쓴 파일을 앱과 같은 방식으로 다시 읽어 확인합니다.
const fs = require('fs');
const path = require('path');
const XLSX = require('../vendor/xlsx.full.min.js');
const L = require('../js/logic.js');
const Sample = require('../js/sample-data.js');

const out = path.join(__dirname, '..', 'samples');
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/\.xlsx$/.test(f)) fs.unlinkSync(path.join(out, f));

const s = Sample.build();
const isIso = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
for (const f of s.files) {
  const wb = XLSX.utils.book_new();
  for (const sh of f.sheets || [{ name: f.sheetName, aoa: f.aoa }]) {
    const hr = f.sheets ? -1 : L.findHeaderRow(sh.aoa);
    const aoa = sh.aoa.map((row, i) => i <= hr ? row : row.map((v) => (isIso(v) ? new Date(v + 'T00:00:00') : v)));
    const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'yyyy-mm-dd' });
    ws['!cols'] = (aoa[Math.max(0, hr)] || aoa[3] || []).map(() => ({ wch: f.sheets ? 9 : 14 }));
    XLSX.utils.book_append_sheet(wb, ws, sh.name);
  }
  const file = path.join(out, f.fileName);
  fs.writeFileSync(file, XLSX.write(wb, { bookType: 'xlsx', type: 'buffer', cellDates: true, compression: true }));

  // 다시 읽기 — 앱과 같은 길
  const back = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
  const sheets = back.SheetNames.map((n) => ({ name: n, aoa: XLSX.utils.sheet_to_json(back.Sheets[n], { header: 1, raw: true, defval: null }) }));
  if (f.kind === 'check') {
    const b = L.parseCheckBook(sheets);
    if (b.snaps.length !== s.snaps.length) throw new Error(f.fileName + ': 재고 체크 ' + b.snaps.length + '일 읽음(기대 ' + s.snaps.length + ')');
    console.log(f.fileName.padEnd(36), '재고 체크', b.snaps.length + '일', '건너뜀', b.skipped.map((x) => x.sheet).join(', '));
    continue;
  }
  const rows = sheets[0].aoa;
  const h = L.findHeaderRow(rows);
  const kind = L.detectDataset(rows[h], f.fileName);
  if (kind !== f.kind) throw new Error(f.fileName + ': 자료 종류를 ' + kind + ' 로 읽음(기대 ' + f.kind + ')');
  const map = L.guessMapping(rows[h], kind, rows.slice(h + 1, h + 51));
  const r = L.mapRows(rows, h, map, kind, { customer: L.customerFromFileName(f.fileName) });
  const errs = r.errors.filter((e) => e.code !== 'bad_value_optional');
  if (errs.length) throw new Error(f.fileName + ' 다시 읽기 실패: ' + errs.slice(0, 3).map((e) => L.errorLabel(e, kind)).join(' / '));
  console.log(f.fileName.padEnd(36), L.DATASETS[kind].label.padEnd(6), '행', r.rows.length);
}
console.log('실적 입력 화면으로 넣는 행(' + s.entries[0].date + ')', s.entries.length);
