// Probe check (protocol §7 GO 3): replaying each witness on the all-bugs build must log reach AND
// trigger for its own bug; the reference build must log no trigger at all.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BUGS } from './oracle.mjs';
import { replay } from './engine.mjs';

const browser = await chromium.launch();
let fail = 0;
for (const X of BUGS) {
  const rep = JSON.parse(readFileSync(new URL(`./witness/${X}.json`, import.meta.url)));
  const b = await replay(browser, rep, 'all', { keepProbes: true });
  const r = await replay(browser, rep, 'none', { keepProbes: true });
  const reach = b.probes.some((p) => p.kind === 'reach' && p.bug === X);
  const trig = b.probes.some((p) => p.kind === 'trigger' && p.bug === X);
  const refTrig = r.probes.filter((p) => p.kind === 'trigger');
  const others = [...new Set(b.probes.filter((p) => p.kind === 'trigger' && p.bug !== X).map((p) => p.bug))];
  const ok = reach && trig && refTrig.length === 0;
  if (!ok) fail++;
  console.log(`${X}: ${ok ? 'OK' : 'FAIL'} reach=${reach} trigger=${trig} refTriggers=${refTrig.length} otherTriggersOnAll=[${others}]`);
}
await browser.close();
process.exit(fail ? 1 : 0);
