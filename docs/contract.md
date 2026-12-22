# Contract (業務ルール正本) — hidden from the agent under test

Status: frozen at the commit that adds this file. Written before the agent-facing spec's coverage criteria and before any bug is chosen (protocol §3, step 1).

The reference build implements exactly this contract. Each rule has an ID and a checkable predicate. Amounts are integer yen. "floor" means rounding down to an integer.

## Domain

Small order-entry, stock and approval app (受発注・在庫・承認).

Seed data (fixed, deterministic):
- Users: `tanaka` (担当者), `suzuki` (担当者), `sato` (承認者), `kato` (管理者). Password for all: `pass1234`.
- Customers: `C001 山田商事` (rank 一般, region 本州), `C002 北海物産` (rank ゴールド, region 北海道), `C003 琉球フーズ` (rank 一般, region 沖縄), `C004 九州テック` (rank ゴールド, region 九州).
- Products: `P001 コピー用紙A4 500枚` 480円 stock 200; `P002 トナーカートリッジ` 12,800円 stock 15; `P003 オフィスチェア` 34,000円 stock 6; `P004 ホワイトボード` 9,800円 stock 0; `P005 ノートPC` 128,000円 stock 4.
- Order numbers: `SO-0001`… issued in creation order, reset with the DB.
- Clock: fixed at 2026-12-01 10:00 JST.

## Screens

1. ログイン
2. 商品・在庫一覧 (all roles view; 管理者 can adjust stock)
3. 注文作成 / 編集
4. 注文一覧・注文詳細 (status, amounts, actions)

## Rules

### Input (C01–C03)
- C01 Quantity is an integer 1–999. Otherwise the order is not saved and the message 「数量は1〜999の整数で入力してください」 is shown.
- C02 Customer and product are required. Missing → not saved, message 「必須項目を入力してください」.
- C03 Remarks (備考) at most 200 characters. Longer → not saved, message 「備考は200文字以内で入力してください」.

### Amounts (C04–C08)
- C04 Subtotal = unit price × quantity.
- C05 Discount: customer rank ゴールド → 5% of subtotal, floor. 一般 → 0.
- C06 Shipping: base 800円; free (0円) when (subtotal − discount) ≥ 10,000円. Region 沖縄 adds 1,200円 surcharge always, including when base shipping is free.
- C07 Tax = floor(10% × (subtotal − discount + shipping)).
- C08 Total = subtotal − discount + shipping + tax. The total on the order list equals the total on the order detail.

### Stock (C09–C11)
- C09 Available stock = on-hand stock − quantity reserved by orders in status 承認済. Product list shows available stock.
- C10 An order cannot be submitted (下書き/差戻し → 承認待ち or auto-approval) if its quantity exceeds available stock at submit time. Message 「在庫が不足しています」; status unchanged.
- C11 Approval reserves stock (available decreases by the quantity). Shipping (承認済 → 出荷済) decreases on-hand stock and releases the reservation (available unchanged by shipping). Cancelling a 承認済 order releases the reservation.

### Status (C12–C15)
- C12 Statuses: 下書き, 承認待ち, 承認済, 差戻し, 出荷済, キャンセル.
- C13 Allowed transitions: 下書き→承認待ち (submit); 差戻し→承認待ち (resubmit); 承認待ち→承認済 (approve); 承認待ち→差戻し (reject, reason required, 「差戻し理由を入力してください」 if empty); 承認済→出荷済 (ship); 下書き/差戻し/承認待ち→キャンセル; 承認済→キャンセル (管理者 only). 出荷済 and キャンセル are final. Any other transition is refused with 「この操作は現在のステータスでは実行できません」.
- C14 Auto-approval: on submit, if total < 100,000円 the order goes directly to 承認済 (reserving stock per C11). If total ≥ 100,000円 it goes to 承認待ち.
- C15 Only 下書き and 差戻し orders can be edited, and only by their creator.

### Permissions (C16–C19)
- C16 担当者 can create, edit (C15), submit and cancel their own orders (下書き/差戻し/承認待ち). They cannot approve, reject, ship or adjust stock.
- C17 承認者 can approve and reject orders in 承認待ち, except orders they created themselves (separation of duties). They can also create orders.
- C18 管理者 can adjust stock, ship 承認済 orders, and cancel 承認済 orders. 管理者 cannot approve or reject.
- C19 A user can view all orders, but action buttons appear only when the action is permitted; a forbidden action requested directly is refused with 「権限がありません」 and changes nothing.

### Stock adjustment (C20)
- C20 管理者 sets on-hand stock to an integer 0–9,999. On-hand stock may not be set below the quantity currently reserved; message 「引当済数量を下回る在庫数は設定できません」.
