# ZxBench

Benchmark local and API models on your own machine. Run the same tasks across models and inspect their answers, token usage, and scoring evidence.

**v0.3.0-rc.4** · [简体中文](README.md) · [Release downloads](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.0-rc.4)

Select **跨家族锚点抽检** in the evaluation form to run 66 of the 944 public questions. The sample covers 11 dimensions with six questions each, including 44 new or replacement questions and 22 retained anchors. It shares 64 questions with the local sample. A panel-tiling reasoning task and a structured financial audit ledger replace the two local-only questions. [Question list](data/scenarios/anchor-pack-66.json)

The source update also provides a **66-question sample with office delivery**. Start the 60 general tasks in the evaluation form, and run the six office tasks through the file-delivery suite. The comparison shows scoring coverage and dimension scores. [Sample manifest](data/scenarios/anchor-pack-66-office.json)

## What’s new in v0.3

| Feature | What you can do |
| --- | --- |
| **Original questions and grading** | 29 questions previously used external prompts or datasets. Their replacements cover evidence review, mathematical reasoning and native SVG delivery, with newly authored inputs, answer keys and graders. A separate permissions question now asks the model to choose a two-stage audit for a municipal archive. |
| **Program engineering** | Run 60 new Python, Node.js, Go, and C++ tasks. Models inspect and edit projects in Docker. Graders check the files they actually deliver. |
| **Independent Go benchmark** | Run 60 questions across six reasoning capabilities from the Go page. Results are kept on the Go track. |
| **Office deliverables** | Evaluate real Word, Excel, and PowerPoint files. Office delivery accounts for 8% of the revised eleven-dimension composite. Historical rankings are still available. Office Files 1.2 includes 60 tasks, with 24 newly authored briefs, input files and scoring rubrics. |
| **Scoring and reports** | Rescore saved answers, review changes, or start a fresh attempt. Export verifiable result summaries or render a PDF report. |
| **Inference and reliability** | Inspect the sent request, generation budget, stop reason, and token source. Use calibration views to compare confidence with real accuracy. |

The main benchmark has **973 questions**. A fresh installation selects the **944 public questions**. The other **29** use existing local materials. Program remains at **150 questions**, with 60 engineering tasks replacing 60 earlier questions. The **60 Go questions** run and score separately.

## Fixes

- Live monitoring lists ongoing evaluations and question retries. The dashboard shows the runnable question count, and batch comparisons use the frozen selection and measured results.
- New runs default to 60 minutes per question. Monitoring reports the effective output limit policy, and the Kimi K3.1 Pro judge gets the temperature required by its provider.
- Corrected office request identity handling, frozen structured grader bindings, and instruction-following format checks.

- Cancellation and deadlines now interrupt stalled streams. Responses tool sessions recover from stale continuation state.
- Docker startup, image, and runtime failures are recorded separately from failures in the model’s submitted code.
- New inference uses provider context by default. Explicit total output caps and historic run settings retain their own semantics.
- Fixed question-hash mismatches, duplicate retry usage, and partial runs displacing complete rankings.
- SQLite stores fractional scores. Upgrades preserve historical answers, grades, and saved model credentials.

## Deploy

Install Git, Node.js 22.13 or later, and pnpm 11.21. Run a Docker Linux engine for execution tasks.

    python -m pip install -r data/execution/requirements.txt
    pnpm install --frozen-lockfile
    pnpm setup:env
    pnpm db:push
    pnpm build
    pnpm --filter server start

From a second terminal in the repository, run `pnpm bank:sync`. Open <http://127.0.0.1:3001>, add a model in Settings, and create an evaluation.

- **Docker:** Run `pnpm runtime:prepare`. For the new Program tasks, also run `pnpm runtime:program`. Full-bank grading also requires `pnpm runtime:scoring`, Chromium and OpenSSL.
- **Go:** Open Go from the sidebar. Full coverage requires Python 3.12 and KataGo. Run `python scripts/prepare-go-engine.py` on Windows. On other platforms, install KataGo OpenCL and set `ZXBENCH_GO_ENGINE_EXE`, then run `python3 scripts/prepare-go-engine.py`.
- **Office:** Follow [the optional resources guide](docs/install-optional-resources-v0.3.md#english) for an existing Office workspace.

For the 29 additional local questions, follow the [local materials instructions](docs/install-optional-resources-v0.3.md#english).

For an upgrade, back up SQLite and `apps/server/.env`. Migrate a database copy and open a historical report before switching the service over.

[Optional resources and configuration](docs/install-optional-resources-v0.3.md#english) · [Changelog](CHANGELOG.md) · [License](LICENSE)
