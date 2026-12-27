# 办公文件题的增量修改与交卷

新启动的办公文件题默认提供 `inspect_files`、`edit_file` 和 `submit_file`，并在工具调用后保留接口返回的 `reasoning_content`。工具协议为 `office-workspace-v1`，历史策略和工具定义记在每题的 `request.json`。实际使用哪个工具由模型决定。与旧协议比较时请分批保存，不要向旧批次补入新协议答卷。

## 文件提交

1. 用 `inspect_files` 在当前题的 `/workspace` 下写入并验证独立脚本。对文件原始字节计算 SHA-256，例如 `import hashlib, pathlib; print(hashlib.sha256(pathlib.Path('/workspace/solve.py').read_bytes()).hexdigest())`。
2. 小修改可调用 `edit_file`，传入 `path`、`sha256`、`old_text` 和 `new_text`。文件须为相对路径的 UTF-8 Python 普通文件，最大 2 MiB，不能是链接。替换原文必须非空且只出现一次，换行符也须匹配。工具检查新版本 Python 语法，检查通过后原子替换并返回新哈希。用 `inspect_files` 复验功能。语法检查不能证明业务正确。
3. 验证后单独调用 `submit_file`，传入 `path`（例如 `solve.py`）和当前文件的完整小写 `sha256`。文件读取和编辑都在隔离容器里完成。成功提交立即结束作答，只封存指定脚本，不选择最新文件，不复制工作区输出物。版本冲突或无效路径会返回错误，可在剩余时间内核对并改正。工具不可用或进入强制交卷阶段时，仍可按原方式输出独立程序。
4. 文件提交的 `response.json` 包含原始文本和 `submission` 凭据。文本可以为空。以 `candidate.py` 为最终提交物，可将其 SHA-256 与 `submission.sha256` 和 `execution.json` 的 `candidateSha256` 比对。验收阶段沿用原程序执行器、容器、只读输入、输出接收、题目时限和评分规则。验收不挂载探索工作区。

## 历史思考

默认策略是 `keep_prior_assistant_reasoning`，兼容旧参数 `--keep-prior-tool-reasoning`。只有显式传入 `--omit-prior-tool-reasoning` 才省略前序工具轮的思考内容。两个参数冲突时拒绝启动。保留策略只能回传供应商已提供的思考，不能补出未返回的内容。

## 回归

在项目根目录运行 `node --test scripts/office-workspace.test.mjs` 和 `python -B scripts/test_office_workspace.py`。使用支持原生 TypeScript 的 Node.js。测试不调用模型。
