// 가상 샘플 파일 만들기: node scripts/make-samples.js
// js/sample-data.js 의 자료를 실제 엑셀처럼 .xlsx 6개로 씁니다(전부 지어낸 값).
// 날짜 칸은 엑셀 날짜로 넣고, 방금 쓴 파일을 앱과 같은 방식(머리행 찾기 → 자료 종류 추정 → 열 연결)으로 다시 읽어 확인합니다.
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
  const hr = L.findHeaderRow(f.aoa);
  const aoa = f.aoa.map((row, i) => i <= hr ? row : row.map((v) => (isIso(v) ? new Date(v + 'T00:00:00') : v)));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'yyyy-mm-dd' });
  ws['!cols'] = (aoa[hr] || []).map(() => ({ wch: 14 }));
  XLSX.utils.book_append_sheet(wb, ws, f.sheetName);
  const file = path.join(out, f.fileName);
  fs.writeFileSync(file, XLSX.write(wb, { bookType: 'xlsx', type: 'buffer', cellDates: true }));

  // 다시 읽기 — 앱과 같은 길
  const back = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
  const rows = XLSX.utils.sheet_to_json(back.Sheets[back.SheetNames[0]], { header: 1, raw: true, defval: null });
  const h = L.findHeaderRow(rows);
  const kind = L.detectDataset(rows[h], f.fileName);
  if (kind !== f.kind) throw new Error(f.fileName + ': 자료 종류를 ' + kind + ' 로 읽음(기대 ' + f.kind + ')');
  const map = L.guessMapping(rows[h], kind);
  const r = L.mapRows(rows, h, map, kind, { customer: L.customerFromFileName(f.fileName), stockDate: L.guessDateFromText(rows, h, f.fileName) });
  const errs = r.errors.filter((e) => e.code !== 'bad_value_optional');
  if (errs.length) throw new Error(f.fileName + ' 다시 읽기 실패: ' + errs.slice(0, 3).map((e) => L.errorLabel(e, kind)).join(' / '));
  console.log(f.fileName.padEnd(36), L.DATASETS[kind].label.padEnd(6), '행', r.rows.length);
}
console.log('실적 입력 화면으로 넣는 행(' + s.entries[0].date + ')', s.entries.length);
