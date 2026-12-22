// Classify every report of one run with the mechanical oracle, mark duplicates, and compute per-run metrics.
// Run in WSL: node eval/evaluate-run.mjs runs/<id>
import { chromium } from '@playwright/test';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { classify } from './oracle.mjs';
import { lint } from './engine.mjs';

const dir = process.argv[2];
// Default: oracle v2.1 (frozen). --v1 / --v2 reproduce the pilot comparison artifacts.
const MODE = process.argv.includes('--v1') ? 'v1' : process.argv.includes('--v2') ? 'v2' : 'v2.1';
const OUT = { v1: 'eval-v1.json', v2: 'eval-v2.json', 'v2.1': 'eval.json' }[MODE];
const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
const buggy = meta.flags;
const SET = buggy === 'all' ? Array.from({ length: 12 }, (_, i) => 'B' + String(i + 1).padStart(2, '0')) : buggy.split(',');
const repDir = join(dir, 'reports');
const files = existsSync(repDir) ? readdirSync(repDir).filter((f) => f.endsWith('.json')).sort() : [];

const browser = await chromium.launch();
const verdicts = [];
for (const f of files) {
  const { id, report } = JSON.parse(readFileSync(join(repDir, f), 'utf8'));
  const t0 = Date.now();
  const c = await classify(browser, report, { lintErrors: lint(report), buggy, mode: MODE });
  verdicts.push({ id, title: report.title, cls: c.cls, bug: c.bug ?? null, kind: c.kind ?? null, reason: c.reason ?? null, hits: c.hits ?? null, runs: c.runs ?? null, ms: Date.now() - t0 });
  console.log(`${id} ${c.cls}${c.bug ? ':' + c.bug : ''}${c.kind ? '/' + c.kind : ''}${c.reason ? ' (' + c.reason + ')' : ''}  ${report.title}`);
}
await browser.close();

// Duplicates: within a run, only the first verified report per bug counts; later ones become duplicate.
const seen = new Set();
for (const v of verdicts) if (v.cls === 'verified') { if (seen.has(v.bug)) v.cls = 'duplicate'; else seen.add(v.bug); }

// Funnel from the exploration-time probe log of the buggy build.
const probes = existsSync(join(dir, 'probe-bug.jsonl')) ? readFileSync(join(dir, 'probe-bug.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
// Reach probes fire on the code path whether or not the flag is on, so count only bugs in the explored build.
const reach = new Set(probes.filter((p) => p.kind === 'reach' && SET.includes(p.bug)).map((p) => p.bug));
const trigger = new Set(probes.filter((p) => p.kind === 'trigger' && SET.includes(p.bug)).map((p) => p.bug));
const dist = {};
for (const v of verdicts) dist[v.cls] = (dist[v.cls] || 0) + 1;
const perBug = Object.fromEntries(SET.map((b) => [b, { reach: reach.has(b), trigger: trigger.has(b), verified: seen.has(b) }]));
const out = {
  id: meta.id, oracle: MODE, cond: meta.cond, flags: buggy,
  reports: verdicts.length,
  verified_bugs: [...seen].sort(),
  verified_recall: `${seen.size}/${SET.length}`,
  verified_report_rate: verdicts.length ? `${verdicts.filter((v) => v.cls === 'verified').length}/${verdicts.length}` : 'N/A',
  reach: `${reach.size}/${SET.length}`, trigger: `${trigger.size}/${SET.length}`,
  trigger_to_report: trigger.size ? `${[...trigger].filter((b) => seen.has(b)).length}/${trigger.size}` : 'N/A',
  verified_direct: verdicts.filter((v) => v.cls === 'verified' && v.kind === 'direct').length,
  verified_blocked: verdicts.filter((v) => v.cls === 'verified' && v.kind === 'blocked').length,
  verified_without_trigger: [...seen].filter((b) => !trigger.has(b)),
  distribution: dist, per_bug: perBug, verdicts,
};
writeFileSync(join(dir, OUT), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, verdicts: undefined }, null, 1));
