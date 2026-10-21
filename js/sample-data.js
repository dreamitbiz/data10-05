/* 가상 샘플 — 현장 「재고 체크」 일일 시트 묶음 · 고객사 협력사 포털(SRM) 납입지시 엑셀 · 공정 실적 (전부 지어낸 값)
   · 2차(2026-10-21): 제출자가 보낸 실제 양식과 같은 모양으로 다시 만들었습니다. 값·모델·품번·고객사는 모두 가짜입니다.
     - 재고현황: 날짜마다 시트 하나(「2026.10.19」), 「체크시간」 칸 + 머리행 「모델 | 출하 | 완성 | 도킹 | 가공 | MT | 사상 | 로봇 | 가접」,
       출하 = 누계, 공정 열 = 그 공정에 있는 수량, 가접 = 투입 누계, 맨 아래 「합계」. 빈 양식·주차 집계 시트도 섞어 둡니다.
     - 발주서: 포털에서 내려받은 납입지시 목록 모양(머리행 69열, 한 행 = 1대, 「납기요청일시」 2026-10-22 13:00:00).
   · 모델(재고 체크 단위)은 SMP-M20 · M30 · K25 · K30A · K30B, 발주 품번은 SMP-P… — 설정의 「발주 품번 → 재고 모델 연결」로 잇습니다.
     SMP-K30B 는 좌·우 두 품번(P241·P242)이 1대 세트입니다.
   · 기준일 2026-10-20(화) 07:30 체크. 체크는 09-21 ~ 10-20 근무일 아침, 실적은 09-21 ~ 10-19.
   · 일부러 심어 둔 두 가지:
       ① 로봇 공정 — 10-13 부터 능률이 떨어져(가정: 토치 교체 지연) 하루 처리량이 13 → 9대. 잔업으로 버티는 중
       ② 그 바람에 로봇 순서가 맨 뒤인 SMP-K30B 가 로봇 앞에 쌓이고 뒤 공정 재공이 바닥 → 10-27 큰 납기(+14대)에서 결품 예상
   브라우저에서는 window.PPSample, node 에서는 require('./sample-data.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.PPSample = factory(root.PPLogic);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  var BASE = '2026-10-20';
  var START = '2026-09-21';
  var LAST = '2026-10-19';
  var FORM_DAY = '2026-10-19'; // 이 날 실적은 「실적 입력」 화면으로 넣은 것으로 둡니다
  var CUSTOMER = '고객사A 1공장';
  /* 모델: 하루 출하(=투입) 대수, 처음 완성재고, 출하 누계 시작값, 로봇 순서(작을수록 먼저) */
  var MODELS = [
    { item: 'SMP-M20', d: 1, stock: 4, ship: 300, prio: 3 },
    { item: 'SMP-M30', d: 4, stock: 14, ship: 1500, prio: 1 },
    { item: 'SMP-K25', d: 1, stock: 4, ship: 40, prio: 4 },
    { item: 'SMP-K30A', d: 3, stock: 11, ship: 260, prio: 2 },
    { item: 'SMP-K30B', d: 3, stock: 14, ship: 180, prio: 5 }
  ];
  /* 발주 품번 → 모델 (대당 개수 1). K30B 는 좌·우 세트 */
  var PARTS = [
    { part: 'SMP-P120', name: '센터 프레임 20(가상)', model: 'SMP-M20' },
    { part: 'SMP-P130', name: '센터 프레임 30(가상)', model: 'SMP-M30' },
    { part: 'SMP-P225', name: '사이드 프레임 25(가상)', model: 'SMP-K25' },
    { part: 'SMP-P231', name: '사이드 프레임 30A(가상)', model: 'SMP-K30A' },
    { part: 'SMP-P241', name: '사이드 프레임 30B LH(가상)', model: 'SMP-K30B' },
    { part: 'SMP-P242', name: '사이드 프레임 30B RH(가상)', model: 'SMP-K30B' }
  ];
  var BIG = { model: 'SMP-K30B', due: '2026-10-27', qty: 14 };
  /* 공정(흐름 순서): 개/인시(평소), 설정 인원, 리드타임(일) */
  var PROCS = [
    { name: '가접', rate: 0.75, headcount: 3, lead: null },
    { name: '로봇', rate: 0.5, headcount: 2, lead: 1 },
    { name: '사상', rate: 1.0, headcount: 2, lead: 1 },
    { name: 'MT', rate: 3, headcount: 1, lead: 0.5 },
    { name: '가공', rate: 1.2, headcount: 2, lead: 1 },
    { name: '도킹', rate: 0.9, headcount: 2, lead: 1 }
  ];
  var FLOW = PROCS.map(function (p) { return p.name; });
  var DROP = '2026-10-13';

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
  function prevWd(d) { var x = L.addDays(d, -1); while (!isWd(x)) x = L.addDays(x, -1); return x; }
  function demand(m, due) { return m.d + (m.item === BIG.model && due === BIG.due ? BIG.qty : 0); }

  /* 하루 흐름: 아침 체크 → 가접 투입(=하루 출하대수) → 로봇은 처리 능력만큼 순서대로 → 뒤 공정은 아침에 와 있던 것을 그날 처리 → 납기 출하 */
  function simulate() {
    var rand = rng(20261020);
    var st = {};
    MODELS.forEach(function (m) {
      var w = {}; FLOW.forEach(function (p) { w[p] = p === '가접' ? 0 : m.d; });
      st[m.item] = { ship: m.ship, stock: m.stock, wip: w };
    });
    var snaps = [], results = [], shortShip = [];
    function snapshot(d) {
      snaps.push({
        date: d, minutes: 7 * 60 + 30, sheet: d.replace(/-/g, '.'), flow: FLOW.slice(), cumFirst: true,
        rows: MODELS.map(function (m) {
          var s = st[m.item], wip = {}, started = s.ship + s.stock;
          FLOW.forEach(function (p) { wip[p] = s.wip[p]; started += s.wip[p]; });
          return { item: m.item, ship: s.ship, stock: s.stock, wip: wip, started: started };
        })
      });
    }
    var days = workdays(START, LAST);
    days.forEach(function (d) {
      snapshot(d);
      var done = {}; // model → process → 수량
      MODELS.forEach(function (m) { done[m.item] = {}; });
      // 뒤 공정부터: 아침에 와 있던 것을 처리해 다음 공정으로
      for (var k = FLOW.length - 1; k >= 2; k--) {
        MODELS.forEach(function (m) {
          var s = st[m.item], q = s.wip[FLOW[k]];
          done[m.item][FLOW[k]] = q; s.wip[FLOW[k]] -= q;
          if (k === FLOW.length - 1) s.stock += q; else s.wip[FLOW[k + 1]] += q;
        });
      }
      // 로봇: 능력만큼 순서대로
      var cap = d >= DROP ? 9 : 13;
      MODELS.slice().sort(function (a, b) { return a.prio - b.prio; }).forEach(function (m) {
        var s = st[m.item], q = Math.min(s.wip['로봇'], cap);
        cap -= q; done[m.item]['로봇'] = q; s.wip['로봇'] -= q; s.wip['사상'] += q;
      });
      // 가접 투입
      MODELS.forEach(function (m) { var s = st[m.item]; done[m.item]['가접'] = m.d; s.wip['로봇'] += m.d; });
      // 출하(그날 납기)
      MODELS.forEach(function (m) {
        var s = st[m.item], need = demand(m, d), q = Math.min(need, s.stock);
        if (q < need) shortShip.push({ date: d, item: m.item, short: need - q });
        s.stock -= q; s.ship += q;
      });
      // 실적(작업자수·작업시간)
      PROCS.forEach(function (p) {
        MODELS.forEach(function (m) {
          var q = done[m.item][p.name];
          if (!q) return;
          var rate = p.rate * (0.93 + rand() * 0.14);
          if (p.name === '로봇' && d >= DROP) rate *= 0.74;
          var mh = q / rate;
          var workers = mh > 9 ? 2 : 1;
          var hours = Math.max(0.5, Math.round(mh / workers * 2) / 2);
          var note = p.name === '로봇' && d >= DROP && m.item === 'SMP-M30' ? '토치 교체 대기' : '';
          results.push({ date: d, process: p.name, item: m.item, qty: q, workers: workers, hours: hours, note: note });
        });
      });
    });
    snapshot(BASE);
    return { snaps: snaps, results: results, shortShip: shortShip };
  }

  /* 포털(SRM) 납입지시 목록 — 머리행은 실제 내려받기 파일과 같은 69열(값은 가짜) */
  var SRM_HEAD = ['No', '구분', '색상', '개발여부', '임시저장여부', '수주번호', '수주항번', '수주일자', '납입지시번호', '납입지시항번', '착수일자', '순번', '제작\n(주간/야간)', '조립\n(오전/오후)', '납기요청시간', '납기요청일시', '납품예정일', '납품서 생성가능일', 'ECN 내용', '색상명', '특이사항', '자재코드', 'Issue No', '자재명', 'Rack', '저장빈', '카테고리', 'Mfr Part No.', '검사대상여부', '제출서류', '출력가능여부', '수입검사/샘플링대상여부', '수주수량', '납입지시수량', '납품서생성수량(발주)', '납품서생성수량(납입지시)', '납품 가능 수량', '납품수량', '임시저장수량', '단위', '통화', '단가', '생산번호', '연번', '공정정보', '생산라인', '납품처코드', '납품처', '상세주소', '납품처상세주소', '저장위치', '모델', '표준모델', '호기', '긴급여부', '옵션', '구매요청번호', '구매요청항번', '자재그룹', '회사', '플랜트', '구매담당자', '납품담당자', '요청자', '요청부서', '협력업체', '요청사유(비고)', 'PIN번호(차대번호)', ''];
  function buildOrders() {
    var rows = [], seq = 0, so = 0;
    var dues = workdays('2026-10-01', '2026-11-06');
    var group = {}; // 수주번호(품번·주) → 행 수
    dues.forEach(function (due) {
      PARTS.forEach(function (pt) {
        var m = MODELS.filter(function (x) { return x.item === pt.model; })[0];
        var n = demand(m, due);
        var wk = L.mondayOf(due);
        var key = pt.part + '|' + wk;
        if (!group[key]) group[key] = { no: 'SO26' + String(++so).padStart(5, '0'), rows: [] };
        for (var i = 0; i < n; i++) {
          seq++;
          var r = { no: seq, so: group[key].no, part: pt.part, name: pt.name, model: pt.model, due: due, shipped: due < BASE ? 1 : 0, line: seq };
          group[key].rows.push(r); rows.push(r);
        }
      });
    });
    var aoa = [SRM_HEAD.slice()];
    rows.forEach(function (r, i) {
      var g = group[r.part + '|' + L.mondayOf(r.due)];
      var v = {
        'No': i + 1, '구분': '', '색상': '', '개발여부': 'N', '임시저장여부': 'N', '수주번호': r.so, '수주항번': '00001',
        '수주일자': L.addDays(L.mondayOf(r.due), -14), '납입지시번호': 'DI' + r.due.replace(/-/g, '').slice(2), '납입지시항번': String(r.line).padStart(9, '0'),
        '착수일자': prevWd(r.due), '순번': '0010', '제작\n(주간/야간)': i % 3 === 2 ? '야간' : '주간', '조립\n(오전/오후)': '오후', '납기요청시간': '13:00:00',
        '납기요청일시': r.due + ' 13:00:00', '납품예정일': '', '납품서 생성가능일': prevWd(r.due), '자재코드': r.part, '자재명': r.name, '카테고리': '일반',
        '검사대상여부': 'N', '출력가능여부': 'Y', '수입검사/샘플링대상여부': '미대상', '수주수량': g.rows.length, '납입지시수량': 1,
        '납품서생성수량(발주)': 0, '납품서생성수량(납입지시)': 0, '납품 가능 수량': r.shipped ? 0 : 1, '납품수량': r.shipped, '임시저장수량': 0,
        '단위': 'EA', '통화': 'KRW', '생산라인': 'L1', '납품처': CUSTOMER, '저장위치': '부품창고', '모델': 'XA-' + r.model.slice(5), '호기': String(r.no).padStart(5, '0'),
        '자재그룹': '프레임', '회사': '고객사A', '플랜트': '1공장', '협력업체': '(주)가상협력사'
      };
      aoa.push(SRM_HEAD.map(function (h) { return v[h] === undefined ? '' : v[h]; }));
    });
    return { aoa: aoa, rows: rows };
  }

  /* 주차 집계 시트(실제 통합문서에 섞여 있는 모양 — 가져오기에서 건너뜀) */
  function weekSheet(monday) {
    var ds = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return L.addDays(monday, i); });
    var aoa = [[], [], [null, '날짜', '주차'], [null, monday, 43], [], [], [], [null, '구분', null].concat(ds).concat(['누적', '비고']), [null, null, null].concat(ds.map(function (d) { return L.WEEKDAY_KO[L.weekday(d)]; }))];
    ['가접', '로봇', '사상/가공\n(도킹인계)', '도킹'].forEach(function (p) {
      aoa.push([null, p, '실적'].concat(ds.map(function () { return null; })).concat([0]));
      aoa.push([null, null, '계획'].concat(ds.map(function () { return null; })).concat([0]));
      aoa.push([null, null, '차이'].concat(ds.map(function () { return 0; })).concat([0]));
    });
    return aoa;
  }

  function build() {
    var sim = simulate();
    var ord = buildOrders();
    var files = [];
    // ① 재고현황 — 날짜별 재고 체크 시트(새 날짜가 앞), 빈 양식·주차 시트 섞임
    var sheets = [{ name: '일일양식', aoa: L.checkSheetAoa({ date: '', minutes: null, rows: [], flow: FLOW }, FLOW, MODELS.map(function (m) { return m.item; })) },
      { name: '43주차', aoa: weekSheet('2026-10-19') }];
    sim.snaps.slice().reverse().forEach(function (s) { sheets.push({ name: s.sheet, aoa: L.checkSheetAoa(s, FLOW) }); });
    files.push({ kind: 'check', fileName: '재고현황_2026-10.xlsx', sheets: sheets });
    // ② 고객사 포털(SRM) 납입지시 — 한 행 = 1대
    files.push({ kind: 'orders', fileName: '고객사A_발주서_SRM_2026-10.xlsx', sheetName: 'sheet1', aoa: ord.aoa });
    // ③ 생산실적 — 표준 형식(10-16 까지). 10-19 실적은 「실적 입력」 화면으로 넣은 것으로 둡니다
    var fileRes = sim.results.filter(function (r) { return r.date < FORM_DAY; });
    files.push({
      kind: 'results', fileName: '생산실적_2026-09-21_10-16.xlsx', sheetName: '생산실적',
      aoa: [L.RESULT_HEAD].concat(fileRes.map(function (r) { return [r.date, r.process, r.item, r.qty, r.workers, r.hours, r.note, '엑셀']; }))
    });
    var entries = sim.results.filter(function (r) { return r.date === FORM_DAY; }).map(function (r) { return Object.assign({}, r, { source: '입력' }); });

    var settings = L.defaultSettings();
    settings.baseDate = BASE;
    settings.finishLeadDays = 2;
    settings.itemLinks = PARTS.map(function (p) { return { part: p.part, model: p.model, perUnit: 1 }; });
    settings.linkMode = 'set';
    settings.processes = PROCS.map(function (p) { return { name: p.name, headcount: p.headcount, shiftHours: 8, stdRate: null, dailyTarget: null, leadDays: p.lead }; });
    return { base: BASE, files: files, entries: entries, settings: settings, snaps: sim.snaps, orderRows: ord.rows, results: sim.results, shortShip: sim.shortShip };
  }

  return { BASE: BASE, MODELS: MODELS, PARTS: PARTS, PROCS: PROCS, FLOW: FLOW, build: build };
});
