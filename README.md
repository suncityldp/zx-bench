# ZxBench

本地大模型评测平台。连接本地推理服务或模型 API，用同一套题比较模型，并回看每道题的回答、用量和评分依据。

**v0.3.0-rc.2 修正版** · [English](README.en.md) · [版本下载](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.0-rc.2)

## v0.3 有什么新变化

| 升级 | 有什么用 |
| --- | --- |
| **Program 多轮工程评测** | 60 道工程题替换了 60 道旧题，Program 仍为 150 道。模型在 Docker 中读代码、修改工程并运行工具，评分器用最终交付的项目文件检查功能和性能。 |
| **围棋六维 · 60 题** | 从侧栏「围棋」单独启动。比较目标权衡、迁移、对抗推理、多步规划、计划修复和状态重建。围棋有独立成绩，不占综合题库和排行榜名额。 |
| **办公文件交付** | 用实际 Word、Excel、PowerPoint 等文件检查交付质量。原工作流与多轮工具执行合并为「智能体任务执行」，办公进入新版十一维综合榜，占 8%。历史榜可继续查看。 |
| **评分复核与报告** | 保留原答卷和当时的题包。可用原答卷复评、查看分数修订，或另开一次作答。报告记录用量和缺测原因，可导出带校验值的公开汇总，也支持 PDF。 |
| **推理与可靠性诊断** | 同一页对照思考预算、实际请求、终止原因和用量来源。用校准视图检查模型报出的置信度是否和真实正确率一致。 |

综合题库共 **973 道题**，围棋 60 道从侧栏单独运行和计分。

## 修复了什么

- 取消或超时的请求能结束流式读取。Responses 工具会话只在历史一致时接续，避免复用失效的会话 ID。
- Docker 启动失败、镜像不符和执行环境中断会标为缺测。代码写错或测试失败按题目规则计分。
- 新运行默认使用模型服务的上下文容量，显式设置的总输出上限和旧运行记录仍有各自的口径。
- 修复题库导入与选题哈希不一致、重试后用量重复计入、部分运行挤占完整成绩的问题。
- SQLite 支持保存小数分。旧版加密的模型配置可读取，原答卷和原分可查。

## 部署

需要 Git、Node.js 22.13 或更新版本、pnpm 11.21。运行工程题需启动 Docker Linux 引擎。

    git clone --branch v0.3.0-rc.2 https://github.com/suncityldp/zx-bench.git
    cd zx-bench
    pnpm install --frozen-lockfile
    pnpm setup:env
    pnpm db:push
    pnpm build
    pnpm --filter server start

另开终端，在项目目录执行：

    pnpm bank:sync

打开 <http://127.0.0.1:3001>，在「设置」添加模型，然后进入「新建评测」。按使用范围准备依赖：

- **Docker 任务**：运行 `pnpm runtime:prepare`。Program 工程题另外运行 `pnpm runtime:program`，准备四种语言的镜像。
- **围棋**：打开侧栏「围棋」。要跑完整 60 题，安装 Python 3.12 和 KataGo。Windows 运行 `python scripts/prepare-go-engine.py`。其他系统安装 KataGo OpenCL，设置 `ZXBENCH_GO_ENGINE_EXE` 后运行 `python3 scripts/prepare-go-engine.py`。
- **办公**：使用已有办公数据的用户，按[资源安装说明](docs/install-optional-resources-v0.3.md#办公)配置 `OFFICE_STORAGE.json`。

公开版附带 575 道题的运行资源，其中 Program 有 139 道，包含全部 60 道替换题。其余 398 道需要已有的原版题包和评分资源。配置方法见[本机题包](docs/install-optional-resources-v0.3.md#本机题包)。

从旧版升级时，先备份 SQLite 和 `apps/server/.env`，在新版目录指向数据库副本再迁移。三列分数会从整数转为小数；确认副本中的历史报告后再切换实例。

[可选资源与配置](docs/install-optional-resources-v0.3.md) · [变更日志](CHANGELOG.md) · [许可证](LICENSE)
