# ZxBench v0.3.0-rc.3

综合题库 973 道。下载本页的 `zxbench-0.3.0-rc.3.zip`，安装依赖后可运行其中 944 道，题干、输入材料和评分文件都在包内。其余 29 道由已有本机题包提供。Program 共 150 道，其中 60 道工程题替换了旧题。围棋 60 道从侧栏单独进入、单独计分。

## 新版亮点

- **能检查模型实际改好的工程。** Program 在 Docker 中给模型一个可操作的代码库。模型可以读代码、修改文件、调用工具，评分器检查提交的工程能否构建、运行并通过功能或性能要求。
- **办公按文件交付计分。** 新版综合榜把原来的工作流和多轮工具执行合为「智能体任务执行」，给办公保留 8% 权重。独立的办公文件专项 1.2 共 60 道。已有 1.1.1 的用户可下载本页的办公更新包，其中 24 道换成原创业务材料、工作文件和评分项。
- **能追到每次改分的依据。** 报告保留原题包和答卷，把重新作答、复评和最终采用的成绩分别记录。可以导出 PDF 或带校验值的公开汇总，核对 token 用量、停止原因和缺测原因。
- **围棋提供六项独立成绩。** 在「围棋」里可分别查看目标权衡、迁移、对抗推理、多步规划、计划修复和状态重建。

## 本次题库修订

29 道沿用外部题干或数据的题已整题替换，重新编写输入、参考答案和评分规则。另有 1 道权限审计改为档案修复室签批题，要求根据回避和委托记录判断十二笔交付能否放行，并给出两轮抽查的席位选择。报表重述题保留逐份答卷复核的评分方式，复核人逐项判定事实，系统按原权重算分。

## 修复

- 修正公开题库默认选题范围，完整本机题包仍可加载 973 道。多份独立交付的题目现在分别调用子题评分器，并保留每份交付的得分。
- 修复容器未启动、镜像不匹配或上游请求中断时产生无效成绩的问题。请求重试后的用量按实际调用记录。
- 修复流式请求取消后继续等待、Responses 多轮工具会话复用失效状态，以及旧版评分记录的小数精度问题。

## 部署

下载并解压主包。安装 Node.js 22.13+、pnpm 11.21、Python 3.12+ 和 Docker Linux 引擎，在解压目录执行：

```sh
python -m pip install -r data/execution/requirements.txt
pnpm install --frozen-lockfile
pnpm setup:env
pnpm db:push
pnpm build
pnpm --filter server start
```

另开终端执行 `pnpm bank:sync`，浏览器打开 <http://127.0.0.1:3001> 添加模型。运行全套公开题还需准备 Chromium、OpenSSL，依次执行 `pnpm runtime:prepare`、`pnpm runtime:program`、`pnpm runtime:scoring`。旧版升级前备份 SQLite 和服务端的 `.env`，使用数据库副本迁移。

[29 道题源替换与模型得分](https://github.com/suncityldp/zx-bench/blob/v0.3.0-rc.3/docs/question-origins-v0.3.md) · [围棋、办公和本机题包安装方法](https://github.com/suncityldp/zx-bench/blob/v0.3.0-rc.3/docs/install-optional-resources-v0.3.md)
