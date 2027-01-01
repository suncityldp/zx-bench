# 连续难度与升级说明

v0.4.5 的新评测使用 `continuous-d1-v1`。每道来源题的 D 介于 0 和 1 之间，表示同类模型在该题上预计损失的分数比例。D 为 0.35 表示预计平均失去 35 分，普通题基础权重为 1.35。原有的简单、中等、困难、对抗标签仍用于筛选和题库设计。

## 一道题怎样进入总分

1. 通用题先合并同一来源的执行分支。比如一题两个实例各得 60、100 分，该来源题得 80 分，只使用一次权重。910 道单实例和 65 道双实例共 975 道通用来源题。另有 60 道办公题。
2. 922 道通用题和全部 60 道办公题有完整同版数据。已校准普通题按 `1 + D` 计权，20 道长任务基础权重固定为 3。53 道证据不足的题仅有盲评暂估，计分仍用原基础权重 1、1.5、2、2.5。幻觉攻击 L1 到 L4 再依次乘 1、1.2、1.5、2。
3. 维度均分为来源题分数乘权重之和除以权重之和。智能体两类任务共用一个分母。十个通用维度的权重不变。含办公综合榜使用通用维度各自保留两位小数的分数和未提前舍入的办公分，通用占 92%，办公占 8%，最后保留两位小数。
4. 计分系数与验收规则分开。D 不改变单题原始得分、通过条件或缺测处理。固定分母榜的缺测零分不用于填补校准数据。随版本发布的 14 题验收修复另有版本号 `scoring14.20261231.1`。

## D 如何得到

- 实测部分 X 来自 11 个同版配置。先对同一家族配置求均值，再将五个家族等权平均，取百分制的平均失分。这样同系列配置数量不会决定其影响力。
- 盲评部分在三个隔离的同型号 Codex 会话中完成，评阅时只提供匿名题面和验收标准。盲评指数为两倍推理分加执行分和校验分，范围 0 到 12。用同维其他题组的平均失分和跨维度共享的非负斜率，把指数换算成预计失分 P，限制在 0 到 100 分。拟合时排除目标题及其所在阶段组。
- 训练中轮流留出整个家族，按预测失分的平方误差选融合比例。冻结值为 `D = (0.7824141869 × X + 0.2175858131 × P) / 100`。权重强度取 1。每个参评模型读取同一张表，新增作答不会改变 D。
- 这次校准包含部分得分。D 对应特定题版、评分器和校准样本，不能当作整题失败概率。少量分差仍可能受样本和验收门槛影响。执行条件发生变化后应使用独立家族复验，再发布新版本。

## 升级和核验

按 [README 部署步骤](../README.md#部署)安装。先备份数据库和办公工作目录。保留原始运行清单与回执，不要把历史答卷移入新批次。旧批次续跑沿用原难度口径。比较新版综合成绩时，请使用新建的通用全量评测和同一模型、同一端点的新版完整办公批次。历史记录仍可在原报告中查看。办公材料和镜像继续复用 v0.4.2 的资源。

[系数表](../packages/core/src/continuousTable.ts)每行给出来源 ID、D、是否完成校准、执行 ID 与题版指纹。通用题绑定执行题哈希，办公题绑定材料清单哈希。新题版与指纹不一致时停止绑定。通用题的 D 保存到运行快照，办公请求保存计分版本。公开包只含冻结系数和核验代码，不含个人评测记录。构建完成后可执行以下检查。

```sh
node scripts/freeze-runtime-source-snapshot.mjs
node scripts/release040/verify.mjs
pnpm test
```

## English

New v0.4.5 runs use `continuous-d1-v1`. D estimates the mean fraction of points lost, including partial credit. The original labels remain available for filtering. The 1,040 general instances represent 910 single-instance and 65 two-instance sources. Average variants first, then count the source once. Office adds 60 sources.

The frozen table covers 922 calibrated general and 60 calibrated Office sources. Ordinary calibrated sources have weight `1 + D`. Twenty long tasks retain weight 3 and 53 incomplete sources retain their original base weights. Multiply attack levels L1 through L4 by 1, 1.2, 1.5 and 2 respectively, once. The composite combines ten general dimensions at 92% and Office at 8%. Individual grader corrections for 14 tasks are separately versioned.

Eleven configurations were averaged within five model families, then equally across families. The resulting mean point loss X was blended with predicted point loss P from blinded task and acceptance-criteria reviews in three isolated Codex sessions. P excludes each target and its progressive group when fitting. Family holdouts determined the mixing ratio. The frozen estimate is `D = (0.7824141869 × X + 0.2175858131 × P) / 100`. It depends on the calibration population and grading conditions. It does not estimate the probability of total failure.

Back up the database and Office workspace before following the [deployment guide](../README.en.md#deploy). Existing results keep their original weighting. Start a new full general run and a compatible Office batch for a current composite. New submissions never update the [table](../packages/core/src/continuousTable.ts). Each entry lists source ID, D, calibration status and execution or Office manifest hashes. Run the three checks above after building.
