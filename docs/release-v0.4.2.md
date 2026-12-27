# ZXBench v0.4.2

[下载源码](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-0.4.2.zip) · [下载办公 2.1.3 完整材料](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip) · [SHA-256](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/SHA256SUMS.txt) · [English](#english)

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

### 正式评测环境

**办公 ZIP 不含 Docker 镜像。** 2.1.3 要求三个已冻结的 Linux 镜像。若从已配置的机器迁移，可在原机用以下命令导出。请先确认候选镜像标签指向下表所列 ID。

| 用途 | 镜像 ID |
| --- | --- |
| `zxbench/office-files:2` 执行与重算 | `1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430` |
| 历史评分器 | `76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b` |
| 历史评分器 | `e9ca65c7e93305ca94f265d7b8ef3d14eba3f076a5a1a75ca3dbe745dd4af601` |

```sh
docker image inspect --format "{{.Id}}" zxbench/office-files:2
docker image save -o office-images.tar zxbench/office-files:2 76bf508dffec e9ca65c7e933
```

将归档复制到目标机，使用 Docker Linux 引擎导入，再从源码根目录运行预检。

```sh
docker image load -i office-images.tar
python -B -X utf8 scripts/verify_office_2_1.py --suite formal-2.1.3 --preflight
```

缺少原镜像时仍可查看和校验材料。重新构建 Dockerfile 可能产生不同 ID，不能据此认定符合正式版环境。若另需运行完整样例回归，再安装 `openpyxl`、`python-docx`、`python-pptx`、`reportlab`。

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

Follow the [application setup](../README.en.md#deploy). In the project root, set `officeDataRoot` in `OFFICE_STORAGE.json` to the directory containing `releases/`. Use UTF-8 without a BOM. Run the `--materials-only` command above to check all 60 tasks and 220 inputs without Docker. Official execution requires the three frozen Linux images listed above. The downloads do not include images. Use the save/load commands above to migrate existing images, then run `--preflight`.

This version groups historical results by model, checks grader dependencies, recovers saved answers after grading failures and preserves Office work across quota waits. Start a new batch for the new workspace tools. Back up databases, keys and configuration before upgrading. Third-party materials retain their own licenses. **WorkBuddy Bench IS NOT INTENDED FOR USE WITHIN THE EUROPEAN UNION.**
