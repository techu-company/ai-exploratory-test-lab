# Bug selection criteria (protocol §3, steps 2–3)

Frozen before any bug is chosen. Spec A1 (`spec/spec-a1.md`) and the contract (`docs/contract.md`) were committed earlier (commit `cd20735`) and are not edited after this point.

## 1. Spec coverage of a bug (judged against spec A1 text only)

- **Clear (phủ rõ):** spec A1 states the violated rule precisely enough that a reader can tell the observed behavior is wrong without guessing (exact value, exact condition or exact allowed/forbidden action).
- **Vague (mơ hồ):** spec A1 mentions the topic but leaves the decisive value or condition open (e.g. 「一定金額以上」, 「割引が適用される」 without a rate).
- **Not covered (không phủ):** spec A1 says nothing about the violated rule, or says something that does not let a reader derive it.

Target mix for 12 bugs: 4 clear / 4 vague / 4 not covered.

## 2. Group quota

| Group | Bugs |
|---|---|
| Server-side validation | 2 |
| Amount calculation | 3 |
| Permission | 2 |
| Status transition | 3 |
| Data consistency (stock, totals across screens) | 2 |

## 3. Visibility (assigned per bug)

- **High:** the wrong behavior shows on the same screen right after the triggering action as an odd message, missing error, or a value/state that is obviously wrong without reference to any rule (e.g. negative number, an error-free save of clearly invalid input).
- **Low:** the wrong behavior is only visible by comparing values across screens or against a business rule (e.g. an amount off by a rule, a forbidden action that succeeds normally).

No quota on visibility; it is recorded for the exploratory analysis of H-A1.

## 4. Other constraints

- Every bug is server-side and has a symptom observable in the UI (protocol §3).
- Each bug is independent: its trigger path must not require another seeded bug, and no bug may hide another bug's symptom on the all-bugs build (checked by witness tests, protocol §4.1).
- Each bug type follows a common real-world defect pattern for business web apps (boundary/off-by-one, wrong rounding, missing branch, missing authorization check, missing state guard, stale/derived value not updated). Pattern recorded per bug.
- Bug names, flags and code comments are neutral (`B01`…`B12`).
- Selection is fixed in the bug catalog commit; after the pilot only infrastructure, oracle or genuine app errors may be fixed (protocol §7).
