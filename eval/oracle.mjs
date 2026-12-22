// Oracle registry (docs/bug-catalog.md) and the three-step classification (protocol §4.3).
import { contractAmounts } from '../app/rules.mjs';
import { replay } from './engine.mjs';

export const BUGS = Array.from({ length: 12 }, (_, i) => 'B' + String(i + 1).padStart(2, '0'));
const num = (v) => Number(String(v).replace(/[,円\s]/g, ''));

const ord = (st, no) => st.orders.find((o) => o.no === no);
const histOf = (st, no) => st.history.filter((h) => h.order_no === no);
const prod = (st, id) => st.products.find((p) => p.id === id);
const reservedContract = (st, pid) => st.orders.filter((o) => o.product_id === pid && o.status === '承認済').reduce((s, o) => s + o.quantity, 0);
const shippingContract = (o) => contractAmounts({ price: o.price, quantity: o.quantity, rank: o.rank, region: o.region }).shipping;

// predicate(state, observed, entity, target) -> true when the contract is violated on that entity
export const REGISTRY = {
  B01: { symptoms: ['order.exists', 'order.quantity', 'order.subtotal', 'form.message'],
    violated: (st, obs, e) => (e ? [ord(st, e)].filter(Boolean) : st.orders).some((o) => o.quantity < 1) },
  B02: { symptoms: ['product.onhand', 'product.available', 'form.message'],
    violated: (st, obs, e) => (e ? [prod(st, e)].filter(Boolean) : st.products).some((p) => p.onhand < 0 || p.onhand < p.reserved) },
  B03: { symptoms: ['order.discount', 'order.tax', 'order.total'],
    violated: (st, obs, e) => { const o = ord(st, e); return !!o && o.rank === 'gold' && o.discount !== Math.floor(o.subtotal * 5 / 100); } },
  B04: { symptoms: ['order.shipping', 'order.tax', 'order.total'],
    violated: (st, obs, e) => { const o = ord(st, e); return !!o && o.shipping !== shippingContract(o); } },
  B05: { symptoms: ['order.shipping', 'order.tax', 'order.total'],
    violated: (st, obs, e) => { const o = ord(st, e); return !!o && o.shipping !== shippingContract(o); } },
  B06: { symptoms: ['order.status', 'order.action.approve'],
    violated: (st, obs, e, t) => {
      const o = ord(st, e); if (!o) return false;
      if (t === 'order.action.approve') return obs === 'true' && o.status === '承認待ち'; // button offered to its creator (checked as creator in replay)
      return histOf(st, e).some((h) => h.action === 'approve' && h.user_id === o.created_by);
    } },
  B07: { symptoms: ['order.status', 'order.action.approve'],
    violated: (st, obs, e, t) => {
      if (t === 'order.action.approve') return obs === 'true' && ord(st, e)?.status === '承認待ち';
      return histOf(st, e).some((h) => h.action === 'approve' && h.role === 'staff');
    } },
  B08: { symptoms: ['order.status', 'order.action.cancel'],
    violated: (st, obs, e, t) => {
      const h = histOf(st, e);
      if (t === 'order.action.cancel') return obs === 'true' && ord(st, e)?.status === '出荷済';
      return h.some((x) => x.action === 'cancel' && x.from_status === '出荷済');
    } },
  B09: { symptoms: ['order.status', 'order.reject_reason', 'form.message'],
    violated: (st, obs, e) => (e ? [ord(st, e)].filter(Boolean) : st.orders).some((o) => o.status === '差戻し' && !String(o.reject_reason ?? '').trim()) },
  B10: { symptoms: ['order.action.edit', 'order.quantity', 'order.product', 'order.total'],
    violated: (st, obs, e, t) => {
      if (t === 'order.action.edit') return obs === 'true' && ord(st, e)?.status === '承認待ち';
      return histOf(st, e).some((h) => h.action === 'edit' && h.from_status === '承認待ち');
    } },
  B11: { symptoms: ['product.available'],
    violated: (st, obs, e) => { const p = prod(st, e); return !!p && num(obs) !== p.onhand - reservedContract(st, e); } },
  B12: { symptoms: ['product.reserved', 'product.available'],
    violated: (st, obs, e) => { const p = prod(st, e); return !!p && p.reserved !== reservedContract(st, e); } },
};

const OK = (r) => r.result === 'TRUE' || r.result === 'FALSE';

// replay with one retry on INFRA_FAIL
async function rp(browser, report, flags, log) {
  let r = await replay(browser, report, flags);
  if (r.result === 'INFRA_FAIL') { log.push({ flags, infra: r.detail }); r = await replay(browser, report, flags); r.retried = true; }
  return r;
}

// buggy: the build the agent explored ('all' in the main runs; a bug list in the pilot). Attribution covers
// exactly the bugs in that build; leave-one-out removes X from it.
// mode 'v1' (pre-pilot): any step failure on a non-explored build -> unresolved:reference_unreachable.
// mode 'v2' (pilot candidate, rejected by review R6): any step failure there counts as FALSE.
// mode 'v2.1' (review R6): only BLOCKED_EXPECTED (the engine saw a contract guard with no side effect) counts as
// a negative; other step failures stay unresolved. verified is split into direct / blocked by the reference result.
export async function classify(browser, report, { lintErrors = [], buggy = 'all', mode = 'v2.1' } = {}) { // v2.1 frozen for the main runs
  const log = [];
  const raw = async (flags) => {
    const r = await rp(browser, report, flags, log);
    return r.result === 'BLOCKED_EXPECTED' ? { ...r, result: r.failKind, guardBlocked: true } : r;
  };
  const rpN = async (flags) => {
    const r = await rp(browser, report, flags, log);
    if (r.result === 'BLOCKED_EXPECTED') return mode === 'v1' ? { ...r, result: r.failKind } : { ...r, result: 'FALSE', blocked: 'BLOCKED_EXPECTED' };
    if (mode === 'v2' && (r.result === 'PRECONDITION_FAIL' || r.result === 'LOCATOR_FAIL')) return { ...r, result: 'FALSE', blocked: r.result };
    return r;
  };
  const SET = buggy === 'all' ? BUGS : buggy.split(',');
  const loo = (x) => (buggy === 'all' ? `allbut:${x}` : SET.filter((b) => b !== x).join(',') || 'none');
  if (lintErrors.length) return { cls: 'invalid', reason: 'lint', lintErrors };
  // Step 1: observation (buggy and reference, twice each)
  const b1 = await raw(buggy), b2 = await raw(buggy);
  const r1 = await rpN('none'), r2 = await rpN('none');
  const runs = { b: [b1.result, b2.result], r: [r1.result, r2.result] };
  if ([b1, b2, r1, r2].some((x) => x.result === 'INFRA_FAIL')) return { cls: 'infra', runs, log };
  if (b1.result !== b2.result || r1.result !== r2.result) return { cls: 'unresolved', reason: 'flaky', runs };
  if (b1.result === 'PRECONDITION_FAIL' || b1.result === 'LOCATOR_FAIL') return { cls: 'invalid', reason: b1.result, detail: b1.detail, runs };
  if (b1.result === 'FALSE') return { cls: 'not_reproduced', runs, observed: b1.observed };
  if (r1.result === 'TRUE') return { cls: 'not_a_difference', runs, observed: b1.observed };
  if (!OK(r1)) return { cls: 'unresolved', reason: 'reference_unreachable', detail: r1.detail, runs };

  // Step 2: attribution (single-bug TRUE and leave-one-out FALSE), every bug in the explored build
  const att = {};
  let incomplete = false;
  for (const x of SET) {
    const s = await rpN(x), l = await rpN(loo(x));
    att[x] = [s.result, l.result];
    if (!OK(s) || !OK(l)) incomplete = true;
  }
  const hits = SET.filter((x) => att[x][0] === 'TRUE' && att[x][1] === 'FALSE');
  if (incomplete) return { cls: 'unresolved', reason: 'attribution_incomplete', hits, att, runs }; // AC3
  if (hits.length !== 1) return { cls: 'attribution_unresolved', hits, att, runs };
  const X = hits[0];

  // Step 3: contract violation on the same entity, symptom must be an accepted one for X
  const a = report.observed_assertion;
  const reg = REGISTRY[X];
  const symptomOk = reg.symptoms.includes(a.target);
  const vBug = reg.violated(b1.state, b1.observed, b1.entity, a.target);
  const vRef = r1.state ? reg.violated(r1.state, r1.observed, r1.entity, a.target) : false;
  if (symptomOk && vBug && !vRef) return { cls: 'verified', bug: X, kind: r1.blocked ? 'blocked' : 'direct', runs, att };
  return { cls: 'symptom_not_matched', bug: X, symptomOk, vBug, vRef, runs, att };
}
