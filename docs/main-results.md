# Main-run results (2026-12-22)

Frozen at tag `main-freeze` (`b8f37e2`). 9 runs, all 12 bugs, order A0-A1-A2 / A1-A2-A0 / A2-A0-A1, Claude Code 2.1.322, `claude-opus-5-5` (init event, unchanged in every run), effort high, 45-min wall clock. Scored with oracle v2.1. Raw data: `runs/main-*/` (agent log, reports, probe log, access log, scan.json, eval.json).

## Runs

| Run | Cond | Time (min) | Tool calls | Reports | Verified bugs | Verified report rate | direct / blocked | Reach | Trigger | API-equiv. $ |
|---|---|---|---|---|---|---|---|---|---|---|
| main-1 | A0 | 11.7 | 368 | 13 | 8/12 | 8/13 | 5 / 3 | 12 | 12 | 4.17 |
| main-2 | A1 | 7.7 | 313 | 9 | 7/12 | 7/9 | 5 / 2 | 12 | 12 | 3.10 |
| main-3 | A2 | 10.6 | 469 | 10 | 9/12 | 9/10 | 7 / 2 | 12 | 12 | 4.68 |
| main-4 | A1 | 6.8 | 271 | 10 | 7/12 | 7/10 | 5 / 2 | 12 | 11 | 2.71 |
| main-5 | A2 | 10.4 | 442 | 11 | 10/12 | 10/11 | 7 / 3 | 12 | 12 | 4.52 |
| main-6 | A0 | 10.1 | 405 | 11 | 9/12 | 9/11 | 5 / 4 | 12 | 12 | 4.50 |
| main-7 | A2 | 14.6 | 481 | 11 | 10/12 | 10/11 | 7 / 3 | 12 | 12 | 5.24 |
| main-8 | A0 | 11.7 | 419 | 11 | 8/12 | 8/11 | 5 / 3 | 12 | 12 | 4.74 |
| main-9 | A1 | 8.1 | 306 | 9 | 7/12 | 7/9 | 6 / 1 | 12 | 12 | 3.45 |

Every run stopped on its own (no timeout). No run was disqualified: no page outside the allowed origins, and the only request outside the app routes was `GET /help` (404, same origin) in main-8. Cost is the CLI's `total_cost_usd` at API prices (total $37.11); the runs used the subscription.

## Per bug, verified k/3 (trigger k/3 in brackets)

| Bug | Spec coverage | A0 | A1 | A2 |
|---|---|---|---|---|
| B01 qty 0 | clear | 2 (3) | 3 (3) | 3 (3) |
| B02 negative stock | not covered | 3 (3) | 3 (3) | 3 (3) |
| B03 gold discount ≥ 50,000 | vague | 3 (3) | 3 (3) | 3 (3) |
| B04 free-shipping base | vague | 0 (3) | 0 (2) | 3 (3) |
| B05 Okinawa surcharge | not covered | 0 (3) | 0 (3) | 3 (3) |
| B06 self-approval | not covered | 3 (3) | 0 (3) | 0 (3) |
| B07 担当者 approves | clear | 0 (3) | 0 (3) | 0 (3) |
| B08 cancel shipped | clear | 3 (3) | 3 (3) | 3 (3) |
| B09 empty reject reason | clear | 3 (3) | 3 (3) | 3 (3) |
| B10 edit pending | vague | 2 (3) | 0 (3) | 3 (3) |
| B11 available stock | vague | 3 (3) | 3 (3) | 3 (3) |
| B12 cancel keeps reservation | not covered | 3 (3) | 3 (3) | 2 (3) |

## Classes outside verified (all runs)

- attribution_unresolved, 9 (one per run): "担当者 tanaka approves an order", always tanaka's own order. This needs B07 (role) and B06 (creator) together; with either bug alone the reference guard still blocks, so no single bug is attributable. This is the pre-registered two-bug interaction (fixture F05). The agent saw the B07 symptom in 9/9 runs, but verified recall counts B07 as 0. This must be reported next to the B07 row.
- symptom_not_matched, 6: five attributed to B10 (edit a pending order beyond stock, then approve, so reserved exceeds on-hand; the symptom is the P-2 contract gap, not a B10 symptom), one to B01 (status instead of quantity).
- not_a_difference, 4: the over-reservation at approval (P-2) and similar behavior the reference shares.
- not_reproduced, 1. invalid, infra and flaky: 0.

## Reading (counts only; no statistics, per protocol §5)

- A0 found 8 / 9 / 8 bugs, A1 7 / 7 / 7, A2 9 / 10 / 10.
- H-A2 (spec helps clearly covered bugs more): not observed as a gain. On the clear bugs A1 was equal to A0 or one run higher (B01 3 vs 2), B06 (not covered) was never reported in the 6 runs with the spec (A1 and A2), although it was triggered in all 6. B10 (vague) was reported in all 3 A1 runs, but each report asserted the over-reservation symptom, so it scored symptom_not_matched.
- H-A3 (reference helps uncovered bugs and lowers Reach): partly observed. A2 found B04 (vague) and B05 (not covered) in 3/3 runs, while A0 and A1 found them in 0/6 despite triggering them. Reach did not drop (12/12 everywhere). A2 used the most tool calls and time.
- Trigger-to-report gap: every bug was triggered in almost every run. The misses are reporting misses (the agent did not judge the value as wrong), not exploration misses.
- Limits: one small app; bugs, spec and oracle designed by the same model family as the agent; 3 runs per condition; one model.

## Additional counts (for the article, 2026-12-22)

- Navigations to the reference in A2 runs (`browser_navigate` to port 4102): main-3 22, main-5 24, main-7 32. Requests the reference server received (access log, including clicks and form posts): 82, 89, 110.
- Over-reservation at approval (contract gap P-2): it appears in all 6 A0/A1 runs, either as its own report (main-1 R010, main-6 R006, `not_a_difference`) or inside a B10 report scored `symptom_not_matched` (main-1 R004, main-2 R004, main-4 R008, main-8 R006, main-9 R007). It does not appear in any A2 run.
- Reports outside verified, other than the B06+B07 interaction: 11 (6 symptom_not_matched, 4 not_a_difference, 1 not_reproduced), all in A0/A1. A2 has none.
- main-4 (A1) R010 reported Okinawa shipping 2,000円 as a bug and cited spec v0.9 (「送料は原則800円」「地域別の配送料は次期対応予定」). The contract and the reference both charge 2,000円, so it scored `not_a_difference`: the agent used an outdated spec as its basis.
