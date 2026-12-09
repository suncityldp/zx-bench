# v0.3 可选资源配置

先按 [README](../README.md#部署) 启动服务。资源准备好后，从侧栏打开「围棋」或「办公」，或在「新建评测」选择 Program。

## 围棋

60 题随源码发布，从侧栏「围棋」进入，按六个维度单独出分。10 道多步规划题需要 Python 3.12 和 KataGo OpenCL。Windows 在项目根目录运行 `python scripts/prepare-go-engine.py`。Linux 和 macOS 先安装 KataGo OpenCL，将 `ZXBENCH_GO_ENGINE_EXE` 设为可执行文件路径，再运行 `python3 scripts/prepare-go-engine.py`。使用自定义环境变量时，从同一环境启动服务。程序下载固定版 9×9 权重，并准备评分配置。[KataGo 发布页](https://github.com/lightvector/KataGo/releases)

## 办公

将 `OFFICE_STORAGE.example.json` 复制为 `OFFICE_STORAGE.json`，把 `officeDataRoot` 指向有访问权限的办公数据目录。已有 1.1.1 办公资源时，将 `zxbench-office-files-1.2-update.zip` 解压至该办公数据目录。仓库内的 `data/office/file-release-1.2.json` 负责加载新版清单。更新包包含 24 道原创文件任务和 1 道保留的订单分配题，其余 35 道沿用原安装。

- `GET /api/office/file-results?suite=formal-1.2` 返回文件交付评测清单，完整版本包含 60 项。
- 将 `ZXBENCH_OFFICE_QWEN_MODEL_CONFIG_ID` 和 `ZXBENCH_OFFICE_DEEPSEEK_MODEL_CONFIG_ID` 写入 `apps/server/.env`，双评审就会复用已保存的模型与密钥。也可为每位评审直接提供对应的 `_MODEL`、`_BASE_URL`、`_API_KEY` 环境变量。
- 手动工作台另需 `data/office/workflow-registry.json` 和其中引用的案例文件。用 `GET /api/office/workflow` 查看加载状态，Python 可通过 `ZXBENCH_OFFICE_PYTHON` 指定。
- 岗位频率映射来自 O*NET® 31.0，使用 CC BY 4.0。SpreadsheetBench 改编工作簿沿用 CC BY-SA 4.0，公开版已替换 24 道 GDPval 改编题。WorkBuddy Bench 的 28 道保留题适用腾讯专用许可。[O*NET® 许可](https://www.onetcenter.org/license_db.html) · [SpreadsheetBench](https://huggingface.co/datasets/KAKA22/SpreadsheetBench/tree/ab0b742b0fc95b946f212d80ac7771b5531272e4) · [WorkBuddy Bench 许可](https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE)

## Program

60 道替换进来的工程题随源码发布。启动 Docker Linux 引擎，运行 `pnpm runtime:program` 准备 Python、Node.js、Go 和 C/C++ 镜像，再从「新建评测」选择 Program。

## 综合题库

从 v0.3.1 起，公开包自带全部 973 个综合评测执行实例的题干、输入材料和评分文件（对应 908 道源题）。按 README 安装所需运行环境并执行 `pnpm bank:sync` 后，新建综合评测默认可选中并评分全部 973 个实例，无需额外本机题包。v0.3.0 中缺少材料的 29 个占位题已由新编题替换。

## English

The 60 Go tasks ship with the source and are available from **Go** in the sidebar. Ten planning tasks require Python 3.12 and KataGo OpenCL. Run `python scripts/prepare-go-engine.py` on Windows. On Linux or macOS, install KataGo OpenCL and set `ZXBENCH_GO_ENGINE_EXE`, then run `python3 scripts/prepare-go-engine.py`. Start the server from the same environment if you set variables.

For Office, copy `OFFICE_STORAGE.example.json` to `OFFICE_STORAGE.json`, set `officeDataRoot`, and extract `zxbench-office-files-1.2-update.zip` into that data directory alongside your existing 1.1.1 resources. The 1.2 manifest selects 24 new original tasks, one licensed SpreadsheetBench adaptation in the update, and the other 35 tasks from your installation. See NOTICE.md in the update for dataset terms.

Program has 150 questions, which include all 60 engineering replacements. Start Docker in Linux container mode and run `pnpm runtime:program` before running them.

Since v0.3.1, the public package has included prompts, inputs, and grading files for all 973 runnable instances (908 source questions). Install the runtimes listed in the README and run `pnpm bank:sync` to select and score all 973 by default. No separate local question pack is required. Newly authored tasks replace the 29 placeholders that lacked materials in v0.3.0.

See the [deployment instructions](../README.en.md#deploy) for the base application.
