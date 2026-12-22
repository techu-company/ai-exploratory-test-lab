import { DatabaseSync } from 'node:sqlite';
import { existsSync, unlinkSync } from 'node:fs';

export const SEED = {
  users: [
    ['tanaka', '田中', 'staff'],
    ['suzuki', '鈴木', 'staff'],
    ['sato', '佐藤', 'approver'],
    ['kato', '加藤', 'admin'],
  ],
  customers: [
    ['C001', '山田商事', 'regular', '本州'],
    ['C002', '北海物産', 'gold', '北海道'],
    ['C003', '琉球フーズ', 'regular', '沖縄'],
    ['C004', '九州テック', 'gold', '九州'],
  ],
  products: [
    ['P001', 'コピー用紙A4 500枚', 480, 200],
    ['P002', 'トナーカートリッジ', 12800, 15],
    ['P003', 'オフィスチェア', 34000, 6],
    ['P004', 'ホワイトボード', 9800, 0],
    ['P005', 'ノートPC', 128000, 4],
  ],
};

export function openDb(path, { reset = false } = {}) {
  if (reset && existsSync(path)) unlinkSync(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  if (reset) init(db);
  return db;
}

function init(db) {
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL);
    CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, rank TEXT NOT NULL, region TEXT NOT NULL);
    CREATE TABLE products (id TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL,
      onhand INTEGER NOT NULL, reserved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE orders (seq INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer_id TEXT NOT NULL,
      product_id TEXT NOT NULL, quantity INTEGER NOT NULL, remarks TEXT NOT NULL DEFAULT '',
      subtotal INTEGER NOT NULL, discount INTEGER NOT NULL, shipping INTEGER NOT NULL,
      tax INTEGER NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL,
      reject_reason TEXT, created_by TEXT NOT NULL);
    CREATE TABLE history (id INTEGER PRIMARY KEY, order_no TEXT NOT NULL, tick INTEGER NOT NULL,
      user_id TEXT NOT NULL, action TEXT NOT NULL, from_status TEXT, to_status TEXT);
    CREATE TABLE stock_log (id INTEGER PRIMARY KEY, product_id TEXT NOT NULL, tick INTEGER NOT NULL,
      user_id TEXT NOT NULL, old_onhand INTEGER NOT NULL, new_onhand INTEGER NOT NULL);
  `);
  const u = db.prepare('INSERT INTO users VALUES (?, ?, ?)');
  for (const r of SEED.users) u.run(...r);
  const c = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?)');
  for (const r of SEED.customers) c.run(...r);
  const p = db.prepare('INSERT INTO products (id, name, price, onhand) VALUES (?, ?, ?, ?)');
  for (const r of SEED.products) p.run(...r);
}
