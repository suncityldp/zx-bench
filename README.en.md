# ZXBench

![ZXBench poster showing a local inference chip with three glass layers for execution traces, outputs, and scoring evidence.](docs/assets/zxbench-hero.webp)

A self-hosted benchmark for local and API models. Run the same tasks across models and inspect each answer, token usage, execution trace, and scoring evidence.

**Stable v0.3.0** · [Download ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.3.0/zxbench-0.3.0.zip) · [Release notes](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.0) · [简体中文](README.md)

## Catalogue and public coverage

| Scope | Included in v0.3.0 |
| --- | --- |
| Main benchmark | **973** question definitions across 11 dimensions. |
| Public installation | **944** questions selected by default. Their prompts, inputs, and grading resources are in the release ZIP. |
| Local materials | The other **29** questions require prompts and grading materials from an existing local benchmark workspace. [Setup](https://github.com/suncityldp/zx-bench/blob/v0.3.0/docs/install-optional-resources-v0.3.md#english) |
| Cross-family anchor sample | **66** of the 944 public questions, with six per dimension. Select it separately in the evaluation form. [Question IDs](https://github.com/suncityldp/zx-bench/blob/v0.3.0/data/scenarios/anchor-pack-66.json) |
| Program | **150** questions, including **60** multi-turn engineering tasks. Models work in Docker and graders check the delivered project files. |
| Go | **60** questions on a separate track with their own scores. Configure KataGo for full coverage. |

**The 29 questions that previously reused external benchmark material have all been replaced.** Their new IDs are included among the **944 public questions**. They share zero IDs with the questions that require local materials. [Old and replacement IDs](https://github.com/suncityldp/zx-bench/blob/v0.3.0/docs/question-origins-v0.3.md)

Synchronizing the bank imports **973 question definitions**. The materials configured on the machine determine which questions a new evaluation can run.

## Deploy v0.3.0

The application source on the default `main` branch is version `v0.2.13`. To run v0.3.0, extract the stable ZIP above or check out its tag.

```sh
git clone --depth 1 --branch v0.3.0 https://github.com/suncityldp/zx-bench.git zxbench-v0.3.0
cd zxbench-v0.3.0
```

Use Node.js **22.13+**, pnpm **11.21.0**, and Python **3.12+**. Engineering tasks and container graders need a Docker Linux engine. Run the following from the extracted or checked-out **v0.3.0 directory**.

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
- **Go, Office, and local questions:** Follow the [resource setup guide](https://github.com/suncityldp/zx-bench/blob/v0.3.0/docs/install-optional-resources-v0.3.md#english). The complete 60-task Office Files 1.2 suite requires existing Office materials.
- **Upgrades:** Back up the SQLite database and `apps/server/.env`. Migrate a database copy from the new directory, synchronize the bank, and verify historical reports before switching over.

## Evaluation and scoring

- Candidate generation has a **60-minute** deadline for regular questions, progressive parts, resumed runs, retries, and single-question reruns. [Issue #20](https://github.com/suncityldp/zx-bench/issues/20)
- Model service, Judge, and execution environment failures are marked as unmeasured. Scorable answers receive the score defined by the question rubric. Reports preserve answers, usage, evidence, and explanations for missing measurements.
- Review revisions, rescore saved answers, inspect calibration, and export verifiable result summaries or PDF reports.

[Changelog](https://github.com/suncityldp/zx-bench/blob/v0.3.0/CHANGELOG.md) · [Release validation](https://github.com/suncityldp/zx-bench/actions/runs/47775697922) · [License](LICENSE)
