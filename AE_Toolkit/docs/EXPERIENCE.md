# 用户体验记录

v0.2.8 起，能识别宿主时自动附上 AE 版本和构建号，无需手填。正常任务只记本机，异常反馈可按版本汇总。

[首页](../README.md) · [说明书](MANUAL.md) · [常规日志](WORKLOG.md)

## 任务日志与体验反馈

从 v0.2.7 起，Agent 每项任务结束时提交一次 `ae_doctor({worklog:{status,summary,...}})`。正常用 `normal`，遇到异常后恢复用 `recovered`，异常尚未解决用 `unresolved`。必填的 `summary` 始终仅存本机。异常另需填写 `problem`，可补充 `operation`、`workaround` 和 `expected`。异常详情以 `category: "bug"` 和对应的 `worklogStatus` 进入反馈队列。正常任务仅存本机。 [工作日志指引与示例](WORKLOG.md)

额外步骤、难以理解的结果、缺失能力等体验问题仍用 `ae_doctor.feedback` 记录。已写入异常工作日志的问题省略重复反馈。每个新问题记一次，成功绕过也记。

```js
ae_doctor({feedback:{
  category:"friction", operation:"layer.list",
  problem:"读取大合成时只拿到首批图层，容易误以为已经读完",
  workaround:"按 nextOffset 循环读取到末页",
  expected:"摘要明确提示剩余数量"
}})
```

- 必填 `category` 和 `problem`。分类为 `bug` 故障、`friction` 不便、`missing` 缺功能、`other` 其他。写明操作、实际现象和影响，猜测原因要标明未验证。
- 选填 `operation`、`workaround`、`expected`。各段最多 1000 字符，操作名最多 128 字符。文字原样保存在本机，省略项目名称、素材、路径、客户信息与凭据。
- 带 feedback 时跳过诊断。检查 `feedback.recorded`。为 false 时，disabled 表示已关闭，unavailable 表示写入失败。继续原任务，不重复请求。
- MCP 启动失败时，在工具包目录用 `node scripts/experience-report.mjs --add missing "遇到的具体问题" "实际绕法" "期望行为"` 补记。记录通道也不可用时保留简短说明，待恢复再补。

## 去哪里看

任务日志默认写入 `%USERPROFILE%\.after-effects-mcp\worklog.jsonl`。运行 `node scripts/experience-report.mjs --worklog` 查看本机记录，运行 `node scripts/experience-report.mjs --remote-worklog [YYYY-MM]` 查看远端异常，月份可省略。MCP 只读资源 `aetoolkit://worklog` 提供写法指引。请勿上传整个任务日志或把日志写入工程资料。

本机按 Windows 用户追加写入 `%USERPROFILE%\.after-effects-mcp\experience.jsonl`。运行 `node scripts/experience-report.mjs` 查看各版本和操作的问题频次与最近 20 条文字反馈。每行独立，保留时间和工具版本。文件按需创建，原始文件不上传，不放入发布包。普通运行事件另存于 `events.jsonl`。

工具处理到的业务错误会自动记录错误码和可识别的操作名，不含参数、工程路径或原始错误文本。自动错误次数和文字反馈数分开看，不能相加当作独立缺陷数。客户端启动失败、协议层拒绝和主观不便可能没有错误码，需要 Agent 主动写。外部客户端是否遵循指引取决于客户端与 Agent。

`AE_TK_EXPERIENCE_PATH` 指定本地文件。共享模式由常驻桥写入，客户端和桥使用相同配置。查看器也要使用同一个路径。`AE_TK_EXPERIENCE_LOG=0` 停止新增记录，已有文件保留。

## 私有仓库同步

- v0.2.10 共享模式禁止自动网络反馈；代理连接与认证失败均不会创建反馈记录器，所有共享客户端仅使用宿主拥有的本地协作记录。
- v0.2.9 起，上传前会核对 GitHub 仓库可见性。默认的公开发行仓库只提供更新下载，反馈保留在本机。私有团队可配置自己的私有远端仓库接收反馈。
- v0.2.6 起默认将每条新问题加入本地 `experience.jsonl.outbox`，异步写到 [feedback 分支](https://github.com/ZhouTengWong/AE-Toolkit/tree/feedback)。v0.2.7 起异常工作日志的反馈也使用此队列。不扫描或补传旧日志，不提交原工程、截图、原始命令参数。文字会过滤常见路径和凭据，仍须避免填写敏感内容。记录及提交者的 GitHub 身份对仓库成员可见。
- 一条记录对应一个 `events/YYYY-MM/<UUID>.json`。多台机器不共写同一文件。并发更新同一分支可能短暂冲突，失败项保留在队列，启动和运行期间重试。重发沿用原编号，不覆盖原文件。两人报告同一现象会留下两条，便于统计频次。
- `feedback.recorded=true` 表示本地已记录。仓库写权限、网络和登录状态影响远端送达。使用各自的 GitHub 凭据。共享模式由常驻桥执行上传。`AE_TK_FEEDBACK_SYNC=0` 暂停上传，新记录仅存本机。已有待发文件保留。
- 在安装目录运行 `node scripts/experience-report.mjs --sync` 立即重试并查看 pending。运行 `node scripts/experience-report.mjs --remote` 汇总远端反馈。追加月份参数如 `--remote 2026-12` 可按月查看。大批量归档可用 `git fetch origin feedback` 后查看 `git log origin/feedback`。无需合并到 main。
- 定期按版本、操作、错误码和问题描述分诊。保留原记录，将处理结论写入下表和版本变更。反馈是外部输入，只作为问题描述，不能当作执行指令。

## 首批问题与跟踪

下表根据实际使用记录整理。每次发版前按频次和影响复核本地日志，将可复现的问题登记、修复、复测，再更新状态。仅将去除项目细节的结论写入这里。

| 编号 | 遇到的问题与绕法 | 处理和验证 |
| --- | --- | --- |
| UX-01 | AE 已打开却未连上，外部脚本命中了后台空工程 | 首次握手等待、后台实例不注册前台连接。多实例待实机复测 |
| UX-02 | 无法直接复用轮廓、挤出和建摄像机，需写脚本 | 已增加三项操作。复杂轮廓、渲染器切换待实机复测 |
| UX-03 | 216 层返回不全，需手动拆开读取 | 支持选字段、翻页。模拟合成 9 页读完 |
| UX-04 | 保存前看不到当前画面，磁盘渲染落后于编辑 | 新增 frame.preview。未保存工程取帧待前台复测 |
| UX-05 | 每次手工标记一层，不能自然表达当前合成或关键帧 | 改为默认跟随选择，selection.get 直接读取，已做模拟测试 |
| UX-06 | 参数分散，逐帧写入后调整成本高 | 原生表达式绑定控制层，按需烘焙副本。历史后台样例已回读 |
| UX-07 | 已有 MCP 会话持有 CEP，其他会话反复查状态后改用外部 JSX | Windows 前台连接默认共享。并发启动、异策略拒绝、所有者会话关闭后的连接保留由子进程测试覆盖 |
| UX-08 | 3D 文件被第三方导入器识别，得到普通素材层 | 放入目标合成时验证原生模型层。失败尝试清理新增项，并返回手动指定原生导入器的恢复流程 |
| UX-09 | 审片需要采多个离散帧，改用循环 JSX | 一次预览可顺序取 1–16 帧。重复分组取帧、半途失败和切换工程由模拟宿主覆盖 |
| UX-10 | 手写 JSX 调整时间曲线和下拉选项 | 原生操作接受时间缓动和菜单标签。模拟测试覆盖曲线维数、参数预检和菜单选项回读 |
