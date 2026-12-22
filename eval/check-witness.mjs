// Witness check (protocol §4.1): each witness must be FALSE on reference, TRUE on all-bugs and on
// single-bug X, FALSE on every other single-bug and on leave-one-out X, and classify as verified X.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BUGS, classify } from './oracle.mjs';

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const browser = await chromium.launch();
let fail = 0;
for (const X of only.length ? only : BUGS) {
  const rep = JSON.parse(readFileSync(new URL(`./witness/${X}.json`, import.meta.url)));
  const c = await classify(browser, rep, { mode: process.argv.includes('--v1') ? 'v1' : 'v2.1' });
  const problems = [];
  if (c.cls !== 'verified' || c.bug !== X) problems.push(`class ${c.cls}${c.bug ? ' ' + c.bug : ''}${c.reason ? ' ' + c.reason : ''}`);
  if (c.att) for (const Y of BUGS) {
    const [s, l] = c.att[Y];
    if (Y === X && (s !== 'TRUE' || l !== 'FALSE')) problems.push(`own single/loo ${s}/${l}`);
    if (Y !== X && s !== 'FALSE') problems.push(`single ${Y} gave ${s}`);
  }
  console.log(`${X}: ${problems.length ? 'FAIL ' + problems.join('; ') : 'OK'}  runs=${JSON.stringify(c.runs)}${c.detail ? ' detail=' + c.detail : ''}`);
  if (problems.length) fail++;
}
await browser.close();
process.exit(fail ? 1 : 0);
