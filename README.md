# ZXBench

![ZXBench 头图。推理芯片上的三层玻璃展示执行轨迹、交付记录与评分证据。](docs/assets/zxbench-hero.webp)

在本机部署的大模型评测平台。连接本地推理服务或模型 API，让模型完成同一套任务，逐题查看答卷、Token 用量、执行过程和评分依据。

**正式版 v0.3.1** · [下载 ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.3.1/zxbench-0.3.0.zip) · [发行说明](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.1) · [English](README.en.md)

## 题库与公开范围

| 范围 | v0.3.1 包含什么 |
| --- | --- |
| 综合题库 | **973 道**题目定义，覆盖 11 个维度。 |
| 公开安装 | 默认可运行全部 **973 道**。发行包包含题干、输入材料和评分文件。 |
| 跨家族锚点抽检 | 从公开的 973 道中选取 **66 道**，11 个维度各 6 道，可在「新建评测」单独运行。[锚点题号](https://github.com/suncityldp/zx-bench/blob/v0.3.1/data/scenarios/anchor-pack-66.json) |
| Program | 共 **150 道**，包含 **60 道**多轮工程题。模型在 Docker 中操作项目，评分器检查最终交付文件。 |
| 围棋 | **60 道**，从侧栏独立运行和计分。完整评测需配置 KataGo。 |

v0.3.1 新增了 29 道原创题，补上上一版缺少材料的 29 道，保留原有 944 道的定义与题号。[v0.3.1 发行说明](https://github.com/suncityldp/zx-bench/releases/tag/v0.3.1)

题库同步会导入 **973 条题目定义**。本机已配置的材料决定新评测可选的题量。

## 部署 v0.3.1

默认分支 `main` 的应用源码版本为 `v0.2.13`。运行 v0.3.1 请解压上方的正式版 ZIP，或按以下命令检出正式版标签。

```sh
git clone --depth 1 --branch v0.3.1 https://github.com/suncityldp/zx-bench.git zxbench-v0.3.1
cd zxbench-v0.3.1
```

需要 Node.js **22.13+**、pnpm **11.21.0** 和 Python **3.12+**。工程题和容器评分器需要 Docker Linux 引擎。以下命令在解压或检出的 **v0.3.1 目录**执行。

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:push
pnpm build
pnpm --filter server start
```

另开终端，在同一目录导入题库并检查部署。

```sh
pnpm bank:sync
pnpm deploy:check
```

打开 <http://127.0.0.1:3001>，在「设置」添加模型，然后进入「新建评测」。

- **容器评测**运行 `pnpm runtime:prepare`。Program 工程题还需运行 `pnpm runtime:program`。完整容器评分需运行 `pnpm runtime:scoring`，并准备 Chromium 和 OpenSSL。
- **围棋与办公**请按 [资源配置说明](https://github.com/suncityldp/zx-bench/blob/v0.3.1/docs/install-optional-resources-v0.3.md) 准备。Office Files 1.2 的完整 60 项需要已有办公素材。
- **旧版升级**先备份 SQLite 和 `apps/server/.env`。在新版目录对数据库副本执行迁移与题库同步，核对历史报告后再切换服务。

## 评测与评分

- 普通题、递进题、续跑、重试和单题补跑的候选模型作答统一使用 **60 分钟时限**。[Issue #20](https://github.com/suncityldp/zx-bench/issues/20)
- 模型服务、裁判或执行环境故障记为未测量。可评分的答卷按题目规则计分。报告保留答卷、用量、判分依据与缺测原因。
- 支持用保存的答卷复评，查看评分修订和校准结果，并导出可校验的公开汇总或 PDF。

[变更日志](https://github.com/suncityldp/zx-bench/blob/v0.3.1/CHANGELOG.md) · [正式版验收](https://github.com/suncityldp/zx-bench/actions/runs/47787944358) · [许可证](LICENSE)
