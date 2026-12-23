# 按模型查看评测历史

评测历史按模型配置名称（保留大小写）归组。列表优先显示最近的复核综合分，否则取已完成且覆盖题数最多的运行，同题数取最近一次。进入模型可查看历次运行，按回执查原库分、补测、AI Judge 和复核结果。历史分沿用各自题包和计分规则，不能据此推断为同题排名。

## 跨版本保存

同一父目录下的 ZXBench-v0.x、ZXBench-v1.x 等版本目录共用父目录下的 zxbench-runtime/history。其他源码工作区默认使用 apps/data/history。跨盘、改目录名或自定义安装时，在各版本服务环境中将 ZXBENCH_HISTORY_DIR 固定为同一绝对目录。只在可信的同一用户环境内共享。保留 scripts/history_sync.py，使用 Python 3.10+ 和带 JSON 支持的 SQLite，可通过 ZXBENCH_PYTHON 指定解释器。

服务启动时和工作库变动后（每分钟检查一次）只读采集。升级前确认同步成功，备份工作库和 history.sqlite（运行中使用 SQLite 在线备份），保留历史目录及原始批次。不要覆盖新版本工作库。首次迁移多个旧库可执行

```sh
python scripts/history_sync.py --home /path/to/history --source /path/to/old.db --source /path/to/current.db
```

原库应包含 EvalRun、ScenarioResult 和 ModelConfig。运行和回执分别按 ID 去重。身份冲突时该来源的事务回滚。重复作答保留不同回执。复核归档可在原库导入后另加 `--batch /path/to/batch`，读取 manifest.json 与各模型的 scores.json 和 evidence 文件，按运行和回执关联，不改原分。通过 `--refresh` 可重建逐题视图。

history.sqlite 包含原始答卷，必须作为私有数据保管。HTTP 只提供分数、题号、回执标识、复核说明和运行摘要。归档只读，删除工作库记录不会清除独立历史库。迁移失败时保留上次发布的视图并在界面警告，检查服务日志后重新同步。
