// 실행: node test/logic.test.mjs   (의존성 없음 — vendor 의 SheetJS 만 씀)
// 실제 재고현황·발주서는 아직 받지 않았습니다(기획서 10장). 여기서는 손으로 계산한 작은 사례와 가상 샘플로 검사합니다.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../js/logic.js');
const Sample = require('../js/sample-data.js');
const XLSX = require('../vendor/xlsx.full.min.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
}

// ── 값 읽기 ────────────────────────────────────────
test('날짜 칸 여러 모양을 읽고 없는 날짜는 거부', () => {
  assert.equal(L.parseDate('2026-10-20'), '2026-10-20');
  assert.equal(L.parseDate('2026.10.20'), '2026-10-20');
  assert.equal(L.parseDate('2026/10/2'), '2026-10-02');
  assert.equal(L.parseDate('20261020'), '2026-10-20');
  assert.equal(L.parseDate(20261020), '2026-10-20');
  assert.equal(L.parseDate('2026년 10월 20일'), '2026-10-20');
  assert.equal(L.parseDate('26.10.20'), '2026-10-20');
  assert.equal(L.parseDate(46315), '2026-10-20'); // 엑셀 일련번호
  assert.equal(L.parseDate(new Date(2026, 9, 20)), '2026-10-20');
  assert.equal(L.parseDate('2026-02-30'), null);
  assert.equal(L.parseDate('다음주'), null);
  assert.equal(L.parseDate(15), null);
});
test('수량·시간 칸 읽기', () => {
  assert.equal(L.parseNum('1,200'), 1200);
  assert.equal(L.parseNum('300EA'), 300);
  assert.equal(L.parseNum('7.5h'), 7.5);
  assert.equal(L.parseNum('2명'), 2);
  assert.equal(L.parseNum(-3), null);
  assert.equal(L.parseNum('약 30'), null);
  assert.equal(L.parseNum(''), null);
});

// ── 열 연결 ────────────────────────────────────────
test('제목 줄이 있는 포털 양식에서 머리행을 찾고 자료 종류를 맞힘', () => {
  const aoa = [['발주서 (가상)'], [], ['발주번호', '품번', '품명', '납기일', '발주수량', '비고'], ['P1', 'x-1', '프레임', '2026-10-22', 10, '']];
  const h = L.findHeaderRow(aoa);
  assert.equal(h, 2);
  assert.equal(L.detectDataset(aoa[h], '고객사A_발주서.xlsx'), 'orders');
  assert.equal(L.detectDataset(['고객사', '품번', '출하일', '출하수량'], 'x.xlsx'), 'deliveries');
  assert.equal(L.detectDataset(['품번', '품명', '재고수량', '안전재고'], 'x.xlsx'), 'stock');
  assert.equal(L.detectDataset(['일자', '공정', '품번', '수량', '작업자수', '작업시간'], 'x.xlsx'), 'results');
  assert.equal(L.detectDataset(['이름', '전화'], 'x.xlsx'), '');
});
test('영문 머리행 연결(PO No. · Part No. · Due Date · Order Qty)', () => {
  const m = L.guessMapping(['PO No.', 'Part No.', 'Description', 'Due Date', 'Order Qty'], 'orders');
  assert.deepEqual(m, { poNo: 0, item: 1, name: 2, dueDate: 3, qty: 4 });
});
test('행 읽기 — 합계 행 건너뜀, 파일 고객사 채움, 품번 대문자·공백 정리, 오류 행 번호', () => {
  const aoa = [['발주번호', '품번', '납기일', '발주수량'], ['P1', ' smp-a1 ', '2026-10-22', '1,000'], ['P2', 'SMP-A2', '모름', 5], ['합계', '', '', 1005]];
  const r = L.mapRows(aoa, 0, L.guessMapping(aoa[0], 'orders'), 'orders', { customer: '고객사A' });
  assert.equal(r.rows.length, 1);
  assert.deepEqual([r.rows[0].item, r.rows[0].qty, r.rows[0].customer, r.rows[0].dueDate], ['SMP-A1', 1000, '고객사A', '2026-10-22']);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].row, 3);
  assert.match(L.errorLabel(r.errors[0], 'orders'), /3행 납기일/);
  const un = L.mapRows(aoa, 0, { item: 1 }, 'orders');
  assert.ok(un.errors.some((e) => e.code === 'unmapped' && e.field === 'dueDate'));
});
test('파일 이름·제목 줄에서 고객사·재고 기준일 추정', () => {
  assert.equal(L.customerFromFileName('고객사A_발주서_2026-10.xlsx'), '고객사A');
  assert.equal(L.customerFromFileName('발주서_10월.xlsx'), '');
  assert.equal(L.customerFromFileName('2026_발주.xlsx'), '');
  assert.equal(L.guessDateFromText([['제품별 재고현황 (2026-10-01 기준)'], ['품번']], 1, 'a.xlsx'), '2026-10-01');
  assert.equal(L.guessDateFromText([], 0, '재고_20261005.xlsx'), '2026-10-05');
});

// ── 실적 입력 ──────────────────────────────────────
test('실적 입력 검사 — 빈 칸·잘못된 값은 칸마다 알려 줌', () => {
  const st = L.defaultSettings();
  const bad = L.validateResult({ date: '', process: '', item: '', qty: 'abc', workers: '0', hours: '30' }, st);
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['date', 'hours', 'item', 'process', 'qty', 'workers']);
  const ok = L.validateResult({ date: '2026-10-19', process: '용접', item: ' smp-f101', qty: '40', workers: '2', hours: '7.5', note: ' ' }, st, new Date(2026, 9, 20));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.record, { date: '2026-10-19', process: '용접', item: 'SMP-F101', qty: 40, workers: 2, hours: 7.5, note: '', source: '입력' });
  const fut = L.validateResult({ date: '2026-10-25', process: '없는공정', item: 'A', qty: 1, workers: 1, hours: 1 }, st, new Date(2026, 9, 20));
  assert.equal(fut.ok, true);
  assert.equal(fut.warnings.length, 2);
});

// ── 합치기 ─────────────────────────────────────────
test('같은 실적·납품은 두 번 세지 않고, 발주 수량이 바뀌면 새 값으로', () => {
  const r1 = { date: '2026-10-19', process: '용접', item: 'A', qty: 10, workers: 1, hours: 4, note: '' };
  const m = L.mergeResults([], [r1, Object.assign({}, r1), Object.assign({}, r1, { qty: 11 })]);
  assert.equal(m.added, 2); assert.equal(m.dup, 1);
  const o = [{ customer: 'C1', poNo: 'P1', item: 'A', dueDate: '2026-10-22', qty: 10 }];
  const m1 = L.mergeOrders([], o, 'f1');
  const m2 = L.mergeOrders(m1.list, [Object.assign({}, o[0], { qty: 15 })], 'f2');
  assert.equal(m2.list.length, 1); assert.equal(m2.updated, 1); assert.equal(m2.list[0].qty, 15); assert.equal(m2.list[0].id, m1.list[0].id);
  const m3 = L.mergeOrders(m2.list, [Object.assign({}, o[0], { qty: 15 })], 'f3');
  assert.equal(m3.same, 1);
  const d = [{ customer: 'C1', poNo: 'P1', item: 'A', date: '2026-10-20', qty: 5 }];
  const d1 = L.mergeDeliveries([], d), d2 = L.mergeDeliveries(d1.list, d);
  assert.equal(d2.list.length, 1); assert.equal(d2.dup, 1);
});
test('재고현황 — 같은 품번 여러 행은 합치고 안전재고는 큰 값', () => {
  const s = L.buildStock([{ item: 'A', stock: 10, safety: 5 }, { item: 'A', stock: 7, safety: 8 }, { item: 'B', stock: 1, safety: null }], '2026-10-01');
  assert.equal(s.date, '2026-10-01');
  assert.deepEqual(s.rows.map((r) => [r.item, r.stock, r.safety, r.rows]), [['A', 17, 8, 2], ['B', 1, null, 1]]);
});

// ── 납품 ↔ 발주 맞추기 ─────────────────────────────
test('납품을 발주번호로 먼저, 나머지는 납기 순으로 붙이고 남는 납품은 알림', () => {
  const orders = [
    { id: 'o1', customer: 'C1', poNo: 'P1', item: 'A', dueDate: '2026-10-10', qty: 10 },
    { id: 'o2', customer: 'C1', poNo: 'P2', item: 'A', dueDate: '2026-10-05', qty: 10 },
    { id: 'o3', customer: 'C2', poNo: '', item: 'A', dueDate: '2026-10-01', qty: 10 }
  ];
  const dels = [
    { customer: 'C1', poNo: 'P1', item: 'A', date: '2026-10-09', qty: 10 },   // P1 에 바로
    { customer: 'C1', poNo: '', item: 'A', date: '2026-10-04', qty: 6 },     // 번호 없음 → C1 의 납기 빠른 P2 에
    { customer: 'C2', poNo: '', item: 'A', date: '2026-10-01', qty: 13 }     // C2 발주 10 + 남는 3
  ];
  const r = L.allocateDeliveries(orders, dels);
  const by = Object.fromEntries(r.orders.map((o) => [o.id, o]));
  assert.equal(by.o1.shipped, 10); assert.equal(by.o2.shipped, 6); assert.equal(by.o3.shipped, 10);
  assert.equal(by.o2.remain, 4);
  assert.equal(r.unmatched.length, 1); assert.equal(r.unmatched[0].excess, 3);
});

// ── 손으로 계산한 작은 사례 ────────────────────────
function tinyDb(over) {
  const db = L.emptyDb();
  db.settings = Object.assign(L.defaultSettings(), {
    baseDate: '2026-10-20', horizonDays: 10, useRunRate: false,
    processes: [{ name: 'A', headcount: 1, shiftHours: 8 }, { name: 'B', headcount: 1, shiftHours: 8 }]
  }, over || {});
  db.stock = { date: '2026-10-19', rows: [{ item: 'X', name: '시험품', stock: 100, safety: 10 }] };
  db.results = [
    { date: '2026-10-19', process: 'B', item: 'X', qty: 20, workers: 1, hours: 4 },  // 완성 20, 5개/인시
    { date: '2026-10-19', process: 'A', item: 'X', qty: 30, workers: 1, hours: 3 },  // 10개/인시, 재공 10
    { date: '2026-09-01', process: 'B', item: 'X', qty: 50, workers: null, hours: null } // 재고 기준일 전 → 재고 계산 제외
  ];
  db.deliveries = [{ customer: 'C1', poNo: 'P1', item: 'X', date: '2026-10-19', qty: 30 }];
  db.orders = [
    { id: 'p1', customer: 'C1', poNo: 'P1', item: 'X', dueDate: '2026-10-19', qty: 30 },
    { id: 'p2', customer: 'C1', poNo: 'P2', item: 'X', dueDate: '2026-10-22', qty: 50 },
    { id: 'p3', customer: 'C1', poNo: 'P3', item: 'X', dueDate: '2026-10-26', qty: 70 }
  ];
  return db;
}
test('재고 = 기초재고 + 완성 공정 실적 − 납품 (재고 기준일 전 실적은 빼고)', () => {
  const res = L.analyze(tinyDb());
  const x = res.items[0];
  assert.equal(res.finish, 'B');
  assert.deepEqual([x.opening, x.prod, x.ship, x.onHand], [100, 20, 30, 90]);
});
test('일자별 예상재고 · 첫 부족일 · 결품 예상일 · 긴급 판정', () => {
  const res = L.analyze(tinyDb());
  const x = res.items[0];
  const at = Object.fromEntries(x.daily.map((d) => [d.date, d.stock]));
  assert.equal(at['2026-10-20'], 90);
  assert.equal(at['2026-10-22'], 40);
  assert.equal(at['2026-10-26'], -30);
  assert.equal(x.firstBelow, '2026-10-26');
  assert.equal(x.firstNeg, '2026-10-26');
  assert.equal(x.status, '긴급');           // 6일 뒤 ≤ 7일
  assert.equal(x.shortQty, 40);             // 안전재고 10 − 최저 −30
  const later = L.analyze(tinyDb({ urgentDays: 3 })).items[0];
  assert.equal(later.status, '결품 예상');
});
test('예상 생산(최근 평균 완성 실적) 반영 — 근무일에만 더함', () => {
  const res = L.analyze(tinyDb({ useRunRate: true, runRateDays: 10 }));
  const x = res.items[0];
  assert.equal(x.runRate, 2);                  // 최근 10근무일 완성 20 → 2개/근무일
  const at = Object.fromEntries(x.daily.map((d) => [d.date, d.stock]));
  assert.equal(at['2026-10-22'], 90 + 2 * 2 - 50); // 21·22일 근무일
  assert.equal(at['2026-10-26'], 44 + 2 * 2 - 70);  // 23(금)·26(월) 근무일, 24·25 주말 제외
});
test('생산진도율 — 출하 완료 + 완성재고를 납기 빠른 발주부터, 예상 충당일', () => {
  const res = L.analyze(tinyDb());
  const by = Object.fromEntries(res.orders.map((o) => [o.poNo, o]));
  assert.equal(by.P1.status, '출하 완료'); assert.equal(by.P1.progress, 1);
  assert.equal(by.P2.covered, 50); assert.equal(by.P2.status, '재고 확보');
  assert.equal(by.P3.covered, 40); assert.equal(by.P3.uncovered, 30);
  assert.equal(by.P3.progress, 40 / 70);
  assert.equal(by.P3.eta, '2026-11-10');     // 2개/근무일 × 15근무일 = 30
  assert.equal(by.P3.status, '지연 우려');
  assert.equal(res.items[0].progress, (30 + 50 + 40) / 150);
});
test('공정 부하 — 필요 인시(재공 빼고) · 가용 인시 · 판정', () => {
  const res = L.analyze(tinyDb({ slackPct: 10 }));
  const A = res.load.find((l) => l.process === 'A'), B = res.load.find((l) => l.process === 'B');
  // 필요 수량 = 미출하 120 + 안전 10 − 현재고 90 = 40
  assert.equal(B.reqQty, 40); assert.equal(B.reqHours, 8);   // 5개/인시
  assert.equal(A.wip.X, 10);                                  // A 30 − B 20
  assert.equal(A.reqQty, 30); assert.equal(A.reqHours, 3);   // 10개/인시
  assert.equal(B.workdays, 8); assert.equal(B.capHours, 64);
  assert.equal(B.level, '적정');           // 12.5% ≥ 여유 기준 10%
  assert.equal(A.level, '여유');           // 3 / 64 = 4.7%
});
test('공정 부하 — 가용 인시가 모자라면 「투입 늘리기」와 추가 인원', () => {
  const db = tinyDb();
  db.settings.processes[1].shiftHours = 1;   // B: 하루 1인시
  const B = L.analyze(db).load.find((l) => l.process === 'B');
  assert.equal(B.level, '투입 늘리기');
  assert.equal(B.worst.date, '2026-10-26');  // 4근무일 4인시에 8인시 필요 → 200%
  assert.equal(B.worst.ratio, 2);
  assert.equal(B.shortHours, 4);
  assert.equal(B.addPeople, 1);              // 4인시 ÷ (4일 × 1시간)
  const res = L.analyze(db);
  assert.ok(res.alerts.some((a) => a.kind === 'load' && a.process === 'B' && a.level === '긴급'));
});
test('설정 표준(개/인시)이 실적 평균보다 먼저', () => {
  const db = tinyDb();
  db.settings.processes[1].stdRate = 10;
  const B = L.analyze(db).load.find((l) => l.process === 'B');
  assert.equal(B.reqHours, 4);
});

// ── 공정 실적 분석 ─────────────────────────────────
test('공정 능률 — 최근 구간을 그 앞 실적 평균과 비교, 일 목표 달성률', () => {
  const db = L.emptyDb();
  db.settings = Object.assign(L.defaultSettings(), { baseDate: '2026-10-20', effDays: 3, processes: [{ name: '용접', headcount: 2, shiftHours: 8, dailyTarget: 40 }] });
  db.results = [
    { date: '2026-10-14', process: '용접', item: 'A', qty: 40, workers: 2, hours: 8 },  // 2.5
    { date: '2026-10-15', process: '용접', item: 'A', qty: 40, workers: 2, hours: 8 },  // 2.5
    { date: '2026-10-16', process: '용접', item: 'A', qty: 24, workers: 2, hours: 8 },  // 1.5 (최근)
    { date: '2026-10-20', process: '용접', item: 'A', qty: 32, workers: 2, hours: 8 }   // 2.0 (최근, 기준일 포함)
  ];
  const res = L.analyze(db);
  const p = res.perf[0];
  assert.equal(p.stdRate, 2.5);
  assert.equal(p.recentFrom, '2026-10-16');   // 기준일 포함 최근 3근무일 = 16·19·20
  assert.equal(p.recentDays, 2);
  assert.equal(p.recentRate, 1.75);           // (24 + 32) / 32
  assert.equal(p.recentEff, 0.7);
  assert.equal(p.days.find((d) => d.date === '2026-10-16').targetAch, 0.6);
  assert.ok(res.alerts.some((a) => a.kind === 'eff' && a.process === '용접'));
});

// ── 가상 샘플: 엑셀로 쓰고 다시 읽어 끝까지 ────────
function loadSampleViaXlsx() {
  const s = Sample.build();
  const db = L.emptyDb(); db.settings = s.settings;
  for (const f of s.files) {
    const wb = XLSX.utils.book_new();
    const hr = L.findHeaderRow(f.aoa);
    const aoa = f.aoa.map((row, i) => i <= hr ? row : row.map((v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T00:00:00') : v)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), f.sheetName);
    const back = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellDates: true });
    const rows = XLSX.utils.sheet_to_json(back.Sheets[back.SheetNames[0]], { header: 1, raw: true, defval: null });
    const h = L.findHeaderRow(rows), kind = L.detectDataset(rows[h], f.fileName);
    assert.equal(kind, f.kind, f.fileName);
    const r = L.mapRows(rows, h, L.guessMapping(rows[h], kind), kind, { customer: L.customerFromFileName(f.fileName), stockDate: L.guessDateFromText(rows, h, f.fileName) });
    if (kind === 'stock') db.stock = L.buildStock(r.rows, '', f.fileName);
    if (kind === 'orders') db.orders = L.mergeOrders(db.orders, r.rows, f.fileName).list;
    if (kind === 'deliveries') db.deliveries = L.mergeDeliveries(db.deliveries, r.rows, f.fileName).list;
    if (kind === 'results') db.results = L.mergeResults(db.results, r.rows).list;
  }
  db.results = L.mergeResults(db.results, s.entries).list;
  return { s, db };
}
const { s: SAMPLE, db: SDB } = loadSampleViaXlsx();
const SRES = L.analyze(SDB);
test('샘플 — 6개 파일 모두 읽힘, 재고 기준일·고객사 채움', () => {
  assert.equal(SDB.stock.date, '2026-10-01');
  assert.equal(SDB.stock.rows.length, 8);
  assert.deepEqual([...new Set(SDB.orders.map((o) => o.customer))].sort(), ['고객사A', '고객사B', '고객사C']);
  assert.equal(SDB.orders.length, SAMPLE.orders.length);
  assert.equal(SDB.deliveries.length, SAMPLE.deliveries.length);
  assert.equal(SDB.results.length, SAMPLE.results.length);
  assert.equal(SRES.warnings.length, 0, JSON.stringify(SRES.warnings));
});
test('샘플 심어 둔 ① — SMP-F103 만 다음 주 결품 예상(긴급)', () => {
  const bad = SRES.items.filter((r) => r.status !== '정상');
  assert.deepEqual(bad.map((r) => r.item), ['SMP-F103']);
  const f = bad[0];
  assert.equal(f.status, '긴급');
  assert.equal(L.mondayOf(f.firstNeg), L.addDays(L.mondayOf(SRES.base), 7)); // 다음 주
  assert.equal(SRES.alerts[0].item, 'SMP-F103');
});
test('샘플 심어 둔 ② — 용접만 투입 늘리기 + 최근 능률 저하, 절단은 여유', () => {
  const lv = Object.fromEntries(SRES.load.map((l) => [l.process, l.level]));
  assert.equal(lv['용접'], '투입 늘리기');
  assert.notEqual(lv['조립'], '투입 늘리기');
  assert.notEqual(lv['도장'], '투입 늘리기');
  assert.equal(lv['절단'], '여유');
  assert.deepEqual(SRES.kpi.lowEff, ['용접']);
  const w = SRES.perf.find((p) => p.process === '용접');
  assert.ok(w.recentEff > 0.65 && w.recentEff < 0.85, String(w.recentEff));
});
test('샘플 — 발주번호 없는 고객사C 도 납품이 납기 순으로 붙음(남는 납품 없음)', () => {
  const c = SRES.orders.filter((o) => o.customer === '고객사C' && o.dueDate < SRES.base);
  assert.ok(c.length > 0);
  assert.ok(c.every((o) => o.status === '출하 완료'), c.map((o) => o.status).join(','));
});

// ── AI 프롬프트 ────────────────────────────────────
test('AI 프롬프트 — 품번·고객사를 별칭으로 가리고, 답은 되돌림', () => {
  const al = { items: L.assignAliases({}, SRES.items.map((r) => r.item), L.ITEM_ALIAS), customers: L.assignAliases({}, ['고객사A', '고객사B', '고객사C'], L.CUST_ALIAS) };
  const info = L.buildAiPrompt(SRES, { aliases: al });
  assert.equal(info.leaks.length, 0);
  for (const it of SAMPLE.files[0].aoa.slice(2).map((r) => r[0])) assert.ok(!info.prompt.includes(it), it);
  assert.ok(!/고객사[ABC]/.test(info.prompt));
  assert.ok(info.prompt.includes(al.items['SMP-F103']));
  assert.ok(info.prompt.includes('용접'));
  const ans = al.items['SMP-F103'] + ' 먼저, ' + al.customers['고객사B'] + ' 와 협의. 품목 3개 확인.';
  assert.equal(L.unmaskText(ans, al), 'SMP-F103 먼저, 고객사B 와 협의. 품목 3개 확인.');
  const open = L.buildAiPrompt(SRES, { maskItems: false, maskCustomers: false });
  assert.ok(open.prompt.includes('SMP-F103'));
});
test('별칭은 한 번 정하면 그대로(새 품번만 다음 번호)', () => {
  const a = L.assignAliases({}, ['B', 'A'], '품목');
  assert.deepEqual(a, { A: '품목1', B: '품목2' });
  assert.deepEqual(L.assignAliases(a, ['C', 'A'], '품목'), { A: '품목1', B: '품목2', C: '품목3' });
});

// ── 내보내기·저장 ──────────────────────────────────
test('엑셀 내보내기 시트와, 실적 표준 형식은 다시 가져오면 생산실적으로 읽힘', () => {
  const sh = L.exportSheets(SRES, SDB);
  assert.deepEqual(Object.keys(sh), ['알림', '재고과부족', '일자별예상재고', '발주진도', '공정부하', '공정실적', '생산실적(표준형식)', '발주서(원본)', '납품이력(원본)', '재고현황(원본)']);
  const rs = sh['생산실적(표준형식)'];
  assert.equal(rs.length - 1, SDB.results.length);
  assert.equal(L.detectDataset(rs[0], '내보낸파일.xlsx'), 'results');
  const back = L.mapRows(rs, 0, L.guessMapping(rs[0], 'results'), 'results');
  assert.equal(L.mergeResults(SDB.results, back.rows).added, 0);
  assert.ok(L.toCsv([['a,b', 1]]).startsWith('﻿"a,b",1'));
});
test('저장 형식 복원 — 망가진 값은 기본값으로', () => {
  const db = L.restoreDb({ results: 'x', settings: { horizonDays: 'abc', processes: [{ name: '' }, { name: '용접', headcount: '3' }] }, maskItems: false });
  assert.deepEqual(db.results, []);
  assert.equal(db.settings.horizonDays, 21);
  assert.deepEqual(db.settings.processes.map((p) => [p.name, p.headcount]), [['용접', 3]]);
  assert.equal(db.maskItems, false); assert.equal(db.maskCustomers, true);
  assert.equal(L.restoreDb(null).results.length, 0);
});
test('공유 글에 긴급·경고 알림이 들어감', () => {
  const t = L.shareText(SRES);
  assert.match(t, /SMP-F103/);
  assert.match(t, /투입 늘리기 필요 공정: 용접/);
});

console.log('\n' + passed + '개 통과' + (process.exitCode ? ' (실패 있음)' : ''));
