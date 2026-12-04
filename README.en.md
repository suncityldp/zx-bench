# ZxBench · Local LLM Evaluation Platform

[中文](README.md) · English

[![CI](https://github.com/suncityldp/zx-bench/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/suncityldp/zx-bench/actions/workflows/ci.yml) [![GitHub Release](https://img.shields.io/github/v/release/suncityldp/zx-bench)](https://github.com/suncityldp/zx-bench/releases)

ZxBench runs evaluations for local and API-hosted models on your machine. Select a model, dimension, or task, then review the frozen benchmark, recorded answer, and scoring evidence after the run. Supported paths include deterministic checks, Docker execution, and optional model judging.

**Public stable release: [v0.2.13](https://github.com/suncityldp/zx-bench/releases/tag/v0.2.13).** This README also previews the proposed **v0.3 series**. The next version is running locally and the public preview is still undergoing release tests. Use the stable tag for a GitHub installation today. [Candidate changes and release requirements](docs/release-v0.3.0-draft.md#english-summary)

## What you can do

| Goal | Workflow |
| --- | --- |
| Compare local or cloud models | Run one or several models and inspect scores, token usage, and failures by task and dimension. |
| Check code and tool behavior | Run code submissions or let a model use tools and edit an isolated project. Score the output, file, or final state. |
| Understand a low score | Inspect the task, rubric, answer, and execution result. Distinguish a failed answer from a missing measurement. |
| Review and share results | Open historical reports and export results with their original benchmark and scoring context. |

## Quick start · v0.2.13

Use Git, Node.js 22.13 or newer, and pnpm 11.21.0. Execution tasks require a Docker Linux engine. Current frozen images were verified on linux/amd64. For alternative ports, offline images, or upgrades, see the [deployment guide](docs/deploy-v0.2.13.en.md).

```sh
git clone --branch v0.2.13 --single-branch https://github.com/suncityldp/zx-bench.git
cd zx-bench
pnpm install --frozen-lockfile
pnpm setup:env
pnpm --filter server prisma:generate
pnpm db:push
pnpm build
pnpm --filter server start
```

After the server starts, open another terminal at the repository root:

```sh
pnpm bank:sync
pnpm bank:check
pnpm runtime:prepare --check
```

Run `pnpm runtime:prepare` if an execution task needs missing images. Use `--dimension` or `--scenario` to prepare only the tasks you plan to run. Then run `pnpm deploy:check`, open <http://127.0.0.1:3001>, and add a model in Settings. Deployment checks do not need candidate or judge requests.

## What changes in the v0.3 candidate

- **Traceable runs.** Record the dispatched request, reasoning policy, stop cause, and source of token counts. Track generation, scoring revisions, and adopted results separately so a saved answer can be reused or rescored.
- **Clearer scoring evidence.** Graders declare which execution facts they can establish. Reports distinguish task failure, invalid submission, environment failure, and incomplete scoring. Leaderboard ranks depend on matching frozen conditions.
- **Multi-turn engineering tasks.** A model can inspect tool feedback, edit an isolated project, and deliver files. Separate graders validate the files and apply performance scoring after correctness checks where the contract calls for it.
- **Office deliverables.** Grade the Word, Excel, or PowerPoint files that a model actually submits. The new composite assigns 8% to Office and retains 92% for the other capabilities. Agent workflow and multi-turn tool loop merge into Agent Execution, with an 8:3 split retained internally.
- **Calibration and reliability.** Inspect confidence calibration, missing measurements, and usage evidence. Go reasoning runs in its own experimental workspace.
- **Reports and migration.** Export an offline-verifiable public summary, and use PDF where the renderer is configured. Local migration tests covered preserved history, saved configurations, and entry-point rollback.

[Release draft](docs/release-v0.3.0-draft.md#english-summary) · [Changelog](CHANGELOG.md) · [Installing optional resources](docs/install-optional-resources-v0.3.md#english)

## Reading scores and upgrading

Compare ranked scores only under matching benchmark, model-run, and grading conditions. Partial reruns, unfinished scoring, and infrastructure failures have separate reporting rules. The new composite requires complete main-benchmark and Office scores for the same model and endpoint.

Updating the application or synchronizing the benchmark does not automatically rescore historical answers. Back up SQLite and preserve the local configuration. Test a major upgrade on a copy before switching the default endpoint. Follow the [stable upgrade instructions](docs/deploy-v0.2.13.en.md) for the current GitHub version.

## Further reading

- [Scoring integrity](docs/scoring-integrity.md)
- [Execution task governance](docs/execution-task-governance.md) · [Docker troubleshooting](docs/docker-deployment-troubleshooting.md)
- [Historical nine-model review](docs/semantic-judge-nine-model-rescore-2026-09-29.md) · [Historical five-model report](analysis/swift-five-model-report/Swift与五模型全维度测评报告-20260925.md)
- [License](LICENSE)
