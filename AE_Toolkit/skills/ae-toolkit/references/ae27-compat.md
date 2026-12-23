---
name: ae27-compat
description: AE 27.0 / 官方 MCP 的兼容边界（本机 v27.0、preview / private beta early 2027、3100 无监听、gate UNKNOWN）、v0.2.2 已签名 CEP 部署与真实 AE 27.0 实机 E2E 45/45 PASS（2026-11-25）、CEP 官方 EOL 时间表（2028-12 默认禁用 / 2029-12 移除）、自签边界、ae-motion PR #62 局部回归证据、AE27_PROBE.jsx 使用步骤与 PASS/FAIL/UNKNOWN 判据表；在被问及 27.0 兼容性或要跑实机探针时按需加载。
license: MIT
---

# AE 27.0 兼容性边界（当前结论：本机实机 E2E 45/45 PASS，2026-11-25）

> 来源：`00_BASELINE/AE_MCP_Survey_2026-11-25.md`（本机实读 + 官方原文）、**`docs/AE27_COMPAT.md`（主控权威文档，已存在）**、`ae-side/AE27_PROBE.jsx`、`core/src/tools.ts`（`ae_doctor` 的 `ae27_live_verification`）、`core/src/bridge.ts`、`scripts/verify.mjs` 的 boundary、`README.md`（v0.2 部署状态）、`tools/SIGNING_REPORT.md`（签名报告）、`upstream/ae-motion`（MIT ©2026 dha-aa）的 CHANGELOG / docs / `test/live/run.ts`。**改写，非整段复制；不复制 Adobe 官方文档原文。**
> **主控权威文档为 `docs/AE27_COMPAT.md`**；本文件是它的 L2 按需加载摘要，二者冲突时以 `docs/AE27_COMPAT.md` 为准。
> **全局状态（2026-11-25）：offline verified + 真实 AE 27.0 实机 E2E 45/45 PASS / 0 FAIL。** CEP 扩展**已签名、已部署**（headless service 自动连接，无需手动打开面板），`mcp.json` **已切换**；实机证据见 `docs/LIVE_E2E_AE27.md` 与 `_work/live/live-e2e-2026-11-25T10-23-46-372Z.json`。**不得**写成「Adobe 兼容认证 / 全平台兼容 / 所有宿主接受自签 ZXP」；自签 `OS Trusted=false` 与 CEP 2028-12 默认禁用仍须说明。离线门禁（`verify.mjs`）仍只覆盖 OFFLINE / VM，与实机证据互不替代。

## 1. 官方与本机边界（三重区分必须保留）

| 层 | 事实 | 判定 |
|---|---|---|
| 本机 AE | `Adobe After Effects 2027`，**本机 AE 27.0 v27.0.0.78**（Windows；另有 AE 2025 / Media Encoder 2027 并存）。v27.0 于 2026-11 GA | 已坐实 |
| 官方公开口径 | 2026-11-10 MAX 仅 **preview** 本地 MCP 集成；官方原文 **`will be available in private beta in early 2027`**。**`early 2027` 是时间窗，不是 AE 版本绑定**；v27.0 What's new 10 项与 27.0 SDK 均无 MCP / agent / API 条目 | preview / private beta early 2027 |
| 本机预埋二进制 | `MCP Server.aex` / `dvamcp.dll` / UXP `com.adobe.dva.ae.mcp`（Adobe 有效签名、与 `AfterFX.exe` 同证书，`Plugin Loading.log` 记录成功加载），含 `MCP servers disabled by BetaFeature gate` 字符串与 `localhost:3100/aftereffects/mcp` 面板端点（D 级实读） | 二进制存在 ≠ 公开可用 ≠ 官方已交付 |

- **三重区分**：① 二进制存在（已坐实）≠ ② 功能已公开可用（否；官方口径 preview / private beta，gate 状态未知）≠ ③ 官方已承诺 / 已交付（否）。
- **本机 `3100` 无监听**：AE 运行状态下 `Get-NetTCPConnection -LocalPort 3100` 无条目、`netstat -ano -p tcp` 无 3100 监听 / 连接。**但不得由「3100 无监听」反推 gate 已关闭**，也不得用它论证「功能未公开可用」（该结论只由官方 preview 口径支撑）。
- **gate 状态 = UNKNOWN**：机制 / 符号存在，但未读注册表 / 偏好值、未连 3100 验证服务；`AE_BetaFeature_IsMCPEnabled` 未找到 ≠ 无其它 gate 机制。
- **端口不可混用**：官方 `3100`；第三方 `8790-8794` / `11488` / `19728` / `47670` / `8787` / `8767-8768` / `3001` 等。`core/src/config.ts` 的 `FORBIDDEN_PORTS` 据此禁用 3100 等，候选端口独立选举。
- **不建议、也不指导**改 Adobe 官方 gate / 注册表 / 反编译 `.aex` / 注入 flag（未发布功能，授权与稳定性风险）。

## 2. v0.2.2 部署状态（已执行 + 已实机验证）

| 项 | 状态 | 依据 |
|---|---|---|
| `dist/AE_Toolkit_CEP_Bridge_v02.zxp` | **已签名**，`ZXPSignCmd -verify` → `Signature verified successfully` | `tools/SIGNING_REPORT.md`、`_work/verify-results.json` 的 `signed_cep_package` 步 |
| 证书 | **自签**：`OS Trusted=false`、`Timestamp: None`、有效期 2026-11-25 → 2038-02-11；`Revoked: Unknown` 是主动 `-skipOnlineRevocationChecks` 所致，非被吊销 | `SIGNING_REPORT.md` §4.4 / §7 |
| CEP 扩展目录 | **已解压部署**到 `%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge/`（含 `META-INF/signatures.xml`） | `README.md` §2 |
| `~/.workbuddy/mcp.json` | **已切换**到 `ae-toolkit`（Node 绝对路径直启 `core/dist/src/server.js`）；旧配置备份 `mcp.json.bak-20261125-v02` | `README.md` §2 |
| `reg.exe` / `PlayerDebugMode` | **`reg.exe` 被本机安全策略拦截**，全程**未读写注册表**；`PlayerDebugMode=1` **已存在**于 HKCU `CSXS.5-20`（实机环境确认） | `docs/LIVE_E2E_AE27.md` §1 |
| AE 27.0 实机 | **已实跑**：`scripts/live-e2e.mjs --full` → **45/45 PASS**（AE 27.0x78 中文界面、CEP/PlugPlug 12.0.1.2）；headless service 自动连接、32 op DOM 抽查、单步 undo、幂等重放、`aerender` 输出均通过 | `docs/LIVE_E2E_AE27.md`、`tools/SIGNING_REPORT.md` §10 |

> **自签边界**：`-verify` 只证明 ZXP 包内签名的**数学完整性与证书信息**。**本机** AE 27.0 已实际接受该自签扩展（实机 45/45 PASS），但 `OS Trusted=false` 表示不在系统/Adobe 信任链内，**其它机器/宿主**安装时仍可能弹不受信任提示、需用户手动确认或被拒绝。
> **无需手动打开面板**：`bg.html` headless service 在 `ApplicationActivate` 自动加载并外连 WS，`index.html` 只显示状态。诊断「未连接」时查 service 是否加载，不要让用户去开面板。

## 3. CEP 官方 EOL 时间表（区分「已核实公告」与「本机实机未知」）

| 类别 | 事实 | 判定 |
|---|---|---|
| **已核实的官方公告** | Adobe 官方博客 **blog.developer.adobe.com，2026-09-24**：**2028-12 起 AE 默认禁用 CEP**、**2029-12 移除 CEP**；官方明载 ExtendScript 不受此次迁移影响（"ExtendScripts are not affected by this transition"） | 背景信息 / 官方口径，**不作兼容性结论** |
| 时间窗关系 | **AE 27.0（2026-11 GA）早于 2028-12 窗口**，故 EOL 不影响当前版本判断；v0.3 起应评估 UXP 外连方案 | 时间线事实 |
| **本机实机结果** | 该签名 CEP 扩展在 AE 27.0 上**已加载**、`evalScript` 可用、32 op DOM 抽查通过 | **45/45 PASS**（2026-11-25，`docs/LIVE_E2E_AE27.md`）；不是全参数组合穷举，不是 Adobe 认证 |

> EOL 只是技术债背景，**不得据此推断本扩展在 AE 27.0 上的可用性**，也不得写成「因 EOL 所以 27.0 不兼容」。`README.md` 把 `docs/CEP_EOL.md` 列为背景文档；本文件以已核实公告 + 本机实机 E2E 两层表述为准。

## 4. 社区 P0：无 27.0 实测

- survey 的 P0 基座（kumo / engine-room / junkdoge 等均声明支持到 AE 2026）在「AE 27.0」列**全部为 FAIL 或 UNKNOWN**：`kumoproductions/mcp-aftereffects` 明确 **FAIL**（已知 issue #12 找不到 27.0），其余为 UNKNOWN。**候选池内无任何 27.0 一手实测证据**。
- 本包上游 gotchas 的实测基线是 **AE 26.3 / 26.5**（见 `extendscript-es3.md`），跨版本行为差异属 **G5**（无权威「AE 版本 → API 行为」对照表）。
- 离线自检里 `ae_doctor` 的 `ae27_live_verification` 检查是**硬编码 `unknown=true`**：`NOT RUN: no After Effects 27.0 live test performed in this session`（`tools.ts`）；`_work/smoke-results.json` T06 → `PASS=15 / FAIL=0 / UNKNOWN=1`，T08 断言该项恒为 UNKNOWN。

## 5. 唯一新证据：`dha-aa/ae-motion` PR #62（精确措辞，勿夸大）

> **`dha-aa/ae-motion` PR #62（merged 2026-11-24）在 macOS AE 27.0 / 2.26.0 基线上 `test/live/run.ts` 33/33；但 PR 自列 Not verified 含 Windows、26.3 以前版本、rebase 分支。属单平台、单崩溃点的局部回归，不构成完整兼容认证。**

- 与该措辞一致的仓库内旁证：`upstream/ae-motion/CHANGELOG.md` 的 `2.27.2 — 2026-11-24` 记 `review_motion no longer crashes After Effects 27.0`（**单个崩溃点**的修复）；`docs/development.md:172` 自述 `Not exercised yet: the Windows installer, and After Effects before 26.3`；`docs/development.md:159` 描述 `test/live/run.ts` 是对真实 AE 的行为检查，CI 无 AE（`ci.yml` 跑 macOS / Linux / Windows 的 mock 测试）。
- **为什么「不构成完整兼容认证」**（逐条）：
  1. **单平台**：仅 macOS；本包目标环境是 **Windows**，PR 自列 Windows 未验证。
  2. **单崩溃点**：针对 `review_motion` 读 TextDocument 触发的 AE 27.0 崩溃，是**一个回归点**，不是 32 wire ops / CEP 面板 / undo group / 渲染的全量兼容矩阵。
  3. **版本覆盖窄**：基线 2.26.0，AE 26.3 以前版本未验证；无法外推到其它 26.x / 27.x 小版本。
  4. **分支口径**：PR 自列 **rebase 分支**未验证；33/33 是 `test/live/run.ts` 的通过数，不是 27.0 兼容性断言。
  5. **仍是第三方项目**：`ae-motion` 是独立 MIT 项目（`test/live/run.ts` 走它自己的 server / host），与本包的 `Fansist/MCP@9f4e095` CEP + wire v1 是**不同代码路径**；其通过**不能迁移**为本包的兼容证据。
- 该 PR 的结论仍不能外推到本包；**本包自身的 AE 27.0 证据来自 2026-11-25 的实机 E2E 45/45 PASS**（`docs/LIVE_E2E_AE27.md`），措辞固定 **offline verified + AE 27.0 live E2E 45/45 PASS（单机单次，非 Adobe 认证）**。

## 6. 实机探针：`ae-side/AE27_PROBE.jsx`

只读、ES3（`var` / 无 JSON / 无箭头 / 无 `forEach`）、**不修改打开的工程**。

**使用步骤**：
1. 在 AE 27.0 里打开一个工程（探针只读），确保 AE 正在运行。
2. **AE > File > Scripts > Run Script File...** → 选择 `ae-side/AE27_PROBE.jsx`。
3. 看 alert 摘要：`App` / `Build` / `Socket.listen` / `beginUndoGroup` / `Project items` / `Result written` / 输出文件全路径。
4. 读输出文件；也可在 CEP 面板里 `$._aeToolkit.probe()` 拿同一个 `report` 对象。
5. 按 §7 判据表逐项判 PASS / FAIL / UNKNOWN。注意 `ae_doctor` 的 `ae27_live_verification` 是**离线自检项、恒为 UNKNOWN**，不会读取外部实机日志；真实实机证据由 `scripts/live-e2e.mjs --full` 产出（2026-11-25 已跑，45/45 PASS）。

**输出路径**：`~/Documents/ae-toolkit/ae27-probe-result.json`（`Folder.myDocuments + "/ae-toolkit"`，UTF-8；目录不存在会创建）。

**输出字段**（扁平对象 + 一层嵌套，`safe()` 包裹的字段失败时返回 `{ error: "<label>: ..." }`）：

| 组 | 字段 |
|---|---|
| 元数据 | `probeVersion`("0.1.0")、`probeDate`(ISO) |
| app | `appName`、`appVersion`、`appBuild`、`appBuildName`、`isoLanguage`、`memoryInUse`、`freeMem` |
| `capabilities` | `hasSocket`、`hasSocketListen`、`hasBeginUndoGroup`、`hasEndUndoGroup`、`hasScheduleTask`、`hasProject`、`hasRenderQueue`、`hasCSInterface`（均为 `"true"` / `"false"` 字符串） |
| `project` | `numItems`、`file`（未保存为 `"(unsaved)"`）、`dirty`、`renderQueueItems`、`activeItem`（无则 `"(none)"`） |
| 路径 | `footerPrinted`、`documentsPath` |

> 注：`written`（是否成功落盘）只出现在 alert 里，不在 JSON 文件内；文件本身存在即写入成功。

## 7. AE 27.0 实机 PASS / FAIL / UNKNOWN 判据表

| 判定 | 看什么 |
|---|---|
| **PASS**（仅「该探针 + wire v1/v2 在这一台 27.0 单会话能跑」，**仍非完整兼容认证**） | ① 结果文件成功写出、`appVersion` ≈ 27.0、`appBuild` 与本机 v27.0.0.78 可对照；② `capabilities.hasSocketListen` / `hasBeginUndoGroup` / `hasEndUndoGroup` / `hasCSInterface` 均为 `"true"`，`hasProject` / `hasRenderQueue` 为 `"true"`；③ **已签名部署的** headless CEP service 自动连接（无需手动打开 `Window > Extensions` 状态面板），hello(`protocolVersion:1`) 被接受、`ae_status.connection.connected===true`、`wireFeatures={ack:true,idempotency:true}`；④ `ae_doctor` summary `FAIL===0`、`host_wire_parity===PASS`（32 op）；⑤ **32 wire ops** 的 read op 用 `ae_verify` 回读成功、`batch:true` = 1 undo step；⑥ v2 ack 让超时能给出 `NOT_PICKED_UP` / `RUNNING`、同一 `idempotencyKey` 重放返回 `idempotentReplay:true`。**即便全过，也须注明「单平台 / 单会话 / 非视觉语义验收」**。 |
| **FAIL** | ① 探针字段出现 `{error:...}` 或文件未写出；② `hasSocketListen` / `begin`/`endUndoGroup` / `hasCSInterface` 任一为 `"false"`；③ **已签名的** CEP 面板不出现在 Extensions 菜单（`RequiredRuntime CSXS 9.0` 在新 CEP 被静默丢弃 / 自签证书 `OS Trusted=false` 被拒 / `PlayerDebugMode` 取值不合要求）；④ hello 被 `1002` 关闭、持续 `AE_NOT_CONNECTED` / `403`；⑤ `host_wire_parity` FAIL、undo / 渲染 / 属性读写与 26.x 实测不一致且影响 32 ops；⑥ `render.start` / batch 的 undo 行为异常；⑦ 8 个新 op（effect / preset / marker）的 `canAddProperty` / `MarkerValue` / `getFiles()` / `applyPreset` DOM 行为不可用。 |
| **UNKNOWN**（剩余边界；不得由 UNKNOWN 推 PASS 或 FAIL） | ① 官方 gate 当前取值与开关方式、`3100` 是否按条件按需启动；② 官方 MCP 的 endpoint / tool 清单 / 客户端接入要求 / GA 日期（公开域零记载）；③ 长时程稳定性 / 模态弹窗故障注入 / 跨 AE 重启幂等 / 视觉语义验收（G1）；④ **AE 26.3 以前版本**、PR #62 的 **rebase 分支**、2.27.2 发布版与多实例并行行为；⑤ 32 op 的**全参数组合**（实机只做了抽查）；⑥ 自签 ZXP 在**其它宿主/机器**上是否被接受。 |

> 判据纪律：探针是**能力探测**，不是兼容认证；`ae_verify` 只做状态回读 + JSON diff，**visual / semantic verification 未实现（G1）**，见 `verification-contract.md`。`_work/verify-results.json` 的 boundary 只说明**离线门禁**「All results in THIS gate are OFFLINE or VM-simulated」，**实机证据另见** `docs/LIVE_E2E_AE27.md`（45/45 PASS）；`ae_doctor` 的 `ae27_live_verification` 恒 UNKNOWN 是离线自检项，不与实机结果冲突。可以写「本机 AE 27.0 实机 E2E 45/45 PASS」，但不得写成「Adobe 兼容认证 / 全平台兼容」。
