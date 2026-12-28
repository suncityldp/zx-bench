# ZXBench v0.4.2

[下载源码](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-0.4.2.zip) · [下载办公 2.1.3 完整材料](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip) · [SHA-256](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/SHA256SUMS.txt) · [English](#english)

## 首次安装

[镜像归档](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar) · [60 题批量脚本](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/run-office-2.1.3.mjs) · [完整校验表](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/SHA256SUMS-office-2.1.3.txt)

v0.4.2 发布后补充了镜像和批量脚本。原源码 ZIP 与材料 ZIP 的内容和校验值保持不变。**首次运行请下载上方的源码、材料、镜像及脚本四个文件。** 已装好 v0.4.2 和材料的用户只需补充镜像与脚本。

## 办公材料安装

1. 只查看材料时，单独下载办公 ZIP 即可。将它解压到一个空的可写目录，如 `D:/ZXBenchOffice`。打开 `releases/office-files-2.1.3/release.json`，按每题的 `directory` 进入 `public/`。例如 `OFF-E-004` 包含月度经营明细和汇报母版。题内的 ZIP 原样保留。
2. 运行程序时，另将源码解压到独立目录，按 [README](../README.md#部署) 安装。已有用户先备份数据库、校准库、服务配置和密钥，保留原始答卷与历史批次。
3. 在源码根目录新建 UTF-8 无 BOM 的 `OFFICE_STORAGE.json`。已有配置只需调整 `officeDataRoot`，使其指向包含 `releases/` 的那一层目录。

```json
{"officeDataRoot":"D:/ZXBenchOffice"}
```

材料包内 2.1、2.1.1、2.1.2、2.1.3 四个子目录分别提供 51、4、2、3 题，合计 60 题。请保留全部目录。无需下载旧版或运行升级构建脚本。参测模型只应接触对应题目的 `public/` 文件。`private/` 中的参考数据和评分程序供评测器使用。

### 校验材料

在源码根目录执行下列命令。它使用 Python 标准库，核对输入、题目清单、评分文件和来源绑定，输出 60 题、220 份输入及所需镜像 ID。此步骤不启动 Docker 或模型。

```sh
python -B -X utf8 scripts/verify_office_2_1.py --suite formal-2.1.3 --materials-only
```

## 一次导入三个镜像

镜像归档是 **Linux AMD64** 的 Docker TAR，大小 581,742,592 字节。请用 Linux 容器及 [containerd 镜像存储](https://docs.docker.com/engine/storage/containerd/)。推荐 Docker Desktop 或新装的 Docker Engine 29+。若升级前使用旧镜像存储，切换后原镜像和容器可能暂时不可见，请先安排好现有工作负载。

在下载目录核对 TAR 的 SHA-256。Windows PowerShell 用 `Get-FileHash ./zxbench-office-images-2.1.3-linux-amd64.tar -Algorithm SHA256`，Linux 用 `sha256sum -c zxbench-office-images-2.1.3-linux-amd64.tar.sha256`（同时下载[校验文件](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar.sha256)）。预期值为 `4efac91863a5fa06a0d8abd93f879252d2dd17c254b8420f8b32ccb9b98582b2`。

如果本机已有下表同名标签指向其他版本，先为旧镜像保留独立标签。直接加载整个 TAR，保留 OCI 索引、全部标签和验证器。不要解开后逐个导入层，也不要加 `--platform` 过滤。

```sh
docker image load -i zxbench-office-images-2.1.3-linux-amd64.tar
docker image inspect --format "{{.Id}}" zxbench/office-files:2 zxbench/office-files:1 zxbench/office-verifier-calc:2
```

| 镜像标签与用途 | 镜像 ID |
| --- | --- |
| `zxbench/office-files:2` 执行与重算 | `1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430` |
| `zxbench/office-files:1` 历史评分器 | `76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b` |
| `zxbench/office-verifier-calc:2` 表格重算评分器 | `e9ca65c7e93305ca94f265d7b8ef3d14eba3f076a5a1a75ca3dbe745dd4af601` |

若 ID 不一致，请检查 Docker 存储模式后重新加载完整 TAR。手工重建的内容可能变化，正式运行会拒绝不匹配的环境。

## 从预检到完整成绩

将 [run-office-2.1.3.mjs](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/run-office-2.1.3.mjs) 放入源码根目录的 `scripts/`（主分支已含该脚本）。下列命令都在程序根目录执行。先按 README 完成依赖安装、`pnpm setup:env`、数据库初始化和 `pnpm build`。Windows 上确认 Docker Desktop 可以访问材料目录所在磁盘。

```sh
node scripts/run-office-2.1.3.mjs check
```

预检查验清单及镜像、以容器实际用户写入临时文件、读取计分服务的 60 题清单，不请求模型。若出现权限错误，请检查 Docker 文件共享。原生 Linux 需允许容器 UID 65534 在独立办公目录的新建工作目录和输出目录中读写，并让宿主运行账号可读取产物。可为该专用目录配置默认 ACL，避免给整个磁盘开放权限。脚本沿用 `ZXBENCH_OFFICE_PYTHON`，未设置时 Windows 使用 `python`，其他系统使用 `python3`。

1. 启动 ZXBench 服务，在「设置」中保存支持 Chat Completions 和工具调用的 OpenAI 兼容**被测模型**。该套件按文件打分，无需另配办公裁判。
2. 运行 `node scripts/run-office-2.1.3.mjs models`，复制左侧配置 ID。它使用和服务相同的 `apps/server/.env`，不输出密钥。
3. 将下方 `MODEL_CONFIG_ID` 替换为配置 ID，为本轮选择独立批次名。**只有 run 会调用模型**，云端服务可能产生费用。

```sh
node scripts/run-office-2.1.3.mjs run MODEL_CONFIG_ID office-001
```

按正式清单串行执行 60 题。同一批次仅启动一个进程。发生环境错误时先修复，再用相同参数续跑。已有有效分数的题（含零分）会跳过。更换模型、端点、工具协议或参数时换新批次名。不要向同一批次混入其他配置的结果。

可在「办公 → 文件交付成绩」查看，或查询 `GET /api/office/file-results?suite=formal-2.1.3`。完成标准为同批次 `measuredCases = requiredCases = 60` 且 `officeScore` 有数值。完成计分与成功交付的题数分开，交付数见 `deliveredCases`。

维护者可另装 `openpyxl python-docx python-pptx reportlab`，再运行 `python -B -X utf8 scripts/verify_office_2_1.py --suite formal-2.1.3` 检查 35 题的正反例和空交付。这项回归不产生模型成绩。

### 镜像组件的源码与许可

这些资料仅供查阅。**运行评测不用下载任何 `.zip.001` 至 `.zip.008` 分卷。** 如需源文件，请将[下载及合并脚本](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/get-office-sources-2.1.3.py)放到空目录中，在该目录执行 `python get-office-sources-2.1.3.py`。脚本依次核对 8 个分卷的 SHA-256 并合并为 `zxbench-office-images-2.1.3-sources.zip`，总校验值见上方完整校验表。也可以在 [Release 附件](https://github.com/suncityldp/zx-bench/releases/tag/v0.4.2)中手动下载全部 8 卷，放在同一目录后用脚本合并。

解压后可查阅软件清单、构建记录、还原的 Dockerfile 和源码。部分上游源文件以精确版本链接及校验值提供，见 `source-index.json` 和包内 README。

## 相比 v0.4.1 的变化

- 历史记录按模型归集跨版本答卷、重试和裁判结果。全量正式评测要求显式指定裁判。
- 评分器启动前核对依赖，保留评分故障证据，支持用已保存的回答恢复评分。改进结构化结果解析、独立分项计分和工具调用证据校验。
- 长任务在额度等待后继续执行，保留办公文件和失败回执。修复部分任务的时限传递和中断处理。
- [办公工作区](office-workspace-v1.md) 支持局部修改、按文件版本交卷和保留工具轮次中的思考内容。使用新协议时另开批次，避免与旧协议混记。
- 保持 1,040 个通用执行实例和 60 道办公题，综合权重仍为 92% 和 8%。本次打包沿用办公 2.1.3 原始清单，不回写旧成绩。

## 第三方材料

办公包内有来源、修改说明与许可文件。17 道题使用 [Tencent WorkBuddy Bench](https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE)，不面向欧盟境内使用。3 道题改编自 [SpreadsheetBench](https://huggingface.co/datasets/KAKA22/SpreadsheetBench)，适用 CC BY-SA 4.0。岗位活动资料使用 [O*NET®](https://www.onetcenter.org/license_db.html) 数据。请查阅包内的 `README.md`、`licenses/` 和 `releases/office-files-2.1/sources.json`。

## English

Download the source and Office ZIPs separately. Check both files against SHA256SUMS.txt. Extract the Office archive into an empty writable directory. Keep all four subdirectories under `releases/`. The 2.1.3 catalogue references tasks across all four. Models receive only each task's `public/` inputs. The `private/` folders contain grading resources and references.

Follow the [application setup](../README.en.md#deploy). In the project root, set `officeDataRoot` in `OFFICE_STORAGE.json` to the directory containing `releases/`. Use UTF-8 without a BOM. Run the `--materials-only` command above to check all 60 tasks and 220 inputs without Docker. Official execution requires the three frozen Linux images listed above. Download the [Linux AMD64 TAR](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar) and [runner](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/run-office-2.1.3.mjs). Compare the files against the [checksums](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/SHA256SUMS-office-2.1.3.txt). Use a Linux Docker engine with the containerd image store. Load the entire TAR without filtering platforms. Check the IDs against the table above. Place the runner in the project's `scripts/` directory.

```sh
docker image load -i zxbench-office-images-2.1.3-linux-amd64.tar
node scripts/run-office-2.1.3.mjs check
node scripts/run-office-2.1.3.mjs models
node scripts/run-office-2.1.3.mjs run MODEL_CONFIG_ID office-001
```

The check tests Docker writes as UID 65534. If it fails, check shared drives and directory permissions. Save an OpenAI-compatible tested model in Settings before listing configuration IDs. Replace MODEL_CONFIG_ID with the listed ID. Only `run` makes model calls and may incur costs. Use one process per batch. Resume with the same command to skip measured cases, including zeros. Use a fresh batch ID for changed settings. Look for 60 measured cases and a numeric Office score. For optional image component sources and licenses, download [get-office-sources-2.1.3.py](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/get-office-sources-2.1.3.py) and run `python get-office-sources-2.1.3.py` in an empty directory. It fetches and verifies all eight parts before joining the ZIP. The archive also lists exact links and hashes for additional upstream sources. These files are not required for evaluation.

This version groups historical results by model, checks grader dependencies, recovers saved answers after grading failures and preserves Office work across quota waits. Start a new batch for the new workspace tools. Back up databases, keys and configuration before upgrading. Third-party materials retain their own licenses. **WorkBuddy Bench IS NOT INTENDED FOR USE WITHIN THE EUROPEAN UNION.**
