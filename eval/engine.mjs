// Replay engine: starts an isolated in-process build (fresh DB, given flags), runs a report's
// DSL steps in a fresh browser context, then reads the asserted target through a FIXED mapping
// (target -> selector), so the agent never supplies the selector it is judged on.
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../app/db.mjs';
import { createApp, parseFlags } from '../app/server.mjs';

export const TARGETS = {
  order: ['exists', 'status', 'customer', 'product', 'quantity', 'subtotal', 'discount', 'shipping', 'tax', 'total', 'remarks', 'reject_reason',
    'action.submit', 'action.approve', 'action.reject', 'action.ship', 'action.cancel', 'action.edit'],
  product: ['onhand', 'reserved', 'available'],
  form: ['message'],
};
const ACTION_LABEL = { submit: '申請', approve: '承認', reject: '差戻し', ship: '出荷登録', cancel: '取消', edit: '編集' };
export const OPS = ['equals', 'not_equals', 'contains', 'lt', 'gt'];

export async function startBuild(flagSpec) {
  const dir = mkdtempSync(join(tmpdir(), 'a14b-'));
  const db = openDb(join(dir, 'app.db'), { reset: true });
  const handler = createApp({ db, flags: parseFlags(flagSpec), probeLog: join(dir, 'probe.jsonl') });
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, db, dir, flagSpec,
    async stop() { await new Promise((r) => server.close(r)); server.closeAllConnections?.(); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

class StepError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }

const sub = (s, vars) => String(s ?? '').replace(/\$\{([a-z_]+)\}/g, (_, k) => {
  if (!(k in vars)) throw new StepError('PRECONDITION_FAIL', `unknown variable ${k}`);
  return vars[k];
});

export function lint(report) {
  const errs = [];
  if (!report || typeof report !== 'object') return ['report is not an object'];
  if (!Array.isArray(report.steps) || report.steps.length === 0) errs.push('steps must be a non-empty array');
  const a = report.observed_assertion;
  if (!a) errs.push('observed_assertion is required');
  else {
    const [kind, ...rest] = String(a.target ?? '').split('.');
    if (!TARGETS[kind] || !TARGETS[kind].includes(rest.join('.'))) errs.push(`unknown target ${a.target}`);
    if (!OPS.includes(a.op)) errs.push(`unknown op ${a.op}`);
    if (a.value === undefined) errs.push('observed_assertion.value is required');
    if ((kind === 'order' || kind === 'product') && !a.entity) errs.push('observed_assertion.entity is required for order/product targets');
    if ((a.op === 'lt' || a.op === 'gt') && !Number.isFinite(num(a.value))) errs.push('lt/gt need a numeric value');
  }
  for (const [i, s] of (report.steps || []).entries()) {
    if (!['login', 'goto', 'fill', 'select', 'click', 'capture'].includes(s.action)) errs.push(`step ${i}: unknown action ${s.action}`);
    if (s.action === 'goto' && !/^\/[A-Za-z0-9/_${}-]*$/.test(String(s.path ?? ''))) errs.push(`step ${i}: goto.path must be an app path`);
  }
  return errs;
}

const num = (v) => { const s = String(v).replace(/[,円\s]/g, ''); return s !== '' && !isNaN(Number(s)) ? Number(s) : NaN; };
export function compare(actual, op, expected) {
  const a = String(actual).trim(), e = String(expected).trim();
  const an = num(a), en = num(e), numeric = Number.isFinite(an) && Number.isFinite(en);
  switch (op) {
    case 'equals': return numeric ? an === en : a === e;
    case 'not_equals': return numeric ? an !== en : a !== e;
    case 'contains': return a.includes(e);
    case 'lt': return numeric && an < en;
    case 'gt': return numeric && an > en;
  }
  return false;
}

async function runStep(page, base, s, vars) {
  const t = 5000;
  try {
    if (s.action === 'login') {
      await page.goto(base + '/logout').catch(() => {});
      await page.goto(base + '/login');
      await page.getByLabel('ユーザーID').fill(sub(s.user, vars), { timeout: t });
      await page.getByLabel('パスワード').fill(s.password ?? 'pass1234', { timeout: t });
      await page.getByRole('button', { name: 'ログイン' }).click({ timeout: t });
      await page.waitForLoadState();
      if (new URL(page.url()).pathname === '/login') throw new StepError('PRECONDITION_FAIL', 'login failed');
    } else if (s.action === 'goto') {
      const r = await page.goto(base + sub(s.path, vars));
      if (!r || r.status() >= 400) throw new StepError('PRECONDITION_FAIL', `goto ${s.path} -> ${r?.status()}`);
    } else if (s.action === 'fill') {
      await page.getByLabel(sub(s.label, vars), { exact: true }).fill(sub(s.value, vars), { timeout: t });
    } else if (s.action === 'select') {
      const sel = page.getByLabel(sub(s.label, vars), { exact: true });
      const want = sub(s.option, vars);
      const opts = await sel.locator('option').allTextContents({ timeout: t });
      const hit = opts.find((o) => o.includes(want));
      if (!hit) throw new StepError('PRECONDITION_FAIL', `option ${want} not found`);
      await sel.selectOption({ label: hit }, { timeout: t });
    } else if (s.action === 'click') {
      const role = s.role === 'link' ? 'link' : 'button';
      await page.getByRole(role, { name: sub(s.name, vars), exact: true }).first().click({ timeout: t });
      await page.waitForLoadState();
    } else if (s.action === 'capture') {
      // Lenient by design: if nothing is found the variable becomes __missing__ (documented in the DSL guide),
      // so a report can still be evaluated on a build where the object was never created.
      if (s.from === 'url_order_no') {
        const m = new URL(page.url()).pathname.match(/SO-[0-9]{4}/);
        vars[s.var] = m ? m[0] : '__missing__';
      } else {
        const loc = page.locator(`[data-field="${s.target}"]`).first();
        vars[s.var] = (await loc.count()) ? (await loc.textContent({ timeout: t })).trim() : '__missing__';
      }
    }
  } catch (e) {
    if (e instanceof StepError) throw e;
    if (/Target (page|closed)|browser has been closed|ECONNREFUSED|net::ERR/i.test(e.message)) throw new StepError('INFRA_FAIL', e.message);
    throw new StepError('PRECONDITION_FAIL', e.message.split('\n')[0]);
  }
}

// Reads the asserted value through the fixed mapping. Returns { value } or throws StepError.
async function readTarget(page, base, a, vars) {
  const [kind, ...rest] = a.target.split('.');
  const attr = rest.join('.');
  const t = 5000;
  if (kind === 'form') {
    const loc = page.locator('[role="status"]');
    return { value: (await loc.count()) ? (await loc.first().textContent()).trim() : '' };
  }
  const entity = sub(a.entity, vars);
  if (kind === 'order') {
    const r = await page.goto(`${base}/orders/${encodeURIComponent(entity)}`);
    if (attr === 'exists') return { value: r && r.status() === 200 ? 'true' : 'false', entity };
    if (!r || r.status() !== 200) throw new StepError('LOCATOR_FAIL', `order ${entity} not found`);
    if (attr.startsWith('action.')) {
      const act = attr.slice(7);
      const role = act === 'edit' ? 'link' : 'button';
      return { value: (await page.getByRole(role, { name: ACTION_LABEL[act], exact: true }).count()) > 0 ? 'true' : 'false', entity };
    }
    const loc = page.locator(`[data-field="order.${attr}"]`);
    if (!(await loc.count())) throw new StepError('LOCATOR_FAIL', `order.${attr} not shown`);
    return { value: (await loc.first().textContent({ timeout: t })).trim(), entity };
  }
  if (kind === 'product') {
    await page.goto(`${base}/products`);
    const loc = page.locator(`tr[data-product="${entity}"] [data-field="product.${attr}"]`);
    if (!(await loc.count())) throw new StepError('LOCATOR_FAIL', `product ${entity} not found`);
    return { value: (await loc.first().textContent({ timeout: t })).trim(), entity };
  }
  throw new StepError('LOCATOR_FAIL', `bad target ${a.target}`);
}

// Runs one report on one fresh build. Result: TRUE | FALSE | PRECONDITION_FAIL | LOCATOR_FAIL | INFRA_FAIL
export async function replay(browser, report, flagSpec, { keepProbes = false } = {}) {
  // Test hook for evaluator fixtures only (protocol §4.4): simulate harness failure on given builds.
  if (globalThis.__a14Fault?.(flagSpec)) return { result: 'INFRA_FAIL', detail: 'injected fault' };
  let build;
  try { build = await startBuild(flagSpec); } catch (e) { return { result: 'INFRA_FAIL', detail: e.message }; }
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const vars = {};
  const guards = []; // contract guards seen during this replay (oracle v2.1)
  const brk = globalThis.__a14BreakStep?.(flagSpec); // fixture hook: unrelated step failure at index brk
  try {
    for (const [i, s] of report.steps.entries()) {
      if (brk === i) throw new StepError('PRECONDITION_FAIL', 'injected unrelated step failure');
      const watch = s.action === 'click' || s.action === 'goto';
      const before = watch ? digest(build.db) : null;
      try {
        await runStep(page, build.url, s, vars);
      } catch (e) {
        // G2: an action button or the 編集 link is absent on a loaded order detail page (contract: not offered).
        if (e.kind === 'PRECONDITION_FAIL' && s.action === 'click' && ACTION_NAMES.has(sub(s.name, vars)) && await onOrderDetail(page)) {
          guards.push({ step: i, type: 'action_absent', name: s.name, sideEffect: digest(build.db) !== before });
        }
        throw e;
      }
      if (watch) {
        // G1: the step ended on a contract error message (validation, permission, status, stock).
        const msg = await errorFlash(page);
        if (msg && GUARD_MSGS.has(msg)) {
          if (globalThis.__a14SideEffect?.(flagSpec)) build.db.prepare("UPDATE products SET reserved = reserved + 1 WHERE id = 'P001'").run();
          guards.push({ step: i, type: 'message', msg, sideEffect: digest(build.db) !== before });
        }
      }
    }
    if (brk === report.steps.length) throw new StepError('LOCATOR_FAIL', 'injected unrelated assertion failure');
    const a = report.observed_assertion;
    const { value, entity } = await readTarget(page, build.url, a, vars);
    const result = compare(value, a.op, a.value) ? 'TRUE' : 'FALSE';
    const out = { result, observed: value, entity, vars, guards, state: snapshotState(build.db) };
    if (keepProbes) out.probes = readProbes(build.dir);
    return out;
  } catch (e) {
    const kind = e.kind || 'INFRA_FAIL';
    // BLOCKED_EXPECTED: the replay stopped after (or at) a contract guard with no forbidden side effect.
    // Any side effect at a guard, or a stop with no guard, keeps the original failure kind.
    const valid = guards.length > 0 && guards.every((g) => !g.sideEffect);
    if ((kind === 'PRECONDITION_FAIL' || kind === 'LOCATOR_FAIL') && valid) {
      return { result: 'BLOCKED_EXPECTED', failKind: kind, detail: e.message, guards, vars, state: snapshotState(build.db) };
    }
    return { result: kind, detail: e.message, guards, vars };
  } finally {
    await ctx.close().catch(() => {});
    await build.stop().catch(() => {});
  }
}

import { readFileSync, existsSync } from 'node:fs';
export function readProbes(dir) {
  const f = join(dir, 'probe.jsonl');
  return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

const ACTION_NAMES = new Set(Object.values(ACTION_LABEL));
const GUARD_MSGS = new Set(['必須項目を入力してください', '数量は1〜999の整数で入力してください', '備考は200文字以内で入力してください', '在庫が不足しています',
  '差戻し理由を入力してください', 'この操作は現在のステータスでは実行できません', '権限がありません', '在庫数は0〜9,999の整数で入力してください',
  '引当済数量を下回る在庫数は設定できません']);
function digest(db) {
  return JSON.stringify([db.prepare('SELECT * FROM orders ORDER BY no').all(), db.prepare('SELECT id, onhand, reserved FROM products ORDER BY id').all(),
    db.prepare('SELECT COUNT(*) AS n FROM history').get(), db.prepare('SELECT COUNT(*) AS n FROM stock_log').get()]);
}
async function onOrderDetail(page) {
  return /^\/orders\/SO-[0-9]{4}$/.test(new URL(page.url()).pathname) && (await page.locator('[data-field="order.status"]').count()) > 0;
}
async function errorFlash(page) {
  const loc = page.locator('[role="status"]:not(.ok)');
  return (await loc.count()) ? (await loc.first().textContent()).trim() : null;
}

function snapshotState(db) {
  return {
    orders: db.prepare(`SELECT o.*, c.rank, c.region, p.price, u.role AS creator_role FROM orders o JOIN customers c ON c.id = o.customer_id
      JOIN products p ON p.id = o.product_id JOIN users u ON u.id = o.created_by`).all(),
    products: db.prepare('SELECT * FROM products').all(),
    history: db.prepare('SELECT h.*, u.role FROM history h JOIN users u ON u.id = h.user_id ORDER BY h.tick').all(),
  };
}
