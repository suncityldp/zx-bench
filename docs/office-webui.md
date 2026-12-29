# 在 WebUI 运行办公 60 题

[English](#english) · [基础部署](../README.md#部署) · [旧版命令行说明](release-v0.4.2.md)

从 [ZXBench v0.4.4](https://github.com/suncityldp/zx-bench/releases/tag/v0.4.4) 起，可在 WebUI 运行办公 2.1.3 的 60 道文件交付题。系统按文件和评分规则验收，无需配置 AI Judge 或同步通用题库。66 题抽检仍使用其中的 6 题。

## 首次启动

1. 按[基础部署](../README.md#部署)启动 ZXBench。确保服务端能运行 Python 3.12+ 和 Docker CLI。启动 Docker 的 Linux AMD64 引擎，首次导入镜像前启用 containerd 镜像存储。
2. 在左侧「专项评测」打开「办公智能体评测」→「一键评测」。按 README 启动的默认入口是 [3001 端口](http://127.0.0.1:3001/office)。Windows 的 `start.bat` 默认使用 [3306 端口](http://127.0.0.1:3306/office)。自定义端口时，在实际服务地址后加 `/office`。
3. 选择已保存的 OpenAI 兼容被测模型，或点「添加模型」填写模型标识、服务地址和必要的密钥。保存后会自动选中该模型。
4. 点「开始 60 题评测」。页面会显示下载、导入、预检进度，随后显示当前题、已测数和交付数。点「最近批次」里的「查看成绩」可查看交付率、已交付质量分、办公分和逐题记录。

首次下载最多约 561 MiB。系统复用已有材料和镜像，补齐缺少的资源，核验材料摘要、三个镜像 ID、60 题清单和容器写入权限。通过预检后才会开始请求被测模型，可能产生接口费用。若想先完成安装，直接点「仅准备环境」，不需要选择模型。预检通过后，该按钮变为「重新检查环境」。这两项操作都不调用模型。

## 中断与恢复

- 关闭浏览器后任务仍在服务端运行。如需关机，点「完成当前题后暂停」，等批次变为「已暂停」再关闭服务。恢复服务后，在「最近批次」找到原批次，点「断点续跑」。
- 一次只运行一个办公批次。服务重启不会自动发起模型请求。续跑会重新核对正式回执，保留有效的零分和正分。未取得有效成绩的题可能再次调用模型。60 题都有有效成绩并生成总分后才会标为完成。
- 已有批次绑定原模型配置、端点和题集。要换模型或换端点，请另开批次。「新建 60 题评测」会从头开始。

## 存储与备份

- 应用默认将办公材料、请求记录和交付文件保存在项目根目录下的 `data/office-workspace`。已有 `OFFICE_STORAGE.json` 时沿用其中的 `officeDataRoot`。首次准备前可以设置服务环境变量 `ZXBENCH_OFFICE_DATA_ROOT` 指定其他数据盘，或用 `ZXBENCH_OFFICE_PYTHON` 指定 Python 可执行文件。
- 迁移或备份请保留整个办公数据目录、`OFFICE_STORAGE.json`、SQLite 数据库及旁边的 `<数据库文件名>.office-jobs.json`、`apps/server/.env` 和加密密钥。不要公开这些文件。

## 自动准备失败时

| 页面提示 | 处理 |
| --- | --- |
| GitHub 下载失败 | 检查服务器到 GitHub Releases 的网络和代理。也可将下方原名文件放入办公数据目录的 `.zxbench-cache`，重新点「仅准备环境」或原批次「断点续跑」。 |
| 镜像或文件冲突 | 程序会保留原件。先备份已有数据，处理同名文件或同标签镜像的版本冲突后再试。 |
| 容器写入失败 | 在 Docker Desktop 允许共享办公数据所在的目录，检查目录写入权限。 |
| 模型请求失败 | 检查原模型服务、密钥和连接状态，恢复后点「断点续跑」。 |

## 离线安装

v0.4.4 沿用 v0.4.2 发布的办公 2.1.3 资源。若服务器无法访问 GitHub，在联网设备上下载[完整材料 ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip)和[三个镜像合并 TAR](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar)。保留原文件名和压缩格式，将两个文件放入服务器办公数据目录的 `.zxbench-cache` 子目录，默认位置为 `data/office-workspace/.zxbench-cache/`。点「仅准备环境」或原批次的「断点续跑」，系统会校验缓存文件的 SHA-256，再解压材料、导入镜像并预检。

第三方材料适用原许可，[WorkBuddy Bench](https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE) 不面向欧盟境内使用。

## English

Starting with [v0.4.4](https://github.com/suncityldp/zx-bench/releases/tag/v0.4.4), the WebUI can run all 60 Office 2.1.3 tasks. Office grades files directly and needs neither a separate AI Judge nor the general task bank.

1. Complete [base setup](../README.en.md#deploy). The server needs Python 3.12+ and Docker CLI. Start a Linux AMD64 Docker engine with containerd image storage enabled for the first import.
2. Open **Office agents → Run assessment**. The README setup uses [port 3001](http://127.0.0.1:3001/office) by default. On Windows, `start.bat` defaults to [port 3306](http://127.0.0.1:3306/office). For a custom port, append `/office` to your server URL.
3. Select an OpenAI-compatible test model or choose **Add model** and enter its model ID, endpoint and any required key. Saving the configuration selects the new model.
4. Choose **Start 60 tasks**. Follow setup and task progress on the page. Under **Recent batches**, choose **View scores** to inspect delivery rate, quality and task records.

The first download can be up to 561 MiB. Setup reuses installed files and images and checks the materials, three image IDs, task manifest and container write access. The assessment calls the model only after these checks pass. **Set up only** and **Check again** prepare the environment without calling a model.

Only one Office batch runs at a time. Closing the browser leaves the server running. Use **Pause after this task** before shutting down the server. On restart, choose **Resume** on the original batch. It validates the original configuration and saved receipts, skips valid scores including zero, and may retry tasks without valid scores. Starting a new batch repeats all tasks. Model calls may incur charges.

### Storage and troubleshooting

The default storage location is `data/office-workspace`. To change it, set `ZXBENCH_OFFICE_DATA_ROOT` before the first setup. An existing `OFFICE_STORAGE.json` takes priority. Use `ZXBENCH_OFFICE_PYTHON` for a custom interpreter.

- **Offline setup.** v0.4.4 reuses the Office 2.1.3 assets from v0.4.2. Place the [ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip) and [TAR](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar) in the storage directory’s `.zxbench-cache` subdirectory. Keep the original filenames and archives intact. Choose **Set up only** or **Resume** to verify and install them.
- **File or image tag conflict.** Back up your files or images and resolve the conflicting versions before retrying.
- **Container write failure.** Check Docker Desktop file sharing and write permissions on the storage directory.
- **Model request failure.** Restore the original model connection, check credentials and choose **Resume**.

Back up the Office directory, storage configuration, SQLite database, adjacent `.office-jobs.json` file, server environment and encryption key together. Keep these private. Third-party terms apply. WorkBuddy Bench is not intended for use in the European Union.
