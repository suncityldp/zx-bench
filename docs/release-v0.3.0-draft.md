# ZxBench v0.3 发布草案

**对比基线：[GitHub v0.2.13](https://github.com/suncityldp/zx-bench/releases/tag/v0.2.13)**，提交 `1772125371bffc48468a9150a8a20bf24c2119e9`，核对时与公开 `main` 一致。候选功能取自已完成本地迁移的 Next 运行包。本文不列逐题新增、替换、题面纠错或定档变化；办公室与围棋列在这里，是因为它们新增了评测工作台、运行方式或计分入口。

## 新作答、重评与复用可以分别追溯

评测记录冻结题包、评分版本、工具协议和关键运行条件，并分别保存生成、评分修订和采纳关系。重评可以复用原答案；需要重新生成时，计划会校验实际输入、模型身份和请求范围。受管的历史补测计划使用持久派发台账，状态未知时保留记录，以免重启后再请求同一作答。

推理设置区分模型思考预算、总输出策略和硬时限。请求摘要记录实际下发的相关参数，终止原因和 token 用量保留来源；后端未证实的执行条件仍显示为未知。OpenAI Responses 适配支持多轮工具请求和服务端续接。

## 评分能说明为什么得分或缺测

- 真实运行或可确定检查由具备相应权限的评分器裁定。语义复核使用对应证据；补评和评分修订留痕，历史原分可以回查。
- 运行状态区分任务失败、无效提交、环境错误、评分未完成和缺记录。完整报告使用冻结分母；是否可排名由完整性和同条件规则共同决定。
- 支持在统一评测入口执行多轮原生工具任务。模型可读工具反馈、改隔离工程并交付工件；评分侧独立抓拍并验收。工程任务可在通过正确性检查后再测连续性能。
- 提供难度档案、题族隔离、证据复放和置信度可靠性诊断。Brier 分数、校准误差及固定覆盖率风险属于独立诊断；研究试点结果不直接充当主榜成绩。

## 新增工作台与新版综合榜

- **办公文件交付。** 对真实 Word、Excel、PowerPoint 等交付批次保留原件哈希、验收结果与可复核依据。文件评测使用统一工作区，桌面产品测试另外呈现。
- **新版十一维综合榜。** 工作流与多轮工具闭环合并为「智能体任务执行」，子分按 8∶3 合成。办公文件交付占 8%，其余能力等比例保留 92%。完整主测和办公成绩必须属于同一模型与端点；历史榜仍可按原权重查阅。
- **围棋推理实验。** 提供独立棋盘、分析和实验报告；成绩保持独立展示。
- **报告。** 新增带 SHA-256 的公开汇总导出及离线校验，供分享分数与测量分母。该导出采用字段白名单。PDF 依赖配置好的渲染环境；聚合哈希用于验证文件完整性。

## 已核对的修复

| 问题 | 候选版处理 |
| --- | --- |
| 原生执行遇到上游 429 或连接异常，但现场仍产出了可评分工件 | 可以保留工件供诊断，受影响尝试不会因工件可评分而成为有效模型分。 |
| Responses 多轮工具会话在历史视图变化后误用旧续接状态 | 历史一致时用 `previous_response_id` 接续，只发送后续新增工具结果；历史被改写时清除旧续接 ID。 |
| 默认生成路径混用了调度占位值和服务商输出字段 | 推理请求按明确的输出策略序列化，并保留实际请求证据；显式限制与历史兼容策略有各自口径。 |
| 部分成绩或缺失结果造成报告分母和排名口径不一致 | 从冻结题包核对期望与实测范围，分开披露缺测；新榜仅在可比较的冻结条件下排名。 |
| 不完整后续运行挤占已有完整成绩 | 最新完整评测和跨运行择优分别展示。后者用于探索，不进入同条件正式名次。 |
| 得分字段声明为整数，无法按新合同统一保存分数小数 | 新版采用浮点评分字段；迁移保留历史记录的数值与原有计分口径。 |
| 更新程序后，SQLite 仍可能持有旧目录或旧评分引用 | 运行包、发布目录及库中定义按冻结 ID 和内容哈希核对；同步使用增量更新，历史记录留存。 |
| 将新契约套到旧答卷会隐去原来的运行条件 | 保留旧题包、答卷和原分；兼容视图、补评和从头重测分别留下依据。 |

## v0.3.0-rc.1 验收进展

候选源码已在隔离目录完成锁文件安装和构建。公开稳定题库的 920 个执行实例与 SQLite 记录逐一匹配，服务可完成全量选题预检。本地模拟模型完成一题评测并生成报告。缺少办公或围棋资源时，相应界面显示待安装状态，接口返回明确的资源缺失状态。

SQLite 演练使用公开 v0.2.13 数据结构及合成记录。升级后保留样本的模型、作答和原分，支持分数小数；以旧版程序和迁移前备份回滚后，同一份历史报告仍可打开。三列评分字段从整数迁移到小数会触发 Prisma 确认。升级流程需先在数据库副本上检查历史记录，再切换服务。

两版本在同一环境跑过完整回归。稳定版的回归通过，候选版的 85 项失败已复验通过，全量回归通过 2,166 项，按原配置跳过 218 项。可选资源的安装方式见[可选资源安装](install-optional-resources-v0.3.md)。完整办公包的公开分发和原生执行的发布清单仍待完成验收。

## 发布前仍需完成

本机迁移验收覆盖了历史报告、全量选题预检、受控模型的评测与报告流程，以及从旧入口回退再切回新版。公开发布仍需要一套能在干净机器运行的安装包。建议先准备 **v0.3.0-rc.1**，通过以下检查后再发 **v0.3.0**：

1. **整理可审阅源码。** 从公开基线选择已验收代码及必要资源，建立源码、构建产物和运行包的对应关系。开发试验、数据库、密钥、原始请求及私有评分材料不随公开包交付。
2. **移除机器专属绑定。** 将默认运行所需的原生运行时、评分器、依赖及文件入口转为相对路径或可配置资源。公开交付与预留资产按各自的分发范围组织。
3. **在新环境验证安装和升级。** 以 GitHub 可取得的文件完成构建、SQLite 初始化、镜像就绪、启动、报告导出和一题端到端执行。另用合成升级夹具检查原报告、分数、配置兼容及回退。
4. **冻结 Release 资产。** 将入口文档、实际发布提交、安装产物和哈希清单对应起来，再核对预发行标签、CI 和下载入口。

v0.3 草案介绍软件功能和本地验收结果。新版综合榜尚无同时满足完整主测与办公口径的成绩。公开安装请继续使用 [v0.2.13 部署手册](deploy-v0.2.13.md)。

## English summary

The proposed v0.3 series adds traceable inference and scoring revisions, a fixed-denominator assessment view, multi-turn engineering execution with captured deliverables, Office scoring, reliability and calibration diagnostics, a separate Go workspace, and offline-verifiable aggregate exports. The new composite combines Agent Workflow and Tool Loop at an internal 8:3 ratio, assigns 8% to Office, and retains the previous scoring view for history.

Fixes cover invalid grades after upstream failures, stale Responses continuation state, output-budget serialization, incomplete runs displacing complete results, and fractional-score storage. The local candidate built against the 920-instance public baseline, completed a one-question run using a local mock provider, and retained the sample historical report across a SQLite upgrade and rollback. Publication still requires a passing regression suite and verified distribution of optional runtime assets. For the public stable version, use the [v0.2.13 deployment guide](deploy-v0.2.13.en.md).
