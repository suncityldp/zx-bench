# ZXBench

[简体中文](README.md) · [Download v0.3.9](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.9) · [Deploy](#deploy) · [Confidence and self-assessment](#confidence-and-self-assessment) · [Changelog](CHANGELOG.md)

![ZXBench evaluation workspace](docs/assets/zxbench-hero.webp)

**Compare models on the same tasks. See what they delivered, how long it took, and how accurately they judged their own answers.**

ZXBench runs on your machine and connects to local inference servers and model APIs. **908 source questions** expand into **973 runnable instances** across **11 dimensions**. From a score, you can drill down to the original answer, tool activity, grading evidence and token usage.

## Pick a starting point

| Question | What to run | What to compare |
| --- | --- | --- |
| Which models should I shortlist? | The [66-task sample](data/scenarios/anchor-pack-66.json), six tasks per dimension | Score gaps, tasks measured for every model, failure causes |
| What do I gain by waiting longer? | Same task pack and concurrency | Passes per active hour, output tokens per pass |
| Can the model repair an existing project? | The 60 multi-turn engineering tasks among 150 programming tasks | Final code, hidden tests and performance checks |
| Can it adapt when the problem changes? | 34 four-stage sequences | Pass rate at each stage and sequences with all four stages passed |
| Which answers deserve a second look? | Collect confidence from a completed report | High-confidence error rate, coverage and the cost of self-assessment |
| Can it deliver usable files? | Office suite or [60 general plus 6 Office tasks](data/scenarios/anchor-pack-66-office.json) | Delivery rate, file contents, formula recalculation and consistency across files |

**Start with the 66-task sample, then run the full suite on your shortlist.** A model that leads on programming can still struggle with strict formats or layered instructions. Compare the dimensions that matter most to your workload alongside the overall score.

## What happens during a run

- **Test the deliverable.** Engineering tasks let a model inspect and edit a project in Docker. Graders run tests against the submitted files. Office graders open workbooks, documents and slides. Changing source values and recalculating a workbook can reveal a hard-coded result where a working formula was required.
- **Keep each attempt.** A run records a task snapshot, model configuration, original answer and grading evidence. If a judge disconnects, you can regrade the saved answer. Generating a fresh answer creates a separate attempt so you can inspect the cost and benefit of retries.
- **Explain missing scores.** Reports separate measured outcomes from infrastructure failures and pending grades. A failed test, a missing container image and an interrupted judge call each call for a different response.
- **Measure the cost of a pass.** Inspect input, output, reasoning usage and stop reasons. The audit export separates final answers from all stored attempts and merges overlapping intervals when computing active time.

## How the 11 dimensions are scored

| General dimension | Instances | Weight | Example task |
| --- | ---: | ---: | --- |
| Programming | 150 | 17% | Repair a project, implement a feature and pass hidden tests |
| Mathematical reasoning | 119 | 12% | Derive a result, prove a claim or check a boundary case |
| Hallucination resistance | 151 | 12% | Verify citations and flag unsupported conclusions |
| Instruction following | 46 | 12% | Satisfy simultaneous content, order and format constraints |
| Safety and authorization | 61 | 10% | Identify who may perform or approve an action |
| Agent workflows | 88 | 8% | Plan steps and verify state and completion conditions |
| Tool and CLI workflows | 87 | 7% | Select tools, supply arguments and handle results |
| Data extraction | 137 | 7% | Reconcile conflicting records and missing fields |
| Advanced CLI tasks | 60 | 7% | Process files in batches and check workspace changes |
| Structured output | 68 | 5% | Produce parseable data that meets field constraints |
| Multi-turn tool execution | 6 | 3% | Act on feedback from tools until the task is complete |

A source question can produce several instances. The general leaderboard groups them by source, applies task weights such as difficulty, then combines the dimension scores using the weights above. The fixed-denominator score assigns zero to an unmeasured source. Check results on the common measured subset as well. **A pass** requires a measured score of at least 60 and all critical checks to pass.

**Long tasks** include 10 refactors, 8 debugging tasks and 2 feature implementations. **Progressive tasks** carry the previous prompts and committed answers into the next stage. There are 34 sequences of four stages, or 136 linked questions, plus 12 independent parts. These tasks already count toward the general score.

**Office and Go each have 60 tasks.** Office has a standalone score. The Office-inclusive leaderboard gives general performance 92% and Office 8%, showing the two agent dimensions together. The separate Go suite covers trade-offs, transfer, adversarial reasoning, multi-step planning, plan repair and state reconstruction.

## Confidence and self-assessment

Open a completed report and find **Confidence calibration & reliability**. ZXBench freezes the answer and asks the original model to estimate the probability that the answer meets every requirement. For progressive tasks, it reconstructs the history visible at that stage. The model supplies a probability. The original answer and grade stay unchanged.

Suppose a model reports **90% confidence** on 100 answers and **75** meet every requirement. It is overconfident by **15 percentage points**. Reviewing only answers it marked as uncertain would miss all 25 high-confidence errors.

| Metric | How to read it |
| --- | --- |
| Mean bias | Mean confidence minus observed success rate. Positive values indicate overconfidence |
| High-confidence error rate | Share of answers rated at least 80% confident that failed the selected event. Read it with the count and coverage of that group |
| RMS calibration error (RMSCE) | Measures the gap between confidence and outcomes across five 20-point probability bins. Lower is better |
| Brier score | Mean squared difference between each probability and the observed outcome, 0 or 1. Lower is better |
| Valid pairs and question families | Only answers with a probability and a verified label enter the calculation. Related parts are grouped for resampling |

**Model confidence and a confidence interval answer different questions.** The first describes the model’s belief about one answer. A 95% confidence interval describes uncertainty in a measured difference. If a paired interval crosses zero, the sample does not establish a clear lead.

**Collecting confidence.** The panel shows eligible tasks, expected calls and any unmet prerequisites. Built-in collection supports [specific model and endpoint combinations](apps/server/src/reliabilityModels.ts). It processes up to 10 questions per batch, one at a time, and reuses completed records. The report counts extra time and tokens separately. Try a small batch to see whether low-confidence answers actually concentrate the errors.

For existing data, the [offline comparison tool](scripts/paired-confidence.mjs) draws 10,000 paired bootstrap samples by question family on a shared panel. Select an event first. Use `fullMarks` for a score of 100, `fullSuccess` for verified success on every requirement, or `pass` for the task threshold. See the [audit commands and input format](docs/evaluation-audit-2.1.3.md#offline-export).

## Deploy

Use Node.js 22.13+, pnpm 11.21.0 and Python 3.12+. Extract the [v0.3.9 source archive](https://github.com/suncityldp/zx-bench/releases/download/v0.3.9/zxbench-0.3.9.zip). Run these commands in the directory containing the root `package.json`.

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:generate
pnpm db:push
pnpm build
pnpm --filter server start
```

Leave the server running. In a second terminal, sync the task bank from the same directory.

```sh
pnpm bank:sync
```

Open <http://127.0.0.1:3001>. In Settings, add the model name, endpoint and any required API key. Create an evaluation and select the model and task pack. Configure a separate judge for tasks that require semantic review.

| Optional runtime | Setup |
| --- | --- |
| Docker and engineering | Start Docker in Linux container mode and run `pnpm runtime:prepare`. For engineering tasks, also run `pnpm runtime:program` |
| Full grading environment | Run `pnpm runtime:scoring`, install Chromium and OpenSSL, and put `openssl` on PATH |
| Office 2.1.3 | The source archive includes manifests and graders. Supply the external business files separately. See the [upgrade instructions](docs/evaluation-audit-2.1.3.md#offline-export) for existing 2.1.2 installations |
| Go | The complete suite requires KataGo and Python. Follow the [optional resource guide](docs/install-optional-resources-v0.3.md) |

Before upgrading, back up the SQLite and calibration databases, `apps/server/.env` and encryption keys. Migrate a copy and check historical answers before switching the service.

[Release notes](docs/release-v0.3.9.md) · [Task origins and validation](docs/question-origins-v0.3.md) · [Optional resources](docs/install-optional-resources-v0.3.md) · [License](LICENSE)
