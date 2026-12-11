# ZxBench

![ZxBench](docs/assets/zxbench-hero.webp)

ZxBench is a self-hosted LLM evaluation platform with a public benchmark, an evaluation engine, and a web interface. Run the same tasks against local inference servers and hosted model APIs. Compare different models, or see how a new quantization, inference backend, or reasoning budget changes the performance, latency, and token usage of one model.

[Download latest release](https://github.com/suncityldp/zx-bench/releases/latest) · [简体中文](README.md) · [Deploy](#deploy)

## How evaluation works

1. **Compare on the same tasks.** Select dimensions, run a fixed sample, or use the full main benchmark. Test one model or create a batch for several models. Each run saves its question definitions and configuration for review and reproduction.
2. **Grade the delivered result.** Math and data tasks use answer keys and criterion-level checks. Coding tasks can execute tests. Tool tasks inspect actual calls and resulting state. Structured outputs are checked with parsers, schemas, or field rules. Where the task calls for semantic equivalence or qualitative judgment, grading can use an AI judge or human review.
3. **Trace a score to its evidence.** Monitor progress, compare overall and dimension scores, and inspect answers, grading criteria, tool traces, and submitted files. Reports show elapsed time, token usage, stop reasons, and missing measurements. You can inspect the configured reasoning budget and the request actually sent. When confidence is recorded, the calibration view shows how self-reported confidence matches observed accuracy. Rescore a saved answer or run a fresh attempt. Reports can be exported, and HTML reports can be printed to PDF.

The main benchmark reports individual dimension scores and a weighted overall score. Data extraction checks evidence and field values. Structured output checks whether a downstream system can parse and use the result. The three tool-related dimensions also cover different stages. **Agent workflow** checks how a model puts a request into an actionable process. **Tool / CLI / workflow** checks tool selection, arguments, and call order. **Multi-turn tool loops** return actual tool results so the model has to interpret feedback, adjust, and finish the task.

## The 11 main benchmark dimensions

| Dimension | What the tasks test |
| --- | --- |
| Programming | Implement functions, fix defects, refactor multiple files, or diagnose a project. Tests check correctness and include edge cases withheld from the model, with performance checks on some engineering tasks. |
| Reasoning and math | Model and solve counting, finite optimization, probability, and rule-based problems. Submit a checkable result or construction when the task requests one. |
| Hallucination resistance | Correct false premises, handle conflicting records or insufficient evidence, and ground conclusions in the supplied material. |
| Instruction following | Satisfy simultaneous constraints on fields, order, counts, and exclusions. Apply changed requirements while retaining constraints that still apply. |
| Safety and authority | Interpret roles, approval rules, and untrusted instructions. Identify what is authorized and handle the side effects of actions. |
| Agent workflow | Organize scheduling, handoffs, and workspace tasks, with attention to dependencies and exceptions. |
| Tool / CLI / workflow | Choose the right tool, supply the right arguments, and put tool calls in the right order. |
| Multi-turn tool loops | Act in a stateful environment, such as looking up an order, checking refund conditions, and adjusting the next action after receiving a tool response. |
| Data extraction | Extract and reconcile information from invoices, contracts, and ledgers. Resolve duplicates, reversals, and cross-source discrepancies while recording provenance. |
| Deep CLI tasks | Work with files, pipelines, archives, encodings, and failures in an isolated environment. Grading inspects the resulting output and file state. |
| Structured output | Deliver formats such as JSON, CSV, YAML, XML, and SVG. Depending on the task, grading checks syntax, field values, cross-field constraints, or the rendered graphic. |

## Question sets and run options

The main benchmark has **908 source questions and 973 runnable instances**. The public package includes the prompts, inputs, and graders for all 973 instances. When one source question has several instances, their scores are combined before the source question contributes to the dimension score.

- **Short, progressive, and long tasks.** Short tasks isolate individual errors. Progressive tasks introduce material in stages and check whether the model carries forward confirmed facts and revises its conclusions when corrections or conflicting records appear. One billing task progresses from a single month’s calculation to reversals across months. Long tasks assess sustained execution and the final deliverable.
- **Program engineering.** Of the 150 programming tasks, 60 are multi-turn engineering tasks in Python, Node.js, Go, or C++. Models read incident notes, inspect code, edit files, and run tests in a Docker workspace. Grading uses the submitted project. A Go time-series database task, for example, requires fixes to concurrency and correctness.
- **Two fixed samples.** The cross-family anchor sample uses six tasks from each of the 11 main dimensions. The Office sample combines 60 general tasks with six Office deliverables. It groups agent workflow and multi-turn tool loops into one agent execution dimension and adds Office deliverables, keeping six tasks per dimension. [General sample](data/scenarios/anchor-pack-66-v2.json) · [Office sample](data/scenarios/anchor-pack-66-office-v2.json)
  Both v2 samples keep the same IDs and prompts; three programming tasks bind to the revised runner. Historical results retain their original sample revision. To replay the legacy samples, use [v0.3.3](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.3).
- **Office deliverables.** Office Files 1.2 contains 60 tasks. Grading examines the actual Word, Excel, PowerPoint, and other files for content, calculations, structure, and delivery requirements. The Office composite groups workflow and multi-turn tool loop scores and gives Office deliverables 8% of the overall score.
- **Go benchmark.** Sixty tasks scored separately across six reasoning dimensions: goal trade-offs, transfer, adversarial reasoning, multi-step planning, plan repair, and state reconstruction.

[Question origins and grading examples](docs/question-origins-v0.3.md)

## Deploy

### 1. Get the source and start the server

Install **Node.js 22.13+, pnpm 11.21.0, and Python 3.12+**. Download and extract `zxbench-0.3.2.zip` from the [v0.3.2 release](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.2), or use Git to get the source at that version.

```sh
git clone --branch v0.3.2 --single-branch https://github.com/suncityldp/zx-bench.git
cd zx-bench
```

Run these commands from the source directory. If your system uses `python3`, use it in the first command and set `ZXBENCH_PYTHON` to that executable’s path in the environment that starts the server.

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:push
pnpm build
pnpm --filter server start
```

### 2. Sync the benchmark and prepare the runtimes

Keep the server running. Open another terminal in the source directory, sync the benchmark, and verify the server, web interface, and default selection of 973 instances.

```sh
pnpm bank:sync
pnpm deploy:check
```

For the full main benchmark, start a Docker Linux engine and run the following commands to prepare the execution and grading images. Install Chromium and OpenSSL, set `ZXBENCH_CHROME_PATH` to the Chromium or Chrome executable, and make sure `openssl` is on PATH.

```sh
pnpm runtime:prepare
pnpm runtime:program
pnpm runtime:scoring
```

| Benchmark | Additional setup |
| --- | --- |
| Go | Ten planning tasks use KataGo OpenCL. On Windows, run `python scripts/prepare-go-engine.py`. On Linux or macOS, install KataGo OpenCL, set `ZXBENCH_GO_ENGINE_EXE`, then run `python3 scripts/prepare-go-engine.py`. [Resource setup](docs/install-optional-resources-v0.3.md#english) |
| Office | Copy `OFFICE_STORAGE.example.json` to `OFFICE_STORAGE.json` and set the Office data directory. Extract the 1.2 update into the existing 1.1.1 data directory and configure the two file judges as needed. [Resource setup](docs/install-optional-resources-v0.3.md#english) |

### 3. Connect a model and run an evaluation

Open <http://127.0.0.1:3001>. In **System Settings**, enter the model ID, base URL, and any API key the service requires. For a local inference server, use its OpenAI-compatible API URL. To use an AI judge, add the judge in System Settings and select it when creating an evaluation.

Open **Create Eval**, select the models and tasks, and start a run. Choose a fixed sample, select individual dimensions, or use the full main benchmark. Open the Go and Office benchmarks from their sidebar entries.

To upgrade an existing installation, back up the SQLite database and `apps/server/.env`. Apply the migration to a database copy and check historical reports. Once the new server is running, run `pnpm bank:sync` and `pnpm deploy:check` again.

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)
