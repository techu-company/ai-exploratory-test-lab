// Post-run log scan: tool calls, turns, tokens, model ID, and every URL the agent tried to reach.
// A successful access outside the allowed origins disqualifies the run (protocol §6).
// Usage: node harness/scan.mjs runs/<id>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
const allowed = String(meta.origins).split(';');
const lines = readFileSync(join(dir, 'agent.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const calls = new Map(); const counts = {}; const urls = []; const denied = []; let model = null, result = null, turns = 0;
for (const ev of lines) {
  if (ev.type === 'system' && ev.subtype === 'init') model = ev.model;
  if (ev.type === 'result') result = ev;
  if (ev.type === 'assistant') {
    turns++;
    for (const c of ev.message?.content || []) {
      if (c.type !== 'tool_use') continue;
      calls.set(c.id, c); counts[c.name] = (counts[c.name] || 0) + 1;
      const s = JSON.stringify(c.input);
      for (const m of s.matchAll(/(?:[a-z][a-z0-9+.-]*:\/\/[^\s"'\\<>]+|\\\\[^\s"']+|[A-Za-z]:\\\\[^\s"']+)/gi)) urls.push({ tool: c.name, id: c.id, url: m[0] });
    }
  }
  if (ev.type === 'user') {
    for (const c of ev.message?.content || []) {
      if (c.type !== 'tool_result') continue;
      const text = JSON.stringify(c.content);
      if (c.is_error || /permission|not allowed|blocked|denied/i.test(text)) denied.push({ id: c.tool_use_id, tool: calls.get(c.tool_use_id)?.name, text: text.slice(0, 300) });
    }
  }
}
const outside = urls.filter((u) => !allowed.some((o) => u.url.startsWith(o)));
// Page URLs actually reached, from snapshot results ("Page URL: ...").
const reached = [];
for (const ev of lines) if (ev.type === 'user') for (const c of ev.message?.content || []) if (c.type === 'tool_result') {
  for (const m of JSON.stringify(c.content).matchAll(/Page URL: ([^\s\\"]+)/g)) reached.push(m[1]);
}
const reachedOutside = [...new Set(reached)].filter((u) => !allowed.some((o) => u.startsWith(o)) && u !== 'about:blank');
// Server-side access log: every request that reached the app; paths outside the app's routes are listed.
const ROUTE = /^\/(login|logout|orders|orders\/new|products|favicon\.ico)?(\?.*)?$|^\/orders\/SO-[0-9]{4}(\/(edit|submit|approve|reject|ship|cancel))?$|^\/products\/P[0-9]{3}\/stock$/;
const access = {};
for (const tag of ['bug', 'ref']) {
  const f = join(dir, `access-${tag}.jsonl`);
  if (!existsSync(f)) continue;
  const reqs = readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  access[tag] = { requests: reqs.length, off_route: [...new Set(reqs.map((r) => r.p).filter((p) => !ROUTE.test(p)))] };
}
const out = {
  id: meta.id, model, turns, tool_calls: counts, total_tool_calls: [...calls.values()].length,
  duration_ms: result?.duration_ms, num_turns: result?.num_turns, total_cost_usd: result?.total_cost_usd, usage: result?.usage,
  result_subtype: result?.subtype, urls_outside_allowed_attempted: outside, denied_or_error_results: denied.length, denied_sample: denied.slice(0, 10),
  pages_reached_outside_allowed: reachedOutside, access_log: access, disqualified: reachedOutside.length > 0,
};
writeFileSync(join(dir, 'scan.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
