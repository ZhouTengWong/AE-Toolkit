---
name: ae-toolkit
description: 通过 AE Toolkit MCP 的 5 个 facade 工具在 Adobe After Effects 中读工程、编辑 comp/layer/property、操作 effect/preset/marker 与 render queue、做本地异步渲染/波形/快照并做状态回读；用于任何 AE / .aep 自动化任务（只读探查、批量写入、渲染、连接排障）的第一步决策入口。
license: MIT
---

# AE Toolkit 协作编辑

每项 AE Toolkit 任务结束后调用一次 `ae_doctor({worklog:{status,summary,...}})`。状态用 `normal`、`recovered` 或 `unresolved`。`summary` 必填且仅存本机。两种异常状态还需填写 `problem`，异常详情进入现有反馈队列。已记录的异常省略重复反馈。不便和缺失功能仍用 `ae_doctor.feedback` 单独记录。请勿上传整个日志或把日志写入工程资料。参见只读资源 `aetoolkit://worklog` 或 [工作日志指引](../../docs/WORKLOG.md)。

提交体验反馈后检查 `feedback.recorded`。记录省略工程内容和凭据。 [体验记录](../../docs/EXPERIENCE.md)

v0.2.7 保留 `ae_status`、`ae_catalog`、`ae_do`、`ae_verify`、`ae_doctor` 五个工具，共 44 条宿主操作和 6 条本地操作。协议、ES3 与验收细节按需读 `references/`。

## 定位目标

- 首次连接可读 `ae_status`。`transport.sessionProject` 是本会话的目标，`resolvedProject` 是共享桥最近一次观测。未命名工程的路径可以为空，实例标识仍有效。连续编辑复用已知上下文，无需反复核对路径或要求用户保存。
- 遇到 `PROJECT_CHANGED`，自行读取 `project.info` 和相关对象，按原任务重新定位。只在仍无法唯一确定目标时询问用户。切换工程后不要沿用旧工程的对象 ID。
- `auto` 只走前台，首次命令最多等待 2 秒完成 CEP 握手。未连接时用 `ae_doctor` 定位问题。只有明确的后台任务才用 `headless`。不要用 `AfterFX -r` 探查当前窗口，多实例时该命令无法指定目标进程。
- [ ] 用 `ae_catalog` 发现 op，**禁止猜名字**。筛选 `domain` / `query`（≤200 字符子串）；**默认只返回精简摘要（不含 params），要参数列表传 `includeParams:true`**，`includeProvenance:true` 加 replaces + provenance。
- [ ] Read before write：先用 read op（`project.info` / `project.items` / `comp.get` / `layer.list` / `property.get` / `effect.list`）拿真实 `compId` / `layerIndex` / `propertyPath` / `matchName`，再写。`propertyPath` 可为**数组**或 `"Group/Prop"` / `"Group>Prop"` **字符串**（数字段亦可）；推荐 ADBE `matchName`，内置英文别名表 `PROP_ALIAS` 解决中文界面英文显示名失效。
- 面板「AI 协作」默认跟随当前选择，没有跟随开关，无需手动标记。通过 `ae_do({operations:[{op:"selection.get"}]})` 或 `ae_verify({reads:[{op:"selection.get"}]})` 主动读取；`ae_status` 不再返回 `marker`。当前合成与选中层分开呈现，按用户自然语言确定作用范围。任务开始后保留目标合成和图层 ID，选择变化不改变进行中任务的对象；索引变化时按 ID 定位当前索引。
- 选择结果字段见 `references/wire-contract.md`；目标 ID 失效时重新定位，仍有歧义再询问。
- 大合成用 `layer.list` 的操作参数 `limit` 和 `fields` 控制每页，按返回的 `nextOffset` 续读。超过 25 层时会默认分页。

## 原生程序化动画

1. 用 `layer.createShape` 创建 `ellipse` 或 `rectangle`，或用 `layer.createOutline` 按贝塞尔顶点、源路径或当前选中的一条路径创建闭合形状。用 `layer.extrude` 设厚度，切换渲染器会影响整个合成。用 `layer.createCamera` 创建双节点摄像机，使用返回的层 ID 给位置和兴趣点打关键帧。
   导入模型遇到 `NATIVE_3D_IMPORTER_REQUIRED` 时，检查 `cleanupFailed`，先找工程中可复用的同一原生素材。需要重新导入且具备桌面操作能力时，由 Agent 在已授权的目标 AE 窗口选择原生 3D 格式，再用 `project.items` 定位新增素材，调用 `layer.addItem` 并设置 `requireNative3D:true`。无法唯一定位窗口或识别原生格式时，说明阻塞原因。
2. 用 `motion.rig` 创建命名控制层。传入 `compId`、`name`、`controls` 和 `bindings`。控件例子为 `{"name":"Speed","type":"slider","value":90}`。另支持 `angle`、`checkbox`、`point`（二维）和 `color`（RGBA）。绑定例子为 `{"layerId":42,"propertyPath":"Transform/Rotation","expression":"time*thisComp.layer('CTRL').effect('Speed')(1)"}`，其中 42 和 CTRL 要换成实际 ID 和控制层名。拒绝覆盖已有表达式。AE 22+ 支持图层 ID。
3. 返修用 `property.set` 或 `property.keyframes` 指向控制层的 `["Effects","Speed",1]`。用 `property.get` 按时间回读属性。用 `ae_do` 单独调用 `frame.preview`，检查当前工程的 PNG。要从已保存工程走渲染输出时，用 `frame.capture` 指定合成、帧号、输出路径和图像 `outputModuleTemplate`，再轮询 `render.status`。
4. 需要烘焙时，向 `property.bake` 传入 `compId` 和 `targets:[{layerId,propertyPath}]`。仅在新合成副本中禁用目标表达式、替换该属性全部关键帧。默认逐帧采样整个合成，可传零基 `startFrame`、`endFrame`（含上界）、`stepFrames`。未采到的区间外保持首末值。单次上限 100000 个属性样本。核对 `properties`、`skipped`、`keyframes` 和副本 ID，再对照源合成同帧预览。

## Editing（`ae_do` 单一写入口）

- 常规操作直接执行。需要离线检查一组参数时可选 `dryRun:true`，检查操作名、策略和静态参数。对象是否存在须通过 AE 回读。
- 批次中断时看 `appliedOps`、`failedOps`、`skippedOps` 和 `outcomeUnknown`。先回读不确定的步骤。仅原样重试复用同一个 `idempotencyKey`，调整参数或补做剩余步骤使用新键。宿主进程保留最近 128 条回执。
- 相关修改用 `batch:true`：N ops → 1 个 `batch.execute` → **1 undo step**（不跨脚本边界，见 `references/extendscript-es3.md` F1）。
- **一次需求一次撤销**：用户一句需求 → 助手优先用**一个 `batch.execute`** 打包执行，**不顺手连发多个 `ae_do`**（复用上方 `batch:true` 规则，一次 Ctrl+Z 全退）；但 batch **非事务**、`atomic` 只是 best-effort undo、部分失败不整体回滚，失败后如实报告哪些 op 已生效。执行时保留目标 `layer.id`，再用当前 `index` 寻址。
- **`snapshot:true`**（默认 false）：写前把**已保存的** `.aep` 复制到 `_work/snapshots/`，返回 `recoveryId`。**只是磁盘副本**：不含未保存的内存改动、**不自动回滚**、不是事务；恢复要人工打开该文件。
- destructive（`layer.delete` / `effect.remove` / `render.start` / `render.startAsync` / `script.execute`）由调用端对用户已授权的操作直接携带 `confirm:true`，无需再次询问。
- **`render.startAsync` 替代阻塞的 `render.start`**：它是 local op，需 `confirm:true`，异步拉起 `aerender.exe`，用 `render.status` 轮询 `jobId`；渲染读取指定的磁盘工程。仅在需要包含未保存修改时更新工程文件。
- `script.execute` 默认 `RAW_SCRIPT_DISABLED`（需 `AE_TK_ALLOW_RAW_SCRIPT=1` 且 `confirm:true`）；不要为绕开策略而启用 raw eval。
- **本地操作单独执行。未指定路径的 project.snapshot 需要查询当前工程**：policy 先 `BATCH_FORBIDDEN` 拦截，另有 `LOCAL_BATCH_MIXED` 纵深防御 → 用 `batch:false` 分开调用。
- `batch` 内禁止 `batchSafe:false` 的 op（`render.start` / `render.startAsync` / `batch.execute` / `script.execute` 等）→ `BATCH_FORBIDDEN`。单次 `operations` ≤ `AE_TK_MAX_OPS`（默认 100）；超时可用 `timeoutMs`（100–600000）。

### 策略 / 结构化错误码速查

| code | 触发 | 处置 |
|---|---|---|
| `UNKNOWN_OPERATION` | op 名不在 registry 中 | `ae_catalog` 查规范名，禁止猜 |
| `READONLY_MODE` | `AE_TK_READONLY=1` 拦截非 read | 只读会话；写操作需用户关闭 readonly |
| `DOMAIN_BLOCKED` | domain 不在 `AE_TK_ALLOW_DOMAINS` | 检查 domain 白名单 |
| `RAW_SCRIPT_DISABLED` | `script.execute` 未开 raw 开关 | 保持默认关闭，别换别的方式 eval |
| `CONFIRMATION_REQUIRED` | destructive 未带 `confirm:true` | 显式 `confirm:true` |
| `BATCH_FORBIDDEN` | `batchSafe:false` 的 op 放进 batch（含 local op 先被此码拦） | 拆出来单独执行 |
| `LOCAL_BATCH_MIXED` | local + wire op 混进同一 host batch 的纵深防御 | `batch:false` 分开调用，local 单独跑 |
| `TOO_MANY_OPERATIONS` | 超过 `AE_TK_MAX_OPS` | 拆分调用 |
| `AE_NOT_CONNECTED` | 在最多 2 秒的等待内未完成 CEP 握手 | 查看「窗口 > 扩展 > 帧伴 FrameMate」及 `ae_status`，必要时转 `ae-bridge-doctor` |
| `AE_TIMEOUT` | 超 `requestTimeoutMs` | 看 `details.phase`：`NOT_PICKED_UP` / `RUNNING` / `UNKNOWN`；**勿盲目重试**，复用同一 `idempotencyKey` + `ae_verify` 回读（见 `wire-contract.md`） |

## Verify every edit（明确边界）

- `ae_verify` **只做状态回读 + baseline JSON diff**：读只读 op → snapshot → `diffJson` 递归 diff，**不是视觉验收**。也可回读 local op。
- 仅在涉及画面验收时说明状态回读无法判断视觉效果（`semanticVerification.supported=false`，G1）。`audio.waveform` 只是本地 PCM WAV 波形诊断，`idempotentReplay` 只是幂等重放，二者都不是验收。
- **7 条 capabilityGaps**（`registry.json`）：effects / presets / markers / WAV 波形 **4 条已 PORTED v0.2 且 AE 27.0 实机 E2E 抽查通过**（WAV 为 local-only、offline tested）；`get_docs/get-help` **REPLACED**（ae_catalog + references）；**新增第 7 条**「effect 参数时间关键帧 **NOT PORTED**」（`effect.setParam` 只 `setValue`，不 `setValueAtTime`）；`visual semantic verification` **NOT IMPLEMENTED (G1)**。
- 三大缺口（细节见 `references/verification-contract.md`）：
  - **G1** 视觉 / 语义验收无通用件；surehand 像素证明、aftr FFmpeg 闭环均为局部实现且需人工定判据。
  - **G2** 跨工具事务级回滚无实现；undo group 仅在单 AE 进程内有效，不跨脚本边界；`snapshot` + 幂等键都不是回滚。
  - **G3** 静默失败（不抛错、返回值与成功一致）必须靠 read-back 发现。
- `interrupted` ≠ 幂等：只防意外重跑，不保证原子性或完整回滚。

## Failure（不要瞎猜）

- 连接 / 鉴权 / 端口 / 配置类故障 → `ae-bridge-doctor`（查 `ae_status.stats` 与 `~/.after-effects-mcp/events.jsonl`）。
- 其余先 `ae_doctor`：离线自检，逐项 `PASS` / `FAIL` / `UNKNOWN`。v0.2 检查含 `config_file`、`port_election`、`registry_invariants`、`host_wire_parity`、`undo_group_present`、**`es3_syntax_parse` / `wire_v2_ack` / `wire_v2_idempotency` / `local_op_handlers` / `bridge_telemetry`**、`ae_side_assets`、`adobe_binaries_absent`、`raw_script_default_off`、`upstream_license_gate`、`ae27_probe_asset`、`host_live_verification`。T06 实测 `PASS=15 FAIL=0 UNKNOWN=1`。
- **`host_live_verification` 在 `ae_doctor` 里仍恒为 UNKNOWN**（该检查是离线自检项，不读取外部实机日志）；真实 AE 27.0 实机证据由 `scripts/live-e2e.mjs --full` 单独产出（45/45 PASS，`docs/LIVE_E2E_AE27.md`），并由 `qa-full.mjs` 的 `C9.7_live_e2e_results` 校验。`ae_doctor` 不连 AE 也能跑。

## References 索引（按需加载，不要一次全读）

| 文件 | 何时读 |
|---|---|
| `references/wire-contract.md` | 需要连接拓扑、配置、握手、超时状态、错误格式和操作参数时 |
| `references/extendscript-es3.md` | 写或审查 `script.execute` 的 ExtendScript、排查 `property()` 返回 null / undo group / OutputModule / v0.2 ES3 陷阱时 |
| `references/verification-contract.md` | 设计验收流程、需要 7 条 gap、G1/G2/G3 边界与 T18/T19/T22–T35、H01–H09 可复现步骤时 |
| `references/ae27-compat.md` | 被问及 AE 27.0 兼容性、CEP 部署/EOL、要跑 `AE27_PROBE.jsx`、判断 PASS/FAIL/UNKNOWN 时 |

## 来源与证据（改写，非整段复制）

- 结构参考 `surehand-mcp/skills/surehand-ae/SKILL.md`（MIT ©2026 Ron Yitzhaki）：L1 路由 + Before anything / Editing / Verify every edit / Permissions 的组织方式为**改写复用**。
- ES3 / 踩坑参考 `ae-ai-starter/AGENTS.md`（MIT ©2026 Randy Counsman）、`engine-room-mcp` 的 `extendscript-gotchas.md`（MIT ©2026 Engine Room）；v0.2 新 op 的 **API 形态**参考 `surehand-mcp`（MIT），但 host.jsx 代码**独立编写**。未复制 Adobe 官方文档原文。
- 运行时来自 **`Fansist/MCP@9f4e095`（MIT）**；仓库内**无 Adobe 官方二进制**（`adobe_binaries_absent`）；SBOM **13 repos**（12 MIT + 1 Apache-2.0）、**0 license problems**。
- **v0.2.2 量化证据**：验收步骤 **11/11 PASS**、断言 **50/50**（smoke 35 + policy 6 + host.jsx VM 9）、`host_wire_parity` wire=32 / local=4（missing=[] extra=[]）、`qa-full` **74 PASS / 0 FAIL / 7 UNKNOWN**、签名包 `AE_Toolkit_CEP_Bridge_v02.zxp` 包与部署目录 `-verify` 均通过（**自签 `OS Trusted=false`**）、**真实 AE 27.0 实机 E2E 45/45 PASS**（`docs/LIVE_E2E_AE27.md`）。CEP 已部署到 `%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge/`（`.debug` 已删除），`mcp.json` 已切换。
- 结论措辞固定：**offline verified + AE 27.0 live E2E 45/45 PASS（2026-11-25，单机单次实跑）**；不得写成「Adobe 认证 / 全平台兼容 / 需手动打开面板」。

工具结果中的 experienceCue 是同一规则的运行时提醒；默认反馈仅本机，私有同步须使用者明确授权。用 ae_doctor({feedbackStatus:true}) 区分本机记录、排队和最近同步回执。
