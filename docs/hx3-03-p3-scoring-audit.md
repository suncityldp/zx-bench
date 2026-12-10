# HX3-03-P3 scoring audit (GitHub #23)

[Reporter replay](https://github.com/suncityldp/zx-bench/issues/23#issuecomment-7588866484) · frozen paper `ultra-evidence-exam-2026-09-18-v3`, question hash prefix `6a0604b4da0a7fc4`.

| Submission | Matching leaves | Raw stage points | 0–100 score |
| --- | ---: | ---: | ---: |
| A | 2 | 8.571429 / 30 | 29 |
| B | 0 | 0 / 30 | 0 |
| C | 0 | 0 / 30 | 0 |

The 29 is not 29/30 or an acceptance verdict: it comes from two fields in the second slot. A complete record can parse while none of its fields match the frozen key. The 0s reproduce under the old contract; this does not validate the item as an unambiguous test of reasoning. Global Judge availability does not make this stage a Judge-scored task. The reported token counts lack a verified common usage breakdown, and the run modes and budgets differ; this is not a model or token-efficiency comparison.

## What needs a new contract

- In P1, S02 refers to an unnamed group. P3 does not explicitly say whether it is the A group. If it is, S01–S02 imply 丁 is not in A. If it is a different group, S04 alone does not establish whether 丁 is in A: the union roster can be a strict superset. P4's correction is not available at P3. The frozen key only accepts the latter reading.
- The P3 wording asks about coverage, but the output key asks whether 戊 should be included. Listed membership, coverage and obligation are different questions; the intended one should be stated.
- Sources are compared by exact ID and position, not by number alone. The old wording specifies ordering but not the required string representation. Explicitly specify citation IDs and allowable value types before grading a new version.

New released runs use scenario version 1.2.0 for P3. It clarifies that S02 does not identify its coverage group as A, distinguishes the intended coverage rule from completeness of the current roster, asks specifically about an obligation, and specifies the source-ID and value formats. A current draft omitting 戊 is compatible both with 戊 being a required A member not yet listed and with 戊 not being an A member; the roster itself does not resolve the obligation. The existing deterministic scorer and points are unchanged. Version 1.1.0 remains replayable and recorded results are not updated. P4 retains its written prompt, but in a new run it naturally receives the revised P3 dialogue. Do not pool the two question versions for item-level comparisons or treat the original record as decisive evidence about a model's reasoning.
