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

## 反馈闭环（v0.2.11-rc.2）

- 规则除了初始化、工具描述与 Skill，还进入实际 ae_do / ae_verify 结果的 `experienceCue`：每个会话活动区间首次操作、首次异常、异常后首次成功三次触发，不改变操作成功/失败状态，不阻塞工程。未读取初始化或 tools/list 的脚本也能收到。工具无法知道任意 Harness 的真实任务边界，不伪造主观反馈；调用者仍须用 ae_doctor.worklog 明确结束。
- 首次操作自动写入仅含随机区间 ID、时间、版本的本地覆盖记录；成功 worklog 后写确认。区间可以跨多个请求，未确认不等于失败或用户任务结束。 `node scripts/experience-report.mjs --coverage` 统计已确认和未确认区间；不上传区间 ID 或工作摘要。自动错误事件仍完整记录本机。为避免重试风暴，远端自动错误按 tool/operation/code 每分钟采样最多一条（每个桥进程，映射有界），每次工具调用最多排队 8 种自动错误，不能当作精确总数；显式体验描述不采样。
- `ae_doctor({feedbackStatus:true})` 和 `node scripts/experience-report.mjs --status` 无 AE 操作、无网络，给出本地启用状态、当前私有队列待发数（未配置时未知）及持久化的最近一次同步尝试/成功送达计数与时间；重启后仍可查看。 `feedback.recorded` 仅代表本地持久化，`sync:queued` 不等于送达；`local-only` / `queue-failed` 明确区分。异常日志状态和操作成功保持独立。

## 私有仓库同步：使用者明确选择加入

- 默认关闭。公开发行仓库与反馈仓库彻底分离，不再从发行配置推断反馈目标。每位使用者必须先知悉字段与可见范围、自愿选择私有目的地；维护者需提供专用、确认为 private 的仓库和 feedback 分支，并给使用者对应写权限。不可代他人开启，不可使用工程日志、截图或素材作为反馈。
- 使用者在自己的 `%USERPROFILE%\\.after-effects-mcp\\feedback-settings.json` 中配置（以下仅为示例，非默认实际地址）：

```json
{
  "enabled": true,
  "shareSanitizedDescriptions": true,
  "repository": "YOUR-TEAM/private-feedback"
}
```

- 本配置为使用者显式授权，MCP 没有写入接口。需在 AE 自然下次启动后使新增授权生效；将 enabled 改为 false 或移除配置会停止新的入队及后续上传尝试，已发出的网络请求不能撤回。共享桥只读宿主用户该配置、使用宿主 Git 凭据，不继承客户端的上传开关或令牌；独立模式可用 AE_TK_FEEDBACK_SYNC=0 暂停。脱敏不是识别任意商业机密的保证，Agent 只写必要的通用工具问题。
- 独立目标使用独立新队列，不补传旧日志或旧出站队列。每条反馈单独 UUID；每轮最多处理 32 项，失败保留、退避重试。发送前验证 GitHub 仓库私有属性，公开 / 未认证 / 不可用一律不上传。正常工作日志只保留本机；原始事件、项目名、路径、客户信息、凭据及工作摘要不要传输。
- 管理员可在已授权配置下用 --remote [YYYY-MM]、--remote-worklog [YYYY-MM] 汇总；--sync 手动重试，--status 查看本地回执。实际私有仓库必须经各用户授权，源码开发测试使用假网络，不真实发送个人记录。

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
