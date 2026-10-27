// 실행: node test/logic.test.mjs   (의존성 없음 — vendor 의 SheetJS 만 씀)
// 2차(2026-10-21): 실제 재고 체크·포털 발주서 양식을 받아, 같은 모양의 가짜 표와 손으로 계산한 작은 사례·가상 샘플로 검사합니다(실제 값은 넣지 않음).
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

// ── 2차: 실제 양식 모양(값은 가짜) ─────────────────
// 현장 재고 체크 일일 시트 — 체크시간 칸 · 머리행(모델 | 출하 | 완성 | 뒤 공정 → 앞 공정 | 투입 누계) · 합계 · 오른쪽 비교 표
function checkAoa(dateText, rows, extraRight) {
  const head = [null, '모델', '출하', '완성', '도킹', '가공', 'MT', '사상', '로봇', '가접'];
  if (extraRight) head.push(null, '모델', '완성재고 보유', null, new Date(2026, 9, 19), '10/17 아침', '차이');
  return [[], [null, '체크시간', dateText, '금일 출하분\n제외'], [null, null, null, null, null, null, null, null, null, null, null, null, null, null, '가접'], head]
    .concat(rows.map((r) => [null].concat(r)))
    .concat([[null, '합계', null, 1, 2, 3, 4, 5, 6, null]]);
}
const FLOW = ['가접', '로봇', '사상', 'MT', '가공', '도킹'];
test('재고 체크 시트 읽기 — 체크시간·머리행·빈 칸=0·투입 누계·오른쪽 비교 표 무시', () => {
  //          모델     출하  완성  도킹 가공  MT   사상 로봇 가접(누계)
  const aoa = checkAoa('2026-10-19\n07시 30분', [['A-1', 100, 2, 3, null, null, 1, 4, 110], ['B-2', 50, null, 2, 1, null, null, null, 53]], true);
  const s = L.parseCheckSheet(aoa, '2026.10.19');
  assert.equal(s.date, '2026-10-19'); assert.equal(s.minutes, 450);
  assert.deepEqual(s.flow, FLOW);
  assert.equal(s.cumFirst, true);
  assert.deepEqual(s.rows.map((r) => r.item), ['A-1', 'B-2']);
  assert.deepEqual(s.rows[0].wip, { 도킹: 3, 가공: 0, MT: 0, 사상: 1, 로봇: 4, 가접: 0 });
  assert.equal(s.rows[0].started, 110);
  // 공정을 끝낸 누계 = 출하 + 완성 + 뒤 공정 재공
  assert.equal(L.checkDone(s.rows[0], s.flow, '도킹'), 102);
  assert.equal(L.checkDone(s.rows[0], s.flow, '로봇'), 106);
  assert.equal(L.checkDone(s.rows[0], s.flow, '가접'), 110);
  // 옛 시트: 「106완」「86중」 같은 글자, 체크시간 없이 시트 이름 날짜
  const old = [[], [null, '체크시간', null], [], [null, '모델', '출하', '완성', '도킹', '가공', 'MT', '사상', '로봇', '가접'], [null, 'C', 75, 6, null, null, null, 2, 2, '86중']];
  const o = L.parseCheckSheet(old, '2026.02.06 08시');
  assert.equal(o.date, '2026-02-06'); assert.equal(o.minutes, 480);
  assert.equal(o.rows[0].started, 86); assert.equal(o.rows[0].wip['가접'], 1);
  assert.equal(L.checkNum('#VALUE!'), null); assert.equal(L.checkNum(null), 0); assert.equal(L.checkNum('106완'), 106);
});
test('재고 체크 통합문서 — 빈 양식·주차 시트·값 없는 시트는 건너뛰고, 같은 날은 이른 시각', () => {
  const sheets = [
    { name: '일일양식', aoa: checkAoa('', [['A-1', null, null, null, null, null, null, null, null]]) },
    { name: '43주차', aoa: [[], [], [null, '날짜', '주차'], [null, new Date(2026, 9, 19), 43], [], [], [], [null, '구분', null, '월'], [null, '가접', '실적']] },
    { name: '2026.10.20', aoa: checkAoa('2026-10-20\n07시 30분', [['A-1', 102, 1, 3, 0, 0, 2, 4, 112]]) },
    { name: '2026.10.19.1600', aoa: checkAoa('2026-10-19\n16시', [['A-1', 101, 1, 3, 0, 0, 2, 4, 111]]) },
    { name: '2026.10.19', aoa: checkAoa('2026-10-19\n07시 30분', [['A-1', 100, 2, 3, 0, 0, 1, 4, 110]]) },
    { name: '2026.10.16', aoa: checkAoa('', [['A-1', null, null, null, null, null, null, null, null]]) }
  ];
  const b = L.parseCheckBook(sheets);
  assert.deepEqual(b.snaps.map((s) => s.sheet), ['2026.10.19', '2026.10.20']);
  assert.deepEqual(b.skipped.map((s) => s.sheet).sort(), ['2026.10.16', '2026.10.19.1600', '43주차', '일일양식'].sort());
  // 두 체크의 차이 = 그 사이 공정 실적(앞 날짜로). 19일 → 20일: 가접 2, 로봇 2, 사상 1, MT 1, 가공 1, 도킹 1, 출하 2
  const d = L.resultsFromChecks(b.snaps);
  const by = Object.fromEntries(d.results.map((r) => [r.process, r.qty]));
  assert.deepEqual(by, { 가접: 2, 로봇: 2, 사상: 1, MT: 1, 가공: 1, 도킹: 1 });
  assert.ok(d.results.every((r) => r.date === '2026-10-19' && r.source === '재고체크' && r.workers === null));
  assert.deepEqual(d.ships, [{ date: '2026-10-19', item: 'A-1', qty: 2 }]);
  // 출하 누계가 줄면(정정·열 밀림) 0 으로 두고 알려 줌
  const bad = L.resultsFromChecks([b.snaps[0], Object.assign({}, b.snaps[1], { rows: [Object.assign({}, b.snaps[1].rows[0], { ship: 0, stock: 103 })] })]);
  assert.ok(bad.drops.some((x) => x.what === '출하' && x.diff === -100));
});
test('재고 체크 → 재고(완성)·공정 재공, 양식 모양 표로 되돌려 쓰면 다시 같은 값', () => {
  const s = L.parseCheckSheet(checkAoa('2026-10-19\n07시 30분', [['A-1', 100, 2, 3, null, null, 1, 4, 110]]), 'x');
  const st = L.stockFromCheck(s, 'f.xlsx');
  assert.equal(st.date, '2026-10-19'); assert.equal(st.source, 'check');
  assert.deepEqual(st.rows.map((r) => [r.item, r.stock, r.wip['로봇']]), [['A-1', 2, 4]]);
  assert.deepEqual(st.unknownWip, ['가접']);
  const back = L.parseCheckSheet(L.checkSheetAoa(s, FLOW), '');
  assert.equal(back.date, '2026-10-19'); assert.equal(back.minutes, 450);
  assert.deepEqual(back.rows, s.rows);
});
test('재고 체크 입력 화면 값 → 체크(맨 앞 공정 누계는 자동), 잘못된 칸은 칸마다', () => {
  const v = L.buildCheck({ date: '2026-10-20', time: '07:30', vals: { 'a-1': { ship: '100', stock: '2', 도킹: '3', 가공: '', MT: '', 사상: '1', 로봇: '4' }, 'B': {} } }, FLOW);
  assert.equal(v.ok, true);
  assert.equal(v.snap.minutes, 450);
  assert.deepEqual(v.snap.rows.map((r) => [r.item, r.started, r.wip['가공']]), [['A-1', 110, 0]]);
  const bad = L.buildCheck({ date: '', vals: { A: { ship: '1.5' } } }, FLOW);
  assert.equal(bad.ok, false); assert.ok(bad.errors.date); assert.ok(bad.errors['A|ship']);
  const m = L.mergeChecks([v.snap], [Object.assign({}, v.snap, { minutes: 480 })]);
  assert.equal(m.list.length, 1); assert.equal(m.replaced, 1);
});
test('포털(SRM) 납입지시 양식 — 늘 빈 「납품예정일」 대신 「납기요청일시」, 수량은 「납입지시수량」', () => {
  const head = ['No', '수주번호', '수주항번', '납입지시번호', '납입지시항번', '납기요청일시', '납품예정일', '납품서 생성가능일', '자재코드', '자재명', '수주수량', '납입지시수량', '납품수량', '납품처', '모델'];
  const aoa = [head,
    [1, 'SO1', '00001', 'DI1', '000000001', '2026-10-22 13:00:00', '', new Date(2026, 9, 21), 'P-1', '프레임', 2, 1, 0, '고객사A 1공장', 'X'],
    [2, 'SO1', '00001', 'DI1', '000000002', '2026-10-22 13:00:00', '', new Date(2026, 9, 21), 'P-1', '프레임', 2, 1, 1, '고객사A 1공장', 'X'],
    [3, 'SO2', '00001', 'DI2', '000000003', '2026-10-23 13:00:00', '', new Date(2026, 9, 22), 'P-2', '커버', 1, 1, 0, '고객사A 1공장', 'X']];
  assert.equal(L.detectDataset(head, '1. 고객사 발주서.xlsx'), 'orders');
  assert.equal(L.customerFromFileName('1. 고객사 발주서.xlsx'), '');
  const noRows = L.guessMapping(head, 'orders');
  assert.equal(head[noRows.dueDate], '납기요청일시');
  const map = L.guessMapping(head, 'orders', aoa.slice(1));
  assert.deepEqual(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, head[v]])),
    { customer: '납품처', poNo: '납입지시번호', poLine: '납입지시항번', item: '자재코드', name: '자재명', dueDate: '납기요청일시', qty: '납입지시수량', doneQty: '납품수량' });
  // 비어 있는 열은 연결하지 않음 — 납기 동의어에 「납품예정일」만 있는 양식
  const h2 = ['품번', '납품예정일', '납기', '수량'];
  assert.equal(L.guessMapping(h2, 'orders', [['A', '', '2026-10-22', 1]]).dueDate, 2);
  const r = L.mapRows(aoa, 0, map, 'orders');
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.rows.map((o) => [o.item, o.dueDate, o.qty, o.doneQty]), [['P-1', '2026-10-22', 1, 0], ['P-1', '2026-10-22', 1, 1], ['P-2', '2026-10-23', 1, 0]]);
  // 항번이 있으면 행마다 따로, 항번 열을 빼면 같은 발주번호·품번·납기 행은 더해 한 발주로
  assert.equal(L.mergeOrders([], r.rows, 'f').list.length, 3);
  const noLine = r.rows.map((o) => Object.assign({}, o, { poLine: '' }));
  const m = L.mergeOrders([], noLine, 'f');
  assert.equal(m.list.length, 2); assert.equal(m.list[0].qty, 2); assert.equal(m.list[0].doneQty, 1);
  // 기납품수량은 이미 나간 것으로
  const a = L.allocateDeliveries(m.list, []);
  assert.equal(a.orders.find((o) => o.item === 'P-1').shipped, 1);
});
test('발주 품번 → 재고 모델 연결 — 세트(가장 큰 값)·합계, 대당 개수', () => {
  const orders = [
    { customer: 'C', item: 'P-L', dueDate: '2026-10-22', qty: 3 },
    { customer: 'C', item: 'P-R', dueDate: '2026-10-22', qty: 2 },
    { customer: 'C', item: 'P-BOLT', dueDate: '2026-10-22', qty: 8 },
    { customer: 'C', item: 'P-X', dueDate: '2026-10-22', qty: 5 }
  ];
  const links = [{ part: 'P-L', model: 'M1', perUnit: 1 }, { part: 'P-R', model: 'M1', perUnit: 1 }, { part: 'P-BOLT', model: 'M1', perUnit: 4 }];
  const set = L.applyLinks(orders, links, 'set', 'dueDate');
  assert.deepEqual(set.map((o) => [o.item, o.qty]), [['P-X', 5], ['M1', 3]]);
  const sum = L.applyLinks(orders, links, 'sum', 'dueDate');
  assert.equal(sum.find((o) => o.item === 'M1').qty, 7); // 3 + 2 + 8/4
  assert.equal(L.applyLinks(orders, [], 'set', 'dueDate').length, 4);
});
test('안전재고 산식 — 평균 일 출하대수 = 월 물량 ÷ 근무일수, 안전재고 = 평균 × 리드타임(올림)', () => {
  const st = L.mergeSettings({ baseDate: '2026-10-20' });
  const orders = [{ item: 'M1', dueDate: '2026-10-05', qty: 30 }, { item: 'M1', dueDate: '2026-10-28', qty: 14 }, { item: 'M2', dueDate: '2026-11-02', qty: 9 }];
  const d = L.monthlyDemand(orders, st, '2026-10-20');
  assert.equal(d.month, '2026-10'); assert.equal(d.calWorkdays, 22); assert.equal(d.workdays, 22);
  assert.equal(d.qty.M1, 44); assert.equal(d.avg.M1, 2); assert.equal(d.qty.M2, undefined);
  assert.equal(d.partial, false);
  assert.equal(L.safetyQty(2, 1.5), 3); assert.equal(L.safetyQty(2.2, 1), 3); assert.equal(L.safetyQty(0, 2), null);
  // 근무일수·월 물량 직접 입력이 먼저
  const d2 = L.monthlyDemand(orders, L.mergeSettings({ monthWorkdays: 20, monthQty: { m1: 60 } }), '2026-10-20');
  assert.equal(d2.avg.M1, 3); assert.equal(d2.src.M1, '설정');
  // 한 달 일부만 있으면 표시
  assert.equal(L.monthlyDemand([{ item: 'M1', dueDate: '2026-10-21', qty: 5 }, { item: 'M1', dueDate: '2026-10-30', qty: 5 }], st, '2026-10-20').partial, true);
});
test('안전재고 산식으로 완성재고·공정 재공 과부족 판정과 알림', () => {
  const db = L.emptyDb();
  db.settings = L.mergeSettings({
    baseDate: '2026-10-20', horizonDays: 10, useRunRate: false, finishLeadDays: 2,
    processes: [{ name: '가접', headcount: 1, shiftHours: 8 }, { name: '로봇', headcount: 1, shiftHours: 8, leadDays: 1 }, { name: '도킹', headcount: 1, shiftHours: 8, leadDays: 2 }]
  });
  // 10월 발주 M1 = 44대 → 평균 2대/일 → 완성 안전재고 4, 로봇 2, 도킹 4
  db.orders = [{ id: 'a', customer: 'C', item: 'P-1', dueDate: '2026-10-01', qty: 40, doneQty: 40 }, { id: 'b', customer: 'C', item: 'P-1', dueDate: '2026-10-23', qty: 4 }];
  db.settings.itemLinks = [{ part: 'P-1', model: 'M1', perUnit: 1 }];
  const snap = { date: '2026-10-20', minutes: 450, sheet: 's', flow: ['가접', '로봇', '도킹'], cumFirst: true, rows: [{ item: 'M1', ship: 40, stock: 5, wip: { 가접: 0, 로봇: 3, 도킹: 1 }, started: 49 }] };
  db.checks = [snap]; db.stock = L.stockFromCheck(snap, 'f');
  const res = L.analyze(db);
  const x = res.items.find((r) => r.item === 'M1');
  assert.equal(x.avgDaily, 2); assert.equal(x.safety, 4); assert.equal(x.safetySrc, '산식');
  assert.equal(x.onHand, 5); assert.equal(x.status, '안전재고 미달'); // 23일 4대 나가면 1 < 4
  const b = Object.fromEntries(res.buffers.map((r) => [r.process, r]));
  assert.equal(b['로봇'].safety, 2); assert.equal(b['로봇'].now, 3); assert.equal(b['로봇'].level, '적정');
  assert.equal(b['도킹'].safety, 4); assert.equal(b['도킹'].now, 1); assert.equal(b['도킹'].level, '부족(절반 이하)');
  assert.equal(res.buffers.some((r) => r.process === '가접'), false); // 리드타임 없음
  assert.ok(res.alerts.some((a) => a.kind === 'buffer' && a.process === '도킹' && a.level === '경고' && /로봇/.test(a.detail)));
  // 체크 뒤 실적: 로봇 2대 끝냄 → 로봇 재공 3 − 2 = 1, 도킹 재공 1 + 2 = 3
  db.results = [{ date: '2026-10-20', process: '로봇', item: 'M1', qty: 2, workers: 1, hours: 4 }];
  const b2 = Object.fromEntries(L.analyze(db).buffers.map((r) => [r.process, r]));
  assert.equal(b2['로봇'].now, 1); assert.equal(b2['도킹'].now, 3);
  // 공정 부하의 재공은 재고 체크의 뒤 공정 열에서 — 로봇을 지나 완성 전 = 도킹 열
  assert.equal(L.analyze(db).load.find((l) => l.process === '로봇').wip.M1, 1 + 2);
});
test('재고 체크 차이 실적은 같은 날·같은 공정에 직접 넣은 실적이 있으면 빠짐', () => {
  const db = L.emptyDb();
  db.settings = L.mergeSettings({ baseDate: '2026-10-21', processes: [{ name: 'A', headcount: 1, shiftHours: 8 }, { name: 'B', headcount: 1, shiftHours: 8 }] });
  db.results = [
    { date: '2026-10-19', process: 'A', item: 'X', qty: 5, workers: null, hours: null, source: '재고체크' },
    { date: '2026-10-19', process: 'A', item: 'X', qty: 4, workers: 1, hours: 4, source: '입력' },
    { date: '2026-10-19', process: 'B', item: 'X', qty: 3, workers: null, hours: null, source: '재고체크' }
  ];
  const res = L.analyze(db);
  assert.equal(res.derived, 1);
  assert.equal(res.perf.find((p) => p.process === 'A').totalQty, 4);
  assert.equal(res.perf.find((p) => p.process === 'B').totalQty, 3);
});

// ── 가상 샘플: 실제 양식 모양 엑셀로 쓰고 다시 읽어 끝까지 ────────
function toSheets(f) {
  const wb = XLSX.utils.book_new();
  for (const sh of f.sheets || [{ name: f.sheetName, aoa: f.aoa }]) {
    const hr = f.sheets ? -1 : L.findHeaderRow(sh.aoa);
    const aoa = sh.aoa.map((row, i) => i <= hr ? row : row.map((v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T00:00:00') : v)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), sh.name);
  }
  const back = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellDates: true });
  return back.SheetNames.map((n) => ({ name: n, aoa: XLSX.utils.sheet_to_json(back.Sheets[n], { header: 1, raw: true, defval: null }) }));
}
function loadSampleViaXlsx() {
  const s = Sample.build();
  const db = L.emptyDb(); db.settings = L.mergeSettings(s.settings);
  for (const f of s.files) {
    const sheets = toSheets(f);
    if (f.kind === 'check') {
      assert.ok(sheets.some((x) => L.isCheckSheet(x.aoa)));
      const b = L.parseCheckBook(sheets);
      db.checks = b.snaps; db.stock = L.stockFromCheck(b.snaps[b.snaps.length - 1], f.fileName);
      db.results = L.mergeResults(db.results, L.resultsFromChecks(b.snaps).results).list;
      continue;
    }
    const rows = sheets[0].aoa;
    assert.equal(L.isCheckSheet(rows), false, f.fileName);
    const h = L.findHeaderRow(rows), kind = L.detectDataset(rows[h], f.fileName);
    assert.equal(kind, f.kind, f.fileName);
    const r = L.mapRows(rows, h, L.guessMapping(rows[h], kind, rows.slice(h + 1, h + 51)), kind, { customer: L.customerFromFileName(f.fileName) });
    assert.equal(r.errors.filter((e) => e.code !== 'bad_value_optional').length, 0, f.fileName);
    if (kind === 'orders') db.orders = L.mergeOrders(db.orders, r.rows, f.fileName).list;
    if (kind === 'results') db.results = L.mergeResults(db.results, r.rows).list;
  }
  db.results = L.mergeResults(db.results, s.entries).list;
  return { s, db };
}
const { s: SAMPLE, db: SDB } = loadSampleViaXlsx();
const SRES = L.analyze(SDB);
test('샘플 — 재고 체크 22일·발주 433행·실적 모두 읽힘, 자료 점검 알림 없음', () => {
  assert.equal(SDB.checks.length, SAMPLE.snaps.length);
  assert.equal(SDB.stock.date, '2026-10-20');
  assert.equal(SDB.stock.rows.length, 5);
  assert.equal(SDB.orders.length, SAMPLE.orderRows.length);
  assert.deepEqual([...new Set(SDB.orders.map((o) => o.customer))], ['고객사A 1공장']);
  assert.equal(SAMPLE.shortShip.length, 0);
  assert.equal(SRES.warnings.length, 0, JSON.stringify(SRES.warnings));
});
test('샘플 — 재고 체크 차이로 만든 공정 실적이 실제 공정 실적과 같음(그래서 모두 빠짐)', () => {
  const der = SDB.results.filter((r) => r.source === '재고체크');
  const key = (r) => [r.date, r.process, r.item, r.qty].join('|');
  assert.deepEqual(der.map(key).sort(), SAMPLE.results.map(key).sort());
  assert.equal(SRES.derived, der.length);
});
test('샘플 심어 둔 ② — SMP-K30B 만 다음 주 결품(긴급), 세트 연결로 대수 계산', () => {
  const bad = SRES.items.filter((r) => r.status !== '정상');
  assert.deepEqual(bad.map((r) => r.item), ['SMP-K30B']);
  const f = bad[0];
  assert.equal(f.status, '긴급');
  assert.equal(L.mondayOf(f.firstNeg), L.addDays(L.mondayOf(SRES.base), 7));
  assert.equal(f.monthQty, 3 * 22 + 14);   // 좌·우 두 품번이지만 세트라 대수는 한 번
  assert.equal(f.safetySrc, '산식');
  assert.equal(SRES.alerts[0].item, 'SMP-K30B');
});
test('샘플 심어 둔 ① — 로봇만 투입 늘리기 + 최근 능률 저하, K30B 뒤 공정 재공 부족', () => {
  const lv = Object.fromEntries(SRES.load.map((l) => [l.process, l.level]));
  assert.equal(lv['로봇'], '투입 늘리기');
  for (const p of ['가접', '사상', 'MT', '가공', '도킹']) assert.notEqual(lv[p], '투입 늘리기', p);
  assert.equal(lv['MT'], '여유');
  assert.deepEqual(SRES.kpi.lowEff, ['로봇']);
  const w = SRES.perf.find((p) => p.process === '로봇');
  assert.ok(w.recentEff > 0.65 && w.recentEff < 0.85, String(w.recentEff));
  const short = SRES.buffers.filter((b) => /^부족/.test(b.level));
  assert.deepEqual([...new Set(short.map((b) => b.item))], ['SMP-K30B']);
  assert.deepEqual(short.map((b) => b.process), ['사상', 'MT', '가공', '도킹']);
  assert.equal(SRES.buffers.find((b) => b.process === '로봇' && b.item === 'SMP-K30B').level, '많음');
});
test('샘플 — 기납품수량이 있는 지난 납기 발주는 출하 완료', () => {
  const past = SRES.orders.filter((o) => o.dueDate < SRES.base);
  assert.ok(past.length > 0);
  assert.ok(past.every((o) => o.status === '출하 완료'), [...new Set(past.map((o) => o.status))].join(','));
});

// ── AI 프롬프트 ────────────────────────────────────
test('AI 프롬프트 — 품번·고객사를 별칭으로 가리고, 답은 되돌림', () => {
  const al = { items: L.assignAliases({}, SRES.items.map((r) => r.item), L.ITEM_ALIAS), customers: L.assignAliases({}, SRES.orders.map((o) => o.customer), L.CUST_ALIAS) };
  const info = L.buildAiPrompt(SRES, { aliases: al });
  assert.equal(info.leaks.length, 0);
  for (const it of SRES.items.map((r) => r.item)) assert.ok(!info.prompt.includes(it), it);
  assert.ok(!/고객사A/.test(info.prompt));
  assert.ok(info.prompt.includes(al.items['SMP-K30B']));
  assert.ok(info.prompt.includes('로봇'));
  assert.ok(info.prompt.includes('공정 안전재고'));
  const ans = al.items['SMP-K30B'] + ' 먼저, ' + al.customers['고객사A 1공장'] + ' 와 협의. 품목 3개 확인.';
  assert.equal(L.unmaskText(ans, al), 'SMP-K30B 먼저, 고객사A 1공장 와 협의. 품목 3개 확인.');
  const open = L.buildAiPrompt(SRES, { maskItems: false, maskCustomers: false });
  assert.ok(open.prompt.includes('SMP-K30B'));
});
test('별칭은 한 번 정하면 그대로(새 품번만 다음 번호)', () => {
  const a = L.assignAliases({}, ['B', 'A'], '품목');
  assert.deepEqual(a, { A: '품목1', B: '품목2' });
  assert.deepEqual(L.assignAliases(a, ['C', 'A'], '품목'), { A: '품목1', B: '품목2', C: '품목3' });
});

// ── 내보내기·저장 ──────────────────────────────────
test('엑셀 내보내기 시트와, 실적 표준 형식은 다시 가져오면 생산실적으로 읽힘', () => {
  const sh = L.exportSheets(SRES, SDB);
  assert.deepEqual(Object.keys(sh), ['알림', '재고과부족', '일자별예상재고', '발주진도', '공정부하', '공정안전재고', '공정실적', '생산실적(표준형식)', '발주서(원본)', '납품이력(원본)', '재고현황(원본)']);
  const rs = sh['생산실적(표준형식)'];
  assert.equal(rs.length - 1, SDB.results.length);
  assert.equal(L.detectDataset(rs[0], '내보낸파일.xlsx'), 'results');
  const back = L.mapRows(rs, 0, L.guessMapping(rs[0], 'results'), 'results');
  assert.equal(L.mergeResults(SDB.results.filter((r) => r.source !== '재고체크'), back.rows.filter((r) => !/재고 체크/.test(r.note))).added, 0);
  assert.ok(L.toCsv([['a,b', 1]]).startsWith('﻿"a,b",1'));
});
test('저장 형식 복원 — 망가진 값은 기본값으로, 재고 체크·연결 설정 유지', () => {
  const db = L.restoreDb({ results: 'x', checks: [{ date: '2026-10-19' }], stock: { date: '2026-10-19', rows: [], source: 'check', flow: ['A'], unknownWip: ['A'] }, settings: { horizonDays: 'abc', finishLeadDays: '2', itemLinks: [{ part: 'p', model: 'm' }, { part: '' }], processes: [{ name: '' }, { name: '용접', headcount: '3', leadDays: '1.5' }] }, maskItems: false });
  assert.deepEqual(db.results, []);
  assert.equal(db.checks.length, 1); assert.equal(db.stock.source, 'check'); assert.deepEqual(db.stock.unknownWip, ['A']);
  assert.equal(db.settings.horizonDays, 21);
  assert.equal(db.settings.finishLeadDays, 2);
  assert.deepEqual(db.settings.itemLinks, [{ part: 'P', model: 'M', perUnit: 1 }]);
  assert.deepEqual(db.settings.processes.map((p) => [p.name, p.headcount, p.leadDays]), [['용접', 3, 1.5]]);
  assert.equal(db.maskItems, false); assert.equal(db.maskCustomers, true);
  assert.equal(L.restoreDb(null).results.length, 0);
});
test('공유 글에 긴급·경고 알림이 들어감', () => {
  const t = L.shareText(SRES);
  assert.match(t, /SMP-K30B/);
  assert.match(t, /투입 늘리기 필요 공정: 로봇/);
});

const { versions } = await import('../scripts/bump-version.mjs');
test('판 맞추기 — index.html ?v= · logic.js · app.js 가 같은 판 (scripts/bump-version.mjs)', () => {
  const v = versions();
  assert.equal(v.logic, L.VERSION, 'logic.js VERSION'); assert.equal(v.app, L.VERSION, 'app.js APP_VERSION');
  assert.ok(v.html.length >= 9 && v.html.every(x => x === L.VERSION), 'index.html 의 모든 js·css 에 ?v=' + L.VERSION + ' — ' + JSON.stringify(v.html));
});

console.log('\n' + passed + '개 통과' + (process.exitCode ? ' (실패 있음)' : ''));
