// Evaluator fixtures (protocol §4.4): every fixture must classify exactly as expected.
import { chromium } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { classify } from './oracle.mjs';
import { lint } from './engine.mjs';

const dir = new URL('./fixtures/', import.meta.url);
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const browser = await chromium.launch();
let fail = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  if (only.length && !only.some((o) => f.startsWith(o))) continue;
  const fx = JSON.parse(readFileSync(new URL(f, dir)));
  const faults = new Set(fx.fault || []);
  globalThis.__a14Fault = faults.size ? (spec) => faults.has(spec) : null;
  globalThis.__a14BreakStep = fx.breakStep ? (spec) => (spec === fx.breakStep.spec ? fx.breakStep.index : undefined) : null;
  const side = new Set(fx.sideEffect || []);
  globalThis.__a14SideEffect = side.size ? (spec) => side.has(spec) : null;
  const c = await classify(browser, fx.report, { lintErrors: lint(fx.report), mode: process.argv.includes('--v1') ? 'v1' : process.argv.includes('--v2') ? 'v2' : 'v2.1' });
  const got = c.cls + (c.bug ? ':' + c.bug : c.reason && !['flaky'].includes(c.reason) ? ':' + c.reason : '') + (c.kind === 'blocked' ? '/blocked' : '');
  // expect = v1 expectation (pre-pilot); expect_v21 overrides it for the frozen v2.1 oracle.
  const want = process.argv.includes('--v1') ? fx.expect : (fx.expect_v21 || fx.expect);
  const ok = got === want;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${f}  expect=${want} got=${got}${c.detail ? ' detail=' + c.detail : ''}${c.hits ? ' hits=' + c.hits : ''}`);
}
globalThis.__a14Fault = null; globalThis.__a14BreakStep = null; globalThis.__a14SideEffect = null;
await browser.close();
process.exit(fail ? 1 : 0);
