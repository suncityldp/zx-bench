# v0.3 可选资源配置

先按 [README](../README.md#部署) 启动服务。资源准备好后，从侧栏打开「围棋」或「办公」，或在「新建评测」选择 Program。

## 围棋

60 题随源码发布，从侧栏「围棋」进入，按六个维度单独出分。10 道多步规划题需要 Python 3.12 和 KataGo OpenCL。Windows 在项目根目录运行 `python scripts/prepare-go-engine.py`。Linux 和 macOS 先安装 KataGo OpenCL，将 `ZXBENCH_GO_ENGINE_EXE` 设为可执行文件路径，再运行 `python3 scripts/prepare-go-engine.py`。使用自定义环境变量时，从同一环境启动服务。程序下载固定版 9×9 权重，并准备评分配置。[KataGo 发布页](https://github.com/lightvector/KataGo/releases)

## 办公

将 `OFFICE_STORAGE.example.json` 复制为 `OFFICE_STORAGE.json`，把 `officeDataRoot` 指向有访问权限的办公数据目录。将对应版本的办公发行清单放入 `data/office/`，按清单的相对路径放置数据、题包与评分资源。

- `GET /api/office/file-results?suite=formal-1.1.1` 返回文件交付评测清单，完整版本包含 60 项。
- 手动工作台另需 `data/office/workflow-registry.json` 和其中引用的案例文件。用 `GET /api/office/workflow` 查看加载状态，Python 可通过 `ZXBENCH_OFFICE_PYTHON` 指定。
- 岗位频率映射来自 O*NET® 31.0，使用 CC BY 4.0。SpreadsheetBench 改编工作簿沿用 CC BY-SA 4.0，GDPval 原始附件从数据发布方获取。[O*NET® 许可](https://www.onetcenter.org/license_db.html) · [SpreadsheetBench](https://huggingface.co/datasets/KAKA22/SpreadsheetBench/tree/ab0b742b0fc95b946f212d80ac7771b5531272e4) · [GDPval](https://huggingface.co/datasets/openai/gdpval)

## Program

60 道替换进来的工程题随源码发布。启动 Docker Linux 引擎，运行 `pnpm runtime:program` 准备 Python、Node.js、Go 和 C/C++ 镜像，再从「新建评测」选择 Program。

## 本机题包

公开版带有 973 道题的目录，附带 575 道题所需的运行资源。其余 398 道依赖原版题包与评分环境，其中 29 道带有禁止再分发标记。已有完整题包时，将 `apps/server/.env` 中的 `ZXBENCH_LOCAL_BENCHMARK_ROOT` 指向原版工作区根目录，该目录包含 `data/scenarios` 和 `data/execution`。保留原评分资源所在路径，重启服务后运行 `pnpm bank:sync`。缺少本机资源的题按缺测记录。

## English

The 60 Go tasks ship with the source and are available from **Go** in the sidebar. Ten planning tasks require Python 3.12 and KataGo OpenCL. Run `python scripts/prepare-go-engine.py` on Windows. On Linux or macOS, install KataGo OpenCL and set `ZXBENCH_GO_ENGINE_EXE`, then run `python3 scripts/prepare-go-engine.py`. Start the server from the same environment if you set variables.

For Office, copy `OFFICE_STORAGE.example.json` to `OFFICE_STORAGE.json`, set `officeDataRoot`, and install the corresponding manifest under `data/office/`. Place the authorized task and grading assets at the paths identified in the manifest.

Program has 150 questions, which include all 60 engineering replacements. Start Docker in Linux container mode and run `pnpm runtime:program` before running them.

To enable the 398 cases that rely on existing local material, set `ZXBENCH_LOCAL_BENCHMARK_ROOT` in `apps/server/.env` to the original benchmark workspace containing `data/scenarios` and `data/execution`. Keep its referenced scoring resources at their original paths. Restart the server and run `pnpm bank:sync`. The application records cases with absent local material as unmeasured. Twenty-nine cases are marked against public redistribution.

See the [deployment instructions](../README.en.md#deploy) for the base application.
