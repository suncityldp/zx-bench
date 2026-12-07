# ZxBench v0.3.0

综合题库收录 973 道，公开包可运行 944 道，其余 29 道需要本机题包。公开包内的 66 道锚点题可以从「新建评测」单独运行，覆盖 11 个维度。Program 收录 150 道，其中 60 道为多轮工程题。围棋专项收录 60 道，从侧栏独立运行并单独计分。

- 修复 [Issue #20](https://github.com/suncityldp/zx-bench/issues/20)。普通题、递进题、续跑和重试统一使用 60 分钟候选答题时限。保留已提交的完整记录，模型端或裁判不可用时标为未测量。
- 迁移专项按发行清单选择 190 个执行实例。修复 Markdown 列表约束评分和题库定义同步，同步保留历史答卷和已存评分。
- 修复干净构建和 C# 容器初始化，补齐 Java、Go 及历史题库的回归覆盖。

发行基线 [461a88c 的验收](https://github.com/suncityldp/zx-bench/actions/runs/47775697922) 共通过 2,411 项测试（含 Docker 集成），0 失败、0 跳过。33 项部署检查全部通过。

新安装请下载 `zxbench-0.3.0.zip`，按 [README 的部署步骤](https://github.com/suncityldp/zx-bench/blob/v0.3.0/README.md#部署) 构建并运行 `pnpm bank:sync`。从旧版升级，请先备份 SQLite 和 `apps/server/.env`，在数据库副本上迁移并检查历史报告后再切换实例。
