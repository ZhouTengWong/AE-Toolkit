---
name: verification-contract
description: ae_verify 的能力边界与 G1/G2/G3 缺口（只读 op、snapshot key、baseline JSON diff、semanticVerification.supported=false、interrupted≠幂等）加 v0.2 的 7 条 capabilityGaps、host.jsx VM 只证明控制流、idempotentReplay 不是验收，以及 T18/T19/T22–T35、H01–H09 可复现步骤；在设计验收流程或需要判断「验证到底证明了什么」时按需加载。
license: MIT
---

# 验证契约：ae_verify 能证明什么、不能证明什么

> 来源：`core/src/tools.ts`（`ae_verify`）、`core/src/errors.ts`（`diffJson`）、`core/registry.json`（`capabilityGaps` 7 条）、`00_BASELINE/AE_MCP_Survey_2026-11-25.md`（G1/G2/G3/F1 定义与 surehand / aftr / irfanabdulhameed 一手核）、`_work/smoke-results.json`（T18/T19/T22–T35）、`_work/host-results.json`（H01–H09）、`_work/verify-results.json`（11 步）。**改写，非整段复制。**
> **核心红线：`ae_verify` 不是视觉验收。** 它是状态回读 + 确定性 JSON diff。visual / semantic verification **未实现**（G1）。离线门禁恒为 **offline verified**；真实 AE 27.0 实机 E2E **45/45 PASS（2026-11-25，`docs/LIVE_E2E_AE27.md`）** 是独立证据；`audio.waveform` 是本地 PCM WAV 波形诊断，不是视觉验收。

## 1. ae_verify 的精确能力边界（v0.2 仍未变）

`ae_verify` 的 input：`{ reads: [{op, args}] (1..50), baseline?: object }`，annotation 为 `readOnlyHint / idempotentHint`。

- **只跑只读 op**：逐个 `findOperation`；不是 `access==='read'` 的 op 记 `NOT_READONLY` 错误并跳过（不执行）。也过一遍 `evaluateOperation`（confirm:false / batch:false / dryRun:false），被 policy 拒的记入 `errors`。
- **snapshot key = `<index>:<op>`**：`snapshot[`${i}:${op.name}`]` = wire op 走 `bridge.execute`、**local op 走 `local.execute`**（v0.2 新增分支），`i` 是 `reads` 数组下标（0-based），`op.name` 是 canonical 名。例：`"0:project.info"`、`"1:comp.list"`。
- **baseline JSON diff**：给了 `baseline` 才调 `diffJson(baseline, snapshot)`。`diffJson` 是**浅层但递归**的确定性比较：先 `Object.is`；类型不同 / null / 非 object 直接出 `$path: a -> b`；对象取两侧 key 并集、**排序**后逐 key 递归。返回**路径字符串数组**，不是画面、不是语义。
- 返回体：
  - `ok` = `errors.length === 0`（**只表示「回读没报错」，不表示结果正确**）；
  - `snapshot`、`errors`；
  - `diff`（无 baseline 时为 `null`）、`changed` = `diff===null ? null : diff.length>0`；
  - **`semanticVerification: { supported:false, reason, upstreamReference }`** —— `reason` 明载「Wire v2 has no frame capture / OCR / aesthetic judgement. This tool only does state read-back + deterministic JSON diff (G1 / G3)」，指向 `surehand-mcp pixel proof; aftr FFmpeg review loop (both require human-defined acceptance criteria)`。
- **用法纪律**：写前后各取一次 snapshot，第二次把第一次当 `baseline` 传入 → `changed` / `diff` 只告诉你**状态字段变了哪些**；必须显式告知用户「视觉语义验收未实现」。

## 2. v0.2 的 7 条 capabilityGaps（抄自 `core/registry.json`）

`ae_catalog` 的 `gaps` 字段直接暴露 `ability` + `status`；T05 实测 `declared gaps=7`。

| # | ability | status | 精确表述 |
|---|---|---|---|
| 1 | `add_effect / remove_effect / set-effect-property`（effect params） | **PORTED v0.2 + AE 27.0 LIVE** | `effect.list/add/remove/setParam` 用 ADBE matchName 实现；**时间关键帧的 effect 参数自动化仍缺**（见 #7）。 |
| 2 | `apply_preset / find_presets / list-presets / search-presets` | **PORTED v0.2 + AE 27.0 LIVE** | `preset.find` 的 `path` 可省略（默认递归搜索内置/用户 Presets），`preset.apply` 用 `layer.applyPreset(File)`；实机 `E14a/E14b` PASS。 |
| 3 | `add_markers / add-markers-bulk` | **PORTED v0.2 + AE 27.0 LIVE** | `marker.add` 收单个或 `markers[]`，`marker.list` 回读。 |
| 4 | `analyze_audio_waveform` | **PORTED v0.2 (local-only, offline tested)** | 重实现为 `core/src/local.ts` 的本地 PCM WAV 解析，**无 AE 依赖、不经过 WebSocket**；是波形诊断，不是视觉验收。 |
| 5 | `get_docs / get-help` | **REPLACED** | 由 `ae_catalog` + `skills/*/references/*.md` 渐进式披露取代。 |
| 6 | `visual semantic verification` | **NOT IMPLEMENTED (G1)** | 无 frame capture / OCR / 审美判断；`ae_verify` 只做状态回读 + baseline diff。 |
| 7 ✦ | `effect parameter keyframes`（time-based effect automation） | **NOT PORTED** | **`effect.setParam` 只调 `setValue()`，不调 `setValueAtTime()`**；本地 `set-effect-keyframe` 工具已移除。 workaround：v0.3 补 `effect.setParamAtTime`，或用 `property.keyframes` 显式指 effect 子属性路径。 |

> 前 4 条（effects / presets / markers / WAV）**已 PORTED v0.2**，且 8 个 AE wire op 的 **DOM 行为已在 AE 27.0 实机 E2E 抽查通过**（45/45 PASS）；WAV 是 local-only、offline tested，不经过 AE DOM。第 6 条 G1 **仍未实现**。三者都不构成视觉语义验收。

## 3. 三大缺口（G1 / G2 / G3）

| ID | 缺口 | 精确表述 |
|---|---|---|
| **G1** | **视觉语义验收无通用件** | AE MCP 普遍是 blind spot，无「看见渲染帧并判断审美 / 文字压脸 / 动画卡顿」的通用组件。**已有局部实现**：`ConformLabs/surehand-mcp` 的「变更清单 + 像素证明」（scratch copy 排练、像素一致才应用，"16 frames, zero difference"）是**像素级回归 / 一致性校验**；`Arman-Luthra/aftr` 的 FFmpeg「渲染→视觉评审→结构化 delta→重渲染→concat」是**规则驱动差异检测**。二者都**不等于语义理解**，且**均需人工定义验收判据**、均未经实机评估。**不得把「像素没变」写成「AI 看懂画面」**，也不得把 `audio.waveform` 写成视觉验收。 |
| **G2** | **跨工具事务级回滚无实现** | undo group 只在 **AE 单进程内**有效、**不跨脚本边界**（F1）；跨 ffmpeg / pr / ae 的事务级原子回滚无现成实现。前置闸门（`invalid-batch` 的 "nothing was sent"、`CONFIRMATION_REQUIRED`）是**提交前拦截**，不是提交后回滚。v0.2 增加了 `project.snapshot`（磁盘 `recoveryId`）与 `idempotencyKey`（64 条幂等缓存），但 **`snapshot` 只是已保存 `.aep` 的磁盘副本（不含未保存内存改动、不自动回滚、需人工打开恢复）、幂等重放不是事务**，G2 结论不变。 |
| **G3** | **静默失败需 read-back** | AE 大量「不抛错、返回值与成功一致」路径（`property()` 返回 null、undo group 被丢弃、setValue 值已写入却抛错、超时 `phase:UNKNOWN`）→ 必须自建 **read-back 状态回读层**（即 `ae_verify`），不能只看 `ok:true`。 |

## 4. `interrupted` ≠ 幂等 / 事务原子性；`idempotentReplay` ≠ 验收

- 上游 `irfanabdulhameed/aftereffects-mcp` 的 `interrupted` 原文「**It may have partly applied.** Check the composition with `list-layers`; `undo` if needed.」：该机制**只防意外重复执行**，**不保证原子性或完整回滚**，须人工回读 + undo。其 `invalid-batch`（整批校验失败不发）是前置闸门，强化 G2 结论。
- **v0.2 的 `idempotencyKey` 是幂等重放，不是验收**：host.jsx 在 AE 进程内缓存最近 64 个 key 的成功与失败结果，重放返回 `idempotentReplay:true`（H03 未再执行、H05 失败也缓存、H07 缓存上界 64）。它只解决「超时后同一编辑被应用两次」，**不检查编辑结果是否正确、不证明 AE 状态、不跨 AE 重启、不是回滚**。
- **超时三态**（v2 peer）：`phase=RUNNING` 已确认拾取、可能已执行，`NOT_PICKED_UP` 未确认拾取但也不是「未执行」的证据，`UNKNOWN`（v1 无 ack）无法区分（见 `wire-contract.md` §6）。三者都**勿盲目重跑写操作**，先 `ae_verify` 回读，重试复用同一 `idempotencyKey`。
- **VM 执行的边界**（`host-jsx.test.mjs`，`_work/host-results.json`）：host.jsx 在 **Node VM + MOCKED AE 对象**里跑，`boundary` 原文「Proves JS control flow only. Real AE 27.0 DOM evidence is separate: scripts/live-e2e.mjs --full, 45/45 PASS」。9/9 PASS **只证明分发、缓存、undo 配对、8 个新 op 被识别等 JS 控制流**；AE 27.0 的 `canAddProperty` / `MarkerValue` / `getFiles()` / `applyPreset` DOM 行为由实机 E2E 独立证明。不要把 9/9 读成「AE 2027 已验证」。

## 5. 可复现验证步骤

离线（无需 AE）：

1. `node scripts/verify.mjs` → `_work/verify-results.json`：**11 步全 PASS**（typescript_typecheck / typescript_build / headless_tests / license_gate / ae_side_syntax「3 assets compile」/ registry_wire_parity「wire=32 local=4 host.jsx declares=32 missing=0 extra=0」/ smoke_assertions / policy_assertions / host_jsx_assertions「9/9 assertions (real dispatch in VM)」/ sbom_problems「13 repos, 0 problems」/ signed_cep_package「verified (self-signed, OS Trusted=false)」）。
2. `node --test core/test/smoke.test.mjs core/test/policy.test.mjs core/test/host-jsx.test.mjs`（`core/` 下）→ `_work/smoke-results.json`（35/35）、`_work/policy-results.json`（6/6）、`_work/host-results.json`（9/9）。
3. 验收汇总：离线断言 **50/50**（35+6+9）、验收 **11/11**；boundary = 「**All results are OFFLINE or VM-simulated. No After Effects 27.0 live test was performed.** See docs/AE27_COMPAT.md and docs/CEP_EOL.md.」

在线（需 AE 连接，仅用于**状态回读**演示，非视觉验收）：

1. `ae_status` 确认 connected，看 `connection.wireFeatures` 与 `stats`。
2. `ae_verify { reads:[{op:'project.info',args:{}},{op:'comp.list',args:{}}] }` → 拿到 `snapshot`（无 baseline 时 `diff:null`、`changed:null`）。
3. `ae_do` 先 `dryRun:true`，带 `idempotencyKey`、必要时 `snapshot:true`，再 `batch:true` 落地编辑。
4. `ae_verify { reads:[同上], baseline:<步骤2的 snapshot> }` → 读 `diff` / `changed`，逐项核对状态字段变化。
5. 断言 `semanticVerification.supported === false`，并**明确告知用户视觉语义验收未实现**；如需画面正确性，由用户定义判据并人工看帧。

## 6. 测试 id（v0.2 更新）

`_work/smoke-results.json`（T18/T19 + 新增 T22–T35，共 35 条）：

| id | 断言 | 实测 |
|---|---|---|
| **T18_readback_diff** | `reads=[project.info, comp.list]` + baseline 造差异 → `ok===true && changed===true && diff.length>0` | `PASS`，`diff entries=4` |
| **T19_visual_gap_declared** | 同一返回里断言 `semanticVerification.supported === false` | `PASS`，理由串以「Wire v2 has no frame capture / OCR / aesthetic judgement...」开头 |
| **T22_v1_peer_phase_unknown** | v1 hello 无 ack，stray ack 被忽略 | `PASS`，`phase=UNKNOWN` |
| **T23_v2_capability_negotiation** | hello 声明能力后 `wireFeatures` | `PASS`，`{"ack":true,"idempotency":true}` |
| **T24_v2_phase_running** | ack 后超时相位 | `PASS`，`phase=RUNNING`，hint 含 no blind retry |
| **T25_idempotency_key_forwarded** | key 生成 / 转发 | `PASS`，`response key=fixed-key-1, wire key=fixed-key-1:0` |
| **T26_idempotent_replay_counted** | 重放计数 | `PASS`，`replayed 0 -> 1` |
| **T27_catalog_default_is_lean** | 默认精简摘要 | `PASS`，default catalog omits params |
| **T28_catalog_includeParams** | `includeParams:true` | `PASS`，effect ops with params=4 |
| **T29_local_wav_parser** | 本地 PCM WAV | `PASS`，frames=800 rate=8000 peak=0.5 rms=0.353544 envelope=16；wire commands unchanged |
| **T30_local_disk_snapshot** | 磁盘快照 | `PASS`，recoveryId=…, bytes=34 |
| **T31_async_render_job_registry** | 异步渲染 job 表 | `PASS`，jobs=[] |
| **T32_mixed_batch_rejected** | local 混入 host batch | `PASS`，policy gate 先 `BATCH_FORBIDDEN`；local 从未发到 host.jsx |
| **T33_snapshot_unsaved_project_boundary** | 未保存工程快照 | `PASS`，`{"ok":false,"reason":"UNSAVED_PROJECT"}` |
| **T34_v2_doctor_checks** | v2 新增 doctor 检查 | `PASS`，`PASS 5/5`；failed=[] |
| **T35_wire_op_count** | wire op 数 | `PASS`，host.jsx declares 32 ops，registry matches |

`_work/host-results.json`（H01–H09，VM + mocked AE，9/9 PASS）：

| id | 断言 |
|---|---|
| **H01_dispatch_installed** | `$._aeMcp.dispatch` 可执行 |
| **H02_project_info_executes** | `ok=true`, AE version=27.0（mock） |
| **H03_idempotent_replay** | replay=true，`infoReads 1 -> 1`（未再执行） |
| **H04_different_key_reexecutes** | 换 key `infoReads 1 -> 2` |
| **H05_failure_is_cached** | 失败结果也缓存，`replayFlag=true` |
| **H06_undo_group_paired** | `begin=1 end=1`（finally 保证配对） |
| **H07_cache_bounded** | 80 个唯一 key 后 `keys=64, payloads=64` |
| **H08_all_new_ops_dispatched** | 8 个新 op 全部命中，未落入 `UNKNOWN_OPERATION` |
| **H09_unknown_op_still_rejected** | 未知 op 仍 `UNKNOWN_OPERATION` |

> **三者共同结论**：read-back + diff 工作（T18）、视觉语义验收被显式声明为不支持（T19）、v2 ack/幂等/local op 的**控制流**在离线/VM 下成立（T22–T35、H01–H09）。**没有任何一条证明 AE 27.0 实机 DOM 行为或画面正确性。** 任何把 `ae_verify` 描述成「视觉验收 / 画面正确」、或把 `idempotentReplay` / VM 9/9 描述成「验收通过」的说法都与 T19 与 `host-results.json` 的 boundary 相悖。
