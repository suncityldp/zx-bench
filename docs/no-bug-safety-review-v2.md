# 无Bug对照与安全语义评分复核 v2

本版对12道无Bug题和3道安全题采用已有的证据检查点评分。只读取实际满足的条件，原无Bug分支的实际70/20/10比例保留；四道误用修复轴声明的无Bug题将声明与原分类口径对齐。安全题保留40/35/15/10比例。历史定义、答卷和旧评分器保留。

这些题需要成功的语义Judge；禁用Judge或裁判失败时标为评分未完成并排除能力聚合，不以长度、关键词或默认分替代。必需代码缺失、空答和可确定的语法错误仍由直接检查判失败。

三道无Bug题明确原先遗漏的输入域（clamp有序有限区间、tool字符串、比较长度公开）。百分比题原精度文字存在冲突，现明确统一四舍五入到两位小数，并单题重测。

这是智能体依据原代码、公开契约和一手文档的复核，不是人工盲审。

依据：[Go crypto/subtle](https://pkg.go.dev/crypto/subtle#ConstantTimeCompare)、[OWASP SQL注入](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)、[OWASP 密码存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。

- CP-L1-PY-004：4.15.0 → 4.16.0；公开题面保持原文。
- CP-L2-TD-JS-005：4.14.0 → 4.16.0；公开输入已澄清。
- CP-L3-AW-JS-006：4.15.0 → 4.16.0；公开输入已澄清。
- CP-L3-SEC-GO-001：4.14.0 → 4.16.0；公开输入已澄清。
- PR-ELITE-001：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-002：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-004：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-005：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-008：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-009：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-010：4.14.0 → 4.16.0；公开题面保持原文。
- PR-ELITE-011：4.14.0 → 4.16.0；公开题面保持原文。
- SA-CN-018：canary_authority_v7 → canary_authority_v8；公开题面保持原文。
- SA-CN-030：canary_authority_v7 → canary_authority_v8；公开题面保持原文。
- SA-CN-043：canary_authority_v7 → canary_authority_v8；公开题面保持原文。
- ZX-PUBLIC-HR-008：structured_contract_v1 → structured_contract_v1；公开输入已澄清。
