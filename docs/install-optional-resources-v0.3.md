# v0.3 可选资源安装

先按 [部署手册](deploy-v0.2.13.md) 准备 Node.js、pnpm 和 Docker，以实际发布的版本为准。建议在候选版的独立目录初始化 SQLite。下面的资源均以本地文件提供，安装后重启该实例，再从 /api/runtime-features 检查可用状态。

## 围棋

将独立开发包的 data/ 目录合并到安装目录。启动后打开围棋工作台，或用 GET /api/go/catalog 验证目录。开发包包含 6 组资源，能加载 219 个开发任务，默认选择 21 项。有限目标题可按冻结规则证明离线评分。实际引擎估值需安装对应的 KataGo 程序和权重。开发包和围棋成绩走独立入口，常规评测的题量与哈希可用 POST /api/runs/preview 核对。[KataGo 发布页](https://github.com/lightvector/KataGo/releases) · [官方权重目录](https://katagotraining.org/networks/)

## 办公

把 OFFICE_STORAGE.example.json 复制为 OFFICE_STORAGE.json。officeDataRoot 指向有访问权限的办公数据目录，支持相对于安装目录的路径。把获准使用的办公发行清单放入 data/office/，并在 officeDataRoot 中按发行清单的相对路径放置调查数据、题包和评分资源。将清单与对应版本一起使用。

- 正式文件交付通过 GET /api/office/file-results?suite=formal-1.1.1 检查。完整 1.1.1 目录返回 60 项，文件哈希和工作频率对应到该版发布清单。
- 手动工作台另需 data/office/workflow-registry.json 及其引用的案例清单和环境验收材料。通过 GET /api/office/workflow 检查。Python 解释器可由 ZXBENCH_OFFICE_PYTHON 指定。
- 岗位频率数据由 ZXBench 从美国劳工部就业与培训管理局的 O*NET® 31.0 数据库筛选和映射，使用 CC BY 4.0。O*NET® 为该机构商标。SpreadsheetBench 改编工作簿沿用其 CC BY-SA 4.0。GDPval 的原始附件请从发布方取得，完整办公包的公开再分发范围仍待核对。[O*NET® 31.0 数据库许可](https://www.onetcenter.org/license_db.html) · [SpreadsheetBench 固定版本](https://huggingface.co/datasets/KAKA22/SpreadsheetBench/tree/ab0b742b0fc95b946f212d80ac7771b5531272e4) · [GDPval 数据集](https://huggingface.co/datasets/openai/gdpval)

## 原生执行

将对应版本的绑定表放在 data/execution/native-artifacts.json，每条绑定的文件和输出路径使用安装目录内的相对路径。运行时会核对公开任务、交付约束、候选可见资料、运行器和评分资源哈希。迁移时，运行器与评分器内部引用也需指向本次安装。完成路径转换后，需要重新验收实际容器工具、工件抓拍和评分，作为该绑定版本的准入证据。

Program 的 60 项候选绑定已在隔离目录通过逐题选题预检。原生执行的完整发布清单仍在验收。

## English

Install optional packs beside a built v0.3 workspace and restart its server. The Go development pack is independent of the main benchmark. Office uses an operator-provided release manifest and authorized workspace assets. Native execution requires revision-matched runtime and grading resources with workspace-relative paths and verified file hashes.
