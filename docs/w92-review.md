# W92 逐卷凭证

当冻结题包返回 PENDING_EXACT_ANSWER_CERTIFICATE 时，保留未判状态。确认原始请求正常结束、输入保护完整后，将原始 content.txt 和独立复核记录交给离线工具。在仓库根目录运行以下命令，输出必须使用新目录。

```sh
node scripts/grade-w92-receipt.mjs content.txt review.json out-w92
```

review.json 由可信复核方独立提供。不得使用答卷自带裁决。reviewer 记录复核人或裁判模型，bindings 必须来自评阅时的文件快照。answerSHA、catalogSHA、documentsManifestSHA 对应原答卷、host/W92.catalog.json、public/documents.json 的 SHA-256。exactpublicSHA 以 task.json 和 evaluation.json 为键，documentTextHashes 以材料 ID 为键，值均为对应文件的 SHA-256 小写十六进制。

byFact 按目录列出全部 11 项，每项含 verdict 和 evidence。证据不足时 verdict 填 null。判错项另填 errorCategory。businessErrors 是由 causeId 和 affectedFacts 组成的数组，同一原因在同一组件内合并。secondaryIssues 单列次要问题。工具只绑定凭证并调用原评分器，不发起网络请求，不替复核方生成判定。grade.json 的 score 为空时仍属未判。仅按相同答卷和题目版本关联派生成绩，不回写原答卷。
