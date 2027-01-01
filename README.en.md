<h1 align="center"><img src="docs/assets/zxbench-hero.webp" width="320" alt="ZXBench"></h1>

[简体中文](README.md) · [Download v0.4.5](https://github.com/suncityldp/zx-bench/releases/tag/v0.4.5) · [Deploy](#deploy) · [60 Office tasks](docs/office-webui.md#english) · [11 dimensions](#11-dimensions-on-the-composite-leaderboard) · [WebUI](#webui-screenshots) · [Confidence and self-assessment](#confidence-and-self-assessment) · [Changelog](CHANGELOG.md)

**Compare models on the same tasks. See what they delivered, how long it took, and how accurately they judged their own answers.**

ZXBench runs locally and connects to inference servers and model APIs. The composite leaderboard covers **1,100 tasks across 11 dimensions**. Ten general dimensions account for 1,040 task instances, and Office Deliverables adds another 60. Open an individual result to inspect the answer, tool calls, grading evidence and token usage.

**v0.4.5 introduces continuous difficulty.** The 1,100 tasks represent **1,035 source questions**. Each calibrated question has a frozen difficulty value D. New evaluations use these weights, while existing results keep their original scoring rules. [Method and upgrade notes](docs/continuous-difficulty.md#english)

**Run Office from the WebUI.** Select a model in the WebUI and click **Start 60 tasks**. ZXBench downloads missing Office files and Docker images, installs them and checks the environment. If a run stops, resume the same batch. [Office setup guide](docs/office-webui.md#english)

## Pick a starting point

| Question | What to run | What to compare |
| --- | --- | --- |
| Which models should I shortlist? | Run the [66-task sample with Office](data/scenarios/anchor-pack-66-office.json), six tasks per dimension | Score gaps, tasks measured for every model, failure causes |
| What do I gain by waiting longer? | Same task pack and concurrency | Passes per active hour, output tokens per pass |
| Can the model repair an existing project? | The 60 multi-turn engineering tasks among 150 programming tasks | Final code, hidden tests and performance checks |
| Can it adapt when the problem changes? | 34 four-stage sequences | Pass rate at each stage and sequences with all four stages passed |
| Which answers deserve a second look? | Collect confidence from a completed report | High-confidence error rate, coverage and the cost of self-assessment |
| Can it deliver usable files? | Run all 60 Office tasks | Delivery rate, quality of submitted files, formula recalculation and consistency across files |

**Start with the sample.** In Create Eval, select the 66-task pack with Office. Start the 60 general tasks there, then follow the link to the Office workspace to run the other six. For a general-only run, use the [general sample](data/scenarios/anchor-pack-66.json).

## What happens during a run

- **Test the deliverable.** Engineering tasks let a model inspect and edit a project in Docker. Graders run tests against the submitted files. Office graders open workbooks, documents and slides. Changing source values and recalculating a workbook can reveal a hard-coded result where a working formula was required.
- **Keep each attempt.** A run records a task snapshot, model configuration, original answer and grading evidence. If a judge disconnects, you can regrade the saved answer. Generating a fresh answer creates a separate attempt so you can inspect the cost and benefit of retries.
- **Explain missing scores.** Reports separate measured outcomes from infrastructure failures and pending grades. A failed test, a missing container image and an interrupted judge call each call for a different response.
- **Measure the cost of a pass.** Inspect input, output, reasoning usage and stop reasons. The audit export separates final answers from all stored attempts and merges overlapping intervals when computing active time.

## 11 dimensions on the composite leaderboard

**Composite score = 92% general score + 8% Office score.** The leaderboard pairs a complete general run with a verified score for all 60 Office 2.1.3 tasks from the same model and endpoint. The table shows each dimension’s share of the composite score.

| Dimension | Tasks | Composite weight | Example task |
| --- | ---: | ---: | --- |
| Programming | 150 | 15.64% | Repair a project, implement a feature and pass hidden tests |
| Reasoning & Math | 119 | 11.04% | Derive a result, prove a claim or check a boundary case |
| Hallucination Resistance | 151 | 11.04% | Verify citations and flag unsupported conclusions |
| Instruction Following | 91 | 11.04% | Satisfy simultaneous content, order and format constraints |
| Agent Execution | 118 | 10.12% | Plan a task, use tools, adapt to feedback and verify the result |
| Safety & Authority | 61 | 9.20% | Identify who may perform or approve an action |
| **Office Deliverables** | 60 | 8.00% | Deliver spreadsheets, documents or slides with correct formulas, consistent figures and readable layouts |
| Tool/CLI Workflow | 87 | 6.44% | Select tools, supply arguments and handle results |
| Data Extraction | 135 | 6.44% | Reconcile conflicting records and missing fields |
| Deep CLI Tasks | 60 | 6.44% | Process files in batches and check workspace changes |
| Structured Output | 68 | 4.60% | Produce parseable data that meets field constraints |

**Agent Execution** pools 88 workflow and 30 multi-turn tasks across 89 source questions. All sources share one weighted denominator worth 11% of the general score. Multi-turn tasks have no separate weight. **Office Deliverables** reports the delivery rate and the quality of submitted files separately. [See the scoring code](apps/server/src/officeComposite.ts).

The 975 general sources comprise 910 single-instance questions and 65 with two instances each. Average the variants of a source first. Adding 60 Office sources gives 1,035 independent scoring units. The fixed-denominator score assigns zero to unmeasured sources. A pass requires a measurement, a score of at least 60 and all critical checks.

Across the two suites, **982 sources have matched calibration data**. A regular calibrated source receives weight **1 + D**, where D is estimated average fractional point loss. The 20 long tasks keep weight 3. The 53 sources without complete calibration data retain their original weights. Attack-level multipliers still apply once. The [frozen table](packages/core/src/continuousTable.ts) is shared across models. Only compatible General and Office scoring versions can enter the composite leaderboard.

**Long tasks** include 10 refactors, 8 debugging tasks and 2 feature implementations. **Progressive tasks** carry the previous prompts and committed answers into the next stage. There are 34 sequences of four stages, or 136 linked questions, plus 12 independent parts. These tasks already count toward the general score.

**Go** has a separate 60-task suite covering trade-offs, transfer, adversarial reasoning, multi-step planning, plan repair and state reconstruction.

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

## WebUI screenshots

| [![Dashboard showing the general task bank and specialized suites](docs/screenshots/workspace-en.png)](docs/screenshots/workspace-en.png) | [![Office setup complete, ready to select a model (Chinese interface)](docs/screenshots/office-webui-zh.png)](docs/screenshots/office-webui-zh.png) |
| --- | --- |
| **Dashboard** · The chart covers the 10 general dimensions. Open Office under Specialized suites. | **Office assessment** · Select a model to run 60 tasks. Resume or view scores under Recent batches. [Six-task sample](docs/screenshots/office-sample.png) |

## Deploy

Use Node.js 22.15+, pnpm 11.21.0 and Python 3.12+. Extract the [v0.4.5 source archive](https://github.com/suncityldp/zx-bench/releases/download/v0.4.5/zxbench-0.4.5.zip). Run these commands in the directory containing the root `package.json`.

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:generate
pnpm db:push
pnpm build
pnpm --filter server start
```

### 60 Office tasks

1. Start Docker with a Linux AMD64 engine. Enable the containerd image store before the first import. Open [Office agents](http://127.0.0.1:3001/office) and select **Run assessment**.
2. Add or select an OpenAI-compatible test model and click **Start 60 tasks**. ZXBench sets up the files and three images before calling the model. The first download can be up to 561 MiB. Model calls may incur charges. Choose **Set up only** to prepare the environment without making any calls.
3. Under **Recent batches**, choose **View scores** to inspect delivery rate, file quality and individual results. Office runs independently of the general task bank and AI Judge.

You can close the browser while the server runs. Before shutting down, choose **Pause after this task** and wait for the current result to be saved. After an interruption or restart, choose **Resume** on the original batch. Every valid score is preserved, including zero. [Storage, offline setup and troubleshooting](docs/office-webui.md#english)

### General evaluation

Leave the server running. In a second terminal, sync the task bank from the same directory.

```sh
pnpm bank:sync
```

Open <http://127.0.0.1:3001>. In Settings, add the model name, endpoint and any required API key. Create an evaluation and select the model and task pack. For a full official run, configure a separate judge, enable AI Judge and select that model before starting. Resumes and retries use the judge bound to the original run.

| Optional runtime | Setup |
| --- | --- |
| Docker and engineering | Use Linux AMD64 with the containerd image store. For a full setup, run `pnpm runtime:program` before `pnpm runtime:prepare`. The source archive includes the pinned Bash image for 24 CLI and 2 tool tasks in edition 040. [Import and verify](docs/docker-deployment-troubleshooting.md#cli-040) |
| Full grading environment | Run `pnpm runtime:scoring`, install Chromium and OpenSSL, and put `openssl` on PATH |
| Office 2.1.3 | v0.4.5 supports [automatic setup and resume in the WebUI](docs/office-webui.md#english). For v0.4.2 and v0.4.3, use the [CLI guide](docs/release-v0.4.2.md#english). Third-party terms apply. WorkBuddy Bench is not intended for use within the European Union. |
| Go | The complete suite requires KataGo and Python. Follow the [optional resource guide](docs/install-optional-resources-v0.3.md) |

Before upgrading, back up the SQLite and calibration databases, `apps/server/.env` and encryption keys. If you use Office, also keep the [Office data and batch records](docs/office-webui.md#english). Migrate a copy and check historical answers before switching the service.

[Release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.4.5) · [Task origins and validation](docs/question-origins-v0.3.md) · [Optional resources](docs/install-optional-resources-v0.3.md) · [License](LICENSE)
