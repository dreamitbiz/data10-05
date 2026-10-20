/* 생산진도율 자동화 — 화면
   계산은 js/logic.js(PPLogic), 그래프는 js/charts.js, 저장은 js/store.js, AI 연결은 js/ai-endpoint.js·ai-panel.js. */
(function () {
  'use strict';
  var L = window.PPLogic, S = window.PPStore, C = window.PPCharts, AIP = window.AIPanel;
  var db = S.loadDb();
  var pref = S.loadUi();
  var ui = { pending: [], errors: [], progress: '', item: '', process: '', ordFilter: 'open', ordCust: '', entryDate: '', entryErr: {}, answer: '' };
  var main = document.getElementById('main');
  var res = null;

  /* ── 작은 도구 ───────────────────────────── */
  function h(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function fld(label, control, hint, err) {
    return h('label', { class: 'field' + (err ? ' invalid' : '') }, h('span', null, label), control, hint ? h('small', { class: 'hint' }, hint) : null, err ? h('small', { class: 'err' }, err) : null);
  }
  var toastTimer = null;
  function toast(msg, err) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' error' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 3800);
  }
  function save() {
    var ok = S.saveDb(db);
    document.getElementById('storeNote').textContent = ok ? '이 브라우저에 저장됨 · ' + S.sizeKb() + 'KB' : '저장 안 됨(브라우저 저장소가 막혔거나 가득 참) — 설정에서 JSON 백업을 받아 두세요';
    return ok;
  }
  function download(name, blob) {
    var a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px' }); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg || '복사했습니다.'); } catch (e) { toast('복사하지 못했습니다. 글을 직접 골라 복사해 주세요.', true); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(okMsg || '복사했습니다.'); }, fallback);
    else fallback();
  }
  function n0(v) { return L.fmtN(v); }
  function n1(v) { return L.fmtN(v, 1); }
  function pageHead(stage, title, lead, right) {
    return h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('div', { class: 'stage' }, stage), h('h1', null, title), lead ? h('p', { class: 'lead' }, lead) : null), right || null);
  }
  function tile(k, v, sub, cls) { return h('div', { class: 'tile' + (cls ? ' ' + cls : '') }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), sub ? h('div', { class: 'note' }, sub) : null); }
  function table(head, rows, opts) {
    opts = opts || {};
    var t = h('table', { class: 'list' + (opts.cls ? ' ' + opts.cls : '') });
    var tr = h('tr');
    head.forEach(function (x, i) { tr.appendChild(h('th', { class: opts.num && opts.num[i] ? 'num' : null, scope: 'col' }, x)); });
    t.appendChild(h('thead', null, tr));
    var tb = h('tbody');
    rows.forEach(function (r) {
      var row = h('tr', { class: r.cls || null });
      (r.cells || r).forEach(function (x, i) { row.appendChild(h('td', { class: (opts.num && opts.num[i] ? 'num' : '') || null }, x)); });
      tb.appendChild(row);
    });
    if (!rows.length) tb.appendChild(h('tr', null, h('td', { colspan: head.length, class: 'note' }, opts.empty || '없음')));
    t.appendChild(tb);
    return h('div', { class: 'table-wrap' }, t);
  }
  var TAG = { '긴급': 'bad', '결품 예상': 'bad', '안전재고 미달': 'warn', '정상': 'ok', '경고': 'bad', '주의': 'warn', '정보': 'info',
    '투입 늘리기': 'bad', '적정': 'ok', '여유': 'info', '출하 완료': 'ok', '재고 확보': 'ok', '진행 중': 'info', '지연 우려': 'warn', '지연 우려(완성 실적 없음)': 'warn', '납기 지남': 'bad', '출하 지연(재고 있음)': 'warn' };
  function tag(text) { return h('span', { class: 'tag ' + (TAG[text] || 'info') }, text); }
  function bar(v) {
    var p = v == null ? 0 : Math.max(0, Math.min(1, v));
    return h('span', { class: 'pbar', title: L.fmtPct(v) }, h('span', { class: 'pbar-track' }, h('span', { class: 'pbar-fill' + (p >= 1 ? ' full' : ''), style: 'width:' + Math.round(p * 100) + '%' })), h('span', { class: 'pbar-t' }, L.fmtPct(v)));
  }
  function hasData() { return db.results.length || db.orders.length || (db.stock.rows || []).length; }
  function analyze() { res = L.analyze(db); return res; }
  function emptyNotice() {
    return h('section', { class: 'card empty' },
      h('p', null, '아직 가져온 자료가 없습니다.'),
      h('p', null, '재고현황·발주서·납품이력 엑셀을 가져오거나, 현장 실적을 입력하거나, 가상 샘플로 먼저 둘러봐 주세요.'),
      h('div', { class: 'btn-row', style: 'justify-content:center' },
        h('button', { type: 'button', class: 'btn btn-primary', onclick: loadSample }, '가상 샘플로 시작'),
        h('a', { class: 'btn', href: '#/import' }, '엑셀 가져오기'),
        h('a', { class: 'btn', href: '#/entry' }, '실적 입력')));
  }
  function exportExcel() {
    var r = analyze(), sh = L.exportSheets(r, db), wb = XLSX.utils.book_new();
    Object.keys(sh).forEach(function (name) {
      var ws = XLSX.utils.aoa_to_sheet(sh[name]);
      ws['!cols'] = (sh[name][0] || []).map(function (x) { return { wch: Math.max(10, String(x).length * 2 + 2) }; });
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    });
    download('생산진도_' + r.base + '.xlsx', new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/octet-stream' }));
  }
  function exportResults() {
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(L.resultSheet(db.results)), '생산실적');
    download('생산실적_표준형식_' + L.todayIso() + '.xlsx', new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/octet-stream' }));
  }

  /* ── 0. 대시보드 ───────────────────────────── */
  function pageDash() {
    if (!hasData()) return [pageHead('대시보드', '오늘의 생산진도', '재고 과부족·납기 진도·공정 부하 알림을 한 화면에서 봅니다.'), emptyNotice()];
    var r = analyze(), k = r.kpi;
    var out = [pageHead('대시보드', '오늘의 생산진도', '기준일 ' + L.fmtDate(r.base) + ' · 앞으로 ' + r.settings.horizonDays + '일(~' + r.horizonEnd + ')을 봅니다.',
      h('div', { class: 'btn-row no-print' },
        h('button', { type: 'button', class: 'btn', onclick: function () { copyText(L.shareText(r), '공유 글을 복사했습니다. 메신저·메일에 붙여 넣어 주세요.'); } }, '공유 글 복사'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: exportExcel }, '엑셀로 내보내기')))];
    out.push(h('div', { class: 'tiles' },
      tile('결품 예상 품번', k.short + '개', '안전재고 미달 ' + k.below + '개', k.short ? 'bad' : ''),
      tile('7일 안 납기 발주', k.weekOrders + '건', n0(k.weekQty) + '개 남음'),
      tile('진행 중 발주 진도율', L.fmtPct(k.openProgress), '출하 + 재고 충당 / 발주 · 지연 우려 ' + k.late + '건'),
      tile('투입 늘리기 공정', k.overload.length ? k.overload.join(', ') : '없음', k.lowEff.length ? '능률 저하: ' + k.lowEff.join(', ') : '능률 저하 없음', k.overload.length ? 'bad' : '')));
    out.push(h('section', { class: 'card' }, h('h2', null, '알림 ' + r.alerts.length + '건'), alertList(r.alerts)));
    var risk = r.items.filter(function (x) { return x.status !== '정상'; })[0] || r.items[0];
    var figs = h('div', { class: 'charts' }, loadFigure(r));
    if (risk) figs.appendChild(projFigure(risk, r));
    out.push(h('section', { class: 'card' }, h('h2', null, '한눈에 보기'), figs,
      h('p', { class: 'note' }, '막대에 마우스를 올리거나 눌러 값을 볼 수 있습니다. 자세한 표는 ③ 재고 과부족 · ⑤ 공정 분석에 있습니다.')));
    return out;
  }
  var KIND_HREF = { stock: '#/stock', load: '#/process', eff: '#/process', order: '#/progress', data: '#/import' };
  function alertList(alerts) {
    if (!alerts.length) return h('p', { class: 'note' }, '알림이 없습니다.');
    return h('div', { class: 'an-list' }, alerts.map(function (a) {
      return h('div', { class: 'an lv-' + (TAG[a.level] || 'info') },
        h('div', { class: 'an-top' }, tag(a.level), h('span', { class: 'kind meta' }, L.ALERT_KIND[a.kind] || a.kind), h('a', { class: 'an-title', href: KIND_HREF[a.kind] || '#/dash', onclick: function () { if (a.item) ui.item = a.item; if (a.process) ui.process = a.process; } }, a.title)),
        h('p', { class: 'note' }, a.detail));
    }));
  }
  function loadFigure(r) {
    return C.figure('공정별 필요 인시 · 가용 인시 (' + r.settings.horizonDays + '일)', {
      type: 'bar', unit: '인시', labels: r.load.map(function (l) { return l.process; }),
      series: [{ name: '필요 인시', values: r.load.map(function (l) { return L.round(l.reqHours, 1); }), color: 'var(--series-1)' },
        { name: '가용 인시', values: r.load.map(function (l) { return l.capHours; }), color: 'var(--series-plan)' }]
    });
  }
  function projFigure(x, r) {
    return C.figure(x.item + (x.name ? ' ' + x.name : '') + ' — 일자별 예상재고', {
      type: 'line', unit: '개', labels: x.daily.map(function (d) { return L.shortDate(d.date); }),
      series: [{ name: '예상재고', values: x.daily.map(function (d) { return L.round(d.stock, 1); }), color: 'var(--series-1)', negColor: 'var(--danger)' }],
      refs: [{ value: x.safety, name: '안전재고', color: 'var(--series-2)' }]
    });
  }

  /* ── 1. 실적 입력 (휴대폰) ──────────────────── */
  function pageEntry() {
    var st = db.settings;
    var date = ui.entryDate || L.todayIso();
    var dateIn = h('input', { type: 'date', value: date, required: true });
    dateIn.addEventListener('change', function () { ui.entryDate = dateIn.value; render(); });
    var procs = st.processes.map(function (p) { return p.name; });
    var procVal = pref.process && procs.indexOf(pref.process) >= 0 ? pref.process : procs[0];
    var procBox = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '공정' }, procs.map(function (p) {
      var r = h('input', { type: 'radio', name: 'proc', value: p }); if (p === procVal) r.checked = true;
      return h('label', { class: 'pill' }, r, h('span', null, p));
    }));
    var items = itemsKnown();
    var dl = h('datalist', { id: 'itemList' }, items.map(function (x) { return h('option', { value: x.item }, x.name || ''); }));
    var itemIn = h('input', { list: 'itemList', value: pref.item || '', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: '예: SMP-F101' });
    var qtyIn = h('input', { inputmode: 'numeric', value: '', placeholder: '개' });
    var wkIn = h('input', { inputmode: 'numeric', value: pref.workers || '', placeholder: '명' });
    var hrIn = h('input', { inputmode: 'decimal', value: pref.hours || '', placeholder: '예: 7.5' });
    var noteIn = h('input', { value: '', placeholder: '설비 정지·자재 대기 등(선택)' });
    var E = ui.entryErr || {};
    function submit(ev) {
      ev.preventDefault();
      var chk = procBox.querySelector('input:checked');
      var v = L.validateResult({ date: dateIn.value, process: chk ? chk.value : '', item: itemIn.value, qty: qtyIn.value, workers: wkIn.value, hours: hrIn.value, note: noteIn.value }, db.settings);
      if (!v.ok) { ui.entryErr = v.errors; render(); toast('빈 칸이나 잘못된 값이 있습니다.', true); return; }
      ui.entryErr = {};
      var m = L.mergeResults(db.results, [v.record]);
      if (!m.added) { toast('같은 실적이 이미 있습니다(일자·공정·품번·수량·인원·시간이 모두 같음).', true); return; }
      db.results = m.list; ui.entryDate = v.record.date;
      pref = { process: v.record.process, item: v.record.item, workers: v.record.workers, hours: v.record.hours }; S.saveUi(pref);
      save(); render();
      toast('저장했습니다 — ' + v.record.process + ' · ' + v.record.item + ' ' + v.record.qty + '개' + (v.warnings.length ? ' (' + v.warnings.join(' ') + ')' : ''));
    }
    var form = h('form', { class: 'card entry', novalidate: true, onsubmit: submit },
      h('div', { class: 'entry-grid' },
        fld('일자', dateIn, null, E.date),
        h('div', { class: 'field span-all' + (E.process ? ' invalid' : '') }, h('span', null, '공정'), procBox, E.process ? h('small', { class: 'err' }, E.process) : null),
        h('div', { class: 'span-all' }, fld('품번', itemIn, '목록에서 고르거나 직접 적기(대소문자 상관없음)', E.item), dl),
        fld('수량(양품)', qtyIn, null, E.qty),
        fld('작업자수', wkIn, null, E.workers),
        fld('작업시간(시간)', hrIn, '한 사람 기준, 잔업 포함', E.hours),
        h('div', { class: 'span-all' }, fld('비고', noteIn))),
      h('button', { type: 'submit', class: 'btn btn-primary btn-big btn-block' }, '실적 저장'));
    var dayRows = db.results.filter(function (r) { return r.date === date; }).sort(function (a, b) { return a.process.localeCompare(b.process) || a.item.localeCompare(b.item); });
    var list = h('section', { class: 'card' }, h('h2', null, L.fmtDate(date) + ' 실적 ' + dayRows.length + '건'),
      dayRows.length ? wrapLong(dayRows.length, h('div', { class: 'entry-list' }, dayRows.map(function (r) {
        return h('div', { class: 'entry-row' },
          h('div', { class: 'er-main' }, h('b', null, r.process), ' · ', r.item, ' · ', h('b', null, n0(r.qty) + '개'),
            h('span', { class: 'note' }, ' ' + (r.workers || '-') + '명 × ' + (r.hours == null ? '-' : r.hours) + 'h' + (r.note ? ' · ' + r.note : '') + ' · ' + (r.source || ''))),
          h('button', { type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': '이 실적 지우기', onclick: function () {
            if (!confirm(r.process + ' · ' + r.item + ' ' + r.qty + '개 실적을 지울까요?')) return;
            db.results = db.results.filter(function (x) { return x !== r; }); save(); render();
          } }, '지우기'));
      }))) : h('p', { class: 'note' }, '이 날 실적이 아직 없습니다.'));
    var sums = {};
    dayRows.forEach(function (r) { sums[r.process] = (sums[r.process] || 0) + r.qty; });
    return [pageHead('① 현장 입력', '실적 입력', '현장에서 휴대폰으로 바로 적습니다. 저장한 실적은 재고·진도율·공정 분석에 바로 들어갑니다.'),
      form,
      dayRows.length ? h('p', { class: 'note' }, '공정별 합계: ' + Object.keys(sums).map(function (p) { return p + ' ' + n0(sums[p]); }).join(' · ')) : null,
      list,
      h('section', { class: 'card' }, h('h2', null, '엑셀로 넣기 · 내보내기'),
        h('p', null, '종이에 적은 실적을 사무실에서 한꺼번에 넣으려면 「데이터 가져오기」에 엑셀을 넣어 주세요. 아래 「표준 형식」과 같은 열(일자·공정·품번·수량·작업자수·작업시간·비고)이면 자동으로 연결됩니다.'),
        h('div', { class: 'btn-row' }, h('a', { class: 'btn', href: '#/import' }, '데이터 가져오기로'), h('button', { type: 'button', class: 'btn', onclick: exportResults }, '실적 표준 형식 엑셀 받기')),
        h('p', { class: 'note' }, '2단계에서는 이 표준 형식 그대로 팀 공유 DB 에 저장해, 같은 공장의 다른 팀(공정별 실적·달성률이 필요한 팀)도 같은 실적을 함께 쓰도록 할 계획입니다.'))];
  }
  /* 한 날 실적이 많으면 접어 둡니다(휴대폰에서 입력 칸이 위로 밀리지 않게) */
  function wrapLong(n, el) { return n > 8 ? h('details', null, h('summary', null, n + '건 모두 보기'), el) : el; }
  function itemsKnown() {
    var by = {};
    (db.stock.rows || []).forEach(function (r) { by[r.item] = by[r.item] || r.name || ''; });
    db.orders.forEach(function (o) { if (by[o.item] === undefined || !by[o.item]) by[o.item] = o.name || ''; });
    db.results.forEach(function (r) { if (by[r.item] === undefined) by[r.item] = ''; });
    return Object.keys(by).sort().map(function (k) { return { item: k, name: by[k] }; });
  }

  /* ── 2. 데이터 가져오기 ───────────────────────── */
  function fileId(f) { return f.name + '|' + f.size + '|' + (f.lastModified || 0); }
  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        try { resolve(prepare(file.name, XLSX.read(new Uint8Array(fr.result), { type: 'array', cellDates: true }))); }
        catch (e) { reject(new Error(file.name + ': 엑셀로 읽지 못했습니다(' + e.message + ')')); }
      };
      fr.onerror = function () { reject(new Error(file.name + ': 파일을 읽지 못했습니다.')); };
      fr.readAsArrayBuffer(file);
    });
  }
  function prepare(name, wb) {
    var sheets = wb.SheetNames.map(function (n) { return { name: n, aoa: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }; });
    var pick = sheets.filter(function (s) { var hr = L.findHeaderRow(s.aoa); return L.detectDataset(s.aoa[hr] || [], name); })[0] || sheets[0];
    var it = { fileName: name, sheets: sheets, sheet: pick ? pick.name : '' };
    setSheet(it);
    return it;
  }
  function setSheet(it) {
    var sh = it.sheets.filter(function (s) { return s.name === it.sheet; })[0];
    it.aoa = sh ? sh.aoa : [];
    it.headerRow = L.findHeaderRow(it.aoa);
    autoMap(it);
  }
  function autoMap(it) {
    var headers = it.aoa[it.headerRow] || [];
    var saved = db.mappings[L.headerSignature(headers)];
    it.kind = saved ? saved.kind : L.detectDataset(headers, it.fileName);
    it.map = saved && saved.kind === it.kind ? JSON.parse(JSON.stringify(saved.map)) : it.kind ? L.guessMapping(headers, it.kind) : {};
    it.fromSaved = !!saved;
    if (it.customer === undefined) it.customer = L.customerFromFileName(it.fileName);
    if (it.stockDate === undefined) it.stockDate = L.guessDateFromText(it.aoa, it.headerRow, it.fileName);
    reparse(it);
  }
  function reparse(it) {
    it.result = it.kind ? L.mapRows(it.aoa, it.headerRow, it.map, it.kind, { customer: it.customer, stockDate: it.stockDate }) : { rows: [], errors: [] };
    it.ready = !!it.kind && !it.result.errors.some(function (e) { return e.code === 'unmapped'; }) && it.result.rows.length > 0;
  }
  function handleFiles(list) {
    var all = Array.prototype.slice.call(list || []), skipped = [];
    var files = all.filter(function (f) {
      if (/^~\$/.test(f.name)) { skipped.push(f.name + ' (엑셀 잠금 파일)'); return false; }
      if (!/\.(xlsx|xlsm|xls|csv)$/i.test(f.name)) { if (!/^\./.test(f.name)) skipped.push(f.name + ' (엑셀 아님)'); return false; }
      if (ui.pending.some(function (p) { return p.fid === fileId(f); })) { skipped.push(f.name + ' (이미 올려 둠)'); return false; }
      return true;
    });
    ui.errors = skipped.map(function (x) { return '건너뜀: ' + x; });
    if (!files.length) { toast(skipped.length ? '가져올 엑셀이 없습니다(' + skipped.length + '개 건너뜀).' : '엑셀 파일(.xlsx·.xls·.csv)을 골라 주세요.', true); render(); return; }
    var i = 0;
    (function next() {
      if (i >= files.length) { ui.progress = ''; render(); toast(files.length + '개 파일을 읽었습니다. 아래에서 자료 종류와 열 연결을 확인한 뒤 반영해 주세요.'); return; }
      var f = files[i++];
      ui.progress = '읽는 중 ' + i + ' / ' + files.length + ' — ' + f.name;
      var pr = document.getElementById('importProgress'); if (pr) pr.textContent = ui.progress;
      readFile(f).then(function (it) { it.fid = fileId(f); ui.pending.push(it); }, function (e) { ui.errors.push(e.message); }).then(function () { setTimeout(next, 0); });
    })();
  }
  function commit(items, quiet) {
    if (db.sample && !quiet && items.some(function (it) { return !it.sample; })) {
      if (!confirm('지금 들어 있는 것은 가상 샘플입니다. 샘플을 지우고 이 파일들만 넣을까요? (취소하면 샘플과 섞어서 넣습니다)')) db.sample = false;
      else { var keepSettings = db.settings; db = L.emptyDb(); db.settings = keepSettings; db.settings.baseDate = ''; }
    }
    var msg = [];
    items.forEach(function (it) {
      if (!it.ready) return;
      var rows = it.result.rows, m;
      if (it.kind === 'stock') {
        db.stock = L.buildStock(rows, it.stockDate, it.fileName);
        msg.push('재고현황 ' + db.stock.rows.length + '개 품번(기준일 ' + (db.stock.date || '없음') + ')');
      } else if (it.kind === 'orders') {
        m = L.mergeOrders(db.orders, rows, it.fileName); db.orders = m.list;
        msg.push(it.fileName + ': 발주 새 ' + m.added + ' · 바뀜 ' + m.updated + ' · 같음 ' + m.same);
      } else if (it.kind === 'deliveries') {
        m = L.mergeDeliveries(db.deliveries, rows, it.fileName); db.deliveries = m.list;
        msg.push(it.fileName + ': 납품 새 ' + m.added + ' · 이미 있음 ' + m.dup);
      } else if (it.kind === 'results') {
        m = L.mergeResults(db.results, rows); db.results = m.list;
        msg.push(it.fileName + ': 실적 새 ' + m.added + ' · 이미 있음 ' + m.dup);
      }
      db.mappings[L.headerSignature(it.aoa[it.headerRow] || [])] = { kind: it.kind, map: it.map };
      db.files.push({ name: it.fileName, kind: it.kind, rows: rows.length, at: new Date().toISOString().slice(0, 16).replace('T', ' ') });
    });
    ui.pending = ui.pending.filter(function (p) { return items.indexOf(p) < 0; });
    ui.errors = [];
    save();
    if (!quiet) { toast(msg.length + '개 파일 반영 — ' + msg.join(' / ')); render(); }
    return msg;
  }
  function loadSample() {
    if (hasData() && !db.sample && !confirm('지금 데이터를 지우고 가상 샘플을 불러올까요? (먼저 설정 화면에서 JSON 백업을 받아 두면 안전합니다)')) return;
    var s = window.PPSample.build();
    db = L.emptyDb(); db.settings = L.mergeSettings(s.settings);
    var items = s.files.map(function (f) {
      // 실제 파일을 읽을 때와 같은 길로 — 엑셀 통합문서로 만들었다가 다시 읽습니다
      var wb = XLSX.utils.book_new(), hr = L.findHeaderRow(f.aoa);
      var aoa = f.aoa.map(function (row, i) { return i <= hr ? row : row.map(function (v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T00:00:00') : v; }); });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), f.sheetName);
      var it = prepare(f.fileName, XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }), { type: 'array', cellDates: true }));
      it.sample = true; return it;
    });
    ui.pending = [];
    commit(items, true);
    db.results = L.mergeResults(db.results, s.entries).list;
    db.sample = true;
    ui.item = ''; ui.process = ''; ui.entryDate = s.entries[0].date;
    save();
    toast('가상 샘플을 불러왔습니다 — 기준일 ' + s.base + '. 심어 둔 두 가지: SMP-F103 다음 주 결품, 용접 공정 병목.');
    if (location.hash === '#/dash') render(); else location.hash = '#/dash';
  }
  function pageImport() {
    var input = h('input', { type: 'file', multiple: true, accept: '.xlsx,.xlsm,.xls,.csv' });
    input.addEventListener('change', function () { handleFiles(input.files); input.value = ''; });
    var drop = h('div', { class: 'drop' },
      h('label', { class: 'btn btn-primary' }, input, '엑셀 고르기(여러 개 가능)'),
      h('span', { class: 'note' }, '또는 파일을 여기로 끌어다 놓아 주세요. 고객사별 발주서·납품이력·재고현황·실적을 한꺼번에 넣어도 자료 종류를 알아서 나눕니다.'));
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); handleFiles(e.dataTransfer.files); });
    var sampleNames = window.PPSample.build().files.map(function (f) { return f.fileName; });
    var out = [pageHead('② 데이터', '데이터 가져오기', '재고현황 · 고객사 발주서 · 납품이력 · 생산실적 엑셀을 넣습니다. 파일마다 열 이름이 달라도 연결해 쓰고, 한 번 맞춘 연결은 다음 달 같은 양식에 그대로 씁니다.'),
      h('section', { class: 'card' }, h('h2', null, '1. 파일 넣기'), drop,
        h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', onclick: loadSample }, '가상 샘플로 시작')),
        h('details', null, h('summary', null, '가상 샘플 파일 6개 내려받기(양식 확인용)'),
          h('ul', { class: 'note' }, sampleNames.map(function (n) { return h('li', null, h('a', { href: 'samples/' + encodeURIComponent(n), download: '' }, n)); }))),
        h('ul', { class: 'note' },
          h('li', null, '발주서: 고객사 열이 없는 양식은 파일 이름 앞부분(예: 「고객사A_발주서.xlsx」 → 고객사A)을 고객사로 씁니다. 아래에서 고칠 수 있습니다.'),
          h('li', null, '같은 발주(고객사·발주번호·품번·납기)를 다시 넣으면 새 파일 값으로 바뀝니다(발주 변경 반영). 같은 납품·실적은 두 번 세지 않습니다.'),
          h('li', null, '재고현황은 새 파일이 통째로 바꿉니다. 재고 기준일(조사한 날 아침 기준)부터의 완성 실적과 납품으로 오늘 재고를 계산합니다.'),
          h('li', null, '파일은 서버로 보내지 않고 이 브라우저 안에서만 읽습니다.')),
        h('div', { class: 'alert info' }, h('b', null, '고객사 포털 자동 다운로드는 2단계입니다. '),
          '포털마다 로그인 방식(아이디·인증서·OTP)과 내려받기 화면이 달라, 포털별로 자동화가 허용되는지·엑셀 내려받기가 되는지 먼저 확인해야 합니다(기획서 10장 ③). 1단계는 내려받은 엑셀을 여기에 넣는 방식입니다.'),
        h('p', { class: 'note', id: 'importProgress', 'aria-live': 'polite' }, ui.progress || ''),
        ui.errors.length ? h('details', { class: 'warn-list', open: true }, h('summary', null, '읽지 못했거나 건너뛴 파일 ' + ui.errors.length + '개'), h('ul', null, ui.errors.map(function (e) { return h('li', null, e); }))) : null)];
    if (ui.pending.length) {
      var ready = ui.pending.filter(function (it) { return it.ready; });
      var box = h('section', { class: 'card' }, h('h2', null, '2. 자료 종류·열 연결 확인 후 반영 (' + ui.pending.length + '개 파일)'),
        table(['파일', '자료 종류', '읽은 행', '알림', '상태'], ui.pending.map(function (it) {
          var errs = it.result.errors.filter(function (e) { return e.code !== 'unmapped'; }).length;
          return { cls: it.ready ? null : 'excluded', cells: [it.fileName, it.kind ? L.DATASETS[it.kind].label : '모름', it.result.rows.length, errs, it.ready ? (it.fromSaved ? '반영 준비됨(저장된 연결)' : '반영 준비됨') : '확인 필요'] };
        }), { num: [0, 0, 1, 1, 0] }));
      ui.pending.forEach(function (it) { box.appendChild(pendingCard(it)); });
      box.appendChild(h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', disabled: !ready.length, onclick: function () { commit(ready); } }, '확인한 ' + ready.length + '개 파일 반영'),
        h('button', { type: 'button', class: 'btn', onclick: function () { ui.pending = []; render(); } }, '취소')));
      out.push(box);
    }
    var counts = [['재고현황', (db.stock.rows || []).length + '개 품번', db.stock.date ? '기준일 ' + db.stock.date : '기준일 없음', 'stock'],
      ['발주서', db.orders.length + '건', uniqCount(db.orders, 'customer') + '개 고객사', 'orders'],
      ['납품이력', db.deliveries.length + '건', rangeText(db.deliveries, 'date'), 'deliveries'],
      ['생산실적', db.results.length + '행', rangeText(db.results, 'date') + ' · 입력 ' + db.results.filter(function (r) { return r.source === '입력'; }).length + '행', 'results']];
    out.push(h('section', { class: 'card' }, h('h2', null, '쌓인 데이터'),
      h('div', { class: 'tiles' }, counts.map(function (c) { return tile(c[0], c[1], c[2]); })),
      db.files.length ? h('details', null, h('summary', null, '가져온 파일 ' + db.files.length + '개 보기'),
        table(['파일', '자료 종류', '행', '가져온 때'], db.files.slice().reverse().map(function (f) { return [f.name, L.DATASETS[f.kind] ? L.DATASETS[f.kind].label : f.kind, f.rows, f.at]; }), { num: [0, 0, 1, 0] })) : null,
      h('div', { class: 'btn-row', style: 'margin-top:12px' },
        counts.map(function (c) {
          return h('button', { type: 'button', class: 'btn btn-sm', onclick: function () {
            if (!confirm(c[0] + ' 자료만 지울까요?')) return;
            if (c[3] === 'stock') db.stock = { date: '', file: '', rows: [] }; else db[c[3]] = [];
            save(); render();
          } }, c[0] + ' 지우기');
        }),
        h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: function () {
          if (!confirm('이 브라우저에 쌓인 자료·설정을 모두 지울까요? (되돌릴 수 없습니다. 먼저 설정 화면에서 JSON 백업을 받아 두면 안전합니다)')) return;
          db = L.emptyDb(); S.clearDb(); save(); render();
        } }, '모든 데이터 지우기'))));
    return out;
  }
  function uniqCount(a, k) { var s = {}; a.forEach(function (x) { if (x[k]) s[x[k]] = 1; }); return Object.keys(s).length; }
  function rangeText(a, k) { if (!a.length) return '없음'; var ds = a.map(function (x) { return x[k]; }).sort(); return ds[0] + ' ~ ' + ds[ds.length - 1]; }
  function pendingCard(it) {
    var kindSel = h('select', { 'aria-label': '자료 종류' }, h('option', { value: '' }, '(고르기)'), L.DATASET_KEYS.map(function (k) { var o = h('option', { value: k }, L.DATASETS[k].label); if (k === it.kind) o.selected = true; return o; }));
    kindSel.addEventListener('change', function () { it.kind = kindSel.value; it.map = it.kind ? L.guessMapping(it.aoa[it.headerRow] || [], it.kind) : {}; reparse(it); render(); });
    var sheetSel = h('select', { 'aria-label': '시트' }, it.sheets.map(function (s) { var o = h('option', { value: s.name }, s.name); if (s.name === it.sheet) o.selected = true; return o; }));
    sheetSel.addEventListener('change', function () { it.sheet = sheetSel.value; setSheet(it); render(); });
    var hrIn = h('input', { type: 'number', min: 1, value: it.headerRow + 1, style: 'max-width:90px' });
    hrIn.addEventListener('change', function () { var v = Math.max(1, parseInt(hrIn.value, 10) || 1) - 1; it.headerRow = v; it.map = it.kind ? L.guessMapping(it.aoa[v] || [], it.kind) : {}; reparse(it); render(); });
    var headers = it.aoa[it.headerRow] || [];
    var body = h('div', null, h('div', { class: 'form-grid' }, fld('자료 종류', kindSel, it.kind ? L.DATASETS[it.kind].hint : '머리행으로 알아내지 못했습니다. 골라 주세요.'), fld('시트', sheetSel), fld('머리행(엑셀 행 번호)', hrIn)));
    if (it.kind === 'orders' || it.kind === 'deliveries') {
      var cIn = h('input', { value: it.customer || '', placeholder: '예: 고객사A' });
      cIn.addEventListener('change', function () { it.customer = cIn.value.trim(); reparse(it); render(); });
      if (it.map.customer === undefined) body.appendChild(fld('이 파일의 고객사(고객사 열이 없을 때)', cIn, '파일 이름에서 추정한 값입니다. 비워 두면 「고객사 미기재」로 둡니다.'));
    }
    if (it.kind === 'stock') {
      var dIn = h('input', { type: 'date', value: it.stockDate || '' });
      dIn.addEventListener('change', function () { it.stockDate = dIn.value; reparse(it); render(); });
      body.appendChild(fld('재고 기준일(이 날 아침 기준 재고)', dIn, it.map.stockDate !== undefined ? '파일의 기준일 열 값이 먼저입니다.' : '제목 줄·파일 이름에서 찾은 날짜입니다. 없으면 적어 주세요.'));
    }
    if (it.kind) {
      var grid = h('div', { class: 'map-grid' });
      L.DATASETS[it.kind].fields.forEach(function (f) {
        var sel = h('select', { 'aria-label': f.label + ' 열' }, h('option', { value: '' }, '(없음)'), headers.map(function (x, i) {
          var o = h('option', { value: String(i) }, (x == null || x === '' ? '(' + (i + 1) + '번째 열)' : String(x))); if (it.map[f.key] === i) o.selected = true; return o;
        }));
        sel.addEventListener('change', function () { if (sel.value === '') delete it.map[f.key]; else it.map[f.key] = +sel.value; reparse(it); render(); });
        var ex = it.map[f.key] !== undefined ? (it.aoa[it.headerRow + 1] || [])[it.map[f.key]] : '';
        if (ex instanceof Date) ex = L.parseDate(ex);
        grid.appendChild(h('div', { class: 'map-row' + (f.required && it.map[f.key] === undefined ? ' missing' : '') },
          h('span', { class: 'col' }, f.label, f.required ? h('span', { class: 'req' }, ' 필수') : null), sel, h('span', { class: 'ex' }, ex == null || ex === '' ? ' ' : '예: ' + ex)));
      });
      body.appendChild(grid);
      var errs = it.result.errors;
      if (errs.length) body.appendChild(h('details', { class: 'warn-list' }, h('summary', null, '확인할 칸 ' + errs.length + '개'), h('ul', null, errs.slice(0, 50).map(function (e) { return h('li', null, L.errorLabel(e, it.kind)); }))));
      if (it.result.rows.length) {
        var fs = L.DATASETS[it.kind].fields;
        body.appendChild(h('p', { class: 'note' }, '읽은 행 미리보기(앞 3행)'));
        body.appendChild(table(fs.map(function (f) { return f.label; }), it.result.rows.slice(0, 3).map(function (r) { return fs.map(function (f) { return r[f.key] == null ? '' : r[f.key]; }); })));
      }
    }
    return h('details', { class: 'block', open: !it.ready }, h('summary', null, it.fileName + ' — ' + (it.kind ? L.DATASETS[it.kind].label : '자료 종류 모름') + ' · ' + it.result.rows.length + '행' + (it.ready ? '' : ' (확인 필요)')), body);
  }

  /* ── 3. 재고 과부족 ───────────────────────── */
  function pageStock() {
    if (!hasData()) return [pageHead('③ 재고', '재고 과부족', ''), emptyNotice()];
    var r = analyze(), st = r.settings;
    var rr = h('input', { type: 'checkbox' }); rr.checked = st.useRunRate;
    rr.addEventListener('change', function () { db.settings.useRunRate = rr.checked; save(); render(); });
    var sel = r.items.filter(function (x) { return x.item === ui.item; })[0] || r.items.filter(function (x) { return x.status !== '정상'; })[0] || r.items[0];
    var pick = h('select', { 'aria-label': '품번' }, r.items.map(function (x) { var o = h('option', { value: x.item }, x.item + (x.name ? ' ' + x.name : '') + ' — ' + x.status); if (sel && x.item === sel.item) o.selected = true; return o; }));
    pick.addEventListener('change', function () { ui.item = pick.value; render(); });
    var out = [pageHead('③ 재고', '재고 과부족', '재고 = 기초재고 + 완성 공정(' + r.finish + ') 실적 − 납품. 오늘 재고에서 납기별 미출하 발주를 빼 나가며 안전재고 아래로 내려가는 날을 찾습니다.'),
      h('section', { class: 'card' },
        h('div', { class: 'mask-box' }, h('label', { class: 'opt' }, rr, h('span', null, h('span', { class: 't' }, '예상 생산 반영 — 최근 ' + st.runRateDays + '근무일 평균 완성 실적을 앞으로 근무일마다 더함'),
          h('span', { class: 's' }, '끄면 「지금부터 하나도 더 만들지 않으면」 기준입니다. 생산계획이 따로 있으면 2단계에서 그 계획으로 바꿉니다(가정).')))),
        table(['품번', '품명', '상태', '기초재고', '완성 실적', '납품', '현재고', '안전재고', '평균 완성/일', st.horizonDays + '일 미출하', '최저 예상재고', '부족수량', '첫 부족일', '결품 예상일', '확인 필요'],
          r.items.map(function (x) {
            return { cls: x.status === '정상' ? null : 'differs', cells: [h('a', { href: '#/stock', onclick: function (e) { e.preventDefault(); ui.item = x.item; render(); } }, x.item), x.name, tag(x.status), n0(x.opening), n0(x.prod), n0(x.ship), n0(x.onHand), n0(x.safety), n1(x.runRate), n0(x.remainH), n1(x.minProj), n0(x.shortQty), x.firstBelow ? L.shortDate(x.firstBelow) : '-', x.firstNeg ? L.shortDate(x.firstNeg) : '-', x.flags.join(', ')] };
          }), { num: [0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0] }),
        h('p', { class: 'note' }, '재고 기준일 ' + (r.snap || '없음') + ' · 기준일 ' + r.base + ' · 평균 완성은 ' + r.runRateFrom + ' 부터 ' + r.runRateDays + '근무일. 납기가 지났는데 남은 발주는 기준일에 뺍니다.'))];
    if (sel) {
      var ev = sel.daily.filter(function (d, i) { return i === 0 || d.out > 0; });
      out.push(h('section', { class: 'card' }, h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h2', null, '품번별 일자별 예상재고')), fld('품번', pick)),
        h('div', { class: 'charts one' }, projFigure(sel, r)),
        table(['일자', '예상 생산', '출하(납기)', '예상재고', '안전재고 대비'], ev.map(function (d) {
          return { cls: d.stock < 0 ? 'neg' : d.gap < 0 ? 'differs' : null, cells: [L.fmtDate(d.date) + (d.date === r.base ? ' 기준일' : ''), n1(sumIn(sel.daily, d.date, ev)), n0(d.out), n1(d.stock), n1(d.gap)] };
        }), { num: [0, 1, 1, 1, 1] }),
        h('p', { class: 'note' }, '표는 기준일과 출하가 있는 날만 보여 줍니다. 「예상 생산」은 앞 줄 다음 날부터 그날까지 더한 값입니다.')));
    }
    return out;
  }
  function sumIn(daily, date, shown) {
    var idx = shown.map(function (d) { return d.date; }).indexOf(date);
    var prev = idx > 0 ? shown[idx - 1].date : null, t = 0;
    daily.forEach(function (d) { if ((prev === null ? d.date === date : d.date > prev && d.date <= date)) t += d.prodIn; });
    return t;
  }

  /* ── 4. 생산진도율 ─────────────────────────── */
  function pageProgress() {
    if (!hasData()) return [pageHead('④ 진도', '생산진도율', ''), emptyNotice()];
    var r = analyze();
    var fSel = h('select', { 'aria-label': '보기' }, [['open', '진행 중 발주만'], ['late', '지연 우려·납기 지남만'], ['all', '전체']].map(function (x) { var o = h('option', { value: x[0] }, x[1]); if (x[0] === ui.ordFilter) o.selected = true; return o; }));
    fSel.addEventListener('change', function () { ui.ordFilter = fSel.value; render(); });
    var custs = uniqList(r.orders.map(function (o) { return o.customer || '고객사 미기재'; }));
    var cSel = h('select', { 'aria-label': '고객사' }, h('option', { value: '' }, '모든 고객사'), custs.map(function (c) { var o = h('option', { value: c }, c); if (c === ui.ordCust) o.selected = true; return o; }));
    cSel.addEventListener('change', function () { ui.ordCust = cSel.value; render(); });
    var rows = r.orders.filter(function (o) {
      if (ui.ordCust && (o.customer || '고객사 미기재') !== ui.ordCust) return false;
      if (ui.ordFilter === 'open') return o.remain > 0;
      if (ui.ordFilter === 'late') return /지연|지남/.test(o.status);
      return true;
    });
    var procs = r.settings.processes.map(function (p) { return p.name; });
    return [pageHead('④ 진도', '생산진도율', '진도율 = (출하 완료 + 완성재고로 채울 수 있는 수량) ÷ 발주수량. 완성재고는 납기가 빠른 발주부터 채웁니다.'),
      h('section', { class: 'card' }, h('h2', null, '품번별'),
        table(['품번', '품명', '발주 합계', '진도율', '현재고', '상태'].concat(procs.map(function (p) { return p + ' 누적'; })),
          r.items.map(function (x) { return [x.item, x.name, n0(x.orderSum), bar(x.progress), n0(x.onHand), tag(x.status)].concat(procs.map(function (p) { return n0(x.cum[p] || 0); })); }),
          { num: [0, 0, 1, 0, 1, 0].concat(procs.map(function () { return 1; })) }),
        h('p', { class: 'note' }, '공정별 누적은 재고 기준일(' + (r.snap || '없음') + ') 부터 기준일까지의 실적입니다. 앞 공정 누적이 뒤 공정보다 많은 만큼이 공정 사이에 있는 재공(추정)입니다.')),
      h('section', { class: 'card' }, h('div', { class: 'filters' }, fld('보기', fSel), fld('고객사', cSel)),
        h('h2', { class: 'sec' }, '발주·납기별 ' + rows.length + '건'),
        table(['고객사', '발주번호', '품번', '납기일', '남은 날', '발주', '출하 완료', '재고 충당', '남은 생산', '진도율', '예상 충당일', '상태'], rows.map(function (o) {
          return [o.customer || '-', o.poNo || '-', o.item, L.shortDate(o.dueDate), o.remain ? (o.daysLeft >= 0 ? 'D-' + o.daysLeft : 'D+' + (-o.daysLeft)) : '-', n0(o.qty), n0(o.shipped), n0(o.covered), n0(o.uncovered), bar(o.progress), o.eta ? L.shortDate(o.eta) : '-', tag(o.status)];
        }), { num: [0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0], empty: '조건에 맞는 발주가 없습니다.' }),
        h('p', { class: 'note' }, '예상 충당일은 최근 ' + r.settings.runRateDays + '근무일 평균 완성 실적으로 남은 수량을 만드는 날입니다(가정). 납품이 발주번호로 붙지 않으면 같은 품번·고객사의 납기 빠른 발주부터 채웁니다.'))];
  }
  function uniqList(a) { var s = {}, o = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o.sort(); }

  /* ── 5. 공정 분석 · 근무 투입조정 ───────────── */
  function pageProcess() {
    if (!hasData()) return [pageHead('⑤ 공정', '공정 분석 · 근무 투입조정', ''), emptyNotice()];
    var r = analyze(), st = r.settings;
    var cards = h('div', { class: 'load-cards' }, r.load.map(function (l) {
      return h('div', { class: 'an lv-' + (TAG[l.level] || 'info') },
        h('div', { class: 'an-top' }, h('b', null, l.process), tag(l.level), h('span', { class: 'note' }, l.headcount + '명 × ' + l.shiftHours + '시간 = 하루 ' + n1(l.dailyHours) + '인시')),
        h('p', { class: 'an-ev' }, '필요 ' + n1(l.reqHours) + '인시 / 가용 ' + n1(l.capHours) + '인시 (' + L.fmtPct(l.ratio) + ')'),
        l.level === '투입 늘리기' ? h('p', { class: 'note' }, L.fmtDate(l.worst.date) + '까지가 가장 빠듯합니다(' + L.fmtPct(l.worst.ratio) + '). 하루 ' + l.addPeople + '명 더 투입하거나 부족 ' + n1(l.shortHours) + '인시만큼 잔업이 필요합니다.') : null,
        l.level === '여유' ? h('p', { class: 'note' }, '약 ' + n0(l.spareHours) + '인시를 빠듯한 공정에 보낼 수 있습니다(여유 기준 ' + st.slackPct + '%).') : null,
        h('p', { class: 'note' }, '표준 ' + (l.rate ? n1(l.rate) + '개/인시' : '없음') + (l.noRate.length ? ' · 표준이 없어 빠진 품번: ' + l.noRate.join(', ') : '')));
    }));
    var sel = r.perf.filter(function (p) { return p.process === ui.process; })[0] || r.perf.filter(function (p) { return p.recentEff != null && p.recentEff * 100 < st.effLowPct; })[0] || r.perf[0];
    var pick = h('select', { 'aria-label': '공정' }, r.perf.map(function (p) { var o = h('option', { value: p.process }, p.process); if (sel && p.process === sel.process) o.selected = true; return o; }));
    pick.addEventListener('change', function () { ui.process = pick.value; render(); });
    var out = [pageHead('⑤ 공정', '공정 분석 · 근무 투입조정', '남은 발주를 납기까지 만들려면 공정마다 몇 인시가 필요한지 가용 인시(인원 × 근무시간 × 근무일)와 비교합니다.'),
      h('section', { class: 'card' }, h('h2', null, '근무 투입조정 (' + st.horizonDays + '일, ~' + r.horizonEnd + ')'), cards,
        h('div', { class: 'charts' }, loadFigure(r)),
        h('details', null, h('summary', null, '계산 방법'),
          h('ul', { class: 'note' },
            h('li', null, '필요 수량(품번) = 그날까지 납기인 미출하 발주 + 안전재고 − 현재고. 이미 그 공정을 지나 완성 전인 재공(추정)은 뺍니다.'),
            h('li', null, '필요 인시 = 필요 수량 ÷ 표준(개/인시). 표준은 설정값, 없으면 최근 ' + st.rateDays + '근무일 그 품번 실적, 그것도 없으면 공정 평균입니다.'),
            h('li', null, '납기가 몰린 날마다 「그날까지 필요한 인시」와 「그날까지 쓸 수 있는 인시」를 비교해 가장 빠듯한 날을 찾습니다. 가용 인시는 정규 근무 기준이라, 지금 잔업으로 버티는 공정은 여기서 드러납니다.'),
            h('li', null, '판정: 부하율 ' + st.overloadPct + '% 이상 「투입 늘리기」, ' + st.slackPct + '% 미만 「여유」. 기준은 설정에서 바꿉니다.'))),
        h('details', null, h('summary', null, '공정·품번별 필요 인시 표'),
          table(['공정', '품번', '더 만들 수량', '개/인시', '표준 출처', '필요 인시'], r.load.reduce(function (a, l) {
            return a.concat(l.by.map(function (b) { return [l.process, b.item, n0(b.qty), n1(b.rate), b.src, n1(b.hours)]; }));
          }, []), { num: [0, 0, 1, 1, 0, 1] })))];
    out.push(h('section', { class: 'card' }, h('h2', null, '공정별 실적 분석'),
      table(['공정', '누적 수량', '투입 인시', '평균 개/인시', '기준 개/인시', '기준 출처', '최근 ' + st.effDays + '근무일 개/인시', '최근 능률'], r.perf.map(function (p) {
        return { cls: p.recentEff != null && p.recentEff * 100 < st.effLowPct ? 'differs' : null, cells: [p.process + (p.known ? '' : ' (설정에 없음)'), n0(p.totalQty), n1(p.totalMh), L.fmtN(p.avgRate, 2), L.fmtN(p.stdRate, 2), p.stdSrc, L.fmtN(p.recentRate, 2), L.fmtPct(p.recentEff)] };
      }), { num: [0, 1, 1, 1, 1, 0, 1, 1] })));
    if (sel) {
      var days = sel.days.slice(-30);
      out.push(h('section', { class: 'card' }, h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h2', null, sel.process + ' 공정 일자별')), fld('공정', pick)),
        h('div', { class: 'charts' },
          C.figure('일자별 시간당 생산(개/인시)', { type: 'line', unit: '', labels: days.map(function (b) { return L.shortDate(b.date); }), series: [{ name: '개/인시', values: days.map(function (b) { return L.round(b.rate, 2); }), color: 'var(--series-1)' }], refs: sel.stdRate ? [{ value: L.round(sel.stdRate, 2), name: '기준', color: 'var(--series-2)' }] : [] }),
          C.figure('일자별 수량' + (sel.dailyTarget ? ' · 일 목표' : ''), { type: 'bar', unit: '개', labels: days.map(function (b) { return L.shortDate(b.date); }), series: [{ name: '수량', values: days.map(function (b) { return b.qty; }), color: 'var(--series-3)' }], refs: sel.dailyTarget ? [{ value: sel.dailyTarget, name: '일 목표', color: 'var(--series-2)' }] : [] })),
        h('details', null, h('summary', null, '주별 표'),
          table(['주(월요일)', '근무일', '수량', '투입 인시', '개/인시', '능률', '일 목표 달성'], sel.weeks.map(function (w) { return [w.week, w.days, n0(w.qty), n1(w.mh), L.fmtN(w.rate, 2), L.fmtPct(w.eff), L.fmtPct(w.targetAch)]; }), { num: [0, 1, 1, 1, 1, 1, 1] })),
        h('details', { open: true }, h('summary', null, '일자별 표(최근 30일)'),
          table(['일자', '수량', '투입 인시', '개/인시', '능률(기준 대비)', '표준 생산량', '일 목표 달성'], days.slice().reverse().map(function (b) {
            return { cls: b.eff != null && b.eff * 100 < st.effLowPct ? 'differs' : null, cells: [L.fmtDate(b.date), n0(b.qty), n1(b.mh), L.fmtN(b.rate, 2), L.fmtPct(b.eff), n0(b.stdQty), L.fmtPct(b.targetAch)] };
          }), { num: [0, 1, 1, 1, 1, 1, 1] })),
        h('p', { class: 'note' }, '계획 대비: 「능률」은 투입 인시로 기준만큼 만들었을 때의 수량(표준 생산량) 대비 실적, 「일 목표 달성」은 설정의 공정별 일 목표 대비 실적입니다. 생산계획(일자별 계획 수량) 양식을 받으면 2단계에서 계획 대비로 바꿉니다.')));
    }
    return out;
  }

  /* ── 6. AI 분석 ────────────────────────────── */
  function pageAi() {
    if (!hasData()) return [pageHead('⑥ AI', 'AI 분석 (반자동)', ''), emptyNotice()];
    var r = analyze();
    db.aliases.items = L.assignAliases(db.aliases.items, r.items.map(function (x) { return x.item; }), L.ITEM_ALIAS);
    db.aliases.customers = L.assignAliases(db.aliases.customers, r.orders.map(function (o) { return o.customer; }).filter(Boolean), L.CUST_ALIAS);
    var info = L.buildAiPrompt(r, { maskItems: db.maskItems, maskCustomers: db.maskCustomers, aliases: db.aliases, includeNames: !!pref.includeNames });
    function opt(label, sub, checked, on) {
      var b = h('input', { type: 'checkbox' }); b.checked = checked;
      b.addEventListener('change', function () { on(b.checked); save(); render(); });
      return h('label', { class: 'opt' }, b, h('span', null, h('span', { class: 't' }, label), h('span', { class: 's' }, sub)));
    }
    var ta = h('textarea', { readonly: true, rows: 14, class: 'mono', 'aria-label': 'AI 프롬프트' }); ta.value = info.prompt;
    var ans = h('textarea', { rows: 8, placeholder: 'AI 답을 여기에 붙여 넣어 주세요. 별칭(품목1·거래처1)은 실제 품번·고객사로 되돌려 보여 줍니다.', 'aria-label': 'AI 답' }); ans.value = db.aiNote || '';
    function back(t) { return L.unmaskText(t, db.aliases); }
    var shown = h('div', { class: 'rp' }, db.aiNote ? h('div', { class: 'pre' }, back(db.aiNote)) : null);
    var usedItems = Object.keys(info.used.items), usedCust = Object.keys(info.used.customers);
    return [pageHead('⑥ AI', 'AI 분석 (반자동)', '도구가 계산한 사실만 담은 프롬프트를 만듭니다. 복사해 회사가 허용한 AI 에 붙여 넣고, 답을 아래에 붙여 넣어 주세요.'),
      h('section', { class: 'card' }, h('h2', null, '1. 보안 선택'),
        h('div', { class: 'mask-box' },
          opt('품번 가리기(「품목1」 같은 별칭)', '기본값. 대응표는 이 브라우저에만 있습니다.', db.maskItems, function (v) { db.maskItems = v; }),
          opt('고객사 가리기(「거래처1」 같은 별칭)', '기본값. 고객사 이름을 외부 AI 에 보내지 않습니다.', db.maskCustomers, function (v) { db.maskCustomers = v; }),
          opt('품명 넣기', '품명이 회사·제품을 드러내면 끄세요(기본 끔).', !!pref.includeNames, function (v) { pref.includeNames = v; S.saveUi(pref); })),
        info.leaks.length ? h('p', { class: 'alert warn' }, '가리지 못한 이름이 프롬프트에 남아 있습니다: ' + info.leaks.join(', ') + ' — 보내기 전에 지워 주세요.') :
          (db.maskItems || db.maskCustomers ? h('p', { class: 'note' }, '확인: 프롬프트에 실제 ' + [db.maskItems ? '품번' : '', db.maskCustomers ? '고객사' : ''].filter(Boolean).join('·') + ' 이름이 없습니다.') : null),
        !db.maskItems || !db.maskCustomers ? h('p', { class: 'alert info' }, '지금은 ' + [!db.maskItems ? '품번' : '', !db.maskCustomers ? '고객사' : ''].filter(Boolean).join('·') + ' 이름이 그대로 들어갑니다. 회사 보안 기준을 확인해 주세요.') : null,
        usedItems.length || usedCust.length ? h('details', null, h('summary', null, '이 프롬프트의 별칭 대응표 (이 PC 에만 있음)'),
          table(['실제', '별칭'], usedItems.map(function (k) { return [k, info.used.items[k]]; }).concat(usedCust.map(function (k) { return [k, info.used.customers[k]]; })))) : null),
      h('section', { class: 'card' }, h('h2', null, '2. 프롬프트'), ta,
        h('div', { class: 'btn-row', style: 'margin-top:8px' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: function () { copyText(info.prompt, '프롬프트를 복사했습니다.'); } }, '프롬프트 복사'),
          AIP.sendButton('설정한 AI 서버로 보내기', function () { return info.prompt; }, function (text) { db.aiNote = text; save(); render(); toast('AI 답을 받았습니다.'); }, { toast: toast, settingsHref: '#/settings' }))),
      h('section', { class: 'card' }, h('h2', null, '3. AI 답'), ans,
        h('div', { class: 'btn-row', style: 'margin-top:8px' },
          h('button', { type: 'button', class: 'btn', onclick: function () { db.aiNote = ans.value; save(); render(); toast('답을 저장했습니다.'); } }, '답 저장'),
          db.aiNote ? h('button', { type: 'button', class: 'btn', onclick: function () { copyText(back(db.aiNote), '실제 이름으로 되돌린 답을 복사했습니다.'); } }, '되돌린 답 복사') : null),
        db.aiNote ? h('h3', { style: 'margin-top:14px' }, '실제 품번·고객사로 되돌린 답') : null, shown,
        h('p', { class: 'note' }, 'AI 답은 초안입니다. 숫자는 위 표와 대조해 확인해 주세요.'))];
  }

  /* ── 설정 ─────────────────────────────────── */
  function pageSettings() {
    var st = db.settings;
    function numIn(key, attrs) {
      var i = h('input', Object.assign({ type: 'number', value: st[key] }, attrs || {}));
      i.addEventListener('change', function () { st[key] = i.value; db.settings = L.mergeSettings(st); save(); render(); });
      return i;
    }
    var baseIn = h('input', { type: 'date', value: st.baseDate || '' });
    baseIn.addEventListener('change', function () { st.baseDate = baseIn.value; db.settings = L.mergeSettings(st); save(); render(); });
    var wd = h('div', { class: 'seg' }, [1, 2, 3, 4, 5, 6, 0].map(function (d) {
      var b = h('input', { type: 'checkbox' }); b.checked = st.workdays.indexOf(d) >= 0;
      b.addEventListener('change', function () { st.workdays = b.checked ? st.workdays.concat([d]) : st.workdays.filter(function (x) { return x !== d; }); db.settings = L.mergeSettings(st); save(); });
      return h('label', { class: 'pill' }, b, h('span', null, L.WEEKDAY_KO[d]));
    }));
    var hol = h('textarea', { rows: 3, placeholder: '한 줄에 하나씩 또는 쉼표로 (예: 2026-10-09)' }); hol.value = st.holidays.join('\n');
    hol.addEventListener('change', function () { st.holidays = hol.value.split(/[\s,]+/).filter(Boolean); db.settings = L.mergeSettings(st); save(); render(); });
    var procRows = st.processes.map(function (p, i) {
      function inp(key, attrs) {
        var x = h('input', Object.assign({ value: p[key] == null ? '' : p[key], 'aria-label': p.name + ' ' + key }, attrs || {}));
        x.addEventListener('change', function () { p[key] = x.value; db.settings = L.mergeSettings(st); save(); render(); });
        return x;
      }
      return [inp('name'), inp('headcount', { type: 'number', min: 0, inputmode: 'numeric' }), inp('shiftHours', { type: 'number', min: 0, step: 0.5 }), n1(L.dailyHours(p)),
        inp('stdRate', { type: 'number', min: 0, step: 0.1, placeholder: '실적 평균' }), inp('dailyTarget', { type: 'number', min: 0, placeholder: '없음' }),
        h('div', { class: 'btn-row nowrap' },
          h('button', { type: 'button', class: 'btn btn-sm', disabled: i === 0, 'aria-label': '위로', onclick: function () { var a = st.processes; a.splice(i - 1, 0, a.splice(i, 1)[0]); save(); render(); } }, '위'),
          h('button', { type: 'button', class: 'btn btn-sm', disabled: i === st.processes.length - 1, 'aria-label': '아래로', onclick: function () { var a = st.processes; a.splice(i + 1, 0, a.splice(i, 1)[0]); save(); render(); } }, '아래'),
          h('button', { type: 'button', class: 'btn btn-sm btn-danger', disabled: st.processes.length <= 1, onclick: function () { if (confirm(p.name + ' 공정을 뺄까요?')) { st.processes.splice(i, 1); save(); render(); } } }, '빼기'))];
    });
    return [pageHead('설정', '설정', '공정·기준값·AI 연결·백업. 바꾸면 바로 저장되고 모든 화면에 반영됩니다.'),
      h('section', { class: 'card' }, h('h2', null, '공정 (순서대로 — 마지막 공정 실적 = 완성품)'),
        table(['공정', '인원', '근무시간/일', '가용 인시/일', '표준(개/인시)', '일 목표(개)', ''], procRows, { cls: 'items' }),
        h('div', { class: 'btn-row', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn', onclick: function () { st.processes.push({ name: '새 공정' + (st.processes.length + 1), headcount: 1, shiftHours: 8, stdRate: null, dailyTarget: null }); save(); render(); } }, '공정 추가')),
        h('ul', { class: 'note' },
          h('li', null, '근무시간은 정규 근무 기준으로 적어 주세요. 잔업으로 버티는 공정이 「투입 늘리기」로 드러납니다.'),
          h('li', null, '표준을 비우면 최근 실적 평균을 씁니다. 품번마다 공정 경로가 다르면(어떤 품번은 도장을 안 거침 등) 2단계에서 품번별 공정 경로를 받습니다(가정: 모든 품번이 모든 공정을 거침).'))),
      h('section', { class: 'card' }, h('h2', null, '기준값'),
        h('div', { class: 'form-grid' },
          fld('기준일(오늘)', baseIn, '비우면 오늘 날짜. 샘플은 2026-10-20'),
          fld('앞으로 보는 기간(일)', numIn('horizonDays', { min: 1, max: 120 })),
          fld('안전재고 기본값', numIn('defaultSafety', { min: 0 }), '재고현황에 안전재고 열이 없을 때'),
          fld('결품 「긴급」 기준(일)', numIn('urgentDays', { min: 0 }), '결품 예상일이 이 일수 안이면 긴급'),
          fld('평균 완성 실적 근무일 수', numIn('runRateDays', { min: 1 })),
          fld('표준 계산 근무일 수', numIn('rateDays', { min: 1 })),
          fld('투입 늘리기 기준(부하율 %)', numIn('overloadPct', { min: 1 })),
          fld('여유 기준(부하율 % 미만)', numIn('slackPct', { min: 0 })),
          fld('능률 알림 기준(%)', numIn('effLowPct', { min: 0 })),
          fld('최근 능률 근무일 수', numIn('effDays', { min: 1 })),
          h('div', { class: 'field span-all' }, h('span', null, '근무 요일'), wd),
          h('div', { class: 'span-all' }, fld('휴일', hol))),
        h('p', { class: 'note' }, '처음 값은 시작값일 뿐입니다. 계획운영팀 기준(안전재고·공정별 시간당 능력)을 받으면 바꿉니다(기획서 10장 ④).')),
      AIP.settingsCard({ toast: toast }),
      h('section', { class: 'card' }, h('h2', null, '백업·내보내기'),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn', onclick: function () { download('data10-05_백업_' + L.todayIso() + '.json', new Blob([JSON.stringify(db)], { type: 'application/json' })); } }, 'JSON 백업 받기'),
          h('label', { class: 'btn' }, (function () {
            var f = h('input', { type: 'file', accept: '.json' });
            f.addEventListener('change', function () {
              var file = f.files[0]; if (!file) return;
              var fr = new FileReader();
              fr.onload = function () { try { var o = JSON.parse(fr.result); if (!confirm('지금 데이터를 백업 파일 내용으로 바꿀까요?')) return; db = L.restoreDb(o); save(); render(); toast('백업을 불러왔습니다.'); } catch (e) { toast('백업 파일을 읽지 못했습니다.', true); } };
              fr.readAsText(file);
            });
            return f;
          })(), 'JSON 백업 불러오기'),
          h('button', { type: 'button', class: 'btn', onclick: exportExcel, disabled: !hasData() }, '분석 결과 엑셀'),
          h('button', { type: 'button', class: 'btn', onclick: exportResults }, '실적 표준 형식 엑셀')),
        h('p', { class: 'note' }, '자료는 이 브라우저에만 있습니다. 다른 PC 에서 쓰거나 브라우저 기록을 지우기 전에 JSON 백업을 받아 두세요.'))];
  }

  /* ── 틀 ─────────────────────────────────── */
  var NAV = [
    { hash: '#/dash', no: '0', t: '대시보드', s: '알림 · 요약', page: pageDash },
    { hash: '#/entry', no: '1', t: '실적 입력', s: '현장에서 휴대폰으로', page: pageEntry },
    { hash: '#/import', no: '2', t: '데이터 가져오기', s: '재고 · 발주서 · 납품 · 실적', page: pageImport },
    { hash: '#/stock', no: '3', t: '재고 과부족', s: '일자별 예상재고', page: pageStock },
    { hash: '#/progress', no: '4', t: '생산진도율', s: '발주 · 납기별', page: pageProgress },
    { hash: '#/process', no: '5', t: '공정 분석', s: '실적 · 근무 투입조정', page: pageProcess },
    { hash: '#/ai', no: '6', t: 'AI 분석', s: '반자동 프롬프트', page: pageAi },
    { hash: '#/settings', no: '', t: '설정', s: '공정 · 기준값 · AI · 백업', page: pageSettings }
  ];
  function current() {
    var hsh = location.hash || (hasData() ? '#/dash' : '#/import');
    return NAV.filter(function (n) { return n.hash === hsh; })[0] || NAV[0];
  }
  function render() {
    var cur = current();
    var nav = document.getElementById('nav'); nav.innerHTML = '';
    NAV.forEach(function (n) {
      nav.appendChild(h('a', { href: n.hash, 'aria-current': n === cur ? 'page' : null }, h('span', { class: 'no' }, n.no), h('span', { class: 't' }, n.t), h('span', { class: 's' }, n.s)));
    });
    var chip = document.getElementById('dataChip'); chip.innerHTML = '';
    var base = db.settings.baseDate || L.todayIso();
    add(chip, ['기준일 ' + L.fmtDate(base), h('span', { class: 'dim' }, '실적 ' + L.fmtN(db.results.length) + '행 · 발주 ' + db.orders.length + '건 · 재고 ' + (db.stock.date ? db.stock.date + ' 기준' : '없음'))]);
    var bn = document.getElementById('sampleBanner');
    bn.hidden = !db.sample;
    bn.textContent = db.sample ? '가상 샘플 데이터를 보고 있습니다(품번·고객사·수량 모두 지어낸 값). 실제 엑셀을 가져오면 샘플을 지울지 묻습니다.' : '';
    main.innerHTML = '';
    try { add(main, cur.page()); }
    catch (e) { console.error(e); main.appendChild(h('div', { class: 'alert warn' }, '화면을 그리지 못했습니다: ' + e.message)); }
    save();
  }
  window.addEventListener('hashchange', function () { render(); main.focus({ preventScroll: true }); window.scrollTo(0, 0); });
  render();
})();
