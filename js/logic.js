/* 생산진도율 자동화 — 순수 계산 로직 (화면·저장소 코드 없음)
   기획서(docs/01_프로젝트_기획서.md) 5장 기능 · 8장 1단계 범위
   · 재고 = 기초재고 + 생산(완성 공정 실적) − 출하(납품이력)
   · 일자별 예상재고 = 현재고 − 납기별 미출하 발주 잔량 (+ 선택: 최근 평균 완성 실적)
   · 생산진도율 = (출하 완료 + 완성재고 충당) / 발주수량 — 납기가 빠른 발주부터 채움
   · 공정 부하 = 남은 발주를 만드는 데 필요한 인시 ÷ 공정별 가용 인시
   브라우저(window.PPLogic)와 node(require) 양쪽에서 씁니다. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PPLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SCHEMA_VERSION = 1;

  // ── 1. 날짜 (모두 'YYYY-MM-DD' 문자열, UTC 로 계산해 시간대 영향 없음) ──────
  var DAY = 86400000;
  var WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoFromUtc(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function utc(iso) { var p = iso.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function validYmd(y, m, d) {
    if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var ms = Date.UTC(y, m - 1, d), back = new Date(ms);
    if (back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null; // 2월 30일 같은 값 거부
    return isoFromUtc(ms);
  }
  /** 날짜 칸 값 → 'YYYY-MM-DD' 또는 null. Date · 엑셀 일련번호 · 2026-10-20 / 2026.10.20 / 2026/10/20 / 20261020 / 2026년 10월 20일 / 26.10.20 */
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return null;
      return validYmd(v.getFullYear(), v.getMonth() + 1, v.getDate()); // SheetJS(cellDates)는 현지 자정
    }
    if (typeof v === 'number') {
      if (v >= 20000101 && v <= 22001231 && Math.floor(v) === v) return parseDate(String(v));
      if (v > 20000 && v < 100000) return isoFromUtc(Date.UTC(1899, 11, 30) + Math.round(v) * DAY); // 엑셀 일련번호
      return null;
    }
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{4})[-./ ]\s*(\d{1,2})[-./ ]\s*(\d{1,2})\.?(?:\s.*)?$/))) return validYmd(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return validYmd(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/))) return validYmd(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{2})[-./](\d{1,2})[-./](\d{1,2})\.?$/))) return validYmd(2000 + +m[1], +m[2], +m[3]);
    return null;
  }
  function addDays(iso, n) { return isoFromUtc(utc(iso) + n * DAY); }
  function weekday(iso) { return new Date(utc(iso)).getUTCDay(); } // 0=일 … 6=토
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / DAY); }
  function mondayOf(iso) { var w = weekday(iso); return addDays(iso, w === 0 ? -6 : 1 - w); }
  function fmtDate(iso) { return iso ? iso + ' (' + WEEKDAY_KO[weekday(iso)] + ')' : ''; }
  function shortDate(iso) { return iso ? +iso.slice(5, 7) + '/' + +iso.slice(8, 10) : ''; }
  function todayIso(now) { var d = now || new Date(); return validYmd(d.getFullYear(), d.getMonth() + 1, d.getDate()); }

  // ── 2. 숫자 ─────────────────────────────────────────
  /** 수량·시간 칸 → 0 이상의 수 또는 null. 1,200 / 1200EA / 7.5h / ' 300 ' 허용 */
  function parseNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : null;
    var s = String(v).replace(/,/g, '').replace(/\s*(EA|ea|개|pcs|PCS|명|인|h|H|hr|HR|시간)$/, '').trim();
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  function round(v, d) { if (v == null || !isFinite(v)) return null; var p = Math.pow(10, d || 0); return Math.round(v * p) / p; }
  function fmtN(v, d) {
    if (v == null || !isFinite(v)) return '-';
    var r = round(v, d == null ? 0 : d);
    var parts = String(Math.abs(r)).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (r < 0 ? '-' : '') + parts.join('.');
  }
  function fmtPct(v) { return v == null || !isFinite(v) ? '-' : round(v * 100, 1) + '%'; }
  function str(v) { return v == null ? '' : String(v).trim(); }
  function normItem(v) { return str(v).replace(/\s+/g, ' ').toUpperCase(); }
  function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function sum(a, f) { var t = 0; a.forEach(function (x) { t += f ? f(x) : x; }); return t; }

  // ── 3. 자료 종류와 열 연결 ───────────────────────────
  var ITEM_SYN = ['품번', '품목코드', '품목번호', '부품번호', '자재코드', '자재번호', '제품코드', 'partno', 'partnumber', 'p/n', 'pn', 'item', 'itemcode', '고객품번'];
  var NAME_SYN = ['품명', '품목명', '부품명', '제품명', '자재명', 'partname', 'description', '규격'];
  var CUST_SYN = ['고객사', '고객', '거래처', '거래처명', '발주처', '납품처', 'customer'];
  var PO_SYN = ['발주번호', '발주no', 'po', 'pono', 'po번호', '오더번호', '주문번호', '발주서번호'];
  var DATASETS = {
    stock: {
      label: '재고현황', hint: '제품별 재고(수기 → 엑셀). 품번·재고수량, 있으면 안전재고·기준일',
      fields: [
        { key: 'item', label: '품번', required: true, syn: ITEM_SYN },
        { key: 'name', label: '품명', syn: NAME_SYN },
        { key: 'stock', label: '재고수량', required: true, type: 'num', syn: ['재고수량', '현재고', '현재고수량', '재고', '재고량', '실재고', 'stock', 'onhand'] },
        { key: 'safety', label: '안전재고', type: 'num', syn: ['안전재고', '안전재고수량', '적정재고', 'safetystock', 'safety'] },
        { key: 'stockDate', label: '재고 기준일', type: 'date', syn: ['기준일', '재고기준일', '조사일', '일자', '날짜'] }
      ]
    },
    orders: {
      label: '발주서', hint: '고객사 발주서(엑셀). 품번·납기일·발주수량, 있으면 고객사·발주번호',
      fields: [
        { key: 'customer', label: '고객사', syn: CUST_SYN },
        { key: 'poNo', label: '발주번호', syn: PO_SYN },
        { key: 'item', label: '품번', required: true, syn: ITEM_SYN },
        { key: 'name', label: '품명', syn: NAME_SYN },
        { key: 'dueDate', label: '납기일', required: true, type: 'date', syn: ['납기일', '납기', '납기일자', '납품요청일', '납품예정일', '입고요청일', '요청납기', '요청일', 'duedate', 'due'] },
        { key: 'qty', label: '발주수량', required: true, type: 'num', syn: ['발주수량', '발주량', '주문수량', '오더수량', '요청수량', '수량', 'orderqty', 'qty'] }
      ]
    },
    deliveries: {
      label: '납품이력', hint: '고객사로 나간 출하·납품 기록. 품번·납품일·납품수량',
      fields: [
        { key: 'customer', label: '고객사', syn: CUST_SYN },
        { key: 'poNo', label: '발주번호', syn: PO_SYN },
        { key: 'item', label: '품번', required: true, syn: ITEM_SYN },
        { key: 'name', label: '품명', syn: NAME_SYN },
        { key: 'date', label: '납품일', required: true, type: 'date', syn: ['납품일', '납품일자', '출하일', '출하일자', '입고일', '입고일자', '납입일', 'shipdate', 'deliverydate'] },
        { key: 'qty', label: '납품수량', required: true, type: 'num', syn: ['납품수량', '출하수량', '입고수량', '납입수량', '수량', 'qty'] }
      ]
    },
    results: {
      label: '생산실적', hint: '공정별 작업 실적. 일자·공정·품번·수량, 있으면 작업자수·작업시간',
      fields: [
        { key: 'date', label: '일자', required: true, type: 'date', syn: ['일자', '작업일', '작업일자', '생산일', '생산일자', '실적일', '실적일자', '날짜'] },
        { key: 'process', label: '공정', required: true, syn: ['공정', '공정명', '작업공정', '라인', 'process'] },
        { key: 'item', label: '품번', required: true, syn: ITEM_SYN },
        { key: 'qty', label: '수량', required: true, type: 'num', syn: ['실적수량', '생산수량', '양품수량', '완료수량', '수량', '양품', 'qty'] },
        { key: 'workers', label: '작업자수', type: 'num', syn: ['작업자수', '투입인원', '작업인원', '인원', '인원수', 'workers'] },
        { key: 'hours', label: '작업시간', type: 'num', syn: ['작업시간', '작업시간h', '투입시간', '근무시간', '시간', 'hours'] },
        { key: 'note', label: '비고', syn: ['비고', '특이사항', '메모', 'note'] }
      ]
    }
  };
  var DATASET_KEYS = ['stock', 'orders', 'deliveries', 'results'];
  function normHeader(s) { return str(s).toLowerCase().replace(/[\s_()\[\]\-·.:/#]/g, ''); }
  function fieldCands(f) { return [normHeader(f.label)].concat(f.syn.map(normHeader)); }
  /** 머리행 → {필드키: 열 번호}. 이름이 정확히 같은 것 먼저, 다음 동의어 순서대로 */
  function guessMapping(headers, dsKey) {
    var hs = (headers || []).map(normHeader), used = {}, map = {};
    DATASETS[dsKey].fields.forEach(function (f) {
      var cands = fieldCands(f);
      for (var c = 0; c < cands.length; c++) {
        for (var i = 0; i < hs.length; i++) if (hs[i] && hs[i] === cands[c] && !used[i]) { map[f.key] = i; used[i] = true; return; }
      }
    });
    return map;
  }
  /** 이 머리행이 어느 자료에 가까운지 점수 (필수 2점, 선택 1점, 필수 빠지면 크게 깎음) */
  function scoreDataset(headers, dsKey) {
    var map = guessMapping(headers, dsKey), s = 0, miss = 0;
    DATASETS[dsKey].fields.forEach(function (f) {
      if (map[f.key] !== undefined) s += f.required ? 2 : 1;
      else if (f.required) miss++;
    });
    return s - miss * 3;
  }
  /** 머리행 찾기 — 위쪽 20행 가운데 아는 열 이름이 가장 많은 행(제목 줄이 있는 포털 양식 대비) */
  function findHeaderRow(aoa) {
    var best = -1, bestScore = 0;
    for (var i = 0; i < Math.min(aoa.length, 20); i++) {
      var row = aoa[i] || [], sc = 0;
      DATASET_KEYS.forEach(function (k) { sc = Math.max(sc, scoreDataset(row, k)); });
      if (sc > bestScore) { bestScore = sc; best = i; }
    }
    if (best >= 0) return best;
    for (var j = 0; j < Math.min(aoa.length, 20); j++) {
      if ((aoa[j] || []).filter(function (c) { return str(c) !== ''; }).length >= 2) return j;
    }
    return 0;
  }
  /** 자료 종류 추정 → 'stock' | 'orders' | 'deliveries' | 'results' | '' */
  function detectDataset(headers, fileName) {
    var best = '', bestScore = 0;
    DATASET_KEYS.forEach(function (k) {
      var sc = scoreDataset(headers, k);
      // 파일 이름이 힌트가 되면 조금 더 줍니다 (같은 열 이름을 쓰는 발주서·납품이력 구분용)
      var fn = str(fileName);
      if (k === 'orders' && /발주|주문|오더|order/i.test(fn)) sc += 1;
      if (k === 'deliveries' && /납품|출하|납입|입고|deliver|ship/i.test(fn)) sc += 1;
      if (k === 'stock' && /재고|stock/i.test(fn)) sc += 1;
      if (k === 'results' && /실적|생산|result/i.test(fn)) sc += 1;
      if (sc > bestScore) { bestScore = sc; best = k; }
    });
    return bestScore >= 4 ? best : '';
  }
  function headerSignature(headers) { return (headers || []).map(normHeader).join('|'); }
  /** 파일 이름에서 고객사 이름 추정 — 「고객사A_발주서.xlsx」 → 「고객사A」 (밑줄·공백 앞 첫 덩어리) */
  function customerFromFileName(fileName) {
    var base = str(fileName).replace(/\.[^.]+$/, '');
    var m = base.match(/^([^_\s\-]+)[_\s\-]/);
    if (!m) return '';
    if (/^\d+$/.test(m[1]) || /발주|납품|재고|실적|샘플|가상|예시/.test(m[1])) return '';
    return m[1];
  }

  /** 재고 기준일 추정 — 머리행 위 제목 줄, 다음 파일 이름에서 날짜를 찾습니다(「2026-10-01 기준」「재고현황_20261001」) */
  function guessDateFromText(aoa, headerRow, fileName) {
    var texts = [];
    for (var i = 0; i < Math.min(headerRow, 10); i++) (aoa[i] || []).forEach(function (c) { if (str(c)) texts.push(c instanceof Date ? c : str(c)); });
    texts.push(str(fileName).replace(/\.[^.]+$/, ''));
    for (var t = 0; t < texts.length; t++) {
      var v = texts[t];
      if (v instanceof Date) { var dd = parseDate(v); if (dd) return dd; continue; }
      var m = v.match(/(20\d\d)[-./년_ ]\s*(\d{1,2})[-./월_ ]\s*(\d{1,2})/) || v.match(/(20\d\d)(\d\d)(\d\d)/);
      if (m) { var d = validYmd(+m[1], +m[2], +m[3]); if (d) return d; }
    }
    return '';
  }
  /** 표(aoa) + 열 연결 → { rows, errors }. extra: { customer(파일 전체 고객사), stockDate } */
  function mapRows(aoa, headerRow, mapping, dsKey, extra) {
    extra = extra || {};
    var fields = DATASETS[dsKey].fields, rows = [], errors = [];
    fields.forEach(function (f) {
      if (f.required && (mapping[f.key] === undefined || mapping[f.key] === null || mapping[f.key] === '')) errors.push({ row: 0, field: f.key, code: 'unmapped' });
    });
    if (errors.length) return { rows: rows, errors: errors };
    for (var r = headerRow + 1; r < aoa.length; r++) {
      var line = aoa[r] || [];
      if (!line.some(function (c) { return str(c) !== ''; })) continue;
      // 합계 행은 건너뜁니다 (품번 칸이나 첫 칸에 「합계·소계·계」)
      var itemRaw = mapping.item !== undefined ? line[mapping.item] : '';
      if (/^(합\s*계|소\s*계|총\s*계|계|total)$/i.test(str(itemRaw)) || /^(합\s*계|소\s*계|총\s*계|total)$/i.test(str(line[0]))) continue;
      var o = {}, bad = false;
      fields.forEach(function (f) {
        var idx = mapping[f.key];
        var raw = idx === undefined || idx === null || idx === '' ? '' : line[idx];
        var v;
        if (f.type === 'date') v = parseDate(raw);
        else if (f.type === 'num') v = parseNum(raw);
        else v = f.key === 'item' ? normItem(raw) : str(raw);
        if (f.required && (v === null || v === '')) { errors.push({ row: r + 1, field: f.key, code: raw === '' || raw == null ? 'empty' : 'bad_value', value: raw }); bad = true; }
        else if (!f.required && str(raw) !== '' && v === null) errors.push({ row: r + 1, field: f.key, code: 'bad_value_optional', value: raw });
        o[f.key] = v === '' || v === undefined ? (f.type ? null : '') : v;
      });
      if (bad) continue;
      if ((dsKey === 'orders' || dsKey === 'deliveries') && !o.customer && extra.customer) o.customer = str(extra.customer);
      if (dsKey === 'stock' && !o.stockDate && extra.stockDate) o.stockDate = parseDate(extra.stockDate);
      if (dsKey === 'results') { o.process = str(o.process); o.source = '엑셀'; }
      rows.push(o);
    }
    return { rows: rows, errors: errors };
  }
  var ERR = { unmapped: '열 연결 필요', empty: '빈 칸', bad_value: '읽을 수 없는 값', bad_value_optional: '읽을 수 없는 값(선택 칸 — 비워 둠)' };
  function errorLabel(e, dsKey) {
    var f = DATASETS[dsKey].fields.filter(function (x) { return x.key === e.field; })[0];
    return (e.row ? e.row + '행 ' : '') + (f ? f.label : e.field) + ': ' + (ERR[e.code] || e.code) + (e.value != null && e.value !== '' ? ' (' + e.value + ')' : '');
  }

  // ── 4. 설정 ──────────────────────────────────────────
  /* 공정 설정: 이름 · 순서(배열 순서) · 인원 · 근무시간/일 · 표준(개/인시, 비우면 실적 평균) · 일 목표(선택)
     가용 인시/일 = 인원 × 근무시간. 마지막 공정의 실적이 완성품(재고 증가)입니다(1단계 가정). */
  function defaultProcesses() {
    return [
      { name: '절단', headcount: 3, shiftHours: 8, stdRate: null, dailyTarget: null },
      { name: '용접', headcount: 4, shiftHours: 8, stdRate: null, dailyTarget: null },
      { name: '도장', headcount: 2, shiftHours: 8, stdRate: null, dailyTarget: null },
      { name: '조립', headcount: 3, shiftHours: 8, stdRate: null, dailyTarget: null }
    ];
  }
  function defaultSettings() {
    return {
      baseDate: '',          // 기준일(오늘). 비우면 오늘
      horizonDays: 21,       // 예상재고·부하를 보는 기간(일)
      defaultSafety: 0,      // 안전재고 열이 없을 때
      useRunRate: true,      // 예상재고에 최근 평균 완성 실적을 더할지(가정)
      runRateDays: 10,       // 평균을 내는 근무일 수
      rateDays: 20,          // 실적으로 표준(개/인시)을 낼 때 보는 근무일 수
      urgentDays: 7,         // 결품 예상일이 이 일수 안이면 「긴급」
      overloadPct: 100,      // 필요 인시 ≥ 가용 인시 × 이 비율 → 투입 늘리기
      slackPct: 60,          // 필요 인시 < 가용 인시 × 이 비율 → 여유(지원 가능)
      effLowPct: 85,         // 최근 능률이 이 비율 아래면 알림
      effDays: 5,            // 최근 능률을 보는 근무일 수
      workdays: [1, 2, 3, 4, 5],
      holidays: [],
      processes: defaultProcesses()
    };
  }
  function optNum(v) { return v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v); }
  function mergeSettings(s) {
    var d = defaultSettings();
    if (!s || typeof s !== 'object') return d;
    Object.keys(d).forEach(function (k) { if (s[k] !== undefined && k !== 'processes') d[k] = s[k]; });
    d.baseDate = parseDate(d.baseDate) || '';
    ['horizonDays', 'runRateDays', 'rateDays', 'urgentDays', 'overloadPct', 'slackPct', 'effLowPct', 'effDays', 'defaultSafety'].forEach(function (k) {
      var v = optNum(d[k]); d[k] = v === null || v < 0 ? defaultSettings()[k] : v;
    });
    d.horizonDays = Math.min(120, Math.max(1, Math.round(d.horizonDays)));
    d.useRunRate = d.useRunRate !== false;
    d.workdays = (Array.isArray(d.workdays) ? d.workdays : [1, 2, 3, 4, 5]).map(Number).filter(function (x) { return x >= 0 && x <= 6; });
    d.holidays = (Array.isArray(d.holidays) ? d.holidays : []).map(parseDate).filter(Boolean);
    if (Array.isArray(s.processes)) {
      var ps = s.processes.map(function (p) {
        return { name: str(p && p.name), headcount: optNum(p.headcount), shiftHours: optNum(p.shiftHours), stdRate: optNum(p.stdRate) > 0 ? optNum(p.stdRate) : null, dailyTarget: optNum(p.dailyTarget) > 0 ? optNum(p.dailyTarget) : null };
      }).filter(function (p) { return p.name; });
      var seen = {};
      d.processes = ps.filter(function (p) { if (seen[p.name]) return false; seen[p.name] = 1; return true; });
      if (!d.processes.length) d.processes = defaultProcesses();
    }
    d.processes.forEach(function (p) {
      if (p.headcount === null || p.headcount < 0) p.headcount = 0;
      if (p.shiftHours === null || p.shiftHours < 0) p.shiftHours = 8;
    });
    return d;
  }
  function dailyHours(p) { return (p.headcount || 0) * (p.shiftHours || 0); }
  function isWorkday(iso, st) { return st.workdays.indexOf(weekday(iso)) >= 0 && st.holidays.indexOf(iso) < 0; }
  /** a 다음 날부터 b 까지(둘 다 포함하면 안 됨: (a, b]) 근무일 수 */
  function workdaysBetween(a, b, st) {
    var n = 0;
    for (var d = addDays(a, 1); d <= b; d = addDays(d, 1)) if (isWorkday(d, st)) n++;
    return n;
  }
  /** base 앞쪽(base 제외)으로 근무일 n 개 → 날짜 목록(오래된 순) */
  function lastWorkdays(base, n, st) {
    var out = [];
    for (var d = addDays(base, -1), i = 0; out.length < n && i < 400; d = addDays(d, -1), i++) if (isWorkday(d, st)) out.unshift(d);
    return out;
  }

  // ── 5. 실적 입력 ─────────────────────────────────────
  /** 입력 화면 값 검사 → { ok, errors:{필드:문장}, warnings:[], record } */
  function validateResult(input, settingsIn, now) {
    var st = mergeSettings(settingsIn), errors = {}, warnings = [];
    var date = parseDate(input.date);
    if (!date) errors.date = '일자를 골라 주세요.';
    var process = str(input.process);
    if (!process) errors.process = '공정을 골라 주세요.';
    var item = normItem(input.item);
    if (!item) errors.item = '품번을 적어 주세요.';
    var qty = parseNum(input.qty);
    if (qty === null) errors.qty = '수량을 0 이상의 숫자로 적어 주세요.';
    var workers = parseNum(input.workers);
    if (workers === null || workers < 1 || Math.floor(workers) !== workers || workers > 200) errors.workers = '작업자수를 1 이상의 정수로 적어 주세요.';
    var hours = parseNum(input.hours);
    if (hours === null || hours <= 0 || hours > 24) errors.hours = '작업시간을 0보다 크고 24 이하로 적어 주세요(예: 7.5).';
    if (date && date > todayIso(now)) warnings.push('앞날짜 실적입니다. 일자를 확인해 주세요.');
    if (process && st.processes.map(function (p) { return p.name; }).indexOf(process) < 0) warnings.push('설정에 없는 공정입니다 — 설정 화면에서 공정을 추가하면 부하 계산에 들어갑니다.');
    var ok = !Object.keys(errors).length;
    return {
      ok: ok, errors: errors, warnings: warnings,
      record: ok ? { date: date, process: process, item: item, qty: qty, workers: workers, hours: hours, note: str(input.note), source: '입력' } : null
    };
  }
  function resultKey(r) { return [r.date, r.process, r.item, r.qty, r.workers == null ? '' : r.workers, r.hours == null ? '' : r.hours, r.note || ''].join('|'); }
  var seq = 0;
  function newId(prefix) { seq = (seq + 1) % 1000; return prefix + Date.now().toString(36) + pad(seq) + Math.floor(Math.random() * 1e4).toString(36); }

  // ── 6. 합치기 (같은 행을 두 번 세지 않음) ──────────────
  /** 생산실적: 완전히 같은 행은 한 번만. 입력 화면 행은 id 를 유지 */
  function mergeResults(list, add) {
    var keys = {}, out = list.slice(), added = 0, dup = 0;
    out.forEach(function (r) { keys[resultKey(r)] = 1; });
    add.forEach(function (r) {
      var k = resultKey(r);
      if (keys[k]) { dup++; return; }
      keys[k] = 1; out.push(Object.assign({ id: r.id || newId('r') }, r)); added++;
    });
    return { list: out, added: added, dup: dup };
  }
  function orderKey(o) { return [o.customer || '', o.poNo || '', o.item, o.dueDate].concat(o.poNo ? [] : [o.qty]).join('|'); }
  /** 발주서: 같은 고객사·발주번호·품번·납기 → 새 파일 값으로 바꿈(발주 변경 반영). 발주번호가 없으면 수량까지 같아야 같은 행 */
  function mergeOrders(list, add, fileName) {
    var idx = {}, out = list.slice(), added = 0, updated = 0, same = 0;
    out.forEach(function (o, i) { idx[orderKey(o)] = i; });
    add.forEach(function (o) {
      var k = orderKey(o), rec = Object.assign({}, o, { file: fileName || o.file || '' });
      if (idx[k] !== undefined) {
        var old = out[idx[k]];
        if (old.qty === rec.qty && (old.name || '') === (rec.name || '')) { same++; return; }
        out[idx[k]] = Object.assign({ id: old.id }, rec); updated++;
      } else { idx[k] = out.length; out.push(Object.assign({ id: newId('o') }, rec)); added++; }
    });
    return { list: out, added: added, updated: updated, same: same };
  }
  function deliveryKey(d) { return [d.customer || '', d.poNo || '', d.item, d.date, d.qty].join('|'); }
  function mergeDeliveries(list, add, fileName) {
    var keys = {}, out = list.slice(), added = 0, dup = 0;
    out.forEach(function (d) { keys[deliveryKey(d)] = 1; });
    add.forEach(function (d) {
      var k = deliveryKey(d);
      if (keys[k]) { dup++; return; }
      keys[k] = 1; out.push(Object.assign({ id: newId('d'), file: fileName || '' }, d)); added++;
    });
    return { list: out, added: added, dup: dup };
  }
  /** 재고현황: 새 파일이 통째로 바꿈(가장 최근 조사 기준). 같은 품번 행이 여럿이면 합칩니다 */
  function buildStock(rows, date, fileName) {
    var by = {}, order = [], dates = [];
    rows.forEach(function (r) {
      if (r.stockDate) dates.push(r.stockDate);
      if (!by[r.item]) { by[r.item] = { item: r.item, name: r.name || '', stock: 0, safety: null, rows: 0 }; order.push(r.item); }
      var x = by[r.item];
      x.stock += r.stock || 0; x.rows++;
      if (r.safety != null) x.safety = x.safety == null ? r.safety : Math.max(x.safety, r.safety);
      if (!x.name && r.name) x.name = r.name;
    });
    var d = parseDate(date) || (dates.length ? dates.sort()[dates.length - 1] : '');
    return { date: d, file: fileName || '', rows: order.map(function (k) { return by[k]; }), mixedDates: uniq(dates).length > 1 };
  }

  // ── 7. 계산 ──────────────────────────────────────────
  function manHours(r) { return r.hours == null ? null : (r.workers == null ? 1 : r.workers) * r.hours; }
  /** 발주에 납품을 붙입니다 — ① 발주번호가 같은 것 ② 남은 것은 같은 품번(고객사가 둘 다 있으면 같아야)에 납기 빠른 순 */
  function allocateDeliveries(orders, deliveries) {
    var os = orders.map(function (o) { return Object.assign({}, o, { shipped: 0 }); });
    os.sort(function (a, b) { return a.item < b.item ? -1 : a.item > b.item ? 1 : a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : str(a.poNo) < str(b.poNo) ? -1 : str(a.poNo) > str(b.poNo) ? 1 : 0; });
    function compat(o, d) { return o.item === d.item && (!o.customer || !d.customer || o.customer === d.customer); }
    function fill(cands, left) {
      cands.forEach(function (o) { if (left <= 0) return; var take = Math.min(left, o.qty - o.shipped); if (take > 0) { o.shipped += take; left -= take; } });
      return left;
    }
    var ds = deliveries.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var rest = [];
    ds.forEach(function (d) {
      var left = d.qty;
      if (d.poNo) left = fill(os.filter(function (o) { return compat(o, d) && o.poNo && o.poNo === d.poNo; }), left);
      if (left > 0) rest.push({ d: d, left: left });
    });
    var unmatched = [];
    rest.forEach(function (x) {
      var left = fill(os.filter(function (o) { return compat(o, x.d); }), x.left);
      if (left > 0) unmatched.push(Object.assign({}, x.d, { excess: left }));
    });
    os.forEach(function (o) { o.remain = Math.max(0, o.qty - o.shipped); });
    return { orders: os, unmatched: unmatched };
  }

  /** 공정·품번별 표준(개/인시). 설정값 > 품번 실적 평균 > 공정 실적 평균. 실적은 base 전 rateDays 근무일 */
  function rateTable(results, st, base) {
    var days = lastWorkdays(base, st.rateDays, st), from = days[0] || base;
    var agg = {};
    results.forEach(function (r) {
      if (r.date < from || r.date >= base) return;
      var mh = manHours(r);
      if (!(mh > 0)) return;
      [r.process + '\u0000*', r.process + '\u0000' + r.item].forEach(function (k) {
        if (!agg[k]) agg[k] = { qty: 0, mh: 0 };
        agg[k].qty += r.qty; agg[k].mh += mh;
      });
    });
    var std = {};
    st.processes.forEach(function (p) { if (p.stdRate > 0) std[p.name] = p.stdRate; });
    return {
      from: from,
      get: function (process, item) {
        if (std[process]) return { rate: std[process], src: '설정' };
        var a = agg[process + '\u0000' + item];
        if (a && a.mh > 0 && a.qty > 0) return { rate: a.qty / a.mh, src: '품번 실적' };
        var b = agg[process + '\u0000*'];
        if (b && b.mh > 0 && b.qty > 0) return { rate: b.qty / b.mh, src: '공정 실적' };
        return { rate: null, src: '없음' };
      },
      process: function (process) {
        if (std[process]) return std[process];
        var b = agg[process + '\u0000*'];
        return b && b.mh > 0 ? b.qty / b.mh : null;
      }
    };
  }

  /** 전체 계산. db = { results, orders, deliveries, stock:{date, rows}, settings } */
  function analyze(db, now) {
    var st = mergeSettings(db.settings);
    var base = st.baseDate || todayIso(now);
    var horizonEnd = addDays(base, st.horizonDays);
    var procNames = st.processes.map(function (p) { return p.name; });
    var finish = procNames[procNames.length - 1];
    var stock = db.stock || { date: '', rows: [] };
    var snap = stock.date || '';
    var results = (db.results || []).filter(function (r) { return r && r.date && r.item && r.process; });
    var warnings = [];
    if (!stock.rows || !stock.rows.length) warnings.push({ code: 'no_stock', text: '재고현황이 없어 기초재고를 0 으로 봅니다.' });
    else if (!snap) warnings.push({ code: 'no_stock_date', text: '재고현황 기준일이 없어 모든 실적·납품을 재고에 반영했습니다. 가져오기에서 기준일을 적어 주세요.' });
    if (snap && snap > base) warnings.push({ code: 'stock_after_base', text: '재고 기준일(' + snap + ')이 분석 기준일(' + base + ')보다 늦습니다.' });
    var unknownProc = uniq(results.map(function (r) { return r.process; }).filter(function (p) { return procNames.indexOf(p) < 0; }));
    if (unknownProc.length) warnings.push({ code: 'unknown_process', text: '설정에 없는 공정 실적: ' + unknownProc.join(', ') + ' — 공정 분석에는 나오지만 재고·부하 계산에서는 빠집니다.' });

    var alloc = allocateDeliveries(db.orders || [], db.deliveries || []);
    alloc.unmatched.forEach(function (u) { warnings.push({ code: 'excess_delivery', text: u.date + ' ' + u.item + ' 납품 ' + u.qty + ' 가운데 ' + u.excess + '개는 맞는 발주가 없습니다(발주서 누락 또는 다른 품번 표기).' }); });

    // 품번 모으기
    var items = {}, order = [];
    function it(code, name) {
      if (!items[code]) { items[code] = { item: code, name: '', customers: [], opening: 0, hasStock: false, safety: st.defaultSafety, safetyFromFile: false, prod: 0, ship: 0, cum: {}, orders: [] }; order.push(code); }
      if (name && !items[code].name) items[code].name = name;
      return items[code];
    }
    (stock.rows || []).forEach(function (s) {
      var x = it(s.item, s.name); x.opening += s.stock || 0; x.hasStock = true;
      if (s.safety != null) { x.safety = s.safety; x.safetyFromFile = true; }
    });
    alloc.orders.forEach(function (o) {
      var x = it(o.item, o.name); x.orders.push(o);
      if (o.customer && x.customers.indexOf(o.customer) < 0) x.customers.push(o.customer);
    });
    results.forEach(function (r) {
      if (procNames.indexOf(r.process) < 0) return;
      var x = it(r.item);
      if (snap && r.date < snap) return;
      if (r.date > base) return;
      x.cum[r.process] = (x.cum[r.process] || 0) + r.qty;
      if (r.process === finish) x.prod += r.qty;
    });
    (db.deliveries || []).forEach(function (d) {
      var x = it(d.item, d.name);
      if (snap && d.date < snap) return;
      if (d.date > base) return;
      x.ship += d.qty;
    });

    // 품번별 최근 평균 완성 실적(근무일당)
    var rrDays = lastWorkdays(base, st.runRateDays, st);
    var rrFrom = rrDays[0] || base;
    var rr = {};
    results.forEach(function (r) { if (r.process === finish && r.date >= rrFrom && r.date < base) rr[r.item] = (rr[r.item] || 0) + r.qty; });

    var rates = rateTable(results, st, base);
    var itemRows = [], orderRows = [];
    order.forEach(function (code) {
      var x = items[code];
      var onHand = x.opening + x.prod - x.ship;
      var runRate = st.useRunRate && rrDays.length ? (rr[code] || 0) / rrDays.length : 0;
      // 발주 진도 — 출하 완료 + 완성재고를 납기 빠른 발주부터
      var os = x.orders.slice().sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0; });
      var pool = Math.max(0, onHand), cumUncovered = 0;
      var rrAll = rrDays.length ? (rr[code] || 0) / rrDays.length : 0; // 예상 충당일은 설정과 상관없이 실제 평균으로
      os.forEach(function (o) {
        var covered = Math.min(pool, o.remain); pool -= covered;
        var uncovered = o.remain - covered;
        cumUncovered += uncovered;
        var eta = null;
        if (uncovered > 0 && rrAll > 0) eta = etaDate(base, cumUncovered, rrAll, st);
        var progress = o.qty > 0 ? (o.shipped + covered) / o.qty : 1;
        var status;
        if (o.remain === 0) status = '출하 완료';
        else if (uncovered === 0) status = o.dueDate < base ? '출하 지연(재고 있음)' : '재고 확보';
        else if (o.dueDate <= base) status = '납기 지남';
        else if (!eta) status = '지연 우려(완성 실적 없음)';
        else if (eta > o.dueDate) status = '지연 우려';
        else status = '진행 중';
        orderRows.push({
          id: o.id, customer: o.customer || '', poNo: o.poNo || '', item: code, name: x.name, dueDate: o.dueDate, qty: o.qty,
          shipped: o.shipped, remain: o.remain, covered: covered, uncovered: uncovered, progress: progress, eta: eta, status: status,
          daysLeft: daysBetween(base, o.dueDate)
        });
      });
      // 일자별 예상재고
      var dueBy = {};
      var overdueRemain = 0;
      os.forEach(function (o) {
        if (!o.remain) return;
        if (o.dueDate <= base) overdueRemain += o.remain;
        else if (o.dueDate <= horizonEnd) dueBy[o.dueDate] = (dueBy[o.dueDate] || 0) + o.remain;
      });
      var proj = onHand - overdueRemain;
      var daily = [{ date: base, prodIn: 0, out: overdueRemain, stock: proj, gap: proj - x.safety }];
      var minProj = proj, firstBelow = proj < x.safety ? base : null, firstNeg = proj < 0 ? base : null;
      for (var d = addDays(base, 1); d <= horizonEnd; d = addDays(d, 1)) {
        var pin = runRate > 0 && isWorkday(d, st) ? runRate : 0;
        var out = dueBy[d] || 0;
        proj += pin - out;
        daily.push({ date: d, prodIn: pin, out: out, stock: proj, gap: proj - x.safety });
        if (proj < minProj) minProj = proj;
        if (firstBelow === null && proj < x.safety) firstBelow = d;
        if (firstNeg === null && proj < 0) firstNeg = d;
      }
      var status;
      if (firstNeg !== null) status = daysBetween(base, firstNeg) <= st.urgentDays ? '긴급' : '결품 예상';
      else if (firstBelow !== null) status = '안전재고 미달';
      else status = '정상';
      var remainH = sum(os.filter(function (o) { return o.dueDate <= horizonEnd; }), function (o) { return o.remain; });
      var orderSum = sum(os, function (o) { return o.qty; });
      var gotSum = sum(orderRows.filter(function (r) { return r.item === code; }), function (r) { return r.shipped + r.covered; });
      var flags = [];
      if (!x.hasStock) flags.push('재고현황에 없음(기초 0)');
      if (onHand < 0) flags.push('계산 재고가 음수 — 기초재고·실적·납품 누락 확인');
      if (!os.length) flags.push('발주 없음');
      if (overdueRemain) flags.push('납기 지난 미출하 ' + overdueRemain);
      itemRows.push({
        item: code, name: x.name, customers: x.customers, opening: x.opening, prod: x.prod, ship: x.ship, onHand: onHand, safety: x.safety,
        runRate: runRate, remainH: remainH, overdueRemain: overdueRemain, minProj: minProj, endStock: proj,
        shortQty: Math.max(0, x.safety - minProj), firstBelow: firstBelow, firstNeg: firstNeg, status: status, daily: daily,
        orderSum: orderSum, progress: orderSum > 0 ? gotSum / orderSum : null, cum: x.cum, flags: flags
      });
    });
    var rank = { '긴급': 0, '결품 예상': 1, '안전재고 미달': 2, '정상': 3 };
    itemRows.sort(function (a, b) { return rank[a.status] - rank[b.status] || (a.firstNeg || a.firstBelow || '9999').localeCompare(b.firstNeg || b.firstBelow || '9999') || b.shortQty - a.shortQty || a.item.localeCompare(b.item); });
    orderRows.sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.item.localeCompare(b.item); });

    var load = processLoad(itemRows, items, st, base, horizonEnd, rates, finish);
    var perf = processPerformance(results, st, base);
    var res = { base: base, horizonEnd: horizonEnd, snap: snap, finish: finish, settings: st, items: itemRows, orders: orderRows, load: load, perf: perf, warnings: warnings, rateFrom: rates.from, runRateFrom: rrFrom, runRateDays: rrDays.length };
    res.alerts = buildAlerts(res);
    res.kpi = kpis(res);
    return res;
  }
  /** 매 근무일 rate 개씩 만들면 need 개가 되는 날 */
  function etaDate(base, need, rate, st) {
    var made = 0;
    for (var d = addDays(base, 1), i = 0; i < 400; d = addDays(d, 1), i++) {
      if (isWorkday(d, st)) made += rate;
      if (made >= need - 1e-9) return d;
    }
    return null;
  }

  /* 공정 부하 — 납기 시점마다 「그 날까지 필요한 인시」와 「그 날까지 쓸 수 있는 인시」를 비교합니다.
     필요 수량(품번) = 그 날까지 납기 미출하 잔량 + 안전재고 − 현재고 (0 미만은 0)
     공정 p 에서 더 만들 수량 = 필요 수량 − 이미 p 를 지나 완성 전인 수량(재공, 추정) */
  function processLoad(itemRows, items, st, base, horizonEnd, rates, finish) {
    var checkDates = uniq(itemRows.reduce(function (a, r) { return a.concat(r.daily.filter(function (d) { return d.out > 0 && d.date > base; }).map(function (d) { return d.date; })); }, []).concat([horizonEnd])).sort();
    var out = [];
    st.processes.forEach(function (p) {
      var dh = dailyHours(p);
      var noRate = [];
      var wip = {};
      itemRows.forEach(function (r) {
        var x = items[r.item];
        wip[r.item] = p.name === finish ? 0 : Math.max(0, (x.cum[p.name] || 0) - (x.cum[finish] || 0));
      });
      function reqAt(d) {
        var hrs = 0, qty = 0, by = [];
        itemRows.forEach(function (r) {
          var dueSoFar = sum(r.daily.filter(function (z) { return z.date <= d; }), function (z) { return z.out; });
          var need = Math.max(0, dueSoFar + r.safety - r.onHand);
          var q = Math.max(0, need - wip[r.item]);
          if (!q) return;
          var rt = rates.get(p.name, r.item);
          if (!rt.rate) { if (noRate.indexOf(r.item) < 0) noRate.push(r.item); return; }
          hrs += q / rt.rate; qty += q;
          by.push({ item: r.item, qty: q, hours: q / rt.rate, rate: rt.rate, src: rt.src });
        });
        return { hours: hrs, qty: qty, by: by };
      }
      var points = checkDates.map(function (d) {
        var wd = workdaysBetween(base, d, st), cap = wd * dh, rq = reqAt(d);
        return { date: d, workdays: wd, cap: cap, req: rq.hours, qty: rq.qty, ratio: cap > 0 ? rq.hours / cap : (rq.hours > 0 ? Infinity : 0) };
      });
      var full = reqAt(horizonEnd);
      var wdH = workdaysBetween(base, horizonEnd, st), capH = wdH * dh;
      var worst = null;
      points.forEach(function (pt) { if (pt.workdays > 0 && (!worst || pt.ratio > worst.ratio)) worst = pt; });
      var level = '적정', shortHours = 0, addPeople = 0, spareHours = 0;
      if (worst && worst.ratio * 100 >= st.overloadPct && worst.req > 0) {
        level = '투입 늘리기';
        shortHours = Math.max(0, worst.req - worst.cap);
        addPeople = p.shiftHours > 0 && worst.workdays > 0 ? Math.ceil(shortHours / (worst.workdays * p.shiftHours) - 1e-9) : 0;
      } else if (capH > 0 && full.hours < capH * st.slackPct / 100) {
        level = '여유';
        spareHours = capH * st.slackPct / 100 - full.hours;
      }
      out.push({
        process: p.name, headcount: p.headcount, shiftHours: p.shiftHours, dailyHours: dh, rate: rates.process(p.name),
        reqHours: full.hours, reqQty: full.qty, capHours: capH, workdays: wdH, ratio: capH > 0 ? full.hours / capH : null,
        worst: worst, level: level, shortHours: shortHours, addPeople: addPeople, spareHours: spareHours, by: full.by, noRate: noRate, points: points, wip: wip
      });
    });
    return out;
  }

  /** 공정별 실적 분석 — 일자별 수량·인시·시간당 생산·능률(표준 대비)·일 목표 대비, 최근 능률 */
  function processPerformance(results, st, base) {
    var names = uniq(st.processes.map(function (p) { return p.name; }).concat(results.map(function (r) { return r.process; })));
    var out = [];
    names.forEach(function (name) {
      var p = st.processes.filter(function (x) { return x.name === name; })[0] || { name: name, stdRate: null, dailyTarget: null };
      var rs = results.filter(function (r) { return r.process === name && r.date <= base; });
      // 최근 구간 = 그 공정의 마지막 실적일까지 근무일 effDays 개 (오늘 실적을 아직 안 넣었어도 하루가 비지 않게)
      var lastDay = rs.reduce(function (m, r) { return r.date > m ? r.date : m; }, '') || base;
      var recentDays = lastWorkdays(addDays(lastDay, 1), st.effDays, st);
      var recentFrom = recentDays[0] || lastDay;
      var byDay = {};
      rs.forEach(function (r) {
        if (!byDay[r.date]) byDay[r.date] = { date: r.date, qty: 0, mh: 0, mhQty: 0, workers: 0, rows: 0 };
        var b = byDay[r.date], mh = manHours(r);
        b.qty += r.qty; b.rows++;
        if (mh > 0) { b.mh += mh; b.mhQty += r.qty; }
        if (r.workers != null) b.workers += r.workers;
      });
      var days = Object.keys(byDay).sort().map(function (d) { return byDay[d]; });
      // 기준 능력 = 설정 표준, 없으면 최근 구간 앞의 실적 평균(최근 구간과 섞지 않음)
      var before = days.filter(function (b) { return b.date < recentFrom; });
      var baseRate = p.stdRate || (sum(before, function (b) { return b.mh; }) > 0 ? sum(before, function (b) { return b.mhQty; }) / sum(before, function (b) { return b.mh; }) : null);
      var stdSrc = p.stdRate ? '설정' : baseRate ? '최근 ' + st.effDays + '근무일 이전 실적 평균' : '없음';
      days.forEach(function (b) {
        b.rate = b.mh > 0 ? b.mhQty / b.mh : null;
        b.eff = b.rate != null && baseRate ? b.rate / baseRate : null;
        b.stdQty = baseRate && b.mh > 0 ? baseRate * b.mh : null;
        b.targetAch = p.dailyTarget ? b.qty / p.dailyTarget : null;
      });
      var recent = days.filter(function (b) { return b.date >= recentFrom; });
      var rMh = sum(recent, function (b) { return b.mh; });
      var recentRate = rMh > 0 ? sum(recent, function (b) { return b.mhQty; }) / rMh : null;
      var allMh = sum(days, function (b) { return b.mh; });
      // 주별
      var weeks = {};
      days.forEach(function (b) {
        var w = mondayOf(b.date);
        if (!weeks[w]) weeks[w] = { week: w, qty: 0, mh: 0, mhQty: 0, days: 0 };
        weeks[w].qty += b.qty; weeks[w].mh += b.mh; weeks[w].mhQty += b.mhQty; weeks[w].days++;
      });
      var weekRows = Object.keys(weeks).sort().map(function (w) {
        var x = weeks[w]; x.rate = x.mh > 0 ? x.mhQty / x.mh : null; x.eff = x.rate != null && baseRate ? x.rate / baseRate : null;
        x.targetAch = p.dailyTarget ? x.qty / (p.dailyTarget * x.days) : null; return x;
      });
      out.push({
        process: name, known: st.processes.some(function (x) { return x.name === name; }), stdRate: baseRate, stdSrc: stdSrc, dailyTarget: p.dailyTarget,
        days: days, weeks: weekRows, totalQty: sum(days, function (b) { return b.qty; }), totalMh: allMh,
        avgRate: allMh > 0 ? sum(days, function (b) { return b.mhQty; }) / allMh : null,
        recentFrom: recentFrom, recentRate: recentRate, recentEff: recentRate != null && baseRate ? recentRate / baseRate : null, recentDays: recent.length
      });
    });
    return out;
  }

  /** 알림 목록 — 재고 과부족 · 근무 투입조정 · 능률 저하 · 납기 지연 우려 · 자료 점검 */
  function buildAlerts(res) {
    var st = res.settings, A = [];
    res.items.forEach(function (r) {
      if (r.status === '정상') return;
      var when = r.firstNeg || r.firstBelow;
      var lv = r.status === '긴급' ? '긴급' : r.status === '결품 예상' ? '경고' : '주의';
      A.push({
        level: lv, kind: 'stock', item: r.item,
        title: r.item + (r.name ? ' ' + r.name : '') + ' — ' + (r.firstNeg ? '결품 예상 ' + fmtDate(r.firstNeg) : '안전재고 미달 ' + fmtDate(r.firstBelow)),
        detail: '현재고 ' + fmtN(r.onHand) + ', 안전재고 ' + fmtN(r.safety) + ', ' + st.horizonDays + '일 안 최저 예상재고 ' + fmtN(r.minProj) + ' → 부족 ' + fmtN(r.shortQty) + '개' +
          (r.runRate > 0 ? ' (최근 평균 완성 ' + fmtN(r.runRate, 1) + '개/근무일 반영)' : ' (예상 생산 반영 없음)'),
        date: when
      });
    });
    res.load.forEach(function (l) {
      if (l.level === '투입 늘리기') {
        A.push({
          level: l.worst && daysBetween(res.base, l.worst.date) <= st.urgentDays ? '긴급' : '경고', kind: 'load', process: l.process,
          title: l.process + ' 공정 — 근무 투입 늘리기 필요',
          detail: fmtDate(l.worst.date) + '까지 필요 ' + fmtN(l.worst.req, 1) + '인시 / 가용 ' + fmtN(l.worst.cap, 1) + '인시(' + fmtPct(l.worst.ratio) + '). ' +
            (l.addPeople ? '하루 ' + l.addPeople + '명 더 투입(또는 부족 ' + fmtN(l.shortHours, 1) + '인시만큼 잔업)이 필요합니다.' : '기준 비율을 넘었습니다 — 잔업·작업 순서 조정을 검토해 주세요.') + (l.noRate.length ? ' 표준이 없어 빠진 품번: ' + l.noRate.join(', ') : ''),
          date: l.worst.date
        });
      } else if (l.level === '여유') {
        A.push({ level: '정보', kind: 'load', process: l.process, title: l.process + ' 공정 — 여유(지원 가능)', detail: st.horizonDays + '일 필요 ' + fmtN(l.reqHours, 1) + '인시 / 가용 ' + fmtN(l.capHours, 1) + '인시(' + fmtPct(l.ratio) + '). 약 ' + fmtN(l.spareHours, 0) + '인시를 다른 공정에 보낼 수 있습니다.' });
      }
      if (l.noRate.length && l.level !== '투입 늘리기') A.push({ level: '주의', kind: 'data', process: l.process, title: l.process + ' 공정 — 표준(개/인시)이 없어 부하에서 빠진 품번', detail: l.noRate.join(', ') + ' — 설정에서 공정 표준을 적거나 작업자수·작업시간이 있는 실적을 넣어 주세요.' });
    });
    res.perf.forEach(function (p) {
      if (p.recentEff != null && p.recentEff * 100 < st.effLowPct) {
        A.push({ level: '경고', kind: 'eff', process: p.process, title: p.process + ' 공정 — 최근 능률 ' + fmtPct(p.recentEff), detail: '최근 ' + p.recentDays + '근무일(' + p.recentFrom + '~) 시간당 ' + fmtN(p.recentRate, 2) + '개/인시, 기준 ' + fmtN(p.stdRate, 2) + '개/인시(' + p.stdSrc + '). 설비·자재·인원 변동을 확인해 주세요.' });
      }
    });
    res.orders.forEach(function (o) {
      if (o.status === '지연 우려' || o.status === '납기 지남' || o.status === '지연 우려(완성 실적 없음)') {
        if (o.daysLeft > st.horizonDays) return;
        A.push({ level: o.status === '납기 지남' ? '경고' : '주의', kind: 'order', item: o.item, title: o.item + ' 발주 ' + (o.poNo || '') + ' (' + (o.customer || '고객사 미기재') + ', 납기 ' + o.dueDate + ') — ' + o.status, detail: '진도율 ' + fmtPct(o.progress) + ', 남은 ' + fmtN(o.uncovered) + '개' + (o.eta ? ', 예상 충당일 ' + o.eta : ''), date: o.dueDate });
      }
    });
    res.warnings.forEach(function (w) { A.push({ level: '주의', kind: 'data', title: '자료 점검', detail: w.text }); });
    var rank = { '긴급': 0, '경고': 1, '주의': 2, '정보': 3 };
    var kr = { stock: 0, load: 1, eff: 2, order: 3, data: 4 };
    A.sort(function (a, b) { return rank[a.level] - rank[b.level] || kr[a.kind] - kr[b.kind] || (a.date || '9999').localeCompare(b.date || '9999'); });
    return A;
  }
  var ALERT_KIND = { stock: '재고 과부족', load: '근무 투입조정', eff: '공정 능률', order: '납기 진도', data: '자료 점검' };

  function kpis(res) {
    var open = res.orders.filter(function (o) { return o.remain > 0; });
    var week = res.orders.filter(function (o) { return o.remain > 0 && o.dueDate > res.base && o.daysLeft <= 7; });
    var qty = sum(open, function (o) { return o.qty; });
    var got = sum(open, function (o) { return o.shipped + o.covered; });
    return {
      items: res.items.length,
      short: res.items.filter(function (r) { return r.status === '긴급' || r.status === '결품 예상'; }).length,
      below: res.items.filter(function (r) { return r.status === '안전재고 미달'; }).length,
      openOrders: open.length, weekOrders: week.length, weekQty: sum(week, function (o) { return o.remain; }),
      openProgress: qty > 0 ? got / qty : null,
      late: res.orders.filter(function (o) { return o.status === '지연 우려' || o.status === '납기 지남' || o.status === '지연 우려(완성 실적 없음)'; }).length,
      overload: res.load.filter(function (l) { return l.level === '투입 늘리기'; }).map(function (l) { return l.process; }),
      lowEff: res.perf.filter(function (p) { return p.recentEff != null && p.recentEff * 100 < res.settings.effLowPct; }).map(function (p) { return p.process; }),
      urgent: res.alerts.filter(function (a) { return a.level === '긴급'; }).length
    };
  }

  // ── 8. AI 프롬프트 (반자동) — 계산된 사실만, 고객사·품번은 별칭으로(기본) ──────
  var ITEM_ALIAS = '품목', CUST_ALIAS = '거래처';
  function assignAliases(map, keys, prefix) {
    var out = {}, used = 0, re = new RegExp('^' + prefix + '(\\d+)$');
    Object.keys(map || {}).forEach(function (k) { var m = re.exec(map[k]); if (m) { out[k] = map[k]; used = Math.max(used, +m[1]); } });
    uniq((keys || []).map(str).filter(Boolean)).sort().forEach(function (k) { if (!out[k]) out[k] = prefix + (++used); });
    return out;
  }
  /** opts: { maskItems, maskCustomers, aliases:{items, customers}, includeNames } → { prompt, used:{items, customers}, leaks } */
  function buildAiPrompt(res, opts) {
    opts = opts || {};
    var ia = opts.maskItems !== false ? (opts.aliases && opts.aliases.items) || {} : null;
    var ca = opts.maskCustomers !== false ? (opts.aliases && opts.aliases.customers) || {} : null;
    var used = { items: {}, customers: {} };
    function P(code) { if (ia && ia[code]) { used.items[code] = ia[code]; return ia[code]; } return code; }
    function C(c) { if (!c) return '고객사 미기재'; if (ca && ca[c]) { used.customers[c] = ca[c]; return ca[c]; } return c; }
    var st = res.settings, L = [];
    L.push('너는 제조업 계획운영팀의 생산관리 보조야. 아래 [사실]은 재고현황·발주서·납품이력·공정 실적 엑셀에서 도구가 규칙으로 계산한 값이야.');
    L.push('[사실]에 있는 숫자만 근거로 삼아 줘. 숫자를 새로 만들거나 바꾸지 말고, 기록에 없는 원인은 반드시 「추정」이라고 표시해 줘.');
    if (ia || ca) L.push('보안상 ' + [ia ? '품번은 「' + ITEM_ALIAS + '1」' : '', ca ? '고객사는 「' + CUST_ALIAS + '1」' : ''].filter(Boolean).join(', ') + ' 같은 별칭으로 바꿔 두었어. 답에서도 별칭을 띄어 쓰지 말고 그대로 써 줘.');
    L.push('');
    L.push('[사실]');
    L.push('- 기준일 ' + res.base + ', 보는 기간 ' + st.horizonDays + '일(~' + res.horizonEnd + '), 재고 기준일 ' + (res.snap || '없음') + ', 완성 공정 ' + res.finish);
    L.push('- 계산식: 현재고 = 기초재고 + 완성 공정 실적 − 납품. 예상재고 = 현재고 − 납기별 미출하 발주' + (st.useRunRate ? ' + 최근 ' + st.runRateDays + '근무일 평균 완성 실적(근무일마다)' : '') + '.');
    var bad = res.items.filter(function (r) { return r.status !== '정상'; });
    L.push('- 재고 과부족 ' + bad.length + '개 품번 (품번 | 상태 | 현재고 | 안전재고 | 최저 예상재고 | 부족수량 | 첫 부족일 | 최근 평균 완성/근무일)');
    bad.forEach(function (r) {
      L.push('  ' + [P(r.item) + (opts.includeNames && r.name ? '(' + r.name + ')' : ''), r.status, r.onHand, r.safety, round(r.minProj, 1), round(r.shortQty, 1), r.firstNeg || r.firstBelow, round(r.runRate, 1)].join(' | '));
    });
    if (!bad.length) L.push('  (없음)');
    L.push('- 공정 부하 (공정 | 인원×근무시간 | 필요 인시 | 가용 인시 | 부하율 | 판정 | 가장 빠듯한 날)');
    res.load.forEach(function (l) {
      L.push('  ' + [l.process, l.headcount + '명×' + l.shiftHours + 'h', round(l.reqHours, 1), round(l.capHours, 1), fmtPct(l.ratio), l.level + (l.addPeople ? '(하루 ' + l.addPeople + '명 추가)' : ''), l.worst ? l.worst.date + ' ' + fmtPct(l.worst.ratio) : '-'].join(' | '));
    });
    L.push('- 공정 능률 (공정 | 기준 개/인시 | 최근 ' + st.effDays + '근무일 개/인시 | 능률)');
    res.perf.forEach(function (p) { L.push('  ' + [p.process, round(p.stdRate, 2), round(p.recentRate, 2), fmtPct(p.recentEff)].join(' | ')); });
    var late = res.orders.filter(function (o) { return (o.status === '지연 우려' || o.status === '납기 지남' || o.status === '지연 우려(완성 실적 없음)') && o.daysLeft <= st.horizonDays; });
    L.push('- 납기 지연 우려 발주 ' + late.length + '건 (고객사 | 품번 | 납기 | 발주수량 | 진도율 | 남은 수량 | 예상 충당일)');
    late.forEach(function (o) { L.push('  ' + [C(o.customer), P(o.item), o.dueDate, o.qty, fmtPct(o.progress), o.uncovered, o.eta || '-'].join(' | ')); });
    if (!late.length) L.push('  (없음)');
    L.push('');
    L.push('[요청] 한국어로 짧게 정리해 줘.');
    L.push('1. 이번 주 한 줄 요약');
    L.push('2. 먼저 대응할 품번·발주 순서와 이유(근거 숫자 인용)');
    L.push('3. 공정별 근무 투입조정 제안 — 여유 공정에서 빠듯한 공정으로 옮길 인원·잔업 시간(인시 숫자로)');
    L.push('4. 현장에서 확인할 것(공정마다 2~3개)');
    L.push('확실하지 않은 것은 「확인 필요」라고 적어 줘.');
    var text = L.join('\n');
    var leaks = [];
    if (ia) Object.keys(ia).forEach(function (k) { if (k.length >= 3 && text.indexOf(k) >= 0) leaks.push(k); });
    if (ca) Object.keys(ca).forEach(function (k) { if (k.length >= 2 && text.indexOf(k) >= 0) leaks.push(k); });
    return { prompt: text, used: used, leaks: leaks };
  }
  /** AI 답의 별칭 → 실제 이름. 「품목 3개」처럼 수를 세는 말은 그대로 */
  function unmaskText(text, aliases) {
    var back = {};
    [(aliases && aliases.items) || {}, (aliases && aliases.customers) || {}].forEach(function (m) { Object.keys(m).forEach(function (k) { back[m[k]] = k; }); });
    return String(text == null ? '' : text).replace(new RegExp('(' + ITEM_ALIAS + '|' + CUST_ALIAS + ')(\\d+)(?![0-9개건종가곳])', 'g'), function (all) { return back[all] || all; });
  }

  // ── 9. 내보내기 ──────────────────────────────────────
  var RESULT_HEAD = ['일자', '공정', '품번', '수량', '작업자수', '작업시간', '비고', '입력경로'];
  function resultSheet(results) {
    return [RESULT_HEAD].concat(results.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.process.localeCompare(b.process); }).map(function (r) {
      return [r.date, r.process, r.item, r.qty, r.workers == null ? '' : r.workers, r.hours == null ? '' : r.hours, r.note || '', r.source || ''];
    }));
  }
  function exportSheets(res, db) {
    var s = {};
    s['알림'] = [['등급', '구분', '제목', '내용']].concat(res.alerts.map(function (a) { return [a.level, ALERT_KIND[a.kind] || a.kind, a.title, a.detail]; }));
    s['재고과부족'] = [['품번', '품명', '상태', '기초재고', '완성실적', '납품', '현재고', '안전재고', '평균완성/근무일', '기간내 미출하', '최저 예상재고', '부족수량', '첫 부족일', '결품 예상일', '생산진도율', '확인 필요']]
      .concat(res.items.map(function (r) { return [r.item, r.name, r.status, r.opening, r.prod, r.ship, r.onHand, r.safety, round(r.runRate, 1), r.remainH, round(r.minProj, 1), round(r.shortQty, 1), r.firstBelow || '', r.firstNeg || '', r.progress == null ? '' : round(r.progress * 100, 1), r.flags.join(', ')]; }));
    s['일자별예상재고'] = [['품번', '일자', '요일', '예상 생산', '출하(납기)', '예상재고', '안전재고 대비']];
    res.items.forEach(function (r) { r.daily.forEach(function (d) { s['일자별예상재고'].push([r.item, d.date, WEEKDAY_KO[weekday(d.date)], round(d.prodIn, 1), d.out, round(d.stock, 1), round(d.gap, 1)]); }); });
    s['발주진도'] = [['고객사', '발주번호', '품번', '품명', '납기일', '발주수량', '출하완료', '미출하', '재고충당', '남은 생산', '진도율(%)', '예상 충당일', '상태']]
      .concat(res.orders.map(function (o) { return [o.customer, o.poNo, o.item, o.name, o.dueDate, o.qty, o.shipped, o.remain, o.covered, o.uncovered, round(o.progress * 100, 1), o.eta || '', o.status]; }));
    s['공정부하'] = [['공정', '인원', '근무시간/일', '가용 인시/일', '개/인시', '필요 수량', '필요 인시', '가용 인시', '부하율(%)', '판정', '추가 인원/일', '가장 빠듯한 날', '그날 부하율(%)']]
      .concat(res.load.map(function (l) { return [l.process, l.headcount, l.shiftHours, l.dailyHours, round(l.rate, 2), round(l.reqQty, 0), round(l.reqHours, 1), round(l.capHours, 1), l.ratio == null ? '' : round(l.ratio * 100, 1), l.level, l.addPeople || '', l.worst ? l.worst.date : '', l.worst && isFinite(l.worst.ratio) ? round(l.worst.ratio * 100, 1) : '']; }));
    s['공정실적'] = [['공정', '일자', '요일', '수량', '투입 인시', '개/인시', '기준 개/인시', '능률(%)', '일 목표 달성(%)']];
    res.perf.forEach(function (p) { p.days.forEach(function (b) { s['공정실적'].push([p.process, b.date, WEEKDAY_KO[weekday(b.date)], b.qty, round(b.mh, 1), round(b.rate, 2), round(p.stdRate, 2), b.eff == null ? '' : round(b.eff * 100, 1), b.targetAch == null ? '' : round(b.targetAch * 100, 1)]); }); });
    s['생산실적(표준형식)'] = resultSheet(db.results || []);
    s['발주서(원본)'] = [['고객사', '발주번호', '품번', '품명', '납기일', '발주수량', '파일']].concat((db.orders || []).map(function (o) { return [o.customer || '', o.poNo || '', o.item, o.name || '', o.dueDate, o.qty, o.file || '']; }));
    s['납품이력(원본)'] = [['고객사', '발주번호', '품번', '품명', '납품일', '납품수량', '파일']].concat((db.deliveries || []).map(function (d) { return [d.customer || '', d.poNo || '', d.item, d.name || '', d.date, d.qty, d.file || '']; }));
    s['재고현황(원본)'] = [['품번', '품명', '재고수량', '안전재고', '재고 기준일']].concat(((db.stock && db.stock.rows) || []).map(function (r) { return [r.item, r.name || '', r.stock, r.safety == null ? '' : r.safety, db.stock.date || '']; }));
    return s;
  }
  function toCsv(aoa) {
    return '﻿' + aoa.map(function (r) {
      return r.map(function (v) { var x = String(v == null ? '' : v); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; }).join(',');
    }).join('\r\n');
  }
  /** 공유용 글(메신저·메일) */
  function shareText(res) {
    var k = res.kpi, L = [];
    L.push('[생산진도 알림] 기준일 ' + fmtDate(res.base));
    L.push('결품 예상 품번 ' + k.short + '개, 안전재고 미달 ' + k.below + '개, 7일 안 납기 발주 ' + k.weekOrders + '건(' + fmtN(k.weekQty) + '개), 진행 중 발주 진도율 ' + fmtPct(k.openProgress));
    if (k.overload.length) L.push('투입 늘리기 필요 공정: ' + k.overload.join(', '));
    res.alerts.filter(function (a) { return a.level === '긴급' || a.level === '경고'; }).slice(0, 10).forEach(function (a) { L.push('- [' + a.level + '] ' + a.title); });
    return L.join('\n');
  }

  // ── 10. 저장 형식 ────────────────────────────────────
  function emptyDb() {
    return { schemaVersion: SCHEMA_VERSION, results: [], orders: [], deliveries: [], stock: { date: '', file: '', rows: [] }, settings: defaultSettings(), mappings: {}, files: [], aliases: { items: {}, customers: {} }, maskItems: true, maskCustomers: true, aiNote: '', sample: false };
  }
  function restoreDb(o) {
    var db = emptyDb();
    if (!o || typeof o !== 'object') return db;
    ['results', 'orders', 'deliveries', 'files'].forEach(function (k) { if (Array.isArray(o[k])) db[k] = o[k]; });
    if (o.stock && Array.isArray(o.stock.rows)) db.stock = { date: parseDate(o.stock.date) || '', file: str(o.stock.file), rows: o.stock.rows };
    db.settings = mergeSettings(o.settings);
    if (o.mappings && typeof o.mappings === 'object') db.mappings = o.mappings;
    if (o.aliases && typeof o.aliases === 'object') db.aliases = { items: o.aliases.items || {}, customers: o.aliases.customers || {} };
    db.maskItems = o.maskItems !== false; db.maskCustomers = o.maskCustomers !== false;
    db.aiNote = str(o.aiNote); db.sample = !!o.sample;
    return db;
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION, WEEKDAY_KO: WEEKDAY_KO, DATASETS: DATASETS, DATASET_KEYS: DATASET_KEYS, ALERT_KIND: ALERT_KIND, RESULT_HEAD: RESULT_HEAD,
    ITEM_ALIAS: ITEM_ALIAS, CUST_ALIAS: CUST_ALIAS,
    parseDate: parseDate, parseNum: parseNum, addDays: addDays, weekday: weekday, daysBetween: daysBetween, mondayOf: mondayOf, fmtDate: fmtDate, shortDate: shortDate, todayIso: todayIso,
    round: round, fmtN: fmtN, fmtPct: fmtPct, normItem: normItem,
    normHeader: normHeader, guessMapping: guessMapping, scoreDataset: scoreDataset, findHeaderRow: findHeaderRow, detectDataset: detectDataset, headerSignature: headerSignature,
    customerFromFileName: customerFromFileName, guessDateFromText: guessDateFromText, mapRows: mapRows, errorLabel: errorLabel,
    defaultSettings: defaultSettings, mergeSettings: mergeSettings, dailyHours: dailyHours, isWorkday: isWorkday, workdaysBetween: workdaysBetween, lastWorkdays: lastWorkdays,
    validateResult: validateResult, resultKey: resultKey, newId: newId,
    mergeResults: mergeResults, mergeOrders: mergeOrders, mergeDeliveries: mergeDeliveries, buildStock: buildStock,
    allocateDeliveries: allocateDeliveries, rateTable: rateTable, analyze: analyze, etaDate: etaDate,
    assignAliases: assignAliases, buildAiPrompt: buildAiPrompt, unmaskText: unmaskText,
    resultSheet: resultSheet, exportSheets: exportSheets, toCsv: toCsv, shareText: shareText,
    emptyDb: emptyDb, restoreDb: restoreDb
  };
});
