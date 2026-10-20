/* 가상 샘플 — 재고현황·고객사 발주서 3종·납품이력·공정 실적 (전부 지어낸 값)
   · 품번은 SMP- 로 시작하는 가짜 번호, 고객사는 「고객사A·B·C」, 품명은 일반 명칭입니다.
   · 기준일 2026-10-20(화). 재고 기준일 2026-10-01, 실적 2026-09-21 ~ 10-19(평일), 발주 납기 09-23 ~ 11-13.
   · 고객사마다 발주서 모양이 다릅니다(포털에서 내려받은 엑셀이 제각각인 상황): A 는 고객사 열 없음·제목 줄,
     B 는 영문 머리행, C 는 「납품요청서」(발주번호 없음 → 납품을 납기 순으로 맞춤).
   · 일부러 심어 둔 두 가지 — 데모에서 바로 보이게:
       ① 품번 SMP-F103(프레임 C형) — 최근 2주 생산이 줄었는데 10-27 납기 큰 발주가 있어 다음 주 결품 예상
       ② 용접 공정 — 그동안 매일 잔업(10시간)으로 버텼고 최근 1주 능률도 떨어짐 → 정규 근무(8시간)로는 남은 발주를 못 만듦
   브라우저에서는 window.PPSample, node 에서는 require('./sample-data.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.PPSample = factory(root.PPLogic);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  var BASE = '2026-10-20';
  var START = '2026-09-21';
  var SNAP = '2026-10-01';
  var LAST = '2026-10-19';
  var FORM_DAY = '2026-10-19'; // 이 날 실적은 「실적 입력」 화면으로 넣은 것으로 둡니다
  var ITEMS = [
    { item: 'SMP-F101', name: '프레임 A형', w: 18, cust: '고객사A', safety: 20 },
    { item: 'SMP-F102', name: '프레임 B형', w: 15, cust: '고객사A', safety: 20 },
    { item: 'SMP-F103', name: '프레임 C형', w: 14, cust: '고객사B', safety: 30 },
    { item: 'SMP-B201', name: '브래킷 L형', w: 12, cust: '고객사B', safety: 15 },
    { item: 'SMP-B202', name: '브래킷 T형', w: 10, cust: '고객사C', safety: 15 },
    { item: 'SMP-C301', name: '커버 상부', w: 12, cust: '고객사C', safety: 15 },
    { item: 'SMP-C302', name: '커버 하부', w: 10, cust: '고객사A', safety: 10 },
    { item: 'SMP-S401', name: '서포트', w: 9, cust: '고객사B', safety: 10 }
  ];
  /* 공정: 이름, 개/인시(평소), 설정 인원 */
  var PROCS = [
    { name: '절단', rate: 7, headcount: 3 },
    { name: '용접', rate: 2.5, headcount: 4 },
    { name: '도장', rate: 8, headcount: 2 },
    { name: '조립', rate: 4.5, headcount: 3 }
  ];

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0; var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function isWd(d) { var w = L.weekday(d); return w >= 1 && w <= 5; }
  function workdays(from, to) { var o = []; for (var d = from; d <= to; d = L.addDays(d, 1)) if (isWd(d)) o.push(d); return o; }

  /* 하루 용접 완성량(=그날 조립 완성량) — 평소 100개, 최근 5근무일(10-13~)은 능률 저하로 약 74개 */
  function weldOut(d) { return d >= '2026-10-13' ? 74 : 100; }
  /* 품번 비중 — SMP-F103 은 10-06 부터 용접 순서에서 밀려 비중이 줄어듭니다 */
  function weight(it, d) { return it.item === 'SMP-F103' && d >= '2026-10-06' ? 4 : it.w; }

  function simulate() {
    var rand = rng(20261020);
    var days = workdays(START, LAST);
    var made = {}; // date → item → 완성 수량
    var results = [];
    days.forEach(function (d) {
      var W = weldOut(d), tw = 0;
      ITEMS.forEach(function (it) { tw += weight(it, d); });
      made[d] = {};
      ITEMS.forEach(function (it) {
        var q = Math.round(W * weight(it, d) / tw);
        made[d][it.item] = q;
      });
      PROCS.forEach(function (p, pi) {
        ITEMS.forEach(function (it) {
          var q = made[d][it.item];
          if (pi === 0) q = Math.round(q * 1.05); // 절단은 조금 앞서 자름(재공)
          if (!q) return;
          var rate = p.rate * (0.93 + rand() * 0.14);
          if (p.name === '용접' && d >= '2026-10-13') rate *= 0.74; // 최근 능률 저하(지그 마모 — 가정)
          var mh = q / rate;
          var workers = mh > 9 ? 2 : 1;
          var hours = Math.max(0.5, Math.round(mh / workers * 2) / 2);
          var note = '';
          if (p.name === '용접' && d >= '2026-10-13' && it.item === 'SMP-F101') note = '지그 맞춤 지연';
          results.push({ date: d, process: p.name, item: it.item, qty: q, workers: workers, hours: hours, note: note });
        });
      });
    });
    return { days: days, made: made, results: results };
  }

  /* 발주 — 고객사마다 매주 수·금 납기. 수량 = 평소 비중 기준 생산의 약 90% (F103 은 10-27 에 큰 발주) */
  function buildOrders() {
    var rand = rng(77);
    var orders = [], po = { '고객사A': 5100, '고객사B': 8200 };
    var dues = [];
    for (var d = '2026-09-23'; d <= '2026-11-13'; d = L.addDays(d, 1)) { var w = L.weekday(d); if (w === 3 || w === 5) dues.push(d); }
    dues.forEach(function (due) {
      ITEMS.forEach(function (it) {
        var base = 100 * it.w / 100 * 2.5 * 0.9; // 반주(2.5근무일) 생산의 90%
        var qty = Math.round(base * (0.9 + rand() * 0.2) / 5) * 5;
        if (it.item === 'SMP-F103') {
          if (due >= '2026-10-21') qty = due === '2026-10-28' ? 0 : 25;
          if (due === '2026-10-27') qty = 0;
        }
        if (!qty) return;
        var o = { customer: it.cust, item: it.item, name: it.name, dueDate: due, qty: qty };
        if (po[it.cust] != null) o.poNo = (it.cust === '고객사A' ? 'PA-' : 'B') + (++po[it.cust]);
        orders.push(o);
      });
    });
    // F103 큰 발주 — 다음 주 화요일 납기
    orders.push({ customer: '고객사B', item: 'SMP-F103', name: '프레임 C형', dueDate: '2026-10-27', qty: 240, poNo: 'B' + (++po['고객사B']) });
    return orders;
  }

  /* 재고·납품 — 10-01 재고에서 시작해 납기일에 있는 만큼 납품(모자라면 있는 만큼만) */
  function build() {
    var sim = simulate();
    var orders = buildOrders();
    var opening = {};
    ITEMS.forEach(function (it) { opening[it.item] = it.safety + Math.round(it.w * 2.2); });
    opening['SMP-F103'] = 120;
    var stock = {};
    ITEMS.forEach(function (it) { stock[it.item] = opening[it.item]; });
    var deliveries = [];
    // 10-01 전 납기 발주는 이미 다 납품한 것으로(재고 기준일 전이라 재고 계산에는 영향 없음)
    orders.filter(function (o) { return o.dueDate < SNAP; }).forEach(function (o) {
      deliveries.push({ customer: o.customer, poNo: o.poNo || '', item: o.item, name: o.name, date: o.dueDate, qty: o.qty });
    });
    for (var d = SNAP; d <= LAST; d = L.addDays(d, 1)) {
      if (sim.made[d]) ITEMS.forEach(function (it) { stock[it.item] += sim.made[d][it.item]; });
      orders.filter(function (o) { return o.dueDate === d; }).forEach(function (o) {
        var q = Math.min(o.qty, Math.max(0, stock[o.item] - 0));
        if (q <= 0) return;
        stock[o.item] -= q;
        deliveries.push({ customer: o.customer, poNo: o.poNo || '', item: o.item, name: o.name, date: d, qty: q });
      });
    }

    var files = [];
    // ① 재고현황 (수기 → 엑셀, 제목 줄 있음)
    files.push({
      kind: 'stock', fileName: '재고현황_2026-10-01.xlsx', sheetName: '재고현황',
      aoa: [['제품별 재고현황 (2026-10-01 기준) — 가상 샘플']].concat([['품번', '품명', '재고수량', '안전재고', '비고']]).concat(ITEMS.map(function (it) {
        return [it.item, it.name, opening[it.item], it.safety, it.item === 'SMP-F103' ? '창고 2 포함' : ''];
      }))
    });
    // ② 고객사A 발주서 — 고객사 열 없음, 제목 줄
    var oa = orders.filter(function (o) { return o.customer === '고객사A'; });
    files.push({
      kind: 'orders', fileName: '고객사A_발주서_2026-10.xlsx', sheetName: '발주서',
      aoa: [['발주서 (가상 샘플 — 고객사A 포털 양식 흉내)'], [], ['발주번호', '품번', '품명', '납기일', '발주수량', '비고']].concat(oa.map(function (o) { return [o.poNo, o.item, o.name, o.dueDate, o.qty, '']; })).concat([['합계', '', '', '', oa.reduce(function (t, o) { return t + o.qty; }, 0), '']])
    });
    // ③ 고객사B — 영문 머리행
    var ob = orders.filter(function (o) { return o.customer === '고객사B'; });
    files.push({
      kind: 'orders', fileName: '고객사B_PO_list_2026-10.xlsx', sheetName: 'PO',
      aoa: [['PO No.', 'Part No.', 'Description', 'Due Date', 'Order Qty', 'Unit']].concat(ob.map(function (o) { return [o.poNo, o.item, o.name, o.dueDate, o.qty, 'EA']; }))
    });
    // ④ 고객사C — 납품요청서(발주번호 없음)
    var oc = orders.filter(function (o) { return o.customer === '고객사C'; });
    files.push({
      kind: 'orders', fileName: '고객사C_납품요청서_2026-10.xlsx', sheetName: '납품요청',
      aoa: [['납품요청일', '자재코드', '자재명', '요청수량', '납품장소']].concat(oc.map(function (o) { return [o.dueDate, o.item, o.name, o.qty, '본사 창고']; }))
    });
    // ⑤ 납품이력 — 사내 출하 기록(고객사C 는 발주번호 없음)
    files.push({
      kind: 'deliveries', fileName: '납품이력_2026-09-10월.xlsx', sheetName: '출하',
      aoa: [['고객사', '발주번호', '품번', '품명', '출하일', '출하수량']].concat(deliveries.map(function (x) { return [x.customer, x.poNo, x.item, x.name, x.date, x.qty]; }))
    });
    // ⑥ 생산실적 — 표준 형식(10-16 까지). 10-19 실적은 「실적 입력」 화면으로 넣은 것으로 둡니다
    var fileRes = sim.results.filter(function (r) { return r.date < FORM_DAY; });
    files.push({
      kind: 'results', fileName: '생산실적_2026-09-21_10-16.xlsx', sheetName: '생산실적',
      aoa: [L.RESULT_HEAD].concat(fileRes.map(function (r) { return [r.date, r.process, r.item, r.qty, r.workers, r.hours, r.note, '엑셀']; }))
    });
    var entries = sim.results.filter(function (r) { return r.date === FORM_DAY; }).map(function (r) { return Object.assign({}, r, { source: '입력' }); });

    var settings = L.defaultSettings();
    settings.baseDate = BASE;
    settings.processes = PROCS.map(function (p) { return { name: p.name, headcount: p.headcount, shiftHours: 8, stdRate: null, dailyTarget: null }; });
    return { base: BASE, snap: SNAP, files: files, entries: entries, settings: settings, orders: orders, deliveries: deliveries, opening: opening, results: sim.results };
  }

  return { BASE: BASE, SNAP: SNAP, ITEMS: ITEMS, PROCS: PROCS, build: build };
});
