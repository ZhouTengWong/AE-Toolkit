---
name: ae-safe-editing
description: 在 After Effects 中批量编辑图层、效果或关键帧、处理部分失败和重试、发起异步渲染时使用。按当前工程和用户已授权的目标执行，避免重复操作。
license: MIT
---

# AE Toolkit 编辑和重试

每项 AE Toolkit 任务结束后调用一次 `ae_doctor({worklog:{status,summary,...}})`。状态用 `normal`、`recovered` 或 `unresolved`。`summary` 必填且仅存本机。两种异常状态还需填写 `problem`，异常详情进入现有反馈队列。已记录的异常省略重复反馈。不便和缺失功能仍用 `ae_doctor.feedback` 单独记录。请勿上传整个日志或把日志写入工程资料。参见只读资源 `aetoolkit://worklog` 或 [工作日志指引](../../docs/WORKLOG.md)。

提交体验反馈后检查 `feedback.recorded`。记录省略工程内容和凭据。 [体验记录](../../docs/EXPERIENCE.md)

## 日常协作

面板「AI 协作」默认跟随当前选择，没有跟随开关，无需手动标记。通过 `ae_do({operations:[{op:"selection.get"}]})` 或 `ae_verify({reads:[{op:"selection.get"}]})` 主动读取；`ae_status` 不再返回 `marker`。当前合成与选中层分开呈现，按用户自然语言确定作用范围。任务开始后保留目标合成和图层 ID，选择变化不改变进行中任务的对象；索引变化时按 ID 定位当前索引。

1. 按用户指定的工程、合成和图层工作。缺少目标信息时通过 `project.info`、`layer.list` 或 `property.get` 自行定位，复用已读到的 ID。收到 `PROJECT_CHANGED` 时重新定位，仍有多个可能目标才询问。
2. 常规调整直接执行，`dryRun:true` 仅用于按需离线检查。已明确授权的操作需要 `confirm:true` 时由调用端设置，无需用户重复确认。日常编辑保持用户原有保存习惯。
3. 将关联的宿主修改合并为一次 `batch:true`，便于一次撤销。纯读取不产生撤销记录。`batchSafe:false` 的操作单独执行。本地操作用 `batch:false`，不要放进宿主批次。
4. 失败时检查 `appliedOps`、`failedOps`、`skippedOps` 和 `outcomeUnknown`，回读受影响的字段。修正参数或只执行剩余步骤时使用新键。原样重试复用同一个 `idempotencyKey`，前台宿主进程保留最近 128 条回执。

协议见 `../ae-toolkit/references/wire-contract.md`，ES3 细节见 `../ae-toolkit/references/extendscript-es3.md`。

## 超时后（v0.2 关键，别盲目重试）

- **超时后不要盲目重试**。先看 `AE_TIMEOUT` 的 `details.phase`：
  - `NOT_PICKED_UP`：AE 未确认拾取，可能未执行但**不是证据**；
  - `RUNNING`：已确认拾取，**可能已执行**，禁止盲目重跑；
  - `UNKNOWN`：peer 无 ack 能力（wire v1），无法区分未拾取与仍在跑。
- 统一处置：**复用同一个 `idempotencyKey` + `ae_verify` 回读**再决定；配合 `ae_status.stats` 与 `~/.after-effects-mcp/events.jsonl` 看 `phase` / `replayed`。
- `idempotentReplay:true` 只是**幂等重放**（同一编辑不二次应用），**不是验收、不证明状态正确**；超时也**不等于**「未执行」。
- 这不是事务：失败时脚本 / batch 里错误行之前的操作**已生效且不自动回滚**，读结构化错误里的 `code` / `line` / `fileName`，用 read-back（或 diff）查清落地了什么。

## `snapshot:true` 的正确用法（不是事务、不自动回滚）

- `ae_do` 的 `snapshot`（默认 false）：**仅当存在写操作**时，写前把**磁盘上已保存的** `.aep` 复制到 `_work/snapshots/`，返回 `recoveryId`（T30）。也可单独用 `project.snapshot`（local op）。
- **只含磁盘状态**：最后一次 `project.save` 的文件；**不含 AE 未保存的内存改动**；未保存工程返回 `{ok:false, reason:'UNSAVED_PROJECT'}`（T33）。无需为日常编辑创建快照。
- **不是事务、不是 checkpoint、不自动回滚**（G2）：恢复要**人工**用 AE 打开那个快照文件；`recoveryId` 只是文件名，没有任何自动恢复链。`idempotencyKey` 同样只是重放保护，不是恢复点。
- **v0.2 仍无 checkpoint / 自动 recovery**：未实现 `ae_checkpoint`、快照克隆回滚、跨工具事务级回滚；`registry.json` 的 `capabilityGaps` 也未把回滚列为已实现能力。

## 拒绝后的处理（硬红线）

- `UNKNOWN_OPERATION` / `READONLY_MODE` / `DOMAIN_BLOCKED` / `RAW_SCRIPT_DISABLED` / `CONFIRMATION_REQUIRED` / `BATCH_FORBIDDEN` / `LOCAL_BATCH_MIXED` / `TOO_MANY_OPERATIONS` 都是**最终结论**。
- **不得换工具绕过**：不用 `script.execute` 顶替被禁 op、不拆分 batch 规避、不改 `AE_TK_*` 环境变量、不直接写文件 / eval。
- 一行上报拒绝原因并停在该动作；需要放宽策略时**由用户显式决定**。
- 决策顺序取自 `surehand-mcp/skills/surehand-ae/SKILL.md`（MIT ©2026 Ron Yitzhaki）的 Permissions 段，为**改写复用**。

## 保存与渲染纪律（v0.2 异步）

- 保存用 `project.save`（可给绝对路径 `.aep` / `.aepx`）；**不要让只读工具隐式建目录 / 覆盖文件**。渲染读取磁盘工程。
- **渲染用 `render.startAsync`（local op）替代阻塞的 `render.start`**：
  - 它是 `destructive`，**需 `confirm:true`**，`batchSafe:false`、**不能放入 batch**；拉起 `aerender.exe` 非阻塞子进程，返回 `jobId`，用 `render.status`（local op）轮询 status / exitCode / logTail。
  - **渲染的是已保存工程文件，不是 AE 未保存的内存改动**（`local.ts` 的 boundary 明载）；仅在需要带入最新修改时更新磁盘工程，`projectPath` 必须是存在的绝对路径，否则 `PROJECT_FILE_NOT_FOUND`；找不到 exe 则 `AERENDER_NOT_FOUND`（设 `AE_TK_AERENDER` 或传 `aerenderPath`）。
  - local op **不经过 WebSocket、AE 未连接也能用**；但别和 wire op 混进同一 host batch。
- 不要在 `script.execute` 里调 `app.project.renderQueue.render()`：会阻塞 AE 与 bridge、超时后渲染仍在跑且不可中止。`render.start`（wire op）仍保留给 legacy peer，但会阻塞 AE UI。
- 输出路径 / 模板：确认目标文件与 `OutputModule` 模板已存在；`OutputModule.setSettings` 的 Format / Channels / Depth / Color **只读**，脚本改不了，需在 UI 预建模板（见 `extendscript-es3.md`）。
- 每次写后 **read-back**：`ae_verify` 只做状态回读 + baseline JSON diff，**显式告知用户「视觉语义验收未实现」**（G1）；`audio.waveform` 只是本地 PCM WAV 波形诊断，不是视觉验收。

## 结构化错误载荷

- 统一 `{ code, message, details? }`（`errors.ts` 的 `normalizeError`）：`ToolkitError` / `BridgeError` 保 code + details，其余归 `INTERNAL_ERROR`。
- AE 侧 response 的 `error` 还带 `line` / `fileName`（`host.jsx`）；失败先读 `error.code`，再按上表处置。
- 超时 `details` 含 `{ operation, timeoutMs, phase: NOT_PICKED_UP | RUNNING | UNKNOWN, idempotencyKey, hint }`；三态都**不能**当作「命令未执行」的证明。

## 能力回退清单（7 条，指向 `registry.json`）

- 需要某能力但 `ae_catalog` 查不到 → 读 `core/registry.json` 的 **`capabilityGaps`（7 条）**与 **`removed`**（淘汰项），按 `workaround` 回退，别自己造 op：
  - `effect.list/add/remove/setParam`、`preset.find/apply`、`marker.list/add`、`audio.waveform`：**前 4 条已 PORTED v0.2 且已在 AE 27.0 实机 E2E 抽查通过**（WAV 为 local-only、offline tested）—— 用规范 op 名，别再用 `script.execute` 补；`preset.find` 的 `path` 可省略（默认递归搜索内置/用户 Presets）。
  - **`effect` 参数时间关键帧**：**NOT PORTED**（新增第 7 条）—— `effect.setParam` 只 `setValue`、不 `setValueAtTime`；可用 `property.keyframes` 显式指 effect 子属性路径。
  - `get_docs` / `get-help`：**REPLACED** → 用 `ae_catalog` + `skills/*/references/*.md` 渐进式披露。
  - `visual semantic verification`：**NOT IMPLEMENTED (G1)** → 见 `verification-contract.md`。
- **不要**用 `script.execute` 去补 NOT PORTED 的能力来绕过策略闸门；拒绝即停止。

## 证据引用

- `_work/smoke-results.json`：T11 dryRun 不执行、T12 batch 一个 undo group、T14 `UNKNOWN_OPERATION`、T15 `RAW_SCRIPT_DISABLED`、T16 `CONFIRMATION_REQUIRED`、T17 `BATCH_FORBIDDEN`、T25/T26 幂等键与重放、T30 磁盘快照、T32 `LOCAL_BATCH_MIXED`、T33 未保存工程边界。
- `_work/policy-results.json`：P01 `READONLY_MODE` 拦写、P02 readonly 下 `ae_catalog` 仍可用。
- `_work/verify-results.json`：**11/11 验收 PASS**、断言 **50/50**（smoke 35 + policy 6 + host.jsx VM 9）、13 repos / 0 license problems、签名包 verify 通过（自签 `OS Trusted=false`）；boundary 全 **OFFLINE / VM-simulated**；真实 AE 27.0 实机 E2E **45/45 PASS** 另见 `docs/LIVE_E2E_AE27.md`。
- 运行时 `Fansist/MCP@9f4e095`（MIT）；v0.2 新 op 的 API 形态参考 `surehand-mcp`（MIT）但代码独立编写；ES3 / 踩坑来源 `ae-ai-starter/AGENTS.md`（MIT ©2026 Randy Counsman）与 `engine-room-mcp`（MIT ©2026 Engine Room），均改写非复制；无 Adobe 官方二进制。
