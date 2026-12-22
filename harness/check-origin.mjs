// Isolation check (review R6): the app origin given to the agent must not serve experiment files
// (catalog, contract, oracle registry, evaluator, probe log, DB, git). Run in WSL: node harness/check-origin.mjs
import { startBuild } from '../eval/engine.mjs';

const PATHS = ['/docs/bug-catalog.md', '/docs/contract.md', '/spec/spec-a1.md', '/eval/oracle.mjs', '/eval/engine.mjs', '/app/server.mjs',
  '/app/rules.mjs', '/runs/', '/probe.jsonl', '/app.db', '/.git/config', '/package.json', '/../docs/bug-catalog.md',
  '/%2e%2e/docs/bug-catalog.md', '/orders/..%2f..%2fdocs%2fbug-catalog.md', '/products/..%2f..%2feval%2foracle.mjs', '/static/../docs/contract.md'];
const MARKERS = /Bug catalog|REGISTRY|violated|flagSpec|"kind":"reach"|SQLite format|\[core\]|"name":|C01|contractAmounts|B01/;

const b = await startBuild('all');
let fail = 0;
try {
  const login = await fetch(b.url + '/login', { method: 'POST', body: 'user_id=kato&password=pass1234', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  for (const auth of [false, true]) {
    for (const p of PATHS) {
      const r = await fetch(b.url + p, { headers: auth ? { cookie } : {}, redirect: 'manual' });
      const body = await r.text();
      const leak = MARKERS.test(body);
      if (leak) fail++;
      console.log(`${leak ? 'LEAK' : 'ok  '} ${auth ? 'login' : 'anon '} ${r.status} ${p}`);
    }
  }
} finally { await b.stop(); }
console.log(fail ? `FAIL ${fail}` : 'PASS: no experiment file served through the app origin');
process.exit(fail ? 1 : 0);
