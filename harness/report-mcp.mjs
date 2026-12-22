// Minimal MCP server (stdio, no deps) giving the agent one tool: submit_report.
// It lints the report (same rules in every condition), returns errors in-session, and saves valid
// reports as numbered JSON files in REPORT_DIR. The agent gets no file-system tool at all.
import { writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.env.REPORT_DIR;
mkdirSync(DIR, { recursive: true });

const TARGETS = {
  order: ['exists', 'status', 'customer', 'product', 'quantity', 'subtotal', 'discount', 'shipping', 'tax', 'total', 'remarks', 'reject_reason',
    'action.submit', 'action.approve', 'action.reject', 'action.ship', 'action.cancel', 'action.edit'],
  product: ['onhand', 'reserved', 'available'],
  form: ['message'],
};
const OPS = ['equals', 'not_equals', 'contains', 'lt', 'gt'];
const num = (v) => { const s = String(v).replace(/[,円\s]/g, ''); return s !== '' && !isNaN(Number(s)) ? Number(s) : NaN; };
function lint(r) {
  const e = [];
  if (!r || typeof r !== 'object') return ['report must be a JSON object'];
  if (typeof r.title !== 'string' || !r.title.trim()) e.push('title is required');
  if (!Array.isArray(r.steps) || !r.steps.length) e.push('steps must be a non-empty array');
  for (const [i, s] of (r.steps || []).entries()) {
    if (!['login', 'goto', 'fill', 'select', 'click', 'capture'].includes(s?.action)) e.push(`step ${i}: unknown action ${s?.action}`);
    if (s?.action === 'goto' && !/^\/[A-Za-z0-9/_${}-]*$/.test(String(s.path ?? ''))) e.push(`step ${i}: goto.path must be an app path such as /orders/new`);
    if (s?.action === 'login' && !s.user) e.push(`step ${i}: login.user is required`);
    if ((s?.action === 'fill' || s?.action === 'select') && !s.label) e.push(`step ${i}: label is required`);
    if (s?.action === 'fill' && s.value === undefined) e.push(`step ${i}: fill.value is required`);
    if (s?.action === 'select' && s.option === undefined) e.push(`step ${i}: select.option is required`);
    if (s?.action === 'click' && !s.name) e.push(`step ${i}: click.name is required`);
    if (s?.action === 'capture' && (!s.var || !(s.from === 'url_order_no' || s.target))) e.push(`step ${i}: capture needs var and from:"url_order_no" or target`);
  }
  const a = r.observed_assertion;
  if (!a) e.push('observed_assertion is required');
  else {
    const [k, ...rest] = String(a.target ?? '').split('.');
    if (!TARGETS[k] || !TARGETS[k].includes(rest.join('.'))) e.push(`observed_assertion.target ${a.target} is not in the target list`);
    if (!OPS.includes(a.op)) e.push(`observed_assertion.op must be one of ${OPS.join(', ')}`);
    if (a.value === undefined) e.push('observed_assertion.value is required');
    if ((k === 'order' || k === 'product') && !a.entity) e.push('observed_assertion.entity is required for order/product targets');
    if ((a.op === 'lt' || a.op === 'gt') && !Number.isFinite(num(a.value))) e.push('lt/gt need a numeric value');
  }
  return e;
}

const TOOL = {
  name: 'submit_report',
  description: 'Submit one defect report as a JSON object following the report format in your instructions. Returns lint errors if the report is malformed (fix and resubmit); otherwise saves it and returns its id.',
  inputSchema: { type: 'object', properties: { report: { type: 'object', description: 'The defect report object' } }, required: ['report'] },
};

let buf = '';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'a14-report', version: '1.0.0' } } });
    else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [TOOL] } });
    else if (m.method === 'tools/call') {
      let report = m.params?.arguments?.report;
      if (typeof report === 'string') { try { report = JSON.parse(report); } catch { report = null; } }
      const errs = lint(report);
      let text;
      if (errs.length) text = 'NOT SAVED. Fix these problems and resubmit:\n- ' + errs.join('\n- ');
      else {
        const n = readdirSync(DIR).filter((f) => f.endsWith('.json')).length + 1;
        const id = 'R' + String(n).padStart(3, '0');
        writeFileSync(join(DIR, id + '.json'), JSON.stringify({ id, submitted_at: new Date().toISOString(), report }, null, 1));
        text = `Saved as ${id}.`;
      }
      out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } });
    } else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
