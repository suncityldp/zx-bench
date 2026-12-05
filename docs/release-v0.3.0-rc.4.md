# ZxBench v0.3.0-rc.4

本版修复了「跨家族锚点抽检」缺少清单、选择后返回 404 的问题。下载主包，在「新建评测」选择「跨家族锚点抽检」，即可单独运行 66 道公开题。11 个维度各 6 道，其中 44 道为迭代新题或替换题，22 道为保留锚题。

公开版沿用本机清单的 64 道。两道本机专用题换成同维度、同难度的公开题：

| 维度 | 本机清单 | 公开清单 |
| --- | --- | --- |
| 数学推理 | 矩形网格补全 | 盖板拼接与边界观测（`ZX-RM-PANEL-SEAMS-004`） |
| 结构化输出 | 计算报告（Calc 1.1） | 财报核对台账（`NEXT-SO-DTS-AUDIT-LEDGER-WHOLE49-001`） |

主包 `zxbench-0.3.0-rc.4.zip` 包含 944 道公开题的运行与评分文件。Program 共 150 道，围棋 60 道从侧栏单独运行。部署命令、容器和可选资源配置见 README。

[部署说明](https://github.com/suncityldp/zx-bench/blob/v0.3.0-rc.4/README.md#部署) · [66 道题号清单](https://github.com/suncityldp/zx-bench/blob/v0.3.0-rc.4/data/scenarios/anchor-pack-66.json)
