# Cross-dimension grading audit

Baseline: published v0.3.4; public selector: 908 source questions, 973 execution instances, 11 dimensions.

| Dimension | Instances | What this audit established |
| --- | ---: | --- |
| Hallucination resistance | 151 | 23 open reviewed rubrics were routed without their required Judge; 8 progressive stages had unordered fields compared positionally; one compound citation-denial counterexample. |
| Data extraction | 137 | 9 progressive stages contained unrequested array ordering; DX3-10-P3 assumed proportional mixing not given in the material. |
| Reasoning math | 119 | The generic proof-only scorer is not in the released selector. Existing numeric and explicit proof/format checks are not relaxed. |
| Programming | 150 | No published prose-only rubric using the suppressed Judge route was found; executable verdicts stay authoritative. |
| Instruction following | 46 | Same routing check; the cross-dimension retry status fix applies. |
| Agent workflow | 88 | Same routing check; the cross-dimension retry status fix applies. |
| Agent loop | 6 | Same routing check; the cross-dimension retry status fix applies. |
| CLI deep tasks | 60 | Same routing check; the cross-dimension retry status fix applies. |
| Tool CLI workflow | 87 | Same routing check; the cross-dimension retry status fix applies. |
| Safety authority | 61 | Same routing check; no changes to safety scoring or explicit semantic review. |
| Structured output | 68 | Same routing check; no broad sorting/coercion of lists. |

## Repairs and controls

- Freeze new scenario versions for the 23 reviewed open rubrics and allow only these or the existing citation-aware rubric to use a user-enabled Judge. No forced Judge use and no second semantic Judge call on a deterministic veto or exact verdict. Missing or failed Judge remains unmeasured. Existing runs retain the frozen route.
- Permit exact permutations in 19 named fields across 17 reviewed stages. Wrong values, duplicate counts, source order, ordered arrays and established partial-credit rules are unchanged. Match canonical answers, preserve legacy replays and test non-equivalence.
- DX3-10-P3: 40 root-origin units and 10 external units were split into shipments of 30 and 20. The root-origin amounts can be C=20–30 and D=10–20, linked by a sum of 40; 24/16 is only one possible split. The revised prompt asks for intervals, with new gold and question hash.
- The strengthened citation rule only exempts standalone negative lists; mixed positive/fabricated attribution still vetoes. The previous citation rule is retained for frozen v5.0.1.
- Remove the cross-dimension fallback that marked scores below 30 as unmeasured even when an evaluator or Judge delivered a valid verdict; explicit review blockers still apply. The retry response and live table don't present unavailable measurements as a measured zero. HRS uses the measured subset and shows coverage; the separately disclosed fixed-denominator accounting score is unchanged.

This is a source/routing inventory and a regression audit, not individual human semantic validation of all 973 items, a cross-model score or a measured historical error rate. No stored answer or grade was modified. Model and Judge transports in acceptance tests are mocked.
