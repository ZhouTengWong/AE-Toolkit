---
name: ae-bridge-doctor
description: 诊断 AE Toolkit 的连接 / 鉴权 / 端口 / 配置故障，按固定顺序定位根因并给出结构化处置；当 ae_status 显示未连接、出现 401/403、AE_TIMEOUT（phase 三态）、local op 报错（AERENDER_NOT_FOUND / PROJECT_FILE_NOT_FOUND / WAV_UNSUPPORTED / LOCAL_BATCH_MIXED / UNKNOWN_LOCAL_OPERATION）或端口冲突时使用。
license: MIT
---

# ae-bridge-doctor — 连接与鉴权故障排查

每项 AE Toolkit 任务结束后调用一次 `ae_doctor({worklog:{status,summary,...}})`。状态用 `normal`、`recovered` 或 `unresolved`。`summary` 必填且仅存本机。两种异常状态还需填写 `problem`，异常详情进入现有反馈队列。已记录的异常省略重复反馈。不便和缺失功能仍用 `ae_doctor.feedback` 单独记录。请勿上传整个日志或把日志写入工程资料。参见只读资源 `aetoolkit://worklog` 或 [工作日志指引](../../docs/WORKLOG.md)。

提交体验反馈后检查 `feedback.recorded`。记录省略工程内容和凭据。 [体验记录](../../docs/EXPERIENCE.md)

本 skill 只给**诊断顺序 + 硬规则 + 码表**；协议细节见 `../ae-toolkit/references/wire-contract.md`，AE 27.0 边界见 `../ae-toolkit/references/ae27-compat.md`。
**状态：offline verified + 真实 AE 27.0 实机 E2E 45/45 PASS（2026-11-25，v0.2.2）。** CEP 扩展**已签名、已部署**（`%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge/`，`.debug` 已删除）、`mcp.json` 已切换；**headless service `bg.html` 在 `ApplicationActivate` 时自动连接，无需手动打开面板**。实机证据见 `docs/LIVE_E2E_AE27.md`。自签 `OS Trusted=false` 在**本机**已被接受，但其它宿主仍可能拒绝；诊断结论不得写成「Adobe 认证 / 全平台兼容」。

## L1 决策路由（先分流，再动手）

| 首因信号 | 直接跳转 | 不要做 |
|---|---|---|
| `ae_status` 未连接 / `AE_NOT_CONNECTED` | 第 5 步 CEP 后台扩展 + 第 4 步配置 + 第 1 步状态复核 | 禁止用 `AfterFX -r`、headless 或磁盘工程代替对当前界面工程的回读。有多个 AE 实例时，命令行脚本可能在其他工程执行。|
| `401` | 第 3 步配置（token 对照） | 不要改 URL 路径去绕鉴权 |
| `403` / `HOST_REJECTED` / `ORIGIN_REJECTED` | 第 3 步配置（Host / Origin 来源） | 不要关校验、不要换非 loopback Host |
| `AE_TIMEOUT`（看 `details.phase`） | 第 1、2 步 + `ae_verify` 回读 + 复用同一 `idempotencyKey` | 不要假定未执行、不要盲目重跑写操作 |
| `BRIDGE_SEND_FAILED` / `AE_DISCONNECTED` / `BRIDGE_CLOSED` | 第 5 步 headless CEP service + 第 1 步 | 不要当成命令已成功 |
| `LOCAL_BATCH_MIXED` / `UNKNOWN_LOCAL_OPERATION` | 第 7 步 local op 分流 | 不要把 local op 塞进 host batch |
| `PORT_EXHAUSTED` / 端口冲突 | 第 5 步端口 + 第 3 步 config | 不要硬编码 3100 或禁用端口 |
| 只问「27.0 能不能用」 | 第 2、6 步 + `docs/LIVE_E2E_AE27.md` | 答「本机实机 E2E 45/45 PASS，2026-11-25」，不要写成 Adobe 兼容认证 / 全平台通过 |

## 诊断顺序（严格按序，不跳步、不瞎猜）

1. `ae_status` —— 看 `connection.connected`、**`connection.wireFeatures`**（peer 是否声明 `ack` / `idempotency`）、`bridge.port` / `configPath` / `protocol=ws-v1 + optional v2 ack/idempotency`、`policy`，以及 **`stats`**（`completed` / `failed` / `timedOut` / `replayed` / `p50Ms` / `p95Ms` / `last[]`，每项含 `phase`）—— 用延迟分布与超时 / 重放计数定位是「没连上」还是「连上但慢 / 超时」。
2. **事件日志** —— `~/.after-effects-mcp/events.jsonl`（`AE_TK_EVENT_LOG=0` 可关、`AE_TK_EVENT_LOG=<path>` 可改路径）：每行 `{ ts, id, operation, durationMs, ok, phase, replayed, idempotencyKey }`。配合 `stats` 看最后一次超时是 `NOT_PICKED_UP` / `RUNNING` / `UNKNOWN`，以及是否已有 `replayed:true`。
3. `ae_doctor` —— **离线**自检，不连 AE 也能跑；逐项 `PASS` / `FAIL` / `UNKNOWN`。v0.2 检查含 `es3_syntax_parse` / `wire_v2_ack` / `wire_v2_idempotency` / `local_op_handlers` / `bridge_telemetry`。任何 `FAIL` 先修，`UNKNOWN`（`host_live_verification`）按 UNKNOWN 上报，不猜。T06 实测 `PASS=15 / FAIL=0 / UNKNOWN=1`。
4. **配置** —— `~/.after-effects-mcp/config.json`（可用 `MCP_AE_CONFIG_PATH` 覆盖）：字段 `host` / `port` / `token`（64 hex = 256-bit）/ `requestTimeoutMs` / `allowRawScripting`。token 不一致 → 401；token 轮换 = 停 server 后删该文件重启。
5. **CEP 后台扩展** —— `bg.html` 可随 AE 启动并连接 WebSocket；配置发布后，断线中的扩展会提前重试。`窗口 > 扩展 > 帧伴 FrameMate` 可查看状态，必要时点击重连。若扩展未启动，状态面板会调用 `requestOpenExtension` 尝试拉起它。仍未连接时，检查 CEP 加载日志、CSXS runtime 和 HostList，再核对第 4 步配置。重连后先读 `project.info` 确认工程，再根据当前工程内的合成和图层继续。
6. **端口** —— 候选 `19728 / 19729 / 19730 / 11489 / 8795`，逐个 `EADDRINUSE` 回退并把选中端口写回 config；禁用端口 `3100 / 8787 / 11488 / 8790-8794 / 47670 / 8767 / 8768 / 3001`（`FORBIDDEN_PORTS`）。`GET /health` 可探活；`PORT_EXHAUSTED` 表示全被占。
7. **local op 分流** —— `render.startAsync` / `render.status` / `audio.waveform` / `project.snapshot` 在 connector 进程内执行、**不经过 WebSocket、AE 未连接也能用**；报 `AERENDER_NOT_FOUND` / `PROJECT_FILE_NOT_FOUND` / `WAV_UNSUPPORTED` 等本地码时按下面码表处置，**不要**转去修 WS 连接。local 与 wire op 混进同一 host batch 会被 `BATCH_FORBIDDEN` 先拦、`LOCAL_BATCH_MIXED` 兜底。
8. **AE 版本探针** —— 仅当需要判断 27.0 兼容性时：AE > File > Scripts > Run Script File... 跑 `ae-side/AE27_PROBE.jsx`，读 `~/Documents/ae-toolkit/ae27-probe-result.json`；判据见 `ae27-compat.md`。这一步是**实机动作**，本次会话未执行。

## 错误码 → 原因 → 处置

| 现象 / code | 原因 | 处置 |
|---|---|---|
| `401 Unauthorized` | upgrade 时 `token` 与 config 不符，或路径不是 `/bridge`（常量时 `timingSafeEqual` 比较失败） | 核对两端同一 config 的 64-hex token；确认 URL 为 `ws://127.0.0.1:<elected>/bridge?token=...`；必要时停 server 删 config 轮换 |
| `403 Forbidden` / `HOST_REJECTED` / `ORIGIN_REJECTED` | 非 loopback 的 Host 或 Origin（DNS-rebinding guard）；仅 `127.0.0.1` / `localhost` / `[::1]` 与 `file://` / `null` 放行 | 用 loopback Host；CEP 面板的 `file://` / `null` Origin 合法；别用网页 Origin 连 |
| `AE_NOT_CONNECTED` | WebSocket 未连上，或未收到 `hello`。桥已监听时最多等 2 秒，失败返回 `details.executed=false` | 按第 4/5/6 步恢复目标 AE 界面连接。显式 `AE_TK_TRANSPORT=headless` 仅用于独立的无人值守任务。本地操作可独立执行。 |
| `AE_DISCONNECTED` / `BRIDGE_CLOSED` | AE 侧断开或 connector 关闭 | 重启 AE 使 headless service 重新自动连接 / 重启 connector；断开时所有 pending 会被 reject |
| **`BRIDGE_SEND_FAILED`** | `client.send()` 回调报错（socket 已不可用） | 未送达，命令**未**执行；按第 4、5 步恢复连接后再决定重试，可安全复用同一 `idempotencyKey` |
| **`AE_TIMEOUT`（看 `details.phase`）** | 超 `requestTimeoutMs`（默认 30000） | **三态处置**：`NOT_PICKED_UP` = AE 未确认拾取、可能未执行但非证据 → 先 `ae_verify` 回读；`RUNNING` = 已确认拾取、可能已执行 → **禁止盲目重试**，复用**同一** `idempotencyKey` 或回读；`UNKNOWN` = peer 无 ack 能力（wire v1）→ 无法区分，勿假定未执行。三者都先 `ae_status` + `ae_doctor` + `events.jsonl` + read-back |
| **`LOCAL_BATCH_MIXED`** | local op 混进 host `batch.execute`（纵深防御；`BATCH_FORBIDDEN` 先拦 `batchSafe:false`） | 用 `batch:false` 把 local op 单独调用，不与 wire op 同批 |
| **`UNKNOWN_LOCAL_OPERATION`** | `local.ts` 无对应 `case 'local.*'` 处理器 | `ae_catalog` 查规范名；别自造 `local.` wire 名 |
| **`AERENDER_NOT_FOUND`** | 找不到 `aerender.exe`（AE 2027 / 2026 / 2025 候选路径均不存在） | 传 `aerenderPath` 或设 `AE_TK_AERENDER` 指向真实 exe；这是**本地**错误，与 WS 连接无关 |
| **`PROJECT_FILE_NOT_FOUND`** | `render.startAsync` 的 `projectPath` 不存在 | 先 `project.save` 落盘再传绝对路径；注意 aerender 渲染的是**已保存**工程 |
| **`WAV_UNSUPPORTED`** | `audio.waveform` 只支持 PCM（format=1）与 8/16/24/32-bit；或 `WAV_INVALID` / `WAV_NOT_FOUND` / `WAV_TOO_LARGE` | 换 PCM WAV、确认路径 / ≤50MB；这是**本地波形诊断**，不是视觉验收（G1） |
| `PORT_EXHAUSTED` | 5 个候选端口全 `EADDRINUSE` | 释放占用进程；检查是否误用禁用端口；`ae_doctor` 的 `port_election` |
| `HOST_REJECTED` + service 未连接 | CEP 扩展加载失败（`RequiredRuntime CSXS 9.0` 被丢弃 / 自签未被信任） | 见下方部署摩擦；不要改 Adobe 官方组件、不要改注册表 |
| `4002` / `1003` / `1007` | hello 协议非 1 / 二进制帧 / 非法 JSON | 只发文本 JSON、`protocolVersion:1` |
| `4001` | 被更新的 AE 会话替换（单 client 约束） | 关闭多余面板实例 |
| `config_file FAIL` | config 缺 token 或 port / 无法读取 | 检查文件与权限（0600）；让 connector 重新 `persistConfig` |

## 部署摩擦（必须如实说明，不得夸大）

- **CEP 扩展已签名并部署到 `%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge/`，`mcp.json` 已切换**；**签名是自签**（`OS Trusted=false`、`Timestamp: None`）。**本机 AE 27.0 已实际接受**（2026-11-25 实机 E2E 45/45 PASS），但 `ZXPSignCmd -verify` 只证明包内签名数学完整性，**不等于其它宿主也会接受**。
- `CSXS/manifest.xml` 声明 `RequiredRuntime CSXS 9.0`、Host `AEFT [17.0,99.9]`，并有 **2 个 Extension**：`…service`（`bg.html`，`ApplicationActivate` 自动启动，负责连接）与 `…panel`（`index.html`，仅状态显示）。**连接不依赖面板打开**；若 service 未加载，检查签名 / runtime / 信任链，而不是让用户去开面板。
- **`reg.exe` 被本机安全策略拦截**，全程未读写注册表；`PlayerDebugMode=1` **已存在**于 HKCU `CSXS.5-20`（实机环境确认），不要指导改注册表。
- **不建议、也不要指导用户**：改 Adobe 官方 BetaFeature gate / 注册表开关、反编译或替换 `.aex`、注入 flag 开启官方未发布功能。官方 MCP 为 preview / private beta early 2027，零公开启用方式；本包走独立第三方端口，**3100 与本包无关**（本机实测 3100 无监听，gate 状态 UNKNOWN）。
- **CEP 官方 EOL**（blog.developer.adobe.com 2026-09-24）：2028-12 起 AE 默认禁用 CEP、2029-12 移除；AE 27.0 早于窗口，仅作背景，不作兼容性结论。
- 本包**不含** Adobe 官方二进制；**2026-11-25 已在真实 AE 27.0 完成实机 E2E 45/45 PASS**（`docs/LIVE_E2E_AE27.md`），结论限定为 **offline verified + AE 27.0 live E2E 45/45 PASS（单机单次）**，不是 Adobe 认证，也不代表全平台。

## 证据引用（改写，非整段复制）

- wire / 端口 / 校验 / v2 ack+phase+幂等 / 事件日志：`core/src/bridge.ts`、`config.ts`、`types.ts`、`ae-side/cep-bridge/js/panel.js`（运行时 `Fansist/MCP@9f4e095`，MIT）；local 码：`core/src/local.ts`。
- 离线证据：`_work/smoke-results.json` T20 bad token → 401、T21 bad origin → 403、T22 v1 `phase=UNKNOWN`、T23/T24 v2 ack → `RUNNING`、T25/T26 幂等重放、T32 `LOCAL_BATCH_MIXED`；`_work/policy-results.json` P03 端口回退（23490 占用 → 选 23491）、P04 `ae_status` 回报选中端口。
- 验收汇总：`_work/verify-results.json` **11/11 步 PASS**、断言 **50/50**（smoke 35 + policy 6 + host.jsx VM 9）、13 repos / 0 license problems、签名包 verify 通过（自签 `OS Trusted=false`）。
- 诊断基线：`_work/smoke-results.json` T06 `ae_doctor` → `PASS=15 / FAIL=0 / UNKNOWN=1`；T08 `host_live_verification` = UNKNOWN。
