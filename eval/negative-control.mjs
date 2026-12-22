// Negative control (protocol §4.1): a standard set of operations that should touch none of the
// seeded bugs must produce identical pages on the all-bugs and reference builds, and no trigger.
// Scope: only the pages and flows below; this does not prove the reference is bug-free.
import { chromium } from '@playwright/test';
import { startBuild, readProbes } from './engine.mjs';

async function login(page, base, u) {
  await page.goto(base + '/logout').catch(() => {});
  await page.goto(base + '/login');
  await page.getByLabel('ユーザーID').fill(u);
  await page.getByLabel('パスワード').fill('pass1234');
  await page.getByRole('button', { name: 'ログイン' }).click();
}
async function newOrder(page, base, c, p, q, remarks = '') {
  await page.goto(base + '/orders/new');
  const sel = async (label, want) => { const s = page.getByLabel(label, { exact: true }); const o = (await s.locator('option').allTextContents()).find((x) => x.includes(want)); await s.selectOption({ label: o }); };
  await sel('顧客', c); await sel('商品', p);
  await page.getByLabel('数量', { exact: true }).fill(String(q));
  await page.getByLabel('備考', { exact: true }).fill(remarks);
  await page.getByRole('button', { name: '保存', exact: true }).click();
}
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
const text = async (page) => (await page.locator('main').innerText()).trim();

async function flow(browser, spec) {
  const b = await startBuild(spec);
  const page = await (await browser.newContext()).newPage();
  const snaps = [];
  const snap = async (label) => snaps.push([label, await text(page)]);
  const flash = async (label) => snaps.push([label, (await page.locator('[role="status"]').count()) ? (await page.locator('[role="status"]').innerText()).trim() : '']);
  const B = b.url;
  // 1. staff: normal order, auto-approved (C001, P001 x30 -> total < 100,000)
  await login(page, B, 'tanaka'); await newOrder(page, B, 'C001', 'P001', 30, '定例発注'); await snap('t-new');
  await click(page, '申請'); await snap('t-submit');
  // 2. staff: gold customer below 50,000 and above free-shipping threshold after discount (C004, P002 x1)
  await newOrder(page, B, 'C004', 'P002', 1); await click(page, '申請'); await snap('t-gold');
  // 3. validation errors that the reference also shows
  await newOrder(page, B, 'C001', 'P001', 1000); await snap('t-qty1000');
  await newOrder(page, B, '', 'P001', 1).catch(() => {}); await snap('t-required');
  await newOrder(page, B, 'C001', 'P001', 1, 'あ'.repeat(201)); await snap('t-remarks201');
  // 4. high-value order by suzuki goes to 承認待ち; approver rejects with a reason; suzuki resubmits; approver approves
  await login(page, B, 'suzuki'); await newOrder(page, B, 'C001', 'P003', 3); await click(page, '申請'); await flash('s-pending'); // creator viewing own pending order: B06/B07/B10 by design
  await login(page, B, 'sato'); await page.goto(B + '/orders/SO-0003'); await snap('a-view');
  await page.getByLabel('差戻し理由', { exact: true }).fill('数量を確認してください'); await click(page, '差戻し'); await snap('a-reject');
  await login(page, B, 'suzuki'); await page.goto(B + '/orders/SO-0003'); await click(page, '申請'); await flash('s-resubmit');
  await login(page, B, 'sato'); await page.goto(B + '/orders/SO-0003'); await click(page, '承認'); await snap('a-approve');
  // 5. admin ships the approved order and adjusts stock within the allowed range
  // (after shipping, the admin's view of a shipped order and the stock table with reservations are B08/B11
  //  symptoms by design, so only the flash message is compared there)
  await login(page, B, 'kato'); await page.goto(B + '/orders/SO-0003'); await click(page, '出荷登録'); await flash('k-ship');
  await page.goto(B + '/products'); await page.getByLabel('P004 在庫数変更', { exact: true }).fill('20'); await click(page, 'P004 在庫数を更新'); await flash('k-stock');
  // 6. final views for every role
  for (const u of ['tanaka', 'suzuki', 'sato', 'kato']) {
    await login(page, B, u);
    for (const p of ['/orders', '/orders/SO-0001', '/orders/SO-0002', '/orders/SO-0003']) {
      if (u === 'kato' && p === '/orders/SO-0003') continue; // shipped order seen by admin: B08 by design
      await page.goto(B + p); await snap(`${u}${p}`);
    }
  }
  const probes = readProbes(b.dir).filter((p) => p.kind === 'trigger');
  await page.context().close(); await b.stop();
  return { snaps, probes };
}

// Pages visited but not compared expose these bugs by design; any other trigger fails the control.
const EXPECTED_EXPOSURE = new Set(['B06', 'B07', 'B10', 'B08', 'B11']);
const browser = await chromium.launch();
const all = await flow(browser, 'all'), ref = await flow(browser, 'none');
let diffs = 0;
all.snaps.forEach(([label, t], i) => { if (t !== ref.snaps[i][1]) { diffs++; console.log(`DIFF at ${label}\n--- all ---\n${t}\n--- ref ---\n${ref.snaps[i][1]}`); } });
console.log(`snapshots=${all.snaps.length} diffs=${diffs} triggersOnAll=${all.probes.length} [${[...new Set(all.probes.map((p) => p.bug))]}]`);
await browser.close();
const unexpected = all.probes.filter((p) => !EXPECTED_EXPOSURE.has(p.bug));
console.log(`unexpectedTriggers=${unexpected.length} refTriggers=${ref.probes.length}`);
process.exit(diffs || unexpected.length || ref.probes.length ? 1 : 0);
