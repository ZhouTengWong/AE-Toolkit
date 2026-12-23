# P0 实机冒烟清单 · AE_Toolkit v0.2.1 on After Effects 27.0

> **版本提示（2026-11-26）**：本文是 **2026-11-25 / v0.2.1 历史快照**，正文数字与结论保留原样以便追溯。
> **当前事实**：v0.2.2；32 wire + 5 local = **37 ops**；**12 domains**；live E2E **45/45**；headless E2E **11/11**；`npm test` **67/67**；`qa-full` **74/0/7**、`--live` **80/0/3**。见 `README.md` §0、`CHANGELOG.md` v0.2.2 段、`docs/HEADLESS_TRANSPORT.md`、`docs/DIALOG_HANDLING.md`。


**目的**：把 11/11 离线验收的结论，升级（或否证）为「在 AE 27.0 里真的能用」。
**现状（2026-11-25 更新）**：**已完成**。`node scripts/live-e2e.mjs --full` 在真实 AE 27.0 (27.0x78, 中文界面) 上实跑 **41/41 PASS / 0 FAIL**；逐项结果、缺陷 a–g、撤销分组验证、已知行为见 `docs/LIVE_E2E_AE27.md`。本清单保留为**复现清单**，下文判据仍适用。
**预计**：约 15–20 分钟，需要用户在 AE GUI 内操作；headless CEP service 自动连接，**无需手动打开面板**。
**红线**：**不要**修改注册表 / BetaFeature gate，**不要**反编译或复用 `MCP Server.aex`、`dvamcp.dll`、`com.adobe.dva.ae.mcp`。

---

## 0. 前置

| 项 | 检查 |
|---|---|
| WorkBuddy | 在连接器管理页对 `ae-toolkit` 点 **Trust**，重启会话，使新的 `~/.workbuddy/mcp.json` 生效 |
| 旧 MCP | 确认旧的 `after-effects`（指向 `after-effects-mcp\start-mcp.cmd`）已不再加载，避免两个 server 抢 19728 |
| 工程 | 准备一个**副本** `.aep`（至少一个 comp、一个 solid 图层）；所有写操作只在副本上做 |
| 扩展 | `%APPDATA%\Adobe\CEP\extensions\com.aftereffectsmcp.bridge\` 已部署（含 `META-INF/signatures.xml`）；`bg.html` headless service 在 `ApplicationActivate` 时自动连接，状态面板**不需要手动打开**；部署目录中的 `.debug`（远程调试端口）已删除 |

## 1. 启动与菜单检查

1. 启动 **After Effects 2027 (27.0)**；headless service 扩展自动加载并外连 WS（`ae_status.connected=true`，实机 6s 内）。
2. `Window > Extensions` 只用于查看**状态面板**（`index.html` + `js/status-ui.js`），**不是连接前提**；面板找不到服务时会 `requestOpenExtension` 拉起服务。
   - 若 `ae_status.connected=false` 且服务未拉起 → **FAIL-A：CEP 在 27.0 不可用或自签被拒**，停止后续 AE 侧步骤，转第 11 节失败分支。
   - 若状态面板报签名错误 → 记录原文，仍属 FAIL-A（自签 `OS Trusted=false` 的结果）。

**回传**：AE 版本号（Help > About）、`ae_status` 连接状态、状态面板是否有报错文字。

## 2. 只读兼容探针

1. `File > Scripts > Run Script File…` 选择 `ae-side/AE27_PROBE.jsx`。
2. 记录它写出的 JSON（路径与字段见该文件头部注释）。
3. 判据：`app.version` 以 `27.` 开头；`$._aeMcp` 相关能力、CEP/UXP 环境字段无异常；脚本不弹模态框、不崩溃。

**回传**：探针输出全文（或文件路径），以及是否有弹窗。

## 3. 连接握手

1. 启动 AE 后 headless service 自动连接；状态面板可不打开。
2. 在 WorkBuddy 调用 `ae_status`。
   - `connection.connected === true`
   - `connection.afterEffects.version` 与 AE 实际版本一致
   - `connection.wireFeatures.ack === true` 且 `.idempotency === true`
   - `bridge.port === 19728`（或端口候选中的某个），`configPath` 指向 `~/.after-effects-mcp/config.json`
   - `toolkit.wireOperations === 32`、`localOperations === 5`、`version === "0.2.2"`

**回传**：`ae_status` 的完整 JSON。

## 4. 离线自检

调用 `ae_doctor`：`summary.FAIL === 0`、`UNKNOWN === 1`（只应是 `ae27_live_verification`），并记录 `es3_syntax_parse` / `wire_v2_ack` / `wire_v2_idempotency` / `local_op_handlers` 均为 PASS。

## 5. 只读操作（零风险）

```
ae_do({ operations: [
  { op: "project.info", args: {} },
  { op: "comp.list", args: { limit: 10 } },
  { op: "layer.list", args: { compId: <真实ID> } }
], batch: false })
```

判据：`ok === true`；`comp.list` 返回副本工程里的真实 comp；`stats.p95Ms` 有数值；`~/.after-effects-mcp/events.jsonl` 出现 3 行记录。

## 6. 写入 + **单步 undo**（最关键）

> 这是离线 fake AE client **证明不了**的一条：batch 的 N 个修改在 AE 里是否真的只占 1 个 undo step。**2026-11-25 实机已验证 PASS**：`L6_batch_write` 3 个写操作 `undoGroups=1`，在 AE 中用 `executeCommand(16)` 逐步撤销确认为恰好 1 步（`docs/LIVE_E2E_AE27.md` §4）。

1. `ae_do({ operations: [{op:"project.info",args:{}}], dryRun:true })` 先看计划。
2. 在副本工程执行：
```
ae_do({ operations: [
  { op: "layer.createSolid", args: { compId: <ID>, color:[1,0,0], name:"TK_PROBE", width:100, height:100 } },
  { op: "layer.update",      args: { compId: <ID>, layerIndex:1, adjustmentLayer:true } }
], batch:true, snapshot:true, idempotencyKey:"LIVE-P0-1" })
```
3. 判据：
   - `ok === true`、`undoGroups === 1`、`idempotencyKey === "LIVE-P0-1"`
   - `recovery.ok === true`（若工程已保存）；若为 `UNSAVED_PROJECT` 先 `project.save` 再重试
   - AE 里确实出现 `TK_PROBE` 图层且为 adjustment layer
4. **按一次 `Ctrl+Z`**：两个修改应一起撤销。若只撤销一个 → **FAIL-B：undo 分组不生效**。
5. 用 `ae_verify` 读回 `layer.list`，确认图层数回到修改前。

**回传**：`ae_do` 结果 JSON、`Ctrl+Z` 前后的图层数、`ae_verify` 的 `changed`/`diff`。

## 7. v0.2 新能力抽查（在副本上）

| 命令 | 期望 | 说明 |
|---|---|---|
| `effect.list` | 返回数组（可为空） | 验证 `ADBE Effect Parade` 可访问 |
| `effect.add`（matchName `ADBE Gaussian Blur 2`） | 返回 `effectIndex` | 若 `UNKNOWN_EFFECT` 说明 matchName 在 27.0 变了，记录即可，不算整体失败 |
| `marker.add`（`time:1`, `comment:"TK"`）→ `marker.list` | 能读回 | 验证 `MarkerValue` |
| `audio.waveform`（任一本地 PCM WAV） | 返回 `frames/peak/rms` | 本地 op，**AE 未连接也应可用** |
| `render.status`（无 jobId） | `{jobs:[…]}` | 本地 op |
| `preset.find`（**可省略 `path`**） | 返回列表（默认递归搜索 AE 内置 Presets + 用户 Presets）或 `PRESET_DIR_NOT_FOUND` | 结构化错误即算正常；实机 `E14a_preset.find(default dirs)` PASS |

## 8. 可选：实机 ack / 幂等 / 异步渲染

- **phase**：对某个耗时 op 设 `timeoutMs: 300`，已部署的 v0.2 面板声明了 `ack`，预期 `error.details.phase === "RUNNING"`（面板已拾取）或 `NOT_PICKED_UP`（未确认拾取）。若仍是 `UNKNOWN`，说明面板代码未升级到 v0.2 或 hello 能力协商未生效，应回查 `ae_status.connection.wireFeatures`。
- **幂等**：用同一个 `idempotencyKey` 连续调用两次 `marker.add`，第二次应返回 `idempotentReplay` 相关信号或至少不产生重复 marker；`ae_status.stats.replayed` 可观察（注意：replay 发生在 AE 侧，服务端只在响应带 `idempotentReplay` 时计数）。
- **异步渲染**：`render.startAsync` 是 `destructive` 操作，**必须带 `confirm:true`**（否则返回 `CONFIRMATION_REQUIRED`）；给副本 `.aep` + 短帧范围（如 1–5 帧）+ 输出路径，`render.status` 轮询到 `exited` 且 `exitCode === 0`，检查输出文件存在。`aerender` 渲染的是**已保存**工程，先用 `project.save`。

## 9. 判据汇总

> **2026-11-25 实机结论：PASS（41/41）** —— `scripts/live-e2e.mjs --full` 已覆盖连接、只读、写入、单步 undo、effect/marker/preset/expression、快照、异步渲染与策略拒绝，详见 `docs/LIVE_E2E_AE27.md`。下表保留为复现时的判定规则。

| 结论 | 条件 |
|---|---|
| **PASS（可写「AE 27.0 实机通过」）** | 第 1 节面板可见 + 第 3 节连接成功 + 第 5 节只读正确 + **第 6 节单步 undo 成立** + 第 7 节无崩溃 |
| **PARTIAL** | 连接与只读 OK，但 undo / effects / markers 中至少一项异常 → 只写「连接与状态读回已验证」，其余标 FAIL |
| **FAIL-A** | CEP 扩展无法加载（签名/菜单/CSXS）→ 需转 UXP 路线或改用 PlayerDebugMode（但后者在本机受安全策略限制） |
| **FAIL-B** | bridge 连上但 undo 分组或 DOM 行为不符 → 修 `host.jsx`，重新签名部署再测 |

## 10. 回传字段清单

```
AE version / build
Window > Extensions 是否列出面板（截图或文字）
AE27_PROBE.jsx 输出全文
ae_status 完整 JSON
ae_doctor summary + 失败项 id
第 6 节 ae_do 结果 JSON、Ctrl+Z 前后图层数、ae_verify diff
第 7 节各命令的 error.code（若有）
events.jsonl 最后 10 行（可选，注意脱敏）
```

## 11. 失败分支（不要绕红线）

- 服务未自动连接 / 状态面板报错 → 先记录 CEP 报错原文与 `ae_status`；**不要**去改注册表或 Adobe 官方 MCP 的 gate。本机 `PlayerDebugMode=1` 已存在于 HKCU `CSXS.5-20`。
- 自签被拒 → 可选路径是让玩家手动安装 `.zxp` 并确认发行者，或从 Adobe 获取可信证书；本机 `reg.exe` 被拦截，未做任何注册表写入。本机 AE 27.0 已实际接受该自签包（实机 41/41 PASS），但**不代表其它宿主**。
- 连接失败 → 按 `skills/ae-bridge-doctor/SKILL.md` 顺序：`ae_status` → `ae_doctor` → 配置文件 → 面板 → 端口 → 版本探针。
- 任何一步出现 AE 崩溃 → 停止，保存 AE 崩溃日志与探针输出，不再继续写操作。
