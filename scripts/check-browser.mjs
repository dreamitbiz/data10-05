// 헤드리스 브라우저로 주요 흐름 점검 (선택 — playwright-core 가 있는 PC 에서만)
//   PLAYWRIGHT_CORE=/경로/node_modules/playwright-core node scripts/check-browser.mjs
// file:// 로 index.html 을 열어 샘플 → 8개 화면(1280·390px 가로 넘침) → 재고 체크 입력(직전 값 채우기 → 저장)
// → 샘플 엑셀 3개 가져오기 순서로 누르고 JS 오류를 잽니다.
// FILES=폴더 를 주면 샘플 대신 그 폴더의 엑셀을 가져와 읽히는지만 봅니다(내 PC 의 실제 자료 점검용 — 결과에 값은 찍지 않음).
// BREAK=1 이면 일부러 넓은 상자를 넣어 넘침 검사가 잡는지 봅니다.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const url = 'file://' + path.join(root, 'index.html');

const errors = [], problems = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('dialog', d => d.accept());
function ok(cond, msg) { if (!cond) { problems.push(msg); console.log('  FAIL ' + msg); } else console.log('  ok  ' + msg); }
async function go(hash) { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(200); }
async function overflow() {
  return page.evaluate(() => {
    const W = document.documentElement.clientWidth, bad = [];
    document.querySelectorAll('main *').forEach(el => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      let p = el.parentElement, inScroll = false;
      while (p) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') { inScroll = true; break; } p = p.parentElement; }
      if (!inScroll && r.right > W + 1) bad.push(el.tagName + '.' + el.className);
    });
    return bad.slice(0, 3);
  });
}
async function importFiles(files) {
  await go('#/import');
  await page.setInputFiles('input[type=file][accept=".xlsx,.xlsm,.xls,.csv"]', files);
  await page.waitForTimeout(1500 + files.length * 500);
  const txt = await page.textContent('main');
  await page.locator('button', { hasText: '개 파일 반영' }).click();
  await page.waitForTimeout(800);
  return txt;
}

await page.goto(url);
if (process.env.FILES) {
  const dir = process.env.FILES;
  const files = fs.readdirSync(dir).filter(f => /\.xlsx$/i.test(f)).map(f => path.join(dir, f));
  const txt = await importFiles(files);
  ok(/재고 체크\(일일 시트\)/.test(txt), '재고 체크 통합문서로 읽음');
  ok(/발주서/.test(txt), '발주서로 읽음');
  const chip = await page.textContent('#dataChip');
  ok(/발주 [1-9]\d*건/.test(chip) && /재고 \d{4}-\d\d-\d\d 기준/.test(chip), '반영 뒤 발주·재고 기준일이 잡힘');
  for (const id of ['dash', 'entry', 'stock', 'progress', 'process', 'ai', 'settings']) { await go('#/' + id); ok(!/화면을 그리지 못했습니다/.test(await page.textContent('main')), id + ' 화면 그려짐'); }
  {
    await go('#/entry');
    await page.locator('label.pill', { hasText: '재고 체크' }).click(); await page.waitForTimeout(200);
    ok(await page.locator('.check-card').count() > 1, '재고 체크 입력 카드(모델별)');
  }
} else {
  if (process.env.BREAK) await page.addStyleTag({ content: '.page-head { min-width: 900px; }' });
  await page.locator('button', { hasText: '샘플로 시작' }).first().click();
  await page.waitForTimeout(500);
  ok(await page.locator('#sampleBanner').isVisible(), '샘플 띠 보임');
  const dash = await page.textContent('main');
  ok(dash.includes('SMP-K30B') && dash.includes('결품 예상'), '대시보드: SMP-K30B 결품 예상 알림');
  ok(/로봇 공정 — 근무 투입 늘리기/.test(dash), '대시보드: 로봇 공정 투입 늘리기');
  ok(/공정 재공 부족/.test(dash), '대시보드: 공정 안전재고(재공) 부족 알림');

  for (const id of ['dash', 'entry', 'import', 'stock', 'progress', 'process', 'ai', 'settings']) {
    for (const w of [1280, 390]) {
      await page.setViewportSize({ width: w, height: 900 });
      await go('#/' + id);
      const bad = await overflow();
      ok(!bad.length, id + ' ' + w + 'px 가로 넘침 없음' + (bad.length ? ' — ' + bad.join(', ') : ''));
    }
  }
  // 재고 체크 입력(휴대폰 폭)
  await page.setViewportSize({ width: 390, height: 900 });
  await go('#/entry');
  await page.locator('label.pill', { hasText: '재고 체크' }).click(); await page.waitForTimeout(200);
  ok(await page.locator('.check-card').count() === 6, '재고 체크: 모델 5개 + 합계 카드');
  const heads = await page.locator('.check-card').first().locator('.field > span').allTextContents();
  ok(heads.join('|') === '출하(누계)|완성|도킹|가공|MT|사상|로봇', '칸 순서가 현장 양식과 같음(출하·완성·뒤 공정부터) — ' + heads.join('|'));
  ok((await overflow()).length === 0, '재고 체크 390px 가로 넘침 없음');
  await page.locator('input[type=date]').first().fill('2026-10-21'); await page.locator('input[type=date]').first().dispatchEvent('change'); await page.waitForTimeout(200);
  await page.locator('button', { hasText: '직전 체크' }).click(); await page.waitForTimeout(200);
  await page.locator('input[aria-label="SMP-M30 완성"]').fill('15');
  await page.locator('button', { hasText: '재고 체크 저장' }).click(); await page.waitForTimeout(400);
  ok((await page.textContent('#dataChip')).includes('재고 2026-10-21 기준'), '저장한 재고 체크가 재고 기준이 됨');
  await page.setViewportSize({ width: 1280, height: 900 });
  await go('#/process');
  const pr = await page.textContent('main');
  ok(pr.includes('공정별 안전재고(재공) 판정') && pr.includes('부족(절반 이하)'), '공정 분석: 안전재고 판정 표');
  await go('#/settings');
  const se = await page.textContent('main');
  ok(se.includes('안전재고 산식') && se.includes('발주 품번 → 재고 모델 연결') && se.includes('모두 연결되어 있습니다'), '설정: 산식·연결 카드');
  let dl = page.waitForEvent('download'); await go('#/entry'); await page.locator('label.pill', { hasText: '재고 체크' }).click(); await page.waitForTimeout(150);
  await page.locator('button', { hasText: '이 양식 엑셀로 받기' }).click(); ok((await dl).suggestedFilename().startsWith('재고체크_'), '재고 체크 양식 엑셀 받기');

  // 샘플 엑셀 3개 가져오기 → 샘플이 실제 데이터로 바뀜
  const txt = await importFiles(fs.readdirSync(path.join(root, 'samples')).filter(f => f.endsWith('.xlsx')).map(f => path.join(root, 'samples', f)));
  ok(/재고 체크\(일일 시트\)/.test(txt) && /22일/.test(txt), '가져오기: 재고 체크 22일');
  ok(!(await page.locator('#sampleBanner').isVisible()), '파일 반영 뒤 샘플 띠 사라짐');
  const chip = await page.textContent('#dataChip');
  ok(chip.includes('발주 433건') && chip.includes('재고 2026-10-20 기준'), '발주 433건 · 재고 기준 2026-10-20 — ' + chip);
}

await browser.close();
if (errors.length) { console.log('JS 오류:\n' + errors.join('\n')); }
console.log(errors.length || problems.length ? '\n문제 ' + (errors.length + problems.length) + '건' : '\n모두 통과');
process.exitCode = errors.length || problems.length ? 1 : 0;
