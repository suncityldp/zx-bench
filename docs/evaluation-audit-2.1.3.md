# 办公 2.1.3 与测评复核

## 办公计分

2.1.3 继承 2.1.2 的 60 道题。OFF-E-004、005、006 仍使用原表格文本做检索，页面密度扣除提取器在单元格之间添加的分隔符。单元格中原有的竖线照常计数。旧成绩仍归原版本。首次安装可直接使用 [v0.4.2 完整材料包](release-v0.4.2.md)，无需运行下方旧版升级命令。

在已配置 OFFICE_STORAGE.json、具备 2.1.2 原件和冻结镜像的工作区运行。构建会更新当前目录的发布清单及锚题指针。

```sh
python -B scripts/build_office_release_2_1_3.py
python -B scripts/verify_office_2_1.py --suite formal-2.1.3
```

验证包括 60 题清单与文件哈希、35 个业务样本的正反例及空交付、949 至 951 字边界。办公循环 v2 从模型服务读取匹配型号的上下文大小，按已有用量和工具输出序列化字节数估算剩余空间，预留 8% 用于交卷。在余量低于两倍预留值时收起工具。读不到上下文时沿用时间和重复检测。没有新增生成上限。

## 只读复核

运行前先构建内核。通用和办公单列。输出可重定向到本地文件，避免提交包含运行身份或答卷线索的原始资料。

```sh
pnpm --filter @zxbench/core... build
node scripts/audit-evaluation.mjs DATABASE RUN_ID
node scripts/audit-evaluation.mjs DATABASE RUN_ID review.json
python -B scripts/audit_office_attempts.py --report file-results.json BATCH_ID
node scripts/paired-confidence.mjs panel.json fullMarks
node --test scripts/audit-evaluation.test.mjs
```

通用导出保留原分、测量状态、答卷摘要、计分版本、最后答卷和历史尝试。官方输入分按未测来源题计零复现。复核上下界保留已测部分，未测实例按 0 至 100 取界。两个边界反映证据缺口，与抽样置信区间分开。活跃时间对并发区间取并集。引擎调用与答卷用量不能相加。没有生成标识的重复记录标为 unknown_repeat。

可选的 review.json 是数组。每条包含 resultId、originalAnswerSha256、reviewer、basis、evidenceSha256、kind。range 另填 low 与 high，offline_regrade 另填 score，new_answer 另填 score、generationId 和 newAnswerSha256，unmeasured 保留未知。导出核对原答摘要，外部复核证据由复核者提供并保管。任何复核都不覆盖原始记录。

办公导出按批次核对请求、执行、收据与裁判摘要，读取每次调用的终态。可选的 file-results.json 是办公成绩接口的完整响应，提供评分关联。没有可核实用量的调用保留 null，部分已知的汇总同时给出 missingUsage。服务错误不计模型分，超限单独列示。多终态或无终态任务见 ambiguousTasks。

自评输入为同题数组，每行包含 model、scenarioId、motherId、p 和所选事件的布尔值或 0/1。fullMarks 指分数为 100，fullSuccess 指逐项验证通过，pass 指通过任务门槛。缺失写 null。脚本取共同有效题，复用内核分箱，按母题成组配对抽样 10,000 次，种子为 20261216。区间表示前者减后者，包含零时不判显著。

开跑前按题包检查镜像和解释器。明确使用 sh 的任务跳过 Bash 检查。旧题允许 sh 时会提示缺少 Bash 的镜像及受影响题目，显式要求 shebang 支持的任务会拦截。不会更换冻结镜像。裁判预检区分额度、鉴权、限流和服务不可用。

## Offline export

With an existing 2.1.2 installation, configure `officeDataRoot` in `OFFICE_STORAGE.json`. Keep the parent releases. Run `python -B scripts/build_office_release_2_1_3.py`, then `python -B scripts/verify_office_2_1.py --suite formal-2.1.3` with the frozen Docker images available. The new release changes only the three slide-density verifiers.

Build the core package first. For confidence comparisons, supply an array of records with a shared scenario ID and family ID, one per model. Use a probability from 0 to 1. Set missing probabilities or labels to null. This example illustrates the input shape. Estimating intervals requires multiple families.

```json
[
  {"model":"A","scenarioId":"q1","motherId":"family1","p":0.9,"fullSuccess":false},
  {"model":"B","scenarioId":"q1","motherId":"family1","p":0.7,"fullSuccess":true}
]
```

Run `node scripts/paired-confidence.mjs panel.json fullSuccess` for 10,000 paired draws by family. Choose `fullMarks` or `pass` to compare those labels instead. Only shared valid pairs are included. Differences are reported as A minus B.

Use `node scripts/audit-evaluation.mjs DATABASE RUN_ID` for the read-only general ledger. For Office, save the full file-results API response and run `python -B scripts/audit_office_attempts.py --report file-results.json BATCH_ID`. Missing usage stays null. The report distinguishes provider failures from context exhaustion.
