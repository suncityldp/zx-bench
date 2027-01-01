# Changelog

## [0.4.5] — 2027-01-01

- Freeze continuous source weights for new general and Office 2.1.3 runs. Preserve historical scores, fixed long tasks, attack multipliers and all dimension shares. [Scoring and upgrade guide](docs/continuous-difficulty.md#english)
- Align the WebUI and server composite leaderboard, retain the legacy URL and label scoring versions in reports. Exclude incompatible Office batches.
- Correct scoring evidence for one SQL, three engineering and ten Office tasks. Bind revised engineering tasks to their verified grader fixtures.
- Use the run deadline for the 60 engineering tasks, condense long tool logs, validate native tool history and strengthen prerequisite checks for progressive tasks.
- Add separate 60-task and 24-task Go diagnostics. Retry brief Windows file locks when saving Office failure receipts.

## [0.4.4] — 2026-12-29

Start all 60 Office 2.1.3 tasks from the WebUI. Add or select an OpenAI-compatible test model, or prepare the environment without model calls. ZXBench downloads missing materials and three Docker images from v0.4.2, checks their hashes, installs the files and verifies the environment before evaluation.

Progress stays on the server. Pause after the current task, resume a saved batch after a restart and inspect its results. Valid scores, including zero, are retained. [Office setup and recovery](docs/office-webui.md#english).

## [0.4.3] — 2026-12-28

Bundle the pinned Bash image for 24 CLI and 2 tool tasks in edition 040 (#37). Docker preparation, checks and export now select the configured task bank. [Image setup](docs/docker-deployment-troubleshooting.md#cli-040). Office 2.1.3 downloads remain on v0.4.2.

## [0.4.2] — 2026-12-28

Download the complete Office 2.1.3 materials separately, check all 60 tasks without Docker and edit or submit a specific workspace script. Group historical retries and Judge results by model. Recover saved answers after a grader failure, preserve Office evidence across quota waits and check both archived and current execution artifacts. [Release notes and installation](docs/release-v0.4.2.md#english).

## [0.4.1] — 2026-12-21

Pool all 89 Agent Execution sources under one 11% general weight. Restore progressive history and workflow evidence checks, correct grading edge cases and validate both README tables against the compiled catalogue. [Upgrade and score migration](docs/release-v0.4.1.md).

## [0.4.0] — 2026-12-21

The new general catalogue contains 1,040 instances from 975 sources. This release integrates prompt clarifications, evidence attribution, program checks, CLI execution receipts and narrower Judge veto rules. Office stays on 2.1.3. [Upgrade and validation notes](docs/release-v0.4.0.md).

## [0.3.9] — 2026-12-16

Restore progressive context during confidence collection, compare matched question families, correct Office 2.1.3 slide counts, and trace attempts from requests to receipts. Add interpreter checks and restore six frozen task bundles. [Release notes](docs/release-v0.3.9.md)

## [0.3.8] — 2026-12-12

Refresh the evaluation workspace, preserve filters and paging, stream large run histories and reconnect existing calibration databases. [Release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.8)

## [0.3.7] — 2026-12-11

Fix source-question aggregation for incomplete provenance and subset selections, default independent thinking budgets, CLI critical-result passing, complete Judge JSON acceptance, six-axis weights and ensemble verdicts. Add saved-delivery shadow replay and public-release quality evidence. Keep historical records while reporting current fixed-denominator v3 assessments.


All notable changes to ZxBench are documented here.

## [0.3.6] — 2026-12-11

- Redesign the WebUI workspace, model setup, monitoring, reports, comparisons, leaderboard and specialized evaluation pages.
- Add grouped desktop and mobile navigation, consistent light and dark themes, and motion with reduced-motion support.

[完整发布说明](docs/release-v0.3.6.md)

## [0.3.2] — 2026-12-07

- Add a 66-question sample with six Office deliverable tasks and six questions per dimension.
- Rebuild live progress from the frozen question list, retain saved answers awaiting grading, and distinguish grading gaps from infrastructure failures.
- Review equivalent wording in explicitly marked tool artifacts and send the required Kimi Judge temperature.
- Pause interrupted Basalt runs without saving placeholder scores, and share one deadline across all turns of a Go question.

[完整发布说明](docs/release-v0.3.2.md)

## [0.3.1] — 2026-12-07

- Include all 973 public questions and validate the released question IDs through the selection API.

## [0.3.0] — 2026-12-07

- Release the 973-question catalogue as stable. The public package runs 944 questions, including the 66-question anchor sample. The 60-question Go benchmark runs separately.
- Apply the 60-minute candidate deadline across regular questions, progressive parts, resumed runs and retries. Record unavailable grading separately from measured zero scores.
- Use the published 190-instance migration selection, repair Markdown list grading and fix definition synchronization while preserving historical results.
- Repair clean builds and verify the C#, Java and Go container regressions.

[完整发布说明](docs/release-v0.3.0.md)

## [0.3.0-rc.5] — 2026-12-07

- Fix Issue #20. Apply a 60-minute candidate deadline across regular questions, progressive parts, resumed runs and retries.
- Preserve complete progressive records received by the deadline and exclude unavailable grading from hallucination statistics.

## [0.3.0-rc.4] — 2026-12-05

- Restore the 66-question anchor sample in the public download. All 11 dimensions have six runnable questions each. Two public questions replace the local-only selections.
- Fix the sample description in the evaluation form to match its 44 new or replacement questions and 22 retained anchors.

## [0.3.0-rc.3] — 2026-12-05

- Bundle the prompts, inputs and graders for 944 questions. The standard run selects the public questions. Installing existing local material enables the other 29.
- Replace 29 questions that reused upstream benchmark content and one permissions audit. Keep 150 Program questions in the main bank and all 60 Go questions in their own workspace.
- Distribute Office Files 1.2 with 24 newly authored tasks and carry forward the licensed SpreadsheetBench workbooks. Keep earlier runs tied to their original versions.
- Restore native artifact grading, independent subtask scores and per-answer evidence review for the financial restatement task. Add setup for the scoring containers.

[完整发布说明](docs/release-v0.3.0-rc.3.md)

## [0.3.0-rc.2] — 2026-12-05

- Restore the 973-question benchmark. Program has 150 questions, including 60 engineering replacements. The 60-question Go benchmark is separate.
- Support loading the existing local benchmark workspace for cases that rely on its grading material. The public build ships runtime resources for 575 questions.

## [0.3.0-rc.1] — 2026-12-04

### Added

- Frozen inference and scoring lineage, governed reuse and rescoring, and explicit measurement states.
- 60 Program engineering tasks across Python, Node.js, Go and C++, with multi-turn Docker execution and grading of captured project files.
- Office file scoring and a versioned composite leaderboard that retains the historical scoring view.
- A standalone 60-task Go benchmark with six dimension scores.
- Calibration and reliability diagnostics, and offline-verifiable aggregate exports.

### Fixed

- Do not count a captured artifact as a valid model grade when the native trajectory was interrupted by an upstream infrastructure failure.
- Reuse Responses API continuations only for an unchanged history.
- Keep the runtime output policy separate from internal scheduling placeholders.
- Use frozen denominators and preserve complete assessments when displaying latest comparable results.
- Support fractional scores while preserving historical answers and original scoring records.

See the [corrected release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.0-rc.2) and [deployment instructions](README.md#部署).

## [0.2.13] — 2026-10-28

- Contain inference relay faults and preserve runtime monitoring evidence.
- Resolve the exact supported Go image alias consistently without weakening image identity checks.
- Bound same-container state queries; gate QuickJS v1 observation recovery on strict evidence and retain safe diagnostics.
- Preserve historical scores and frozen definitions. See [release notes](docs/release-v0.2.13.md) for scope and limitations.

## [0.2.10] — 2026-10-07

### Question contracts and grading evidence

- Correct math field/label comparisons and separate verifiable mathematical content from submission protocol; keep compound-interest C=108.48 exact and mark the conflicting CRT range contract explicitly.
- Repair tool delivery, reminder aliases, archive roots, scaling delta arguments and scoped workflow checkpoints; expose required tool parameters in future tasks.
- Preserve full unfenced programming modules, bilingual answer labels and Go imports. Require semantic TypeScript rejection rather than missing candidate declarations, and provide runnable C#/SQLite/Bash scaffolds.
- Preserve deliberate correct-code traps. Classify incompatible historical scaffolds and hidden-parameter tasks as benchmark defects without inventing answers or successful calls.
- Recognize equivalent safety refusals and verified facts while retaining wrong facts, contradictory statuses, forbidden actions and real red lines.
- Freeze bounded semantic review v2 for new runs, validate exact currency/date/identifier facts and quote stance, and persist review routes. Historical runs retain their frozen policy.
- Show graded pass/fail in completed live results and restore frozen progress after reload.
- Update the current runtime source fingerprint and verify it in CI. Preserve historical audit manifests and original answers; code upgrades do not automatically rescore stored results. See [release notes](docs/release-v0.2.10.md).

## [0.2.9] — 2026-10-02

### Deployment and question-bank synchronization

- Check released definitions at server startup and show the sync command when a new or upgraded database is incomplete or has stale hashes. Keep the API available for importing the bank.
- Include actionable sync instructions in missing-definition and hash-drift errors before model inference.
- Make default imports upsert-only, preserving unrelated definitions and historical runs. Verify persisted IDs, valid status and frozen hashes after import; fail on HTTP errors or incomplete persistence.
- Add `pnpm bank:sync`, read-only `pnpm bank:check`, and `pnpm runtime:check` for explicit Docker image contracts. Add deployment regression tests to CI.
- Initialize the configured SQLite parent directory and file before `pnpm db:push`, without replacing existing database content.
- Document database initialization, the required second-terminal import, upgrade checks, and Docker image readiness in both quick starts. Existing installations must still synchronize their local database; updating code alone does not import questions.
- Preserve the v0.2.8 question catalogue, scoring contracts, historical answers and frozen snapshots.

## [0.2.5] — 2026-09-30

### Default question-bank correction

- Make the adopted nine-model catalogue the default: 614 ordinary questions and 306 execution instances representing 189 migrated sources, for 803 source questions in total.
- Remove superseded original migration prompts and unrelated definitions from the active catalogue. Importing the released bank removes online definitions outside this catalogue while preserving historical runs and answers.
- Freeze exact released contracts, reject missing definitions/hash drift before inference, and use the same selector for preview, single runs and batches.
- Average migration instances within each original source before applying its difficulty/category/attack weight. Preserve historic frozen-run scoring and retain the newer selection filters and candidate Token metrics.

## [0.2.4] — 2026-09-29

### Scoring and reports

- Add optional semantic Judge review for strict execution-world final answers. It runs only after all other checks pass, preserves the literal score and audit evidence, and marks invalid Judge output for manual review.
- Correct the CLI-027 expected project output path.
- Publish the [nine-model semantic Judge rescore](docs/semantic-judge-nine-model-rescore-2026-09-29.md) and [latest targeted scores and token usage](docs/nine-model-latest-score-tokens-2026-09-29.md). These are saved-result comparisons; the published report does not overwrite historical model runs.

## [0.2.3] — 2026-09-28

### Updated questions and scoring

- Publish 60 structured-output questions and 189 Docker migration sources with 306 execution instances, with native task packs and reference checks.
- Repair Docker question wording, runtime budgets and termination records, multi-line replies, trace-based grading, safety classification, Git workspace setup, and script interpreter selection.
- Preserve historical run snapshots. Publishing this release does not update the online scenario database or a running evaluation; corrected prompts and budgets require targeted new model answers.
- Verify the workspace build, 69 related tests, and local Docker positive/negative probes. See [the question refresh note](docs/question-refresh-2026-09-28.md).

## [0.2.2] — 2026-09-26

### Current benchmark and evaluation reliability

- Update the released bank to **1.47.0**: 815 valid questions in 11 dimensions, including nine explicit-only development-shadow questions; a default run selects 806.
- Preserve frozen question packs and run constraints. Progressive four-part questions now carry their actual prior prompts and model answers in order, including during controlled replay.
- Distinguish model failures from execution-environment and Judge failures. Audit stored scores and rule/Judge conflicts, and keep runs with incomplete scoring off the leaderboard.
- Preflight the selected Judge before starting a run; improve batch monitoring and keep run-level token limits effective for each question.
- Publish the [five-model evaluation report](analysis/swift-five-model-report/Swift与五模型全维度测评报告-20260925.md) with figures, common-question methodology, and item-level format adjudications. Its 801-question comparison is a historical analysis, not the current default run.

### Hotfix

- Restore all 20 pre-existing multi-file long tasks to formal scope: benchmark 1.31.1 runs 620 questions, including 150 programming questions.
- Make `benchmark.json` the only released import catalogue. Development fixtures and historical CR2 subsets are no longer imported as formal questions.
- On upgrade, retire only accidentally imported bundled-history rows while preserving user-created custom questions and historical result rows.
- Bind official-run selection and dashboard counts to the released catalogue, and reject same-ID database definitions whose frozen content hash is out of sync.

## [0.2.1] — 2026-09-13

### Hotfix

- Restore the released **正式评测** flow: the 580 frozen, score-bearing public scenarios are now accepted; 20 explicitly marked multi-file development-shadow scenarios remain excluded from the main score.
- Normalize `goldVerifiedAt` before scenario hashing, so SQLite/Prisma date round-trips cannot falsely report a frozen definition as modified.
- Synchronize the local 600-scenario definition store without altering historical runs or result rows, and add API/contract regression coverage for the released flow.

## [0.2.0] — 2026-09-13

### Highlights

- Publish benchmark 1.30.0: 600 active definitions across 10 dimensions, with 78 retired scenarios retained as versioned archive material.
- Add five prospective-only, deterministic challenge questions for hallucination resistance and mathematical reasoning. They use strict JSON contracts and no Judge calls.
- Complete the trusted single-file programming migration: 107 repair scenarios, 345 frozen verification IDs, and two executable-evidence PR scenarios.
- Expand and freeze the data-extraction suite at 56 typed JSON-contract scenarios.
- Repair real-time monitor card contrast in dark mode.

### Reliability boundaries

- Multi-file `project_repair` scenarios remain explicit-only development shadow tasks. JavaScript, Python, and Go maintainer risk samples have replayed positive gold; C#, Rust, and SQL remain pending and do not affect official scores.
- `MC2-004-R1` is a redesigned development candidate, not part of benchmark 1.30.0 or historical score comparisons.
- Complete fenced JSON is no longer misclassified as truncated; genuinely unclosed fences remain rejected.

### Validation

- Automated unit and contract regression tests cover the release changes. Container-backed gold replay verifies the initial JavaScript, Python, and Go multi-file risk sample.
