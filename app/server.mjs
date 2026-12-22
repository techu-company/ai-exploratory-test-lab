// Order-entry / stock / approval app for the Article 14 experiment.
// Env: PORT, DB, FLAGS ("all" | "none" | "B01,B03" | "allbut:B05"), PROBE_LOG, RESET=1
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { openDb } from './db.mjs';
import * as R from './rules.mjs';

const ALL = Array.from({ length: 12 }, (_, i) => 'B' + String(i + 1).padStart(2, '0'));
export function parseFlags(s = 'none') {
  if (s === 'all') return ALL;
  if (s === 'none' || s === '') return [];
  if (s.startsWith('allbut:')) { const x = new Set(s.slice(7).split(',')); return ALL.filter((f) => !x.has(f)); }
  return s.split(',').filter(Boolean);
}

const ROLE = { staff: '担当者', approver: '承認者', admin: '管理者' };
const RANK = { regular: '一般', gold: 'ゴールド' };
const S = { draft: '下書き', pending: '承認待ち', approved: '承認済', rejected: '差戻し', shipped: '出荷済', cancelled: 'キャンセル' };
const MSG = {
  required: '必須項目を入力してください',
  qty: '数量は1〜999の整数で入力してください',
  remarks: '備考は200文字以内で入力してください',
  stock: '在庫が不足しています',
  reason: '差戻し理由を入力してください',
  status: 'この操作は現在のステータスでは実行できません',
  perm: '権限がありません',
  stockAdj: '在庫数は0〜9,999の整数で入力してください',
  belowReserved: '引当済数量を下回る在庫数は設定できません',
  login: 'ユーザーIDまたはパスワードが正しくありません',
};

export function createApp({ db, flags = [], probeLog = null }) {
  R.configure({ flags, probeLog });
  const sessions = new Map();
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const user = (id) => one('SELECT * FROM users WHERE id = ?', id);
  const order = (no) => one(`SELECT o.*, c.name AS customer_name, c.rank, c.region, p.name AS product_name, p.price
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id WHERE o.no = ?`, no);
  const hist = (o, u, action, from, to) => run('INSERT INTO history (order_no, tick, user_id, action, from_status, to_status) VALUES (?, ?, ?, ?, ?, ?)', o, R.nextTick(), u, action, from, to);

  // ---- permissions (role/ownership part and status part are separated for messages) ----
  const P = {
    edit: (o, u) => [o.created_by === u.id, [S.draft, S.rejected].includes(o.status) || (R.on('B10') && o.status === S.pending)],
    submit: (o, u) => [o.created_by === u.id, [S.draft, S.rejected].includes(o.status)],
    approve: (o, u) => [(u.role === 'approver' || (R.on('B07') && u.role === 'staff')) && (R.on('B06') || o.created_by !== u.id), o.status === S.pending],
    reject: (o, u) => [u.role === 'approver' && o.created_by !== u.id, o.status === S.pending],
    ship: (o, u) => [u.role === 'admin', o.status === S.approved],
    cancel: (o, u) => {
      if (u.role === 'admin' && (o.status === S.approved || (R.on('B08') && o.status === S.shipped))) return [true, true];
      return [o.created_by === u.id, [S.draft, S.rejected, S.pending].includes(o.status)];
    },
  };
  const can = (a, o, u) => { const [r, s] = P[a](o, u); return r && s; };
  const contractCan = {
    approve: (o, u) => u.role === 'approver' && o.created_by !== u.id && o.status === S.pending,
    cancel: (o, u) => (o.created_by === u.id && [S.draft, S.rejected, S.pending].includes(o.status)) || (u.role === 'admin' && o.status === S.approved),
    edit: (o, u) => o.created_by === u.id && [S.draft, S.rejected].includes(o.status),
  };

  // ---- html helpers ----
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const yen = (n) => n.toLocaleString('ja-JP') + '円';
  const page = (title, u, body, flash) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)} - 受発注管理</title>
<style>body{font-family:sans-serif;margin:0}header{background:#234;color:#fff;padding:8px 16px;display:flex;gap:16px;align-items:center}
header a{color:#fff}main{padding:16px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}
.msg{padding:8px;margin:8px 0;border:1px solid #c66;background:#fee}.ok{border-color:#6a6;background:#efe}dl{display:grid;grid-template-columns:8em auto;gap:4px}
form.inline{display:inline}</style></head><body>
<header><strong>受発注管理</strong>${u ? `<nav><a href="/orders">注文一覧</a> <a href="/orders/new">注文作成</a> <a href="/products">商品・在庫一覧</a></nav>
<span>${esc(u.name)}(${ROLE[u.role]})</span><form class="inline" method="post" action="/logout"><button>ログアウト</button></form>` : ''}</header>
<main><h1>${esc(title)}</h1>${flash ? `<p role="status" class="msg ${flash.ok ? 'ok' : ''}" data-field="form.message">${esc(flash.text)}</p>` : ''}${body}</main></body></html>`;

  function orderForm(u, o, err, vals = {}) {
    const v = { customer_id: vals.customer_id ?? o?.customer_id ?? '', product_id: vals.product_id ?? o?.product_id ?? '', quantity: vals.quantity ?? o?.quantity ?? '', remarks: vals.remarks ?? o?.remarks ?? '' };
    const cs = q('SELECT * FROM customers ORDER BY id'), ps = q('SELECT * FROM products ORDER BY id');
    return `<form method="post" action="${o ? `/orders/${o.no}` : '/orders'}">
<p><label for="customer">顧客</label> <select id="customer" name="customer_id"><option value="">選択してください</option>${cs.map((c) => `<option value="${c.id}" ${c.id === v.customer_id ? 'selected' : ''}>${c.id} ${esc(c.name)}(${RANK[c.rank]}・${esc(c.region)})</option>`).join('')}</select></p>
<p><label for="product">商品</label> <select id="product" name="product_id"><option value="">選択してください</option>${ps.map((p) => `<option value="${p.id}" ${p.id === v.product_id ? 'selected' : ''}>${p.id} ${esc(p.name)}(${yen(p.price)})</option>`).join('')}</select></p>
<p><label for="quantity">数量</label> <input id="quantity" name="quantity" value="${esc(v.quantity)}"></p>
<p><label for="remarks">備考</label><br><textarea id="remarks" name="remarks" rows="3" cols="50">${esc(v.remarks)}</textarea></p>
<p><button>保存</button></p></form>`;
  }

  function validate(body, ctx) {
    const customer = one('SELECT * FROM customers WHERE id = ?', body.customer_id || '');
    const product = one('SELECT * FROM products WHERE id = ?', body.product_id || '');
    if (!customer || !product || String(body.quantity ?? '').trim() === '') return { err: MSG.required };
    const raw = String(body.quantity).trim();
    const qn = /^-?[0-9]+$/.test(raw) ? Number(raw) : NaN;
    R.reach('B01', ctx);
    if (!R.quantityOk(qn, ctx)) return { err: MSG.qty };
    if ([...String(body.remarks ?? '')].length > 200) return { err: MSG.remarks };
    if (customer.rank === 'gold') { R.reach('B03', ctx); R.reach('B04', ctx); }
    if (customer.region === '沖縄') R.reach('B05', ctx);
    const a = R.amounts({ price: product.price, quantity: qn, rank: customer.rank, region: customer.region }, ctx);
    return { customer, product, quantity: qn, remarks: String(body.remarks ?? ''), a };
  }

  function orderDetail(o, u) {
    if (o.status === S.pending && u.role === 'staff' && o.created_by !== u.id) R.reach('B07', { order: o.no, user: u.id });
    if (o.status === S.pending && u.role === 'approver' && o.created_by === u.id) R.reach('B06', { order: o.no, user: u.id });
    if (o.status === S.shipped && u.role === 'admin') R.reach('B08', { order: o.no, user: u.id });
    if (o.status === S.pending && o.created_by === u.id) R.reach('B10', { order: o.no, user: u.id });
    if (o.status === S.approved && u.role === 'admin') R.reach('B12', { order: o.no, user: u.id });
    if (o.status === S.pending && u.role === 'approver' && o.created_by !== u.id) R.reach('B09', { order: o.no, user: u.id });
    // A forbidden action offered in the UI already violates C19: log it as a trigger ("offered").
    const ctx = { order: o.no, user: u.id, offered: true };
    if (can('approve', o, u) && !contractCan.approve(o, u)) {
      if (R.on('B07') && u.role === 'staff') R.shadow('B07', true, false, ctx);
      if (R.on('B06') && o.created_by === u.id) R.shadow('B06', true, false, ctx);
    }
    if (R.on('B08') && o.status === S.shipped && can('cancel', o, u)) R.shadow('B08', true, false, ctx);
    if (R.on('B10') && o.status === S.pending && can('edit', o, u)) R.shadow('B10', true, false, ctx);
    const creator = user(o.created_by);
    const f = (label, field, val) => `<dt>${label}</dt><dd data-field="${field}">${esc(val)}</dd>`;
    const btn = (a, label) => can(a, o, u) ? `<form class="inline" method="post" action="/orders/${o.no}/${a}"><button>${label}</button></form> ` : '';
    return `<dl>${f('注文番号', 'order.no', o.no)}${f('ステータス', 'order.status', o.status)}${f('顧客', 'order.customer', `${o.customer_id} ${o.customer_name}`)}
${f('商品', 'order.product', `${o.product_id} ${o.product_name}`)}${f('数量', 'order.quantity', o.quantity)}${f('小計', 'order.subtotal', yen(o.subtotal))}
${f('割引', 'order.discount', yen(o.discount))}${f('送料', 'order.shipping', yen(o.shipping))}${f('消費税', 'order.tax', yen(o.tax))}${f('合計', 'order.total', yen(o.total))}
${f('備考', 'order.remarks', o.remarks)}${o.reject_reason !== null ? f('差戻し理由', 'order.reject_reason', o.reject_reason) : ''}${f('作成者', 'order.created_by', creator.name)}</dl>
<p>${can('edit', o, u) ? `<a href="/orders/${o.no}/edit">編集</a> ` : ''}${btn('submit', '申請')}${btn('approve', '承認')}${btn('ship', '出荷登録')}${btn('cancel', '取消')}</p>
${can('reject', o, u) ? `<form method="post" action="/orders/${o.no}/reject"><p><label for="reason">差戻し理由</label><br><textarea id="reason" name="reason" rows="2" cols="50"></textarea></p><p><button>差戻し</button></p></form>` : ''}`;
  }

  // ---- actions ----
  function act(a, o, u, body) {
    const [r, s] = P[a](o, u);
    if (!r) return { err: MSG.perm };
    if (!s) return { err: MSG.status };
    const ctx = { order: o.no, user: u.id };
    if (a === 'submit') {
      const p = one('SELECT * FROM products WHERE id = ?', o.product_id);
      if (o.quantity > p.onhand - p.reserved) return { err: MSG.stock };
      const to = o.total < 100000 ? S.approved : S.pending;
      run('UPDATE orders SET status = ? WHERE no = ?', to, o.no);
      if (to === S.approved) run('UPDATE products SET reserved = reserved + ? WHERE id = ?', o.quantity, o.product_id);
      hist(o.no, u.id, 'submit', o.status, to);
      return { ok: to === S.approved ? '申請しました(自動承認)' : '申請しました' };
    }
    if (a === 'approve') {
      if (R.on('B06')) { R.reach('B06', ctx); R.shadow('B06', true, contractCan.approve(o, u) || u.role !== 'approver', ctx); }
      if (R.on('B07')) { R.reach('B07', ctx); R.shadow('B07', true, contractCan.approve(o, u) || u.role !== 'staff', ctx); }
      run('UPDATE orders SET status = ? WHERE no = ?', S.approved, o.no);
      run('UPDATE products SET reserved = reserved + ? WHERE id = ?', o.quantity, o.product_id);
      hist(o.no, u.id, 'approve', o.status, S.approved);
      return { ok: '承認しました' };
    }
    if (a === 'reject') {
      const reason = String(body.reason ?? '').trim();
      R.reach('B09', ctx);
      const required = !R.on('B09');
      if (R.on('B09')) R.shadow('B09', true, reason !== '', ctx);
      if (required && reason === '') return { err: MSG.reason };
      run('UPDATE orders SET status = ?, reject_reason = ? WHERE no = ?', S.rejected, reason, o.no);
      hist(o.no, u.id, 'reject', o.status, S.rejected);
      return { ok: '差戻しました' };
    }
    if (a === 'ship') {
      run('UPDATE orders SET status = ? WHERE no = ?', S.shipped, o.no);
      run('UPDATE products SET onhand = onhand - ?, reserved = reserved - ? WHERE id = ?', o.quantity, o.quantity, o.product_id);
      hist(o.no, u.id, 'ship', o.status, S.shipped);
      return { ok: '出荷登録しました' };
    }
    if (a === 'cancel') {
      if (R.on('B08') && o.status === S.shipped) { R.reach('B08', ctx); R.shadow('B08', true, contractCan.cancel(o, u), ctx); }
      if (o.status === S.approved) {
        R.reach('B12', ctx);
        if (R.on('B12')) R.shadow('B12', 0, o.quantity, ctx);
        else run('UPDATE products SET reserved = reserved - ? WHERE id = ?', o.quantity, o.product_id);
      }
      run('UPDATE orders SET status = ? WHERE no = ?', S.cancelled, o.no);
      hist(o.no, u.id, 'cancel', o.status, S.cancelled);
      return { ok: '取消しました' };
    }
  }

  // ---- http ----
  const parseBody = (req) => new Promise((res) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => res(Object.fromEntries(new URLSearchParams(d)))); });
  const cookie = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).filter((x) => x[0]));
  const send = (res, code, html) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); };
  const redirect = (res, to) => { res.writeHead(303, { location: to }); res.end(); };

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      const sid = cookie(req).sid;
      const sess = sid && sessions.get(sid);
      const u = sess && user(sess.user);
      const takeFlash = () => { const f = sess?.flash; if (sess) sess.flash = null; return f; };
      const setFlash = (text, ok = false) => { if (sess) sess.flash = { text, ok }; };

      if (path === '/login' && req.method === 'GET') return send(res, 200, page('ログイン', null, loginForm()));
      if (path === '/login' && req.method === 'POST') {
        const b = await parseBody(req);
        const lu = user(b.user_id || '');
        if (!lu || b.password !== 'pass1234') return send(res, 200, page('ログイン', null, loginForm(), { text: MSG.login }));
        const id = randomBytes(16).toString('hex');
        sessions.set(id, { user: lu.id, flash: null });
        res.writeHead(303, { location: '/orders', 'set-cookie': `sid=${id}; HttpOnly; Path=/; SameSite=Lax` });
        return res.end();
      }
      if (!u) return redirect(res, '/login');
      if (path === '/logout') { sessions.delete(sid); return redirect(res, '/login'); }
      if (path === '/') return redirect(res, '/orders');

      if (path === '/products' && req.method === 'GET') {
        const ps = q('SELECT * FROM products ORDER BY id');
        if (ps.some((p) => p.reserved > 0)) R.reach('B11', { user: u.id });
        const rows = ps.map((p) => {
          const available = R.on('B11') ? p.onhand : p.onhand - p.reserved;
          if (R.on('B11')) R.shadow('B11', available, p.onhand - p.reserved, { product: p.id });
          const adj = u.role === 'admin' ? `<td><form method="post" action="/products/${p.id}/stock"><label for="stock-${p.id}">${p.id} 在庫数変更</label> <input id="stock-${p.id}" name="onhand" size="6"> <button aria-label="${p.id} 在庫数を更新">更新</button></form></td>` : '';
          return `<tr data-product="${p.id}"><td>${p.id}</td><td>${esc(p.name)}</td><td>${yen(p.price)}</td><td data-field="product.onhand">${p.onhand}</td><td data-field="product.reserved">${p.reserved}</td><td data-field="product.available">${available}</td>${adj}</tr>`;
        }).join('');
        return send(res, 200, page('商品・在庫一覧', u, `<table><thead><tr><th>商品コード</th><th>商品名</th><th>単価</th><th>在庫数</th><th>引当済</th><th>有効在庫</th>${u.role === 'admin' ? '<th>操作</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>`, takeFlash()));
      }
      let m = path.match(/^\/products\/(P[0-9]{3})\/stock$/);
      if (m && req.method === 'POST') {
        const p = one('SELECT * FROM products WHERE id = ?', m[1]);
        if (!p) return send(res, 404, page('見つかりません', u, ''));
        if (u.role !== 'admin') { setFlash(MSG.perm); return redirect(res, '/products'); }
        const b = await parseBody(req);
        const raw = String(b.onhand ?? '').trim();
        const v = /^-?[0-9]+$/.test(raw) ? Number(raw) : NaN;
        R.reach('B02', { product: p.id, user: u.id });
        if (!R.stockOk(v, p.reserved, { product: p.id, user: u.id })) {
          setFlash(Number.isInteger(v) && v >= 0 && v <= 9999 && v < p.reserved ? MSG.belowReserved : MSG.stockAdj);
          return redirect(res, '/products');
        }
        run('UPDATE products SET onhand = ? WHERE id = ?', v, p.id);
        run('INSERT INTO stock_log (product_id, tick, user_id, old_onhand, new_onhand) VALUES (?, ?, ?, ?, ?)', p.id, R.nextTick(), u.id, p.onhand, v);
        setFlash('在庫数を更新しました', true);
        return redirect(res, '/products');
      }

      if (path === '/orders' && req.method === 'GET') {
        const os = q(`SELECT o.*, c.name AS customer_name, p.name AS product_name, u.name AS creator FROM orders o
          JOIN customers c ON c.id = o.customer_id JOIN products p ON p.id = o.product_id JOIN users u ON u.id = o.created_by ORDER BY o.seq`);
        const rows = os.map((o) => `<tr data-order="${o.no}"><td><a href="/orders/${o.no}">${o.no}</a></td><td>${esc(o.customer_name)}</td><td>${esc(o.product_name)}</td><td>${o.quantity}</td><td data-field="order.total">${yen(o.total)}</td><td data-field="order.status">${o.status}</td><td>${esc(o.creator)}</td></tr>`).join('');
        return send(res, 200, page('注文一覧', u, os.length ? `<table><thead><tr><th>注文番号</th><th>顧客</th><th>商品</th><th>数量</th><th>合計</th><th>ステータス</th><th>作成者</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>注文はありません。</p>', takeFlash()));
      }
      if (path === '/orders/new' && req.method === 'GET') return send(res, 200, page('注文作成', u, orderForm(u, null)));
      if (path === '/orders' && req.method === 'POST') {
        const b = await parseBody(req);
        const v = validate(b, { user: u.id, action: 'create' });
        if (v.err) return send(res, 200, page('注文作成', u, orderForm(u, null, v.err, b), { text: v.err }));
        const seq = (one('SELECT COALESCE(MAX(seq), 0) AS m FROM orders').m) + 1;
        const no = 'SO-' + String(seq).padStart(4, '0');
        run(`INSERT INTO orders (seq, no, customer_id, product_id, quantity, remarks, subtotal, discount, shipping, tax, total, status, reject_reason, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`, seq, no, v.customer.id, v.product.id, v.quantity, v.remarks, v.a.subtotal, v.a.discount, v.a.shipping, v.a.tax, v.a.total, S.draft, u.id);
        hist(no, u.id, 'create', null, S.draft);
        setFlash('下書きを保存しました', true);
        return redirect(res, `/orders/${no}`);
      }
      m = path.match(/^\/orders\/(SO-[0-9]{4})(?:\/(edit|submit|approve|reject|ship|cancel))?$/);
      if (m) {
        const o = order(m[1]);
        if (!o) return send(res, 404, page('見つかりません', u, '<p>注文が見つかりません。</p>'));
        const sub = m[2];
        if (!sub && req.method === 'GET') return send(res, 200, page(`注文詳細 ${o.no}`, u, orderDetail(o, u), takeFlash()));
        if (sub === 'edit' && req.method === 'GET') {
          if (!can('edit', o, u)) { setFlash(P.edit(o, u)[0] ? MSG.status : MSG.perm); return redirect(res, `/orders/${o.no}`); }
          return send(res, 200, page(`注文編集 ${o.no}`, u, orderForm(u, o)));
        }
        if (!sub && req.method === 'POST') {
          const [r, s] = P.edit(o, u);
          if (!r || !s) { setFlash(!r ? MSG.perm : MSG.status); return redirect(res, `/orders/${o.no}`); }
          const b = await parseBody(req);
          const v = validate(b, { user: u.id, action: 'edit', order: o.no });
          if (v.err) return send(res, 200, page(`注文編集 ${o.no}`, u, orderForm(u, o, v.err, b), { text: v.err }));
          if (R.on('B10') && o.status === S.pending) { R.reach('B10', { order: o.no, user: u.id }); R.shadow('B10', true, contractCan.edit(o, u), { order: o.no, user: u.id }); }
          run('UPDATE orders SET customer_id = ?, product_id = ?, quantity = ?, remarks = ?, subtotal = ?, discount = ?, shipping = ?, tax = ?, total = ? WHERE no = ?',
            v.customer.id, v.product.id, v.quantity, v.remarks, v.a.subtotal, v.a.discount, v.a.shipping, v.a.tax, v.a.total, o.no);
          hist(o.no, u.id, 'edit', o.status, o.status);
          setFlash('保存しました', true);
          return redirect(res, `/orders/${o.no}`);
        }
        if (sub && sub !== 'edit' && req.method === 'POST') {
          const b = await parseBody(req);
          const r = act(sub, o, u, b);
          setFlash(r.err ?? r.ok, !r.err);
          return redirect(res, `/orders/${o.no}`);
        }
      }
      return send(res, 404, page('見つかりません', u, '<p>ページが見つかりません。</p>'));
    } catch (e) {
      console.error(e);
      send(res, 500, '<!doctype html><p>サーバーエラーが発生しました。</p>');
    }
  };
}

function loginForm() {
  return `<form method="post" action="/login"><p><label for="user_id">ユーザーID</label> <input id="user_id" name="user_id"></p>
<p><label for="password">パスワード</label> <input id="password" name="password" type="password"></p><p><button>ログイン</button></p></form>`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(process.env.DB || 'app.db', { reset: process.env.RESET === '1' });
  const handler = createApp({ db, flags: parseFlags(process.env.FLAGS), probeLog: process.env.PROBE_LOG || null });
  const port = Number(process.env.PORT || 3000);
  // ACCESS_LOG (runs only): one line per request, so the post-run scan sees what actually reached the server.
  const accessLog = process.env.ACCESS_LOG || null;
  const logged = accessLog ? (req, res) => { appendFileSync(accessLog, JSON.stringify({ t: Date.now(), m: req.method, p: req.url }) + '\n'); return handler(req, res); } : handler;
  http.createServer(logged).listen(port, '127.0.0.1', () => console.log(`listening ${port} flags=${process.env.FLAGS || 'none'}`));
}
