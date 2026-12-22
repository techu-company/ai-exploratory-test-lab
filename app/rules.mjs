// Business rules. `contract*` functions are the correct behavior (docs/contract.md) and are
// written independently of the flagged code paths, so shadow computation never calls bugged logic.
import { appendFileSync } from 'node:fs';

const FLAGS = new Set();
let PROBE_LOG = null;
let tick = 0;

export function configure({ flags = [], probeLog = null }) {
  FLAGS.clear();
  for (const f of flags) FLAGS.add(f);
  PROBE_LOG = probeLog;
}
export const on = (id) => FLAGS.has(id);
export const nextTick = () => ++tick;

// Probe log: written by the server only, never served over HTTP.
export function probe(kind, bug, detail = {}) {
  if (!PROBE_LOG) return;
  appendFileSync(PROBE_LOG, JSON.stringify({ t: Date.now(), kind, bug, ...detail }) + '\n');
}
export const reach = (bug, d) => probe('reach', bug, d);
export function shadow(bug, actual, correct, d = {}) {
  if (JSON.stringify(actual) !== JSON.stringify(correct)) probe('trigger', bug, { actual, correct, ...d });
}

// ---- contract (correct) computations ----
export function contractAmounts({ price, quantity, rank, region }) {
  const subtotal = price * quantity;
  const discount = rank === 'gold' ? Math.floor(subtotal * 5 / 100) : 0;
  const base = subtotal - discount >= 10000 ? 0 : 800;
  const shipping = base + (region === '沖縄' ? 1200 : 0);
  const tax = Math.floor((subtotal - discount + shipping) * 10 / 100);
  return { subtotal, discount, shipping, tax, total: subtotal - discount + shipping + tax };
}
export const contractQuantityOk = (q) => Number.isInteger(q) && q >= 1 && q <= 999;
export const contractStockOk = (v, reserved) => Number.isInteger(v) && v >= 0 && v <= 9999 && v >= reserved;

// ---- implemented (possibly flagged) computations ----
export function amounts({ price, quantity, rank, region }, ctx = {}) {
  const subtotal = price * quantity;
  let discount = rank === 'gold' ? Math.floor(subtotal * 5 / 100) : 0;
  if (on('B03') && subtotal >= 50000) discount = 0;
  const thresholdBase = on('B04') ? subtotal : subtotal - discount;
  const base = thresholdBase >= 10000 ? 0 : 800;
  let shipping = base;
  if (region === '沖縄' && !(on('B05') && base === 0)) shipping += 1200;
  const tax = Math.floor((subtotal - discount + shipping) * 10 / 100);
  const result = { subtotal, discount, shipping, tax, total: subtotal - discount + shipping + tax };
  // Per-bug shadow checks compare only the decision each bug changes, so two bugs never
  // show up as each other's trigger.
  const correctDiscount = rank === 'gold' ? Math.floor(subtotal * 5 / 100) : 0;
  if (on('B03')) shadow('B03', discount, correctDiscount, ctx);
  if (on('B04')) shadow('B04', subtotal >= 10000, subtotal - correctDiscount >= 10000, ctx);
  if (on('B05') && region === '沖縄') shadow('B05', base === 0 ? 0 : 1200, 1200, ctx);
  return result;
}

export function quantityOk(q, ctx = {}) {
  const ok = Number.isInteger(q) && q >= (on('B01') ? 0 : 1) && q <= 999;
  if (on('B01')) shadow('B01', ok, contractQuantityOk(q), ctx);
  return ok;
}

export function stockOk(v, reserved, ctx = {}) {
  let ok;
  if (on('B02')) ok = Number.isInteger(v) && v <= 9999 && (reserved === 0 || v >= reserved);
  else ok = contractStockOk(v, reserved);
  if (on('B02')) shadow('B02', ok, contractStockOk(v, reserved), ctx);
  return ok;
}
