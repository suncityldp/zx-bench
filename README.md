# ZxBench · 本地大模型评测平台

中文 · [English](README.en.md)

[![CI](https://github.com/suncityldp/zx-bench/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/suncityldp/zx-bench/actions/workflows/ci.yml) [![GitHub Release](https://img.shields.io/github/v/release/suncityldp/zx-bench)](https://github.com/suncityldp/zx-bench/releases)

ZxBench 用于在自己的机器上评测本地和 API 模型。你可以选择模型、维度或题号，运行确定性检查、Docker 任务及需要的 Judge 评审，再用冻结题包、答卷和评分依据复核结果。

**公开稳定版：[v0.2.13](https://github.com/suncityldp/zx-bench/releases/tag/v0.2.13)。** 本文同时介绍拟发布的 **v0.3 系列**。新版已有本地集成记录，公开预发行候选仍在验收。GitHub 安装请使用稳定标签。[查看新版功能、修复与发布条件](docs/release-v0.3.0-draft.md)

## 用它做什么

| 目标 | 可以怎么做 |
| --- | --- |
| 比较本地或云端模型 | 单模型或批量跑分，按维度、任务和冻结条件比较，查看分数、用量和失败记录。 |
| 验证代码和工具行为 | 让模型提交代码，或在隔离环境中调用工具、编辑工程；按实际输出、文件或最终状态评分。 |
| 找出失分原因 | 查看具体题目、评分条目、模型输出和执行结果，区分模型失分与未获得有效测量的情况。 |
| 复核和共享结果 | 查询历史报告、导出结果，保留原始答卷和原运行的题包版本。 |

## 快速开始 · v0.2.13

环境：Git、Node.js ≥ 22.13、pnpm 11.21.0。运行执行类题目还需要 Docker 的 Linux 引擎。现有冻结镜像验证平台为 linux/amd64。完整部署、其他端口、离线镜像和排错见[安装与升级手册](docs/deploy-v0.2.13.md)。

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

服务启动后，在仓库根目录另开终端：

```sh
pnpm bank:sync
pnpm bank:check
pnpm runtime:prepare --check
```

执行题需要的镜像未就绪时，按需运行 `pnpm runtime:prepare`，也可以用 `--dimension` 或 `--scenario` 只准备计划使用的范围。然后运行 `pnpm deploy:check`，打开 <http://127.0.0.1:3001>，在设置中添加模型。部署检查不需要调用被测模型或 Judge。

## v0.3 候选版有什么变化

- **评测过程可追溯。** 记录最终发送的请求、推理策略、终止原因和用量来源。冻结生成、评分修订及采纳关系，支持分别复用原答卷、重评或发起新作答。
- **评分依据更清楚。** 评分器声明哪些结果可以由程序确定。报告区分能力失败、无效提交、环境缺测和评分未完成；排序以可核验的冻结条件为准。
- **支持更完整的工程任务。** 多轮原生工具可以读取反馈、修改工程并交付文件。评分侧独立收件，先验收功能，再按题目合同计算性能得分。
- **增加办公文件交付。** 工作台按 Word、Excel、PPT 等实际文件验收，支持继续查看独立办公分。新版综合榜将工作流和多轮工具闭环合并为「智能体任务执行」，内部按 8∶3 保留子分。办公占 8%，原有能力按比例合计占 92%。
- **增加校准和可靠性诊断。** 查看置信度与正确率的对应关系、不同条件下的缺测以及用量来源。围棋推理作为独立实验工作台。
- **报告和迁移。** 支持可离线核验的公开汇总导出，以及配置了渲染环境时的 PDF。已在本地副本演练历史报告、配置、评测结果迁移和入口回退。

[完整功能与修复清单](docs/release-v0.3.0-draft.md) · [变更日志](CHANGELOG.md) · [可选资源安装](docs/install-optional-resources-v0.3.md)

## 怎样读分数

只有题包、模型运行条件和评分合同相符，综合排名才可直接比较。局部补测、未完成评分、环境失败和不同版本的成绩各有自己的口径。新版综合榜要求同一模型和端点具有完整的主评测和办公成绩；缺少任一部分时，该组合不会被当作完整综合成绩。

更新程序和同步题库不会自动重评历史答卷。升级前保留 SQLite 一致性备份及原本地配置；跨大版本先用副本确认历史报告能打开，再切换入口。v0.2.13 的已发布升级步骤见[安装与升级手册](docs/deploy-v0.2.13.md#升级已有部署)。

## 进一步了解

- [评分完整性与版本边界](docs/scoring-integrity.md)
- [执行任务包与固定镜像](docs/execution-task-governance.md) · [Docker 排错](docs/docker-deployment-troubleshooting.md)
- [历史九模型复核报告](docs/semantic-judge-nine-model-rescore-2026-09-29.md) · [历史五模型报告](analysis/swift-five-model-report/Swift与五模型全维度测评报告-20260925.md)
- [许可证](LICENSE)
