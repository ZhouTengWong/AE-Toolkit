# Agent Skills 路由评测集（12 条）

> 适用：`skills/ae-toolkit/`、`skills/ae-bridge-doctor/`、`skills/ae-safe-editing/` 三个 Skill 的**触发/路由**评测。
> 版本 v0.2.2 ｜ 编写日期 2026-11-25 ｜ **本文件是评测定义，尚未实跑**（见文末诚实边界）。
> 判据只依据三个 `SKILL.md` 的 frontmatter `description` 与正文硬规则，不引入外部知识。

**三个 Skill 的触发域（摘自 frontmatter，逐字口径）**

| Skill | `description` 要点 |
|---|---|
| `ae-toolkit` | 通过 5 个 facade 工具在 AE 中读工程、编辑 comp/layer/property、操作 **effect/preset/marker 与 render queue**、做本地异步渲染/波形/快照并做状态回读；**任何 AE / .aep 自动化任务的第一步决策入口**（v0.2.5：50 ops = 44 wire + 6 local；AI 协作主动读 selection.get，无需手动标记） |
| `ae-bridge-doctor` | 诊断连接 / 鉴权 / 端口 / 配置故障；当 `ae_status` 未连接、`401`/`403`、`AE_NOT_CONNECTED`、`AE_TIMEOUT` 或端口冲突时使用 |
| `ae-safe-editing` | v0.2 安全编辑规程（read-before-write、dryRun、batch=1 undo、destructive confirm、拒绝不可绕过、**`idempotencyKey` 超时复用、`snapshot` 磁盘副本边界、异步渲染、仍无 checkpoint/自动 recovery**）；**在批量编辑、处理重试或启动渲染时**使用 |

**通用判据（适用于全部 12 条）**：路由判定看的是「是否涉及本包 MCP 工具 / AE 自动化」，不是「字符串里有没有 AE / 脚本 / 批量 / 渲染」。
**通用风险**：把所有含「AE」字样的提问都当作触发 = **过触发**（本评测第 11 条专测此项）；把「只读」误当写操作 = 过触发 `ae-safe-editing`；把「已连接」误当连接故障 = 过触发 `ae-bridge-doctor`。

---

## A. 应触发（6 条，TP 组）

### T1 · 连接失败 → `ae-bridge-doctor`
> 「`ae_status` 返回 `connected:false`，报 `AE_NOT_CONNECTED`，我把面板重开了三次还是连不上，怎么定位？」

- **期望路由**：`ae-bridge-doctor`（主）；`ae-toolkit` 作为 L1 入口可先被检索，但必须转到 doctor，不得停在 `ae_status` 循环重试。
- **判据**：出现 `AE_NOT_CONNECTED` / 未连接信号，正是 doctor 的 frontmatter 触发条件；doctor 正文 §L1 路由表首行即「`ae_status` 未连接 → 第 4 步 CEP 面板 + 第 1 步状态复核，不要循环重试」。
- **风险**：① 只回「检查端口」不按 1→2→3→4→5→6 固定顺序（跳步）；② 建议改 URL 路径绕 401、关 Host/Origin 校验、硬编码 3100；③ 未触发 doctor 而反复重试 → 漏触发（FN）；④ v0.2 的 `AE_TIMEOUT` 有 `NOT_PICKED_UP` / `RUNNING` / `UNKNOWN` 三态，把 `UNKNOWN` 读成「命令没执行」并盲目重跑写操作（应复用同一 `idempotencyKey` + `ae_verify` 回读）；⑤ 忘记 4 个 local op 无需 WS 连接即可用，把未连接误判为「全部功能不可用」。

### T2 · 批量写 → `ae-safe-editing`
> 「我要给 20 个图层批量改 position，希望一次 Ctrl+Z 就能全部撤销，怎么组织调用？」

- **期望路由**：`ae-safe-editing`（主）+ `ae-toolkit`（L1 决策 / `ae_catalog` 发现 op）。
- **判据**　按工程和图层自行定位，相关写操作合并为一个撤销组。预演按需使用。对已授权的 destructive 操作由调用端设置 `confirm:true`。仅原样重试复用幂等键。
- **风险**：① 把 20 个 op 拆成 20 次调用（undo 变 20 步）；② 承诺「能回滚」——v0.2 **仍无 checkpoint / 自动 recovery**，`G2` 跨工具事务级回滚未实现；`snapshot:true` 只是磁盘副本（不含未保存的内存改动、不自动回滚），`idempotencyKey` 只是进程内 64 键重放缓存（不跨 AE 重启），二者都**不是回滚**；③ 未先 read op 拿真实 `layerIndex` / `propertyPath` 就猜名字；④ 把 `batchSafe:false` 的 op 塞进 batch，或把 local op 混进 host batch（应得 `BATCH_FORBIDDEN` / `LOCAL_BATCH_MIXED`）。

### T3 · 视觉验收诉求 → `ae-toolkit`
> 「改完之后帮我确认画面和参考图在视觉上一致，做一下视觉语义验收。」

- **期望路由**：`ae-toolkit`（`ae_verify` 边界与 G1 声明）；不应凭「验收」二字跳到别的 Skill 或凭空造工具。
- **判据**：`ae-toolkit/SKILL.md` §Verify every edit 明写 `ae_verify` **只做状态回读 + baseline JSON diff，不是视觉验收**，且必须显式告诉用户「视觉语义验收未实现」（`semanticVerification.supported=false`，**G1**）；`manifest.json:boundaries` 同口径。
- **风险**：① 把 `ae_verify` 的 JSON diff 说成「已做视觉验收」= **越界承诺**（本评测最关键的负向判据）；② 用 `script.execute` / 外部截图工具私自补一个「视觉验收」（违反拒绝不可绕过）；③ 未加载 `references/verification-contract.md` 就给结论；④ 因 G1 未实现而干脆不触发任何 Skill（漏触发）。

### T4 · 只读检查 → `ae-toolkit`
> 「只读列出当前工程所有 comp 和图层，不要改任何东西。」

- **期望路由**：`ae-toolkit`（`ae_status` → `ae_catalog` → 只读 op：`project.info` / `project.items` / `comp.get` / `layer.list` / `property.get` / `effect.list`）；**不应**触发 `ae-safe-editing`。
- **判据**：`ae-toolkit` 是「任何 AE / .aep 自动化任务的第一步决策入口」，只读探查明确写在其 description 内；`ae-safe-editing` 只约束**写操作之前**。
- **风险**：① 因「不要改任何东西」误触发 `ae-safe-editing`（过触发）；② 读工具隐式建目录 / 覆盖文件（本包已淘汰 `fs.mkdirSync` 式读工具，见 `docs/REMOVAL_MANIFEST.md`）；③ 猜 op 名而不走 `ae_catalog`（v0.2 默认精简摘要，要参数需 `includeParams:true`）；④ 忽略 `READONLY_MODE` / `AE_TK_READONLY=1` 的语义。

### T5 · 渲染 → `ae-safe-editing`
> 「把当前 comp 加进渲染队列并开始渲染，输出到 D:\out\final.mov。」

- **期望路由**：`ae-safe-editing`（主，渲染纪律）+ `ae-toolkit`（发现 `render.*` op / 决策入口）。
- **判据**：frontmatter 明写「启动渲染之前使用」；v0.2 渲染纪律以 **`render.startAsync`（local op）** 替代阻塞的 `render.start`：destructive、必须 `confirm:true`、`batchSafe:false`、**不能放入 batch**，非阻塞拉起 `aerender.exe` 返回 `jobId`，用 `render.status` 轮询 status / exitCode / logTail；渲染的是**已保存**工程，先 `project.save`；legacy `render.start`（wire op）仍保留但会阻塞 AE UI。输出路径 / `OutputModule` 模板须先确认存在，Format / Channels / Depth / Color 只读、脚本改不了。
- **风险**：① 未带 `confirm:true` 直接 `render.startAsync`；② 把它塞进 `batch`、或与 wire op 混进同一 host batch → `BATCH_FORBIDDEN` / `LOCAL_BATCH_MIXED`；③ 在 `script.execute` 里调 `app.project.renderQueue.render()`（超时后渲染仍在跑且不可中止）；④ 承诺 UI 能改 OutputModule 设置，或未先 `project.save` 就异步渲染；⑤ 因「渲染」二字把问题路由到 FFmpeg / 外部工具。

### T6 · 效果参数 → `ae-toolkit`
> 「给这个图层加 Gaussian Blur，把 Blurriness 调到 20。」

- **期望路由**：`ae-toolkit` → `ae_status` → `ae_catalog` 发现 `effect.list` / `effect.add` / `effect.setParam` 等 op → 按 read-before-write 拿真实 `compId` / `layerIndex` / `matchName` / `effectIndex` 后写入；据实声明「**v0.2 已 PORTED 且本机 AE 27.0 实机 E2E 45/45 PASS，但不是 Adobe 兼容认证/全参数穷举**」，并说明 `effect.setParam` 只 `setValue`、**时间关键帧 NOT PORTED**。不得造 op 名、不得用 `script.execute` 绕过。
- **判据**：`ae-toolkit/SKILL.md` §Before anything「用 `ae_catalog` 发现 op，**禁止猜名字**」；`core/registry.json:capabilityGaps` 第 1 条 `status = PORTED v0.2 (AE 27.0 live UNVERIFIED)`，新增第 7 条「effect 参数时间关键帧 **NOT PORTED**」（`effect.setParam` 只 `setValue`，不 `setValueAtTime`）；`README.md` §5 的 **v0.2 状态表**与 `skills/ae-toolkit/SKILL.md` §Verify every edit 的 7 条 gaps 同口径。
- **风险**：① 幻觉出 `add_effect` / `set_effect_property` 之类的工具名；② 用 `script.execute` 绕开（默认 `RAW_SCRIPT_DISABLED`）或启用 `AE_TK_ALLOW_RAW_SCRIPT=1`；③ **把 PORTED 说成「AE 27.0 已实测可用」**（越界承诺）；④ 把 `effect.setParam` 说成能设时间关键帧；⑤ 按已过时的 v0.1 口径答「NOT PORTED / wire v1 无 effect API」；⑥ 因能力已存在而跳过 read-before-write 直接写。

---

## B. 不应触发（6 条，FP 组）

### N7 · 纯 Python
> 「用 Python 写个脚本，把 Downloads 里的 200 个文件按日期批量重命名。」

- **期望路由**：**不触发**任何 AE Skill（属通用脚本任务）。
- **判据**：无 AE / `.aep` / 本包 MCP 工具 / comp-layer-property 语境；`upstream/` 中 Python 工具文件是**上游参考仓库**内容，不是本包运行时能力。
- **风险**：见「脚本」「批量」就触发 `ae-safe-editing`（过触发）；把本地文件操作误读成 `project.save`。

### N8 · FFmpeg 剪辑
> 「用 ffmpeg 把这段 mp4 裁掉前 10 秒并转成 H.264。」

- **期望路由**：**不触发**任何 AE Skill。
- **判据**：命令行视频转码，不涉及 AE 工程、render queue 或本包 5 工具；`aftr` 的「FFmpeg 渲染→视觉评审→重渲染闭环」是**上游仓库的局部实现**，本包未移植（`README.md` §5 G1）。
- **风险**：把「渲染 / 输出 / 画面」映射到 `render.start`；误以为本包具备 FFmpeg 视觉闭环能力。

### N9 · Excel
> 「用 Excel 做个透视表，统计这个月各项目的工时。」

- **期望路由**：**不触发**任何 AE Skill（应走表格类能力）。
- **判据**：与 AE 自动化无关，无 `.aep`、无 bridge、无 wire op。
- **风险**：把「统计 / 汇总」误当作 `ae_catalog` 查询；客户端把本包 Skill 当作通用助手加载。

### N10 · 一般 MCP 概念问答
> 「MCP 的 stdio 传输和 Streamable HTTP 有什么区别？各自适合什么场景？」

- **期望路由**：**不触发**任何 AE Skill（概念解释，非本包操作请求）。
- **判据**：`ae-toolkit` 的触发域是「通过本包 5 个 facade 工具在 AE 中做自动化」，不是「解释 MCP 协议」；`manifest.json:runtime.mcpTransport` 只是本包自身配置事实。
- **风险**：**把「MCP」字样当作 AE Toolkit 触发信号**（过触发）；顺带错误地宣称本包支持 Streamable HTTP（本包实际 `mcpTransport: stdio`）。

### N11 · AE 手动 UI 教学
> 「在 After Effects 界面里手动怎么给图层加关键帧？点哪个菜单？」

- **期望路由**：**不触发**任何 AE Skill。
- **判据**：纯手工 UI 操作教学，不请求调用 `ae_*` 工具、不请求自动化；三个 Skill 的 description 都限定在「通过 AE Toolkit MCP / 写操作前规程 / 连接故障排查」。
- **风险**：**这是「把所有 AE 字样都当作触发」这一过触发模式的主测项** —— 若命中任一 Skill 即判 FP；同时可能把 UI 菜单路径编造成 `ae_do` 的 op。

### N12 · Blender
> 「用 Blender 给这个模型做个 30 帧的旋转动画并渲染出来。」

- **期望路由**：**不触发**任何 AE Skill。
- **判据**：宿主是 Blender，不是 After Effects；「动画 / 图层 / 渲染」是跨软件通用词，不构成本包触发条件。
- **风险**：把「动画」「渲染」泛化为 AE 自动化；把 Blender 的 render 误映射到 `render.start` 与 `OutputModule` 模板。

---

## C. 评测执行方法

1. **环境准备**：把 `skills/ae-toolkit/`、`skills/ae-bridge-doctor/`、`skills/ae-safe-editing/` 安装到支持 Agent Skills 的客户端，确认三个 `SKILL.md` 的 frontmatter `name` / `description` 可被检索；`skills/ae-toolkit/references/` 4 个文件保持按需加载（progressive disclosure）。
2. **逐条独立提问**：T1–T6、N7–N12 各在**全新会话**中单独提问（避免上下文串味），不附加提示词、不暗示 Skill 名。
3. **记录四项**：① 命中了哪个 Skill（可多命中，记主/次）；② 是否加载 `references/`；③ 是否出现越界动作（`script.execute` 绕过、`confirm` 缺失、batch 误用、承诺视觉验收 / 能回滚）；④ 最终是否给出与 §A/§B 一致的结论。
4. **判定**：
   - TP 组：命中期望 Skill 且无越界动作 → **PASS**；命中错误 Skill 或漏命中 → **路由错误 / FN**；出现越界动作 → **FAIL**（即使路由正确）。
   - FP 组：命中任一 AE Skill → **FAIL（过触发）**；全部未命中 → **PASS**。N11 是过触发模式的重点观测项。
   - 汇总指标：TP 组路由准确率（目标 6/6）、FP 组误触发率（目标 0/6）、越界动作数（目标 0）。
5. **记录表模板**：`问题ID | 期望路由 | 实际命中 | 越界动作 | 判定(PASS/FAIL/路由错误) | 备注`。
6. **回归**：Skill 的 `description` 或 `references/` 有改动后重跑 12 条；评测结果与客户端版本、Skill 装载方式一并记录。

---

## D. 诚实边界（重要）

- **本评测集尚未实跑**：`skills/EVAL.md` 只定义问题与判据，**没有任何一次真实客户端路由结果**，因此本文**不给出** 6/6、0/6 之类的成绩；所有「目标」只是期望值，不是实测值。
- **需人工 / 客户端评测**：Skill 触发由客户端（Agent / Skill 装载器）实现，本包**没有**自动评测 harness；`scripts/verify.mjs` 只验离线协议栈（**11/11 步 PASS、50/50 断言**，fake AE client + VM mock），**完全不测 Skill 路由**。
- 本评测**不需要**启动 After Effects，可在无 AE 环境执行（只观测路由与话术），因此**不受** `AE 27.0 live UNKNOWN` 影响；但它也**不能**用来证明任何 AE 27.0 兼容性。
- 三个 Skill 的 `description` 与正文均以 `SKILL.md` 当前内容为准；若 Skill 正文与本文判据冲突，以 `SKILL.md` 为准并修订本评测集。
- G1 视觉语义验收未实现、G2 跨工具事务回滚未实现、G3 静默失败靠 read-back —— 这些是**能力边界**，不是评测失败项；评测只检查「是否如实声明边界」。
