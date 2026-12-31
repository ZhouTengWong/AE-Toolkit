---
name: wire-contract
description: AE Toolkit 的 wire v1 + 可选 v2 能力（ack / idempotency）协议契约：拓扑、config、端口、token、握手与 v2 帧时序、phase 三态超时、幂等重放、事件日志、结构化错误，以及当前选择读取契约与历史操作分组表；当需要理解连接结构、排障、判断「超时是否已执行」或核对 op 归属时按需加载。
license: MIT
---

# Wire 契约 v0.2（protocolVersion 仍为 1；ack / idempotency 为可选能力）

> 来源：`core/src/types.ts` / `bridge.ts` / `config.ts` / `tools.ts` / `local.ts` / `policy.ts` / `errors.ts`、`core/registry.json`、`ae-side/cep-bridge/js/panel.js` / `jsx/host.jsx` / `bg.html`。运行时骨架 `Fansist/MCP@9f4e095`（MIT），本包改写增加 Host/Origin 校验、端口回退、结构化超时、可选 ack 与幂等重放。**改写，非整段复制。** 下述旧版协议的历史记录为 offline verified；旧版真实 AE 27.0 实机 E2E **45/45 PASS**（2026-11-25，`docs/LIVE_E2E_AE27.md`）。
> v0.2.5 使用 5 个工具，44 条宿主操作和 6 条本地操作。协议版本为 1。支持 `projectContext` 的面板在响应中返回工程路径与实例标识，写入前按 `expectedProject` 复核。只读批次由 `readOnlyBatch` 能力标识。


## 当前选择：`selection.get`（v0.2.5）

本节描述接口，不引用旧版测试作为 v0.2.5 的验证结论。

面板「AI 协作」默认跟随当前选择，没有跟随开关，无需手动标记。通过 `ae_do({operations:[{op:"selection.get"}]})` 或 `ae_verify({reads:[{op:"selection.get"}]})` 主动读取；`ae_status` 不再返回 `marker`。当前合成与选中层分开呈现，按用户自然语言确定作用范围。任务开始后保留目标合成和图层 ID，选择变化不改变进行中任务的对象；索引变化时按 ID 定位当前索引。

```ts
{
  comp: null | {id: number, name: string, frameRate: number},
  layers: {id: number | null, index: number, name: string}[],
  properties: {
    layerId: number | null, layerIndex: number,
    name: string, matchName: string, path: (string | number)[],
    selectedKeys: {index: number, time: number, value?: unknown}[]
  }[],
  time: number | null,
  frame: number | null,
  timecode: string | null,
  selectedKeyCount: number,
  truncated: boolean
}
```

无当前合成时，`comp`、`time`、`frame`、`timecode` 为 `null`。`selectedKeys.value` 可省略。`truncated:true` 表示结果不完整。

## 大型合成的图层分页：`layer.list`

在 `ae_do` 或 `ae_verify` 的操作参数中传入 `{compId, limit: 25, fields: ["id", "index", "name"]}`，即可按图层堆叠顺序读取一页。宿主仅遍历当前页，并在响应前筛选行字段。`limit` 可取 1–100，省略时为 25。`offset` 从 0 开始，对应 AE 图层索引 `offset + 1`。

分页响应为 `{items, total, offset, limit, returned, truncated, nextOffset, offsetOutOfRange}`。将 `nextOffset` 和原来的 `compId`、`limit`、`fields` 一起传给下一次调用。读到 `nextOffset: null` 即结束。分页期间若改动图层顺序或数量，请从第一页重新读取。

超过 25 层的合成默认分页。25 层以内的调用默认返回图层数组，显式传入 `limit`、`offset` 或 `meta: true` 可统一获取分页响应。`all: true` 返回完整数组，适用于能处理完整载荷的旧调用。要读取属性摘要，请传入 `includeProperties: true`，如果同时指定了 `fields`，还要包含 `"properties"`。

为使续读位置直接对应已收到的图层，请用操作参数 `limit` 控制行数。若同时使用 `ae_do` 的 `maxItems` 或 `maxChars`，连接器有可能进一步裁剪当前页。按返回的 `resumeOffset` 续读，或减小 `limit` 后从当前 `offset` 重试。

## 当前工程取帧

通过 `ae_do` 单独调用 `frame.preview`。传入 `compId`，并在零基 `frame`、合成相对秒数 `time` 和 1–16 项零基 `frames` 中任选一项。省略时取播放头所在帧。调用在同一工程实例读取 FPS，并以明确的相对秒数逐帧抓取，校验宿主所回传的时间，等待 PNG 完成。每帧结果包含请求帧/请求时间、实际宿主回执 `time`、`frameIndex`（精确对齐时）、`frameRate`、包括显示起点的 `displayFrame`、真实 PNG 宽高、合成宽高、`fullResolution` 和 `sha256`。非整帧 time 的 frameIndex 为 null；`timeVerified` 仅验证宿主时间回执，并非独立验证像素时码。`requireFullResolution:true` 仅接受原尺寸 PNG，不更改 AE 设置；否则返回尺寸不符错误。MCP 图像合计最多 4 MiB，`inline:false` 仅返回文件信息。序列结果包含已完成的 `previews`、`failedFrame` 和剩余未下发的 `remainingFrames`。

新版 CEP 必须声明 `frame.preview` 和 `projectContext`。预览依赖宿主提供的 `CompItem.saveFrameToPng` 及 AE 的脚本文件写入权限。可用 `frame.capture` 从已保存的工程出正式渲染帧。

普通预览回执的 `previewExpiresAt` 是约 24 小时的临时文件有效期；后续请求触发低频限量回收。只处理本版带标记的未修改产物，不扫描删除旧目录、额外用户文件或 AE 缓存。同帧磁盘渲染对照保留其目录（有效期为 null）。共享桥每次只处理一个活跃抓帧，各会话逐帧公平排队，排队占用同一超时预算，迟到文件不接受为成功帧。

## 1. 拓扑：谁连谁

```
MCP client ──stdio──> connector (Node) ──listen──> loopback WS bridge [SERVER]
                                                        ▲
                                                        │ 外连 (client)
                                              AE 内 headless service [CLIENT]
```

- **server 在 connector 侧**（`AeBridge` 用 `createServer` + `WebSocketServer{noServer:true}`）；**AE 侧是外连的 WebSocket client**（`panel.js` 里 `new WebSocket(url)`），由 `bg.html` headless service 在 `StartOn ApplicationActivate` 时自动加载，`index.html` 状态面板不参与连接。
- 服务用 `CSInterface.evalScript` 调 `host.jsx` 分发 op；`host.jsx` 把结果按 `id` 回送。这与「AE 内嵌 server」的常见误解相反。
- MCP 侧传输是 **stdio**（`stdout` 只输出合法 JSON-RPC，日志走 stderr；`_work/policy-results.json` P05 验证 2 行均合法）。
- `GET /health`（非 upgrade）返回 `{ ok, connected, port, stats }`；其它路径 404。

## 2. URL 与配置（v0.2 未变）

- 连接 URL：`ws://127.0.0.1:<elected>/bridge?token=<256-bit>`。`host` 允许 `127.0.0.1` / `localhost` / `::1`（`::1` 时面板拼 `[::1]`）；非 loopback host 除非 `MCP_AE_ALLOW_REMOTE=1` 否则 `loadConfig` 直接抛错。
- 配置文件：`~/.after-effects-mcp/config.json`（`CONFIG_PATH`，可用 `MCP_AE_CONFIG_PATH` 覆盖）。落盘字段（`persistConfig`）：`host` / `port` / `token` / `requestTimeoutMs` / `allowRawScripting`。目录 `0700`、文件 `0600`（Windows 不实现 POSIX mode，已 try/catch）。
- `token` = `randomBytes(32).toString('hex')` = **64 hex = 256-bit**；环境变量 `MCP_AE_TOKEN` 优先。
- `requestTimeoutMs` 默认 `30000`（`MCP_AE_TIMEOUT_MS` 覆盖）。
- 面板读同一 config 的 `token` + `port` 来拼 URL；缺任一即 `Bridge config is incomplete`。

## 3. 端口选举与禁用列表（v0.2 未变）

- 候选（`DEFAULT_PORT_CANDIDATES`）：**`19728 / 19729 / 19730 / 11489 / 8795`**。
- 禁用（`FORBIDDEN_PORTS`）：**`3100 / 8787 / 11488 / 8790 / 8791 / 8792 / 8793 / 8794 / 47670 / 8767 / 8768 / 3001`**。`3100` 是 Adobe 内置 MCP 的 D 级实读端口，官方口径 preview / private beta early 2027。
- 选举逻辑：`[config.port, ...portCandidates]` 去重后逐个 `listen`，`EADDRINUSE` 则回退，成功后把选中端口 `persistConfig` 写回；全部占用 → `PORT_EXHAUSTED`（含 `lastError`）。`loadConfig` 拒绝命中禁用端口 / 非 1024–65535 的端口。
- 离线证据：`_work/policy-results.json` P03（23490 占用 → 选 23491）、P04（`ae_status` 回报 23491）。

## 4. 握手、命令、v2 帧时序

**能力协商是可选的，不是换协议**：`protocolVersion` 恒为 `1`。`hello.capabilities` 里多出 `'ack'` / `'idempotency'` 两个字符串即表示 v2 能力；v1 peer 不发这两项仍完全可用。

- **hello**（面板 → server，连接建立后首帧）：
  `{ type:'hello', protocolVersion:1, app:{ name, version, build? }, extensionVersion:'0.2.5', capabilities:[...] }`。
  v0.2 面板实发 `['project','composition','layer','property','expression','renderQueue','batch','rawScript','effect','preset','marker','ack','idempotency']`（`panel.js:99`）。`protocolVersion !== 1` 或缺 `app.name` → 关闭 `1002`；二进制帧关 `1003`；非法 JSON 关 `1007`。
- **命令**（server → 面板）：`{ id, type:'command', operation, args, timeoutMs, idempotencyKey? }`，`id = randomUUID()`（`BridgeCommand`）。**`idempotencyKey` 可选**：mutating 命令由 `ae_do` 提供，不传则 connector 生成并在响应里返回；`ae_do` 非 batch 时给每个写 op 拼 `${key}:${index}`（T25 实测 `fixed-key-1` → wire `fixed-key-1:0`），batch 用整批同一个 key，只读 op 不带 key。
- **ack（可选，仅 v2，面板 → server）**：面板在 `evalScript` **之前**先发 `{ type:'ack', id, phase:'PICKED_UP', at:<ISO> }`（`panel.js:60`）。**服务端只在 peer 的 hello 声明了 `ack` 时才接受**（`bridge.ts` `supportsAck`）：未声明时 stray ack 被忽略，避免凭空捏造 `RUNNING`。v1 peer 不发此帧。
- **响应**（面板 → server）：`{ id, type:'response', ok, result | error, idempotentReplay? }`，其中 `error = { code, message, details?, line, fileName }`。命中幂等缓存时 `idempotentReplay:true`。
- **id 匹配同步返回**：server 用 `pending: Map<id, {resolve,reject,timer,phase}>` 关联，**没有 `get-results` 两阶段工具**。`type==='response'` 且 `id` 命中才结算；`ok:true` 取 `result ?? null`，否则 reject 成 `BridgeError(error.code || 'AE_ERROR', ...)`。

```
时序（v2 peer）：
  panel ──hello{capabilities:[...,ack,idempotency]}──> server
  server ──command{id,operation,args,timeoutMs,idempotencyKey?}──> panel
  panel ──ack{id,phase:'PICKED_UP',at}──> server          ← evalScript 之前
  panel   evalScript('$._aeMcp.dispatch(raw)')  → host.jsx
  panel ──response{id,ok,result|error,idempotentReplay?}──> server
时序（v1 peer）：没有 ack 帧；超时恒 phase=UNKNOWN。
```

## 5. 鉴权与安全校验（v0.2 未变）

- **token 常量时比较**：`Buffer` 长度相等 + `timingSafeEqual(supplied, expected)`，且 `url.pathname === '/bridge'`；不满足 → `HTTP/1.1 401 Unauthorized`（`_work/smoke-results.json` T20）。
- **Host / Origin 校验**（`assertLoopbackRequest`，DNS-rebinding 防护）：Host 必须是 `127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>`，否则 `HOST_REJECTED`；Origin 为空忽略，**`file://`（任意）与字符串 `null` 允许**（CEP 从 `file://` 加载），其余须解析为 loopback hostname，否则 `ORIGIN_REJECTED`。抛错统一 `HTTP/1.1 403 Forbidden`（T21）。
- 单 client：新会话连入时旧 client 被关 `4001`；连接断开 `rejectAll(AE_DISCONNECTED)`。心跳每 **15s** `client.ping()`（`unref`）。`maxPayload = 8MB`、`perMessageDeflate:false`、仅文本 JSON。

## 6. 超时语义与 `phase` 三态（v0.2 关键）

`bridge.execute` 起 `setTimeout(timeoutMs)`，超时 reject 成结构化 `BridgeError('AE_TIMEOUT', ...)`，`details = { operation, timeoutMs, phase, idempotencyKey, hint }`。`phase` 由 `hello.capabilities` 是否含 `ack` 决定初值：

| `details.phase` | 含义 | 服务端 `hint` 与处置 |
|---|---|---|
| **`NOT_PICKED_UP`** | v2 peer 声明了 ack，**但从未回 ack**：AE 未确认拾取，命令很可能未执行，但**不是证据** | `hint`：「AE never acknowledged pickup … Read state back with ae_verify before retrying.」先用 `ae_verify` 回读再决定是否重试；**复用同一 `idempotencyKey`**。 |
| **`RUNNING`** | 已收到 `PICKED_UP` ack：命令**可能已执行、可能仍在 AE 里跑** | `hint`：「AE confirmed pickup; the command MAY have been applied. Do NOT blindly retry. Retry with the SAME idempotencyKey or read state back with ae_verify.」**禁止盲目重试**。 |
| **`UNKNOWN`** | **v1 peer 无 ack 能力**（或 peer 未声明 ack）：退化为 wire v1 行为 | `hint`：「This peer has no ack capability (wire v1). Cannot distinguish 'not picked up' from 'still running'. Do NOT assume the command was not executed.」无法区分「未拾取」与「仍在跑」；先 `ae_status` + `ae_doctor` + read-back。 |

- 三种 phase 都**不得**假定命令未执行、不得盲目重跑写操作。写操作始终带 `idempotencyKey`，重试必须**复用同一个 key**。
- `ae_status` 的 `connection.wireFeatures = { ack, idempotency }`（`getInfo`）与 `stats`（`completed` / `failed` / `timedOut` / `replayed` / `p50Ms` / `p95Ms` / `last[]`，`getStats` 取最近 200 个样本）可查能力与延迟分布；`stats.last[]` 每项含 `phase`。
- 对应缺口 **G3**（静默失败需回读，见 `verification-contract.md`）。

## 7. 幂等重放：作用域与 128 条缓存

- `ae_do` 新增 `idempotencyKey`（`z.string().max(128).optional()`）；不传时 connector `randomUUID()` 生成并在**响应**里返回。**超时重试必须复用同一个 key**，否则会被当作新命令二次应用。
- `host.jsx` 的 `dispatch` 在 **AE 进程内**用 `$._aeMcp._idem = { keys:[], payloads:[] }` 缓存最近 **`IDEM_LIMIT = 128`** 个 key 的**成功与失败**结果（`rememberIdempotent` / `replayIdempotent`；H05 验证失败结果也缓存、H07 验证 150 个唯一 key 后 keys=128/payloads=128）。相同工程、操作和参数命中时返回 `{ type:'response', id, ok, result|error, idempotentReplay:true }`（H03：`infoReads 1 -> 1`，未再执行）。
- **作用域边界**：缓存只在**单个 AE 进程内**（`$._aeMcp` 存活期），**不跨 AE 重启**，不是跨 connector / 跨工具共享；这是**幂等重放，不是跨工具事务回滚**（G2 仍未实现），也不保证原子性。
- `bridge.ts` 的 `counters.replayed` 与 `ae_status.stats.replayed` 统计重放次数（T26：`replayed 0 -> 1`）。

## 8. v1 向后兼容

- `protocolVersion` 仍是 `1`，帧的字段都是**向后兼容的新增**：`command.idempotencyKey?`、`response.idempotentReplay?`、hello 的 `capabilities` 多两项；v1 peer 忽略即可。
- v1 peer 不发 `ack` → 服务端 `phase` 恒为 `UNKNOWN`（T22：v1 hello 无 ack、stray ack 被忽略 → `phase=UNKNOWN`）；v2 peer 才可能得到 `NOT_PICKED_UP` / `RUNNING`（T23 `wireFeatures={"ack":true,"idempotency":true}`、T24 ack → `RUNNING`）。
- 「无 pickup-ack 时不能区分未拾取与仍在跑」这条**诚实限制对 v1 仍成立**；只有声明 ack 的 peer 才能把超时细分为三态。

## 9. 事件日志（v0.2 新增）

- `bridge.ts` 的 `EVENT_LOG`：`AE_TK_EVENT_LOG === '0'` → **关闭**；否则取 `AE_TK_EVENT_LOG` 的值（自定义路径）或默认 `join(dirname(CONFIG_PATH), 'events.jsonl')` = **`~/.after-effects-mcp/events.jsonl`**。
- 每个完成 / 超时请求追加一行 JSON：`{ ts, id, operation, durationMs, ok, phase, replayed, idempotencyKey }`；用 `appendFileSync` best-effort，写失败**绝不影响命令路径**。排障时配合 `ae_status.stats` 一起看。

## 10. 结构化错误与策略码

- 统一载荷 `{ code, message, details? }`（`normalizeError`）：`ToolkitError` / `BridgeError` 保留 code + details，其余 → `INTERNAL_ERROR`；`toolError` 包成 `{ error: {...} }` 且 `isError:true`。
- policy 码（`policy.ts` + `tools.ts`）：`UNKNOWN_OPERATION` / `READONLY_MODE` / `DOMAIN_BLOCKED` / `RAW_SCRIPT_DISABLED` / `CONFIRMATION_REQUIRED` / `BATCH_FORBIDDEN` / **`LOCAL_BATCH_MIXED`** / `TOO_MANY_OPERATIONS`；bridge 码：`AE_NOT_CONNECTED` / `AE_TIMEOUT` / `AE_DISCONNECTED` / `BRIDGE_SEND_FAILED` / `BRIDGE_CLOSED` / `PORT_EXHAUSTED` / `HOST_REJECTED` / `ORIGIN_REJECTED` / `AE_ERROR`；local 码：`AERENDER_NOT_FOUND` / `PROJECT_FILE_NOT_FOUND` / `JOB_NOT_FOUND` / `WAV_NOT_FOUND` / `WAV_TOO_LARGE` / `WAV_INVALID` / `WAV_UNSUPPORTED` / `SNAPSHOT_SOURCE_MISSING` / `UNKNOWN_LOCAL_OPERATION`。
- **`LOCAL_BATCH_MIXED`**（`tools.ts:136`）：local op 不能混进 host `batch.execute`（AE 侧会当 `UNKNOWN_OPERATION`）；`policy.ts` 的 `BATCH_FORBIDDEN` 先拦（`batchSafe:false`），此处是**纵深防御**，用 `batch:false` 分开调用（T32）。
- `host.jsx` 内每个非只读 mutation 与含写操作的 `batch.execute` / `script.execute` 都包在 `app.beginUndoGroup` / `endUndoGroup` 中（3 处 wrapper 覆盖所有 op，`undo_group_present` 检查；H06 finally 保证配对）。

## 11. 历史 v0.2：32 wire ops + 5 local ops 分组表（抄自 `core/registry.json`）

12 个 domain：`project / comp / layer / property / render / batch / script / effect / preset / marker / audio / system`。共 **32 wire ops**（`hostWireOps`，`host.jsx` 声明数一致，T07/T35 missing=[] extra=[]）+ **5 local ops** = **37 operations**（T04）。`access` 取值 `read` / `write` / `destructive`；`D`=destructive(需 confirm)，`!B`=`batchSafe:false`(禁入 batch)，`R`=raw(默认禁用)。**v0.2 新增项标 ✦。**

| domain | wire op | access | 标记 | 说明 |
|---|---|---|---|---|
| project | `project.info` | read | — | 工程路径 / dirty / activeItem / selection / renderQueue 计数 / app 元数据 |
| project | `project.items` | read | — | 列 folder/comp/footage，返回稳定 item ID |
| project | `project.save` | write | — | 保存，可给绝对 `.aep` / `.aepx` 路径 |
| project | `project.importFile` | write | — | 导入 footage / project / 图像序列 |
| comp | `comp.list` | read | — | 列 comp：ID / 尺寸 / 时长 / 帧率 / 图层数 |
| comp | `comp.get` | read | — | comp 设置，可选含 layers |
| comp | `comp.create` | write | — | 新建 comp |
| comp | `comp.update` | write | — | 改名称/尺寸/时序/bgColor/renderer/workArea |
| layer | `layer.list` | read | — | 列 layer、switches、timing、source ID，可选 properties |
| layer | `layer.createText` | write | — | 建文本层（font/fontSize/position 可选） |
| layer | `layer.createSolid` | write | — | 建固态层 |
| layer | `layer.addItem` | write | — | 把已有 project item 放进 comp |
| layer | `layer.update` | write | — | 改 name/timing/switches/transform |
| layer | `layer.duplicate` | write | — | 复制层，可改名/移动 |
| layer | `layer.delete` | destructive | **D** | 删层，需 `confirm:true` |
| property | `property.get` | read | — | 按 match-name 路径读属性 |
| property | `property.set` | write | — | 按路径设值，可给 time |
| property | `property.keyframes` | write | — | 设关键帧 + 插值 |
| property | `property.expression` | write | — | 设/禁用表达式，返回 expressionError |
| render | `render.queue` | read | — | 查 render queue items 与 output modules |
| render | `render.add` | write | — | 用 pre-built template 加 comp 到队列 |
| render | `render.start` | destructive | **D / !B** | 阻塞启动渲染（`removed` 记为 v0.2 淘汰，仅为 legacy peer 保留） |
| batch | `batch.execute` | write | **!B** | 写批次 1 个 undo group，纯读为 0；拒 nested batch / render / script |
| script | `script.execute` | destructive | **D / !B / R** | 原始 ExtendScript eval，默认禁用 |
| effect ✦ | `effect.list` | read | — | 列层上 effect（index / name / matchName / enabled） |
| effect ✦ | `effect.add` | write | — | 按 ADBE matchName 加 effect（`canAddProperty`，不猜显示名） |
| effect ✦ | `effect.remove` | destructive | **D** | 按 1-based index / name / matchName 删 effect |
| effect ✦ | `effect.setParam` | write | — | 设 effect 参数（`setValue`，**无时间关键帧**，见 capabilityGaps） |
| preset ✦ | `preset.find` | read | — | 枚举**显式目录**下的 `.ffx`（不猜 AE presetsDir） |
| preset ✦ | `preset.apply` | write | — | `layer.applyPreset(File)` 套用 `.ffx` |
| marker ✦ | `marker.list` | read | — | 列 comp / layer markers（time / comment / duration / chapter / label） |
| marker ✦ | `marker.add` | write | — | 单个或 `markers[]` 批量（`MarkerValue` + `setValueAtTime`） |

> 4 个 **local ops**（`wire` 名以 `local.` 开头，**不经过 WebSocket**，在 stdio connector 进程内由 `core/src/local.ts` 执行；AE 未连接也能用；全部 `batchSafe:false`）：

| domain | op（canonical） | wire | access | 标记 | 说明 |
|---|---|---|---|---|---|
| render | `render.startAsync` | `local.render.startAsync` | destructive | **D / !B / L** | `spawn` aerender.exe 非阻塞子进程，需 `confirm:true`，返回 `jobId`；替代阻塞 `render.start` |
| render | `render.status` | `local.render.status` | read | **!B / L** | 轮询 job：status / exitCode / elapsed / logTail |
| audio | `audio.waveform` | `local.audio.waveform` | read | **!B / L** | 本地 PCM WAV 解析：rate / channels / duration / peak / RMS / downsampled envelope（**波形诊断，不是视觉验收**） |
| project | `project.snapshot` | `local.project.snapshot` | write | **!B / L** | 复制**磁盘上已保存**的 `.aep` 到 `_work/snapshots/`，返回 `recoveryId`；**不含未保存内存改动、不自动回滚、不是事务** |

> `batch.execute` 在 `host.jsx` 里对 `command.operation` 属于 `batch.execute` / `render.start` / `script.execute` 时抛 `BATCH_OPERATION_FORBIDDEN`（对应 facade 侧 `BATCH_FORBIDDEN`，T17）。local op 进 host batch 另有 `LOCAL_BATCH_MIXED`（T32）。
> 能力回退 **7 条**（`capabilityGaps`）与淘汰项（`removed`）见 `core/registry.json`；`ae_catalog` 的 `gaps` 字段直接暴露前者。默认 catalog **只给精简摘要**，参数列表需 `includeParams:true`（T27 默认省 params、T28 effect ops params=4）。
