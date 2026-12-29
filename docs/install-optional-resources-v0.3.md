# v0.3 可选资源配置

先按 [README](../README.md#部署) 启动服务。资源准备好后，从侧栏打开「围棋」或「办公」，或在「新建评测」选择 Program。

## 围棋

60 题随源码发布，从侧栏「围棋」进入，按六个维度单独出分。10 道多步规划题需要 Python 3.12 和 KataGo OpenCL。Windows 在项目根目录运行 `python scripts/prepare-go-engine.py`。Linux 和 macOS 先安装 KataGo OpenCL，将 `ZXBENCH_GO_ENGINE_EXE` 设为可执行文件路径，再运行 `python3 scripts/prepare-go-engine.py`。使用自定义环境变量时，从同一环境启动服务。程序下载固定版 9×9 权重，并准备评分配置。[KataGo 发布页](https://github.com/lightvector/KataGo/releases)

## 办公

**v0.4.4** 请从侧栏进入「办公智能体评测」→「一键评测」。选择模型并点击「开始 60 题评测」，系统会自动下载缺失的材料和三个 Docker 镜像，校验、安装并检查环境。也可以先点「仅准备环境」，全程不调用模型。[环境要求、断点续跑与离线缓存](office-webui.md)

使用 v0.4.2 时，请[下载办公 2.1.3 完整材料](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip)，按[安装及校验步骤](release-v0.4.2.md)配置 `OFFICE_STORAGE.json`。另下载[办公镜像归档](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar)和[批量脚本](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/run-office-2.1.3.mjs)。已有 2.1.2 完整资源的用户也可按[办公升级说明](evaluation-audit-2.1.3.md)生成新版本，保留父版本目录。

- `GET /api/office/file-results?suite=formal-2.1.3` 返回当前套件的 60 题清单与执行记录。查询旧成绩时指定对应版本。
- 将 `ZXBENCH_OFFICE_QWEN_MODEL_CONFIG_ID` 和 `ZXBENCH_OFFICE_DEEPSEEK_MODEL_CONFIG_ID` 写入 `apps/server/.env`，双评审就会复用已保存的模型与密钥。也可为每位评审直接提供对应的 `_MODEL`、`_BASE_URL`、`_API_KEY` 环境变量。
- 手动工作台另需 `data/office/workflow-registry.json` 和其中引用的案例文件。用 `GET /api/office/workflow` 查看加载状态，Python 可通过 `ZXBENCH_OFFICE_PYTHON` 指定。
- 岗位频率映射来自 O*NET® 31.0，使用 CC BY 4.0。SpreadsheetBench 改编工作簿沿用 CC BY-SA 4.0，公开版已替换 24 道 GDPval 改编题。办公 2.1.3 的 17 道 WorkBuddy Bench 题适用腾讯专用许可，不面向欧盟境内使用。[O*NET® 许可](https://www.onetcenter.org/license_db.html) · [SpreadsheetBench](https://huggingface.co/datasets/KAKA22/SpreadsheetBench/tree/ab0b742b0fc95b946f212d80ac7771b5531272e4) · [WorkBuddy Bench 许可](https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE)

## Program

60 道替换进来的工程题随源码发布。启动 Docker Linux 引擎，运行 `pnpm runtime:program` 准备 Python、Node.js、Go 和 C/C++ 镜像，再从「新建评测」选择 Program。

## 综合题库

从 v0.3.1 起，公开包自带全部 973 个综合评测执行实例的题干、输入材料和评分文件（对应 908 道源题）。按 README 安装所需运行环境并执行 `pnpm bank:sync` 后，新建综合评测默认可选中并评分全部 973 个实例，无需额外本机题包。v0.3.0 中缺少材料的 29 个占位题已由新编题替换。

## English

**Office in v0.4.4.** Open Office from the sidebar, select a test model and click **Start 60 tasks**. The WebUI downloads missing files and three Docker images, verifies them, installs the resources and checks the environment. Choose **Set up only** to prepare without making model calls. [Requirements, resume and offline cache](office-webui.md#english)

The 60 Go tasks ship with the source and are available from **Go** in the sidebar. Ten planning tasks require Python 3.12 and KataGo OpenCL. Run `python scripts/prepare-go-engine.py` on Windows. On Linux or macOS, install KataGo OpenCL and set `ZXBENCH_GO_ENGINE_EXE`, then run `python3 scripts/prepare-go-engine.py`. Start the server from the same environment if you set variables.

For v0.4.2, [download all Office 2.1.3 materials](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip) and follow the [storage and verification instructions](release-v0.4.2.md#english). Download the [pinned images](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar) and [batch runner](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/run-office-2.1.3.mjs). Existing 2.1.2 installations can also [build and verify 2.1.3](evaluation-audit-2.1.3.md#offline-export). Keep the parent directories for unchanged tasks and historical results.

Program has 150 questions, which include all 60 engineering replacements. Start Docker in Linux container mode and run `pnpm runtime:program` before running them.

Since v0.3.1, the public package has included prompts, inputs, and grading files for all 973 runnable instances (908 source questions). Install the runtimes listed in the README and run `pnpm bank:sync` to select and score all 973 by default. No separate local question pack is required. Newly authored tasks replace the 29 placeholders that lacked materials in v0.3.0.

See the [deployment instructions](../README.en.md#deploy) for the base application.
