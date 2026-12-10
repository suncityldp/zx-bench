# ZxBench

![ZxBench](docs/assets/zxbench-hero.webp)

本地大模型评测平台。连接本地推理服务或模型 API，用同一套题比较模型，并回看每道题的回答、用量和评分依据。

**v0.3.4** · [English](README.en.md) · [版本下载](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.4)

在「新建评测」选择 **跨家族锚点抽检**，即可从 973 道公开题中单独运行 66 道。抽检按 11 个维度各取 6 道，含 44 道迭代新题或替换题、22 道保留锚题。公开清单和本机清单有 64 道相同，另两道分别换为数学推理的盖板拼接题和结构化输出的财报核对台账题。[抽检题号清单](data/scenarios/anchor-pack-66.json)

**66 题抽检（含办公）**覆盖 60 道通用题和 6 道办公文件交付题，11 个维度各 6 道。办公题在文件工作台执行，可与同批通用题合并汇总。[含办公抽检清单](data/scenarios/anchor-pack-66-office.json)

## v0.3 有什么新变化

| 升级 | 有什么用 |
| --- | --- |
| **原创题与评分** | 29 道原先沿用外部题干或数据的题已重新编写。新题覆盖证据核对、数学推理和原生 SVG 交付，按项目自己的输入、参考答案和评分文件计分。 |
| **Program 多轮工程评测** | 60 道工程题替换了 60 道旧题，Program 仍为 150 道。模型在 Docker 中读代码、修改工程并运行工具，评分器用最终交付的项目文件检查功能和性能。 |
| **围棋六维 · 60 题** | 从侧栏「围棋」单独启动。比较目标权衡、迁移、对抗推理、多步规划、计划修复和状态重建。围棋有独立成绩，不占综合题库和排行榜名额。 |
| **办公文件交付** | 用实际 Word、Excel、PowerPoint 等文件检查交付质量。原工作流与多轮工具执行合并为「智能体任务执行」，办公进入新版十一维综合榜，占 8%。历史榜可继续查看。办公文件专项 1.2 收录 60 道，其中 24 道重新编写了工作材料和评分项。 |
| **评分复核与报告** | 保留原答卷和当时的题包。可用原答卷复评、查看分数修订，或另开一次作答。报告记录用量和缺测原因，可导出带校验值的公开汇总，也支持 PDF。 |
| **推理与可靠性诊断** | 同一页对照思考预算、实际请求、终止原因和用量来源。用校准视图检查模型报出的置信度是否和真实正确率一致。 |

综合题库共 **973 道**。公开包默认运行全部 973 道。v0.3.1 新增 29 道原创题，替换上一版缺少材料的占位题。围棋 60 道单独计分。权限审计换成了原创的档案修复室两轮签批核查题。报表重述题保留逐份答卷的人工复核。

## 修复了什么

- 取消或超时的请求能结束流式读取。Responses 工具会话只在历史一致时接续，避免复用失效的会话 ID。
- Docker 启动失败、镜像不符和执行环境中断会标为缺测。代码写错或测试失败按题目规则计分。
- 新运行默认使用模型服务的上下文容量，显式设置的总输出上限和旧运行记录仍有各自的口径。
- 修复题库导入与选题哈希不一致、重试后用量重复计入、部分运行挤占完整成绩的问题。
- SQLite 支持保存小数分。旧版加密的模型配置可读取，原答卷和原分可查。

## 部署

使用 Node.js 22.13 或更新版本、pnpm 11.21 和 Python 3.12 或更新版本。在当前版本的源码目录运行以下命令。工程题和容器评分器还需要 Docker Linux 引擎。

    python -m pip install -r data/execution/requirements.txt
    pnpm install --frozen-lockfile
    pnpm setup:env
    pnpm db:push
    pnpm build
    pnpm --filter server start

另开终端，在项目目录执行：

    pnpm bank:sync

打开 <http://127.0.0.1:3001>，在「设置」添加模型，然后进入「新建评测」。按使用范围准备依赖：

- **Docker 任务**：运行 `pnpm runtime:prepare`。Program 工程题另运行 `pnpm runtime:program`。运行全套评分器还需执行 `pnpm runtime:scoring`，安装 Chromium 和 OpenSSL，并确保 `openssl` 在 PATH 中。
- **围棋**：打开侧栏「围棋」。要跑完整 60 题，安装 Python 3.12 和 KataGo。Windows 运行 `python scripts/prepare-go-engine.py`。其他系统安装 KataGo OpenCL，设置 `ZXBENCH_GO_ENGINE_EXE` 后运行 `python3 scripts/prepare-go-engine.py`。
- **办公**：使用已有办公数据的用户，按[资源安装说明](docs/install-optional-resources-v0.3.md#办公)配置 `OFFICE_STORAGE.json`。

如需运行额外 29 道本机题，请按[本机题包说明](docs/install-optional-resources-v0.3.md#本机题包)配置资源。

从旧版升级时，先备份 SQLite 和 `apps/server/.env`，在新版目录指向数据库副本再迁移。三列分数会从整数转为小数；确认副本中的历史报告后再切换实例。

[题源核查与逐题实测](docs/question-origins-v0.3.md) · [可选资源与配置](docs/install-optional-resources-v0.3.md) · [变更日志](CHANGELOG.md) · [许可证](LICENSE)
