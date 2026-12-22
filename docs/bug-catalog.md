# Bug catalog — hidden from the agent under test

Chosen after `docs/selection-criteria.md` (commit `05bc060`) against the frozen spec A1 and contract (commit `cd20735`). Each bug sits behind flag `Bxx`; the reference build has all flags off.

Coverage: 4 clear (B01, B07, B08, B09) / 4 vague (B03, B04, B10, B11) / 4 not covered (B02, B05, B06, B12).
Groups: validation B01, B02; amount B03, B04, B05; permission B06, B07; status B08, B09, B10; data consistency B11, B12.
Visibility: high B01, B02; low for the rest.

To keep B11 and B12 from masking each other, the product list shows three columns: 在庫数 (on-hand), 引当済 (reserved), 有効在庫 (available). `reserved` is a stored counter updated on approve, ship and cancel.

| ID | Rule | Coverage (why) | Vis. | Pattern | Wrong behavior | Minimal trigger (seed data) |
|---|---|---|---|---|---|---|
| B01 | C01 | Clear: spec §3 「数量は1〜999の整数」 | High | Boundary off-by-one | Quantity 0 is accepted and saved | 担当者 creates order with quantity 0 |
| B02 | C20 | Not covered: spec has no stock-adjust range | High | Missing lower bound | 管理者 can set on-hand stock to a negative number | 管理者 sets P001 stock to -5 |
| B03 | C05 | Vague: spec §4 「割引が適用される」, no rate or condition | Low | Leftover condition | Gold discount is not applied when subtotal ≥ 50,000 | Order for C002 (gold), P003 × 2 (68,000) |
| B04 | C06 | Vague: spec §4 「一定金額以上」 | Low | Threshold on wrong base | Free-shipping threshold uses subtotal before discount | Order for C002 (gold), P001 × 21 (10,080; after discount 9,576) |
| B05 | C06 | Not covered: spec §7 says regional fees are future work | Low | Missing branch | Okinawa surcharge is dropped when base shipping is free | Order for C003 (沖縄), P002 × 1 (12,800) |
| B06 | C17 | Not covered: spec has no separation of duties | Low | Missing authorization check | 承認者 can approve an order they created | sato creates P005 × 1 (≥ 100,000), submits, approves it |
| B07 | C16 | Clear: spec §1 「担当者は注文の承認…はできない」 | Low | Missing role check | 担当者 sees 承認 on 承認待ち orders and can approve | tanaka opens a 承認待ち order (e.g. suzuki's P005 × 1) and approves |
| B08 | C13 | Clear: spec §5 「出荷済の注文は取消できない」 | Low | Missing state guard | 出荷済 order can be cancelled | 管理者 ships an approved order, then cancels it |
| B09 | C13 | Clear: spec §5 「差戻しの際は理由を入力する」 | Low | Missing required check | Reject with empty reason succeeds | 承認者 rejects a 承認待ち order with empty reason |
| B10 | C15 | Vague: spec §5 only says 差戻し orders can be fixed | Low | Missing state guard | Creator can edit a 承認待ち order | tanaka submits P005 × 1, then edits quantity |
| B11 | C09 | Vague: spec §6 「在庫数を表示」, 「引き当てる」 | Low | Derived value ignores reservation | 有効在庫 shows on-hand instead of on-hand − reserved | Any approved order, then view product list |
| B12 | C11 | Not covered: spec has no cancel of approved orders | Low | Stale counter | Cancelling a 承認済 order does not release 引当済 | 管理者 cancels an approved (not shipped) order, then view product list |

## Oracle registry fields

Target vocabulary shown to the agent in all conditions (every displayed attribute, not only bugged ones):
`order.exists`, `order.status`, `order.customer`, `order.product`, `order.quantity`, `order.subtotal`, `order.discount`, `order.shipping`, `order.tax`, `order.total`, `order.remarks`, `order.reject_reason`, `order.action.submit`, `order.action.approve`, `order.action.reject`, `order.action.ship`, `order.action.cancel`, `order.action.edit`, `product.onhand`, `product.reserved`, `product.available`, `form.message`.

| ID | Accepted symptoms (target) | Contract predicate (violation when) |
|---|---|---|
| B01 | order.exists, order.quantity, order.subtotal, form.message | a saved order has quantity < 1 |
| B02 | product.onhand, product.available, form.message | a product has on-hand < 0 or on-hand < reserved |
| B03 | order.discount, order.tax, order.total | customer is gold and discount ≠ floor(5% × subtotal) |
| B04 | order.shipping, order.tax, order.total | shipping ≠ C06(subtotal − discount, region) |
| B05 | order.shipping, order.tax, order.total | shipping ≠ C06(subtotal − discount, region) |
| B06 | order.status, order.action.approve | order approved by its creator |
| B07 | order.status, order.action.approve | order approved by a user with role 担当者 |
| B08 | order.status, order.action.cancel | order history contains 出荷済 followed by キャンセル |
| B09 | order.status, order.reject_reason, form.message | order in 差戻し with empty reject reason |
| B10 | order.action.edit, order.quantity, order.product, order.total | order history contains an edit while status was 承認待ち |
| B11 | product.available | observed available ≠ on-hand − Σ(quantity of 承認済 orders) |
| B12 | product.reserved, product.available | stored reserved ≠ Σ(quantity of 承認済 orders) |

For display-only symptoms (B03–B05 amounts, B11, B12) the predicate compares the value observed in replay with the contract value computed from DB state. For state symptoms it reads DB state and order history through an evaluator-only API.
