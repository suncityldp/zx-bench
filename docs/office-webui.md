# 在 WebUI 运行办公 60 题

[English](#english) · [基础部署](../README.md#部署) · [旧版命令行说明](release-v0.4.2.md)

本页适用于含「一键评测」的源码版本。办公 2.1.3 使用独立的 60 道文件交付题，直接按文件和评分规则验收，无需配置 AI Judge 或同步通用题库。66 题抽检仍使用其中的 6 题。

1. 启动 ZXBench 和 Docker。服务端需能运行 Python 3.12+ 和 Docker CLI，Docker 使用 Linux AMD64。首次导入镜像前启用 containerd 镜像存储。
2. 打开[办公智能体评测](http://127.0.0.1:3001/office)的「一键评测」。自定义端口时从左侧菜单进入。选择已保存的 OpenAI 兼容被测模型，或点「添加模型」填写服务地址、模型标识和必要的密钥。
3. 点「开始 60 题评测」。系统先检查现有材料和镜像，只补缺项。首次下载最多约 561 MiB。通过文件摘要、三个镜像 ID、60 题清单和容器写入检查后才会调用模型，可能产生接口费用。只想检查安装时点「仅准备环境」。
4. 页面显示当前题、有效成绩数和交付数。浏览器可以关闭。需要暂停时点「完成当前题后暂停」，等批次变为「已暂停」再关闭服务。恢复服务后点原批次的「断点续跑」。点「查看成绩」查看这次运行的结果。

## 中断与恢复

- 一次只运行一个办公批次。服务重启不会自动发起模型请求。续跑会重新核对正式回执，保留有效的零分和正分。未取得有效成绩的题可能再次调用模型。60 题都有有效成绩并生成总分后才会标为完成。
- 已有批次绑定原模型配置、端点和题集。要换模型或换端点，请另开批次。「新建 60 题评测」会从头开始。
- 应用默认将办公材料、请求记录和交付文件保存在项目根目录下的 `data/office-workspace`。已有 `OFFICE_STORAGE.json` 时沿用其中的 `officeDataRoot`。首次准备前可以设置服务环境变量 `ZXBENCH_OFFICE_DATA_ROOT` 指定其他数据盘，或用 `ZXBENCH_OFFICE_PYTHON` 指定 Python 可执行文件。
- 迁移或备份请保留整个办公数据目录、`OFFICE_STORAGE.json`、SQLite 数据库及旁边的 `<数据库文件名>.office-jobs.json`、`apps/server/.env` 和加密密钥。不要公开这些文件。

## 自动准备失败时

| 页面提示 | 处理 |
| --- | --- |
| GitHub 下载失败 | 检查服务器到 GitHub Releases 的网络和代理。也可将下方原名文件放入办公数据目录的 `.zxbench-cache`，重新点「仅准备环境」或原批次「断点续跑」。 |
| 镜像或文件冲突 | 程序会保留原件。先备份已有数据，处理同名文件或同标签镜像的版本冲突后再试。 |
| 容器写入失败 | 在 Docker Desktop 允许共享办公数据所在的目录，检查目录写入权限。 |
| 模型请求失败 | 检查原模型服务、密钥和连接状态，恢复后点「断点续跑」。 |

离线缓存沿用 v0.4.2 的[完整材料 ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip)和[三个镜像合并 TAR](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar)。WebUI 对缓存和在线下载使用相同的大小与 SHA-256 校验。第三方材料适用原许可，[WorkBuddy Bench](https://github.com/Tencent/workbuddy-bench/blob/main/LICENSE) 不面向欧盟境内使用。

## English

After [base setup](../README.en.md), open [Office](http://127.0.0.1:3001/office) and select or add an OpenAI-compatible test model. The server needs Python 3.12+ and Docker CLI with a Linux AMD64 engine and containerd image storage for the first import. **Start 60 tasks** prepares the environment before making any model calls. **Set up only** runs the same checks without calling a model. Office grades files directly and needs no separate AI Judge.

Only one Office batch runs at a time. Closing the browser leaves the server running. Use **Pause after this task** before shutting down the server. On restart, choose **Resume** on the original batch. It validates the original configuration and saved receipts, skips valid scores including zero, and may retry tasks without valid scores. Starting a new batch repeats all tasks. Model calls may incur charges.

The default storage location is `data/office-workspace`. To change it, set `ZXBENCH_OFFICE_DATA_ROOT` before the first setup. An existing `OFFICE_STORAGE.json` takes priority. Use `ZXBENCH_OFFICE_PYTHON` for a custom interpreter. For offline setup, put the [ZIP](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-files-2.1.3-full.zip) and [TAR](https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/zxbench-office-images-2.1.3-linux-amd64.tar) under `.zxbench-cache` in that storage directory, keeping their original names. Both are verified before installation. Resolve file or image tag conflicts before retrying.

Back up the Office directory, storage configuration, SQLite database, adjacent `.office-jobs.json` file, server environment and encryption key together. Keep these private. Third-party terms apply. WorkBuddy Bench is not intended for use in the European Union.
