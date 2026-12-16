## ZXBench v0.3.9 · 模型自评、办公交付与评分复核

- **模型自评**。渐进题补采自评时会带上当时可见的题面和已提交答案。离线分析按母题配对，分别比较满分、逐项通过和达到及格门槛的概率。
- **办公 2.1.3**。修正三道 PPT 任务的字数统计，剔除提取表格时添加的分隔符。新增交卷空间预留，分开记录上下文超限、服务异常、重试和交付结果。
- **评分与用量**。只读导出保留原答摘要、评分证据、待定区间和复判记录。最终答卷与历次尝试分开计量。办公账本可关联任务、调用和交付收据。
- **运行预检**。开跑前检查题包依赖、镜像和 Bash，裁判预检区分额度、鉴权和限流故障。补齐 6 道结构化任务依赖的冻结材料。
- **版本兼容**。通用题库仍为 908 道来源题、973 个执行实例。新题包采用稳定键排序处理同序键，保留旧版指纹校验。历史作答和旧办公套件继续按原版查阅。

### 下载与升级

下载 `zxbench-0.3.9.zip` 源码包及 `.sha256` 校验文件。按[中文部署指南](https://github.com/suncityldp/zx-bench/blob/v0.3.9/README.md#部署)安装。升级前备份数据库、校准库、环境配置和密钥。办公业务文件、Docker 镜像和 KataGo 需单独准备。[办公升级与离线复核](https://github.com/suncityldp/zx-bench/blob/v0.3.9/docs/evaluation-audit-2.1.3.md)

## English

- Progressive self-assessment now includes the prompts and committed answers visible at each stage. Compare confidence on matched question families for full marks, verified success or passing the task threshold.
- Office 2.1.3 fixes synthetic table separators in three slide-density checks. The runner reserves context for final delivery and distinguishes context exhaustion from provider errors.
- Audit exports separate final answers from retries, preserve unresolved ranges and regrades, and link Office requests to delivery receipts.
- Preflight checks cover image identity, Bash availability and judge failures. The source archive includes missing frozen inputs for six structured tasks.
- All 973 general instances retain their scenario hashes. New packs use deterministic key ordering where needed. Existing pack fingerprints remain verifiable.

[English installation guide](https://github.com/suncityldp/zx-bench/blob/v0.3.9/README.en.md#deploy) · [Full comparison](https://github.com/suncityldp/zx-bench/compare/v0.3.8...v0.3.9)
