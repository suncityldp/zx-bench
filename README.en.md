# ZXBench

![ZXBench poster showing a local inference chip with three glass layers for execution traces, outputs, and scoring evidence.](docs/assets/zxbench-hero.webp)

A self-hosted benchmark for local and API models. Run the same tasks across models and inspect each answer, token usage, execution trace, and scoring evidence.

**Stable v0.3.1** · [Download ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.3.1/zxbench-0.3.0.zip) · [Release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.1) · [简体中文](README.md)

## Catalogue and public coverage

| Scope | Included in v0.3.1 |
| --- | --- |
| Main benchmark | **973** question definitions across 11 dimensions. |
| Public installation | All **973** questions are selected by default. The release ZIP includes prompts, inputs, and scoring resources. |
| Cross-family anchor sample | **66** of the 973 public questions, with six per dimension. Select it separately in the evaluation form. [Question IDs](https://github.com/suncityldp/zx-bench/blob/v0.3.1/data/scenarios/anchor-pack-66.json) |
| Program | **150** questions, including **60** multi-turn engineering tasks. Models work in Docker and graders check the delivered project files. |
| Go | **60** questions on a separate track with their own scores. Configure KataGo for full coverage. |

v0.3.1 adds 29 original questions in place of the unavailable entries and preserves the existing 944 question definitions and IDs. [v0.3.1 release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.1)

Synchronizing the bank imports **973 question definitions**. The materials configured on the machine determine which questions a new evaluation can run.

## Deploy v0.3.1

The application source on the default `main` branch is version `v0.2.13`. To run v0.3.1, extract the stable ZIP above or check out its tag.

```sh
git clone --depth 1 --branch v0.3.1 https://github.com/suncityldp/zx-bench.git zxbench-v0.3.1
cd zxbench-v0.3.1
```

Use Node.js **22.13+**, pnpm **11.21.0**, and Python **3.12+**. Engineering tasks and container graders need a Docker Linux engine. Run the following from the extracted or checked-out **v0.3.1 directory**.

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:push
pnpm build
pnpm --filter server start
```

In a second terminal, import the bank and verify the deployment from the same directory.

```sh
pnpm bank:sync
pnpm deploy:check
```

Open <http://127.0.0.1:3001>, add a model in Settings, and create an evaluation.

- **Container evaluations:** Run `pnpm runtime:prepare`. For Program engineering tasks, also run `pnpm runtime:program`. Full container grading requires `pnpm runtime:scoring`, Chromium, and OpenSSL.
- **Go and Office:** Follow the [resource setup guide](https://github.com/suncityldp/zx-bench/blob/v0.3.1/docs/install-optional-resources-v0.3.md#english). The complete 60-task Office Files 1.2 suite requires existing Office materials.
- **Upgrades:** Back up the SQLite database and `apps/server/.env`. Migrate a database copy from the new directory, synchronize the bank, and verify historical reports before switching over.

## Evaluation and scoring

- Candidate generation has a **60-minute** deadline for regular questions, progressive parts, resumed runs, retries, and single-question reruns. [Issue #20](https://github.com/suncityldp/zx-bench/issues/20)
- Model service, Judge, and execution environment failures are marked as unmeasured. Scorable answers receive the score defined by the question rubric. Reports preserve answers, usage, evidence, and explanations for missing measurements.
- Review revisions, rescore saved answers, inspect calibration, and export verifiable result summaries or PDF reports.

[Changelog](https://github.com/suncityldp/zx-bench/blob/v0.3.1/CHANGELOG.md) · [Release validation](https://github.com/suncityldp/zx-bench/actions/runs/47787944358) · [License](LICENSE)
