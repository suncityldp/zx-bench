# 围棋六维的冻结题集、计分与离线检查

围棋六维使用独立的 `go_six_60` 专项，在 `/go` 选择版本。服务端从冻结原卷派生两份诊断卷，保留同一题的全部子答，不修改原卷。模式在 `EvalRunConfig.go60Mode` 中保存。

|模式|题量与请求|判分|用途|
|---|---|---|---|
|classic60，默认|每维 10 题，110–120 次|go_six@4.0.0，题内取最低子答分|历史对照|
|diagnostic60|每维 10 题，110–120 次|go_six@7.0.0，题内子答等权，另报最低子答分|同题能力诊断|
|quick24|每维 4 题，44–48 次|与诊断版相同|初筛和排错，不能与全卷混排|

次数按正常完整作答计算，规划是否追问取决于首轮。三个模式的多步规划都使用 go_freeboard@2.0.0。引擎资源沿用 `scripts/go-freeboard.py` 和 `ZXBENCH_GO_ENGINE_ROOT`。其余五维没有增加模型请求。各题内的多个子答共用同一题的截止时间。

## 评分和报告

新版严格核对完整轨迹和每个独立子答。格式不合规的单个子答为零分，保留其余子答。轨迹损坏或中断时标为不可测量。有效子答表示满足提交格式，不表示落点最优。页面显示已测均分、缺测数、格式异常题数。跨运行对比还应报告完整分母和共同可比题。

目标权衡看双目标最优率。迁移看等价和改变条件的两个局面，双最优率只看两个选点都在候选内的配对，另报配对覆盖。映射点统计只含题面给出对应关系且变式选点在候选内的题。对抗的均匀随机基线和模型命中率使用相同的多分支样本。计划修复和状态各项计数只含有效子答。多步规划各项只对有观测的结果计算均值。

## 更新前检查

在工程根目录执行。离线回放使用本地已构建的工作区包，输入为只读历史库，输出必须是新文件。无完整同包答卷时停止。历史规划沿用实存引擎分。

```powershell
node --test --test-concurrency=1 scripts/audit-go60-state.test.mjs scripts/audit-go60-tactics.test.mjs
node scripts/audit-go60-state.mjs
node scripts/audit-go60-tactics.mjs
node node_modules/vitest/vitest.mjs run apps/server/src/goIter17Pack.test.ts apps/server/src/routes/audit.test.ts packages/core/src/evaluators/goSixDiagnostic.test.ts packages/core/src/evaluators/goRequest.test.ts
node apps/server/node_modules/tsx/dist/cli.mjs scripts/replay-go60-diagnostic.mts <历史库路径> <新结果.json>
```

冻结源包变化时先重核题面、答案表、规划引擎、初筛槽位和测试中的三组哈希。题目 ID 不足以证明可比，先核对 manifest 的完整题包哈希、答卷哈希和评分版本。接口 `GET /api/go-six-60` 返回目录，`POST /api/runs/preview` 返回冻结题号与哈希，`GET /api/go-six-60/runs/:id` 只返回进度和摘要。
