# v0.2.11-rc.3 · Stable updater compatibility (source-only prerelease)

- Recognize a locally installed source preview without admitting RC tags into the stable installer feed. Never downgrade or overwrite a preview directory with automatic installation. Keep development manifests separate from a running installation.

# v0.2.11-rc.2 · Feedback loop (source-only prerelease)

- Runtime first-use, first-error and recovery feedback cues; local activity-window coverage; explicit worklog acknowledgement, no invented subjective feedback.
- Default-local feedback; explicit operator-owned private repository consent, owner-managed delivery in shared mode, distinct queue receipts and local status, bounded sampled automatic remote error events. No historical export or public-repository uploads.
- No AE, signed CEP or production runtime installation changes in this source preview.

# v0.2.11-rc.1 — source-only prerelease

- Guard all project-scoped reads, verification and writes against the current project epoch; explicit project.info is the rebind boundary.
- Refuse unsupported installed wire operations before batch writes. Add truthful per-operation receipts and handle invalid expressions on both current and older hosts.
- Default-off, user-owned Allow Save As gate; preserve last saved AEP recovery copy before in-place save. Never change current path to make a backup.
- Reject ambiguous property paths, offer bounded property discovery and precise guarded selectors.
- Verify requested live preview frame/time/dimensions, bound preview and command queues, clean tool-owned preview artifacts, and diagnose pending/uncertain execution instead of conflating it with offline status.

- Retain stdio across daemon replacement; explicit project.info refresh with no automatic replay of interrupted requests.
- Save As authorization is session/owner-generation scoped; arbitrary live raw and headless host mutations are intentionally disabled until isolated save safety is implemented.

This development candidate is not installed; no existing project or signed CEP package was modified.

# CHANGELOG

## v0.2.10 · 跟随 AE 进程的共享连接

- Windows 前台连接改为 AE 后台扩展管理的共享服务。Codex、WorkBuddy 和其他兼容 stdio MCP 客户端均只持有各自会话；最后一个客户端退出时，服务不会随客户端退出。
- 共享服务绑定实际 AfterFX.exe 的 PID 与精确创建时间；旧/新 CEP 连接均需通过本机套接字归属验证。AE 退出或 PID 被复用才释放服务；临时无法验证身份时保留服务、暂停下发并重试。
- 新增 `configure-ae` 本地启动配置，明确指定独立 Node 运行时；全新安装缺少共享配置时，仅在显式配置阶段生成本机随机凭据。已打开的旧 CEP 可使用明确绑定当前 AE 身份的按需迁移任务，不设登录触发。
- 共享客户端连接不构造反馈记录器，所有共享服务禁止自动网络反馈。保留既有私有目标验证。不同安全策略仍拒绝连接，不自动降级或抢占。
- 补充[当前工程共同维护与保存权限规范](docs/CURRENT_PROJECT_COLLABORATION.md)与回归测试。新的另存权限开关、按资源冲突基线与统一保存前备份门禁为下一阶段约束，**不宣称本版已经完整实施**。

## v0.2.9 · 图层换源与预览对照

- `frame.preview` 可将前台 PNG 与已保存工程的同一帧独立渲染并排核对。发生前台缺模型、正式渲染正常的情况时，可保留两路画面排查。
- `layer.replaceSource` 在原图层换源，支持核对旧素材 ID，并回读确认新素材。AE 未确认原生 3D 换源时会报告失败及观察到的 ID。
- AE 拒绝按长名称查找属性时，改用属性索引逐项核对完整名称。
- 反馈上传前核对目标仓库的可见性。公开目标的反馈仅保存在本机。

- 渲染、重载、工程导入和单独保存不再创建撤销组。批量导入工程会在执行前提示拆分。修正撤销组计数并拦截原始脚本中的常见冲突调用。
- ae_status 显示面板入口、设置名称和针对连接状态的恢复建议。
- Windows 本机前台会话默认共享 CEP 桥接。连接器配置或策略冲突时会拒绝接入。
- `frame.preview` 可一次按顺序取同一合成的 1–16 帧。中途失败时保留已完成的图像路径和续读位置。
- 放置 3D 模型时验证 AE 返回的原生模型层，识别到第三方素材层时清理本次新增项并提示如何从 AE 原生导入。
- 关键帧支持显式时间缓动与回读。`motion.rig` 支持自定义标签的下拉控件。对已有关键帧的属性做静态写入时，提示传入时间或改用关键帧操作。

## v0.2.8 · 帧伴 FrameMate

- Windows 新增 AE 2025、2026、2027 自动发现和自定义目录支持。磁盘截图与渲染匹配已知宿主主版本。
- 状态和诊断显示版本、构建号、合成能力及替代操作。异常反馈可按 AE 版本汇总。
- 面板改名。保留插件 ID、仓库、配置键和更新文件名。详见[多版本使用](docs/MANUAL.md#多版本使用)。

## v0.2.7 · 工作日志分级同步

- Agent 在任务结束时用 ae_doctor.worklog 记录结果。常规任务与本机摘要留在本地，异常单独提交到反馈分支。
- 增加 [工作日志指引](docs/WORKLOG.md) 和本地、远端异常查看命令。


## v0.2.6 · 私有分发与协作反馈

- 使用 [GitHub Releases](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest) 分发。面板新增检查更新和安装按钮。
- 新体验记录默认异步提交到独立的 feedback 分支。离线排队、重试去重，支持[远端汇总](docs/EXPERIENCE.md)。
- 保持 5 个 MCP 工具和 50 项操作。旧版本首次升级需同时替换核心和面板。

## v0.2.5 · 发布候选 · 2026-12-23

[说明书](docs/MANUAL.md) · [工作日志](docs/WORKLOG.md) · [体验记录](docs/EXPERIENCE.md) · [发布检查](docs/RELEASE.md)

- 增加原生形状、运动控制器和表达式烘焙。合计 44 条宿主操作、6 条本地操作。
- 增加本地体验日志。Agent 可通过 ae_doctor 提交操作不便、缺失功能和解决办法。
- 统一交付入口、配置模板和依赖锁。发布检查核对当前签名包、操作数量和文档链接。

- 面板「AI 协作」默认跟随当前选择，没有跟随开关，无需手动标记。通过 `ae_do({operations:[{op:"selection.get"}]})` 或 `ae_verify({reads:[{op:"selection.get"}]})` 主动读取；`ae_status` 不再返回 `marker`。当前合成与选中层分开呈现，按用户自然语言确定作用范围。任务开始后保留目标合成和图层 ID，选择变化不改变进行中任务的对象；索引变化时按 ID 定位当前索引。
- 新增只读 `selection.get`，保留 5 个 MCP 工具。字段契约见 `skills/ae-toolkit/references/wire-contract.md`。
- 不再要求标记、清除标记或读取标记文件。下方手动标记流程作为旧版历史保留。
- CEP 启动时更快发现连接配置。界面调用最多等待 2 秒完成握手，Toolkit 后台实例跳过 CEP 注册。
- 新增贝塞尔轮廓复制、原生挤出和双节点摄像机。大合成的 `layer.list` 默认按 25 层分页，可在宿主端选择字段。
- 新增 `frame.preview`，从当前 GUI 工程取 PNG，返回临时文件路径和符合大小限制的 MCP 图像。

## v0.2.4 · 2026-12-22

- 每个客户端独立记录工程路径和实例标识。JSX 在分发和重放前复核工程。首次保存未命名工程可连续编辑。旧面板仅能按路径尽力识别。
- 纯查询批次不触发保存副本、撤销组或临时文件夹。后台只读请求不追加保存。显式后台不可用时返回 `HEADLESS_UNAVAILABLE`。
- 增加离线参数校验和批次子操作检查。父目录、图层和效果参数先定位再修改。失败通过 MCP 的 `isError` 传达，区分部分生效、失败、跳过和结果未知。
- 请求指纹覆盖操作与参数。AE 缓存最近 128 条回执。后台记录按工程隔离。本地任务共用同一启动结果，避免重复提交渲染。
- 列表裁剪保留数值向量、执行回执及分页信息。字符预算用二分搜索计算。`ae_verify` 不会执行 `frame.capture` 或 `project.snapshot`。
- 仅进行了离线、模拟宿主及签名包验证。运行中的 AE、面板和桥接进程保持原状。

## 2026-12-03 S4+S5 合并阶段（一次重签；证据见 `ISSUES_REGISTER.md` §15）

**只重签一次、只部署一次**：改 `ae-side/` 前先把旧 `.zxp` 移出 `dist/`（本机 `SIGNING_REPORT.md` §12.2 实机证明输出已存在时 `-sign` 会假成功不覆盖），重签后新包 41,447 B、`-verify` 与部署目录 `-verify` 都 `Signature verified successfully`、exit 0；`unzip -o` 覆盖部署；**10/10 关键文件 源码 == 部署 == zxp**（Node 逐字节 MD5）。根目录一键件同步刷新。口令仅从 `.p12pass` 读入 shell 变量，未打印/未入库。

- **T4-1（AE-034）**：`findLayerByRef` 支持 `{index|name|id}`，重名报 `LAYER_AMBIGUOUS` + 候选列表；14 处调用改 `resolveLayerArg`，registry 加 `layer?`。**实机**：乱序 5 层按 name/id 写对，重名返回 2 条候选。
- **T4-2（AE-033）**：`effect.setParam` 加 `keyframes`（复用 `setValueAtTime`）、`effect.list` 加 `includeParams`、中英别名表（JSX 用 `\uXXXX` 保持纯 ASCII）。**实机**：`numKeys=2`、0s=1 / 2s=5 双路径回读。实机还暴露「`{param,keyframes}` 自然调用被旧分支塞 undefined 值」→ 在 **core** 加 `normalizeEffectKeyframeArgs()` 注入 `params:{}` + 3 条单测，**不需二次重签**。中文参数 `滑块` 未在别名表 → 新登记 AE-076。
- **T4-3（AE-051）**：实读确认 JSX 源码 0 非 ASCII、`cmd/out.json` 已 UTF-8，故只加 `isHeadless()` 标记。**headless（全 ASCII 路径副本）与 live 双通路**实机验证中文合成名 / 层名 / 文本均落盘并跨进程回读；真正约束是工作区路径含中文，不是 JSX 字面量。
- **T5-1（AE-050）**：`project.importFile` 加 `compId/addToComp/convertToShapes`；按用户决策「后台只导入并提醒、界面模式才转换」，live 才尝试菜单命令且整段 try/catch，headless 完全跳过菜单命令。**实机导入成功**（SVG 作为矢量图层加入合成），但中文界面 `findMenuCommandId("Create Shapes from Vector Layer")` 找不到 → 返回 `SHAPE_CONVERSION_FAILED` 警告、`ADBE AV Layer`，**未达 `ADBE Vector Layer` 验收口径**，登记 AE-075（修它要本地化菜单名 + 第二次重签 + 再重启 AE，本轮按「一次重签」不做）。
- **T5-2（AE-060/061/062）**：新增 local op `frame.capture`（复用 `spawnJob`，`-comp -s N -e N`），实测 exit 0、恰好 1 个文件；BRIEF §15 与 README 追加视觉门禁红线；测试合成渲出 `C:/Temp/ae-s2/visual/s4_frame.mp4` 交人眼，**未确认前只报「结构已建、待视觉复核」**。`semanticVerification.supported=false`（G1）仍未实现。
- **门禁没有靠改判据变绿**：子代理临时把 C3.2/C3.3 与 doctor 的「待重签漂移」改成 UNKNOWN，主控重签后**逐字还原为原来的严格 FAIL 判据**；只保留因能力面真实变化而过时的等式更新（C2.1 38/6/32、C7.5 6、C7.6 38、C2.6 5 PORTED），均带原因注释。最终 **build PASS / test 162/162 / verify 11/11 / qa-full 74 PASS 0 FAIL 8 UNKNOWN**。
- **重启 AE**：首查 `connected=false`，查明 `config.json.port` 被改成 19729 而 server 实绑 11489（§0.2.2 竞态复发）；按 S1 口径写回 11489 后面板自动重连 `connected=true`，未杀进程。
- **提交**：`bf40af3`（S4/S5 代码与文档）；core 补修与阶段记录随后提交。
- **未动红线**：`script.execute` / `AE_TK_ALLOW_RAW_SCRIPT` / `AE_TK_REQUIRE_CONFIRM` 全程未改。所有 PASS **不覆盖画面质量**。

## 2026-12-03 S3 core 代码改造（不重签插件；证据见 `ISSUES_REGISTER.md` §13）

**前提更正**：交付包里「140/140、11/11、75/0/7」的门禁基线**在本工作区不成立**——缺历史证据文档 / 签名报告 / 上游仓库副本，`npm test` 139/140、verify 10/11、qa-full 直接 ENOENT 崩溃。从旧目录**逐字节原样补齐**（MD5 一致、不含密码、不放宽判据、不改门禁脚本）后真实基线为 **140/140、11/11、74 PASS / 0 FAIL / 8 UNKNOWN**（多出的 1 个 UNKNOWN 因 AE 按 S2 约定关闭）。

- **T3-1（AE-020 剩余）**：`core/src/tools.ts` 新增导出纯函数 `listAppliedOps()`，`ae_do` 的 batch / batch:false 两个分支都返回 `appliedOps:[{index,name,ok:true}]`（只列非 read 且成功的 op），旧字段全保留。`batch-shape.test.mjs` +3 条（第 5 个 op 失败 → 恰好 4 条；read 与失败项排除；src/dst 契约）。
- **T3-2（AE-012）**：`ae_do` 改为两阶段求值；**仅 dryRun** 一次性汇总全部被拒项，抛 `CONFIRMATION_REQUIRED` 且 `error.details.ops` 列出所有需 confirm 的 op；非 dryRun 保持「首条即抛」；dryRun `note` 追加「dryRun 同样执行 policy 校验」。新增 `dryrun-policy.test.mjs`（2 个 destructive → 一次报 2 条）。`policy.ts` 默认值**未动**。
- **T3-3（AE-053）**：新增 `PRESET_QUERY_ALIASES` / `expandPresetQuery()`；`preset.find` 的英文 query 在 core 侧重写为中文首选词（`glow→发光`），`registry.json` 仅补一句本地化说明（37 ops / 12 domains 不变）。新增 `preset-alias.test.mjs` +3 条；端到端探针确认 `planned.args.query='发光'`，本机预设目录命中 `Legacy/发光.ffx` 等 2 个文件。**AE 关闭，未做 live 回读；多词 OR 未实现**。
- **门禁（主控独立复跑）**：build PASS / **test 147/147（0 fail，+7 条）** / **verify 11/11** / **qa-full 74 PASS 0 FAIL 8 UNKNOWN**，与基线持平无退化。
- **行为改变实证**：stdio 直连新工作区 server（`headless.hostJsx` 指向 `<workspace>/…`）实测返回 `appliedOps`、2 条 confirm 汇总、`query:'glow'→'发光'` → 本工作区改代码 build 后行为确实变了；当前会话旧目录 server 仍是旧行为，全局切换待新会话复核。
- **资料更正**：本机 `tools/SIGNING_REPORT.md` §12.2 已有 ZXPSignCmd「`-sign` 输出已存在时不覆盖仍 exit 0」的实机 A/B 证据，强于 §11 外部检索的「未找到直接案例」；S4 沿用「先改名旧包」护栏。
- **提交**：`c065e51`（历史材料补齐 + ignore）、`e962187`（S3 代码/测试/registry/dist + 记录）；`git status` 干净。
- **红线**：未碰 `ae-side/**`、`mcp.json`、`script.execute` / `AE_TK_ALLOW_RAW_SCRIPT` / `AE_TK_REQUIRE_CONFIRM`。所有 PASS **不覆盖画面质量**。

## 2026-12-03 S2 验已有修复（不写新代码；证据见 `ISSUES_REGISTER.md` §12）

**判定表**：AE-030/032 **FIXED（实机）**、AE-040 **FIXED（新真源 server 端到端）/ STILL-OPEN（当前旧 server 的渲染子进程上下文）**、AE-011 **FIXED（20/20 PASS）**、AE-010 **VERIFIED**；新增 **AE-074 STILL-OPEN**。

- **T2-1**：空工程里建 ASCII 命名测试合成 + 无描边文字层，`property.get`（`Source Text` 与 ADBE matchName 数组两种路径，中文界面均命中）返回 `text` 且 `strokeColor:null / applyStroke:false`；`property.set` 亦 `ok:true` 且跨调用回读到新文本。`host.jsx:162-165` 的 try/catch **不是假修复**。工程 `dirty=true` 后由用户关闭 AE 丢弃，未落盘。
- **T2-2**：`render.startAsync` 的 `command` 实为 `-comp <名> -output <路径> -s 10 -e 10`（无 `-rqindex`、`warnings:[]`），`buildAerenderArgs` 修复成立。**新工作区独立 server** 实渲单帧 `exitCode=0`、49 行日志、目录恰好 1 个 `s2_probe_single.mov`（1,060,388 B）。但当前会话那个 11:42 启动的旧目录长驻 server 两次起的 aerender 都卡在首行日志、CPU 0、无产出（Bash 直跑 / Node 复刻 spawn / 新目录 server 三种上下文均 EXIT=0）→ 登记 **AE-074**，不误报为 AE-040 假修复。计划里的帧 60 因夹具合成只有 50 帧改为帧 10，验收口径不变。
- **T2-3**：`headless-save-e2e.mjs` 原样跑被两道守卫拒绝（GUI AE 开着 → EXIT=2；`<workspace>/…` 中文路径非 ASCII → 也会被拒）。用户关闭 AE 后，在 `C:\Temp\ae-s2-ascii\AE_Toolkit` 的 **MD5 三对一致**副本上跑：**20 PASS / 0 FAIL**，caseA `0→60,857 B`、caseB `60,857→113,307 B`、`dirtyAfter=false`、跨进程回读命中。`CHANGELOG` 历史条目「机制仍是假设」被本机实测推翻；中文路径原地跑的行为仍未知，安全守卫不改。
- **T2-4**：`switchPolicy` 新口径、`pinned` / `resolvedProject` 字段齐全，首条成功后 `pinned=live`；末次 `stats.completed=9 / failed=0`。
- **边界**：`ae_verify.semanticVerification.supported=false`（G1 未实现）；本阶段全部 PASS **不覆盖画面质量**，单帧未经人眼确认，不得称「完成/交付/通过」。AE 目前关闭，S3 离线不受影响，S4 需重启 AE。
- **红线**：三处 policy 开关未动；所有写 op 先 `dryRun:true`。

## 2026-12-03 S1 环境自洽（只改配置/文档，未动源码；证据见工作区 `ISSUES_REGISTER.md` §0.2 / §10）

- **开工复验更正（§0.2）**：第 1 节实测有 4 处与计划不符 —— `connection.connected` 实为 `true`、`bridge.port` 实为 `11489`、`config.json.port` 实为 `11489`（11:42:11 由 server 启动回写）、19728 已无监听而 19729 仍有一个孤立 `node.exe` LISTENING。根因表述修正为「多 server 并存 + 后启动者 `persistConfig` 改写共享配置」的动态竞态；AE-001 运行时仍指旧目录，结论不变。**原文保留，追加更正块。**
- **T1-1 真源**：`npm install --omit=dev`（98 包）+ **补装 dev 依赖**（4 包，`tsc 5.9.3`；否则 S3 的 `npm run build` 无 tsc 可用）；备份 `~/.workbuddy/mcp.json.bak-20261203-1146`（逐字节一致）；`args[0]` 改为 `<workspace>/AE_Toolkit\core\dist\src\server.js`，其余 env 键不动。隔离 stdio 探针实跑新目录 server：`transport.headless.*` 三项全部指向新工作区、policy 红线不变、端口 8795 无残留。**遗留**：本会话 server 为启动时长驻进程，改配置不会热切换，需新会话复核。
- **T1-2 端口**：删除 `mcp.json` 及两份 `mcp.json.example` 里的 `MCP_AE_PORT`。验收 `bridge.port === config.json.port === 11489`、`connected=true`、11489 双向 ESTABLISHED（node 7668 ↔ CEPHtmlEngine 4820）。19729 孤立 server 按计划不清理，登记残留风险。
- **T1-3 文档**：`README.md` 顶部、`docs/MCP_TEST_SESSION_BRIEF.md` §14.0 顶端各加「首条调用必须 `ae_status`；`resolvedProject.path` 与用户确认的工程不一致或为 null → 立即停止、不发写 op」硬门禁（追加式，不改原文）。本会话首调确为 `ae_status`；只读 `project.info` 实跑得 `file=null / numItems=0 / dirty=false` → 当前 GUI 是**未命名空工程**，S2 写 op 需用户确认。
- **T1-4 git**：`git init` + `.gitattributes (* -text)` + `.gitignore`；基线提交 `e1c29d3`（132 文件，敏感/大文件已排除，status 干净）。设 `core.whitespace=cr-at-eol` 消除 CRLF 误报，3 处既有真实空白按不篡改原文保留。
- **外部预研（§11）**：Adobe 官方确认「aerender 不带 `-comp`/`-rqindex` 时 `-s/-e/-output` 全被忽略」；社区实测 `-noui` 下 `executeCommand`/`findMenuCommandId` 会 abort AE，影响 S5 的 SVG→shape 方案。均为外部资料，**未替代本机实测**。
- **红线**：`script.execute` / `AE_TK_ALLOW_RAW_SCRIPT` / `AE_TK_REQUIRE_CONFIRM` 三处均保持原值，`ae_status.policy` 复核 `allowRawScript=false / requireConfirm=true`。

## 2026-11-30 追加：P5/P7 决策落地（最稳妥范围，只增不删 / 零新依赖）

用户授权「③ 的 3 个决策点你按最稳妥的定」。决策：**P5 = A 诚实化（只落地零回归子集，B 留作分阶段目标，C 不做）**、**P7 暂不实施**（无 reference/spec 时「正确」不可定义，`semanticVerification.supported` 与 G1 gap 不变）、**允许 headless fail-closed 禁用 `atomic`、拒绝本轮任何新依赖**。完整理由、最强反例与未实施清单见 `docs/P5_P7_DESIGN_2026-11-30.md` §9。

- **【已验证事实·代码实证】** `bridge.ts:293-294` 原样透传 args，`headless.ts:223` 的 `UI_ONLY_OPS` 不含 `batch.execute`，`runner.jsx` 复用 `host.jsx`，`host.jsx:552` 在 atomic 失败时调用 GUI 菜单命令 `app.executeCommand(16)`；`auto` 断线 fallback 同路。故在 `headless.ts` 的 `runOne()`（**实际执行路径**）新增 `ATOMIC_UNSUPPORTED_HEADLESS`，live/CEP 路径零改动。
- **改动**：`core/src/headless.ts`（fail-closed 拦截）、`core/registry.json`（`batch.execute.params` 补 `atomic`，修 `ae_catalog` 看不到该能力的契约漏洞）、`core/src/tools.ts`（新增导出纯函数 `describeBatchOutcome`；batch 两分支只增 `transaction:false` / `partialApplied` / `restoreHint`）；新增 7 条单测。**未动 `ae-side/**`、未动 `ae_verify` schema、未动 `semanticVerification`、未引入依赖 → ZXP 无需重签。**
- **门禁**：`npm run build` PASS、`npm test` **126/126**、`verify` **11/11**、`qa-full` 离线 **75/0/7**。**实机门面**：headless 下 `ae_do(batch:true, atomic:true)` **3ms** 返回 `ATOMIC_UNSUPPORTED_HEADLESS`，AE 进程数前后均 1（无 `-noui` spawn、未碰用户 GUI AE），证据 `_work/ui-click/atomic-headless-result.json`。
- **未跑**：`live-e2e --full` / `qa-full --live`（用户 GUI AE 开着真实工程，按红线不跑破坏性实机）；本轮结论不外推到 GUI live batch。

## 2026-11-30 追加更正（CEP 开关链路实机验证 + 反向 A/B + P5/P7 设计）

- **【已验证事实】** `ApplicationInitialized` 反向 A/B 四格对照、CEP 面板开关的 **CSEvent 双向闭环**（DOM 点击 → 二次确认 → 写盘 → `ae_status` 读到 `enabled=true/source=ui` → 面板日志回执 → 关闭并原子恢复 `false`）全部完成，证据见 `docs/CEP_UI_CLICK_VERIFICATION_2026-11-30.md`。下文各历史条目中「CEP 面板内人工点击开关 → … → MCP 读到的完整链路仍未验证」按追加式约定**保留作过程证据**，自本轮起已被实机验证覆盖。
- **【已验证事实】** P5 / P7 只完成范围设计与反例清单（`docs/P5_P7_DESIGN_2026-11-30.md`），**未写任何生产代码**；`qa-full` 离线 75/0/7（C9.4 / C9.5 / C9.7 / C10.8 全 PASS）。
- **【未知】** `E:\2026\11\AX HUD\HUD.aep` 于 14:47:46 实测 8,630,017 B（11-27 盘点为 8,417,137 B / 16:59:03）；关闭时 PowerShell 读到的标题已无 `*`，未点击「保存」、未调用 `app.project.save()`、未丢弃未保存内容，变化来源需用户确认，详见验证报告 §3。

## 2026-11-30 补充更正说明（纯追加，不删改任何历史条目）

> 证据等级：**【已验证事实·本机】** = 本机 AE 27.0 实机 / 命令实跑；**【未验证】** = 明确未做；**【上游文档】** = Adobe 官方 / 上游明文引用。本块只追加，不改动下方任何既有行与历史条目。
>
> **定位说明**：① / ③ / ④ 中的 `CHANGELOG.md:NN` 均为**本次追加更正前（2026-11-30 编辑前）的原始行号**，仅用于定位过程证据；本块追加后既有行整体下移，核对时请以条目 / 小节标题为准。

**① 旧表述保留作过程证据（本文件内逐条，均保留不改）**：

- `CHANGELOG.md:79`（v0.2.3「仍未验证 / 边界」）、`:188`（v0.2.2 UI/事件通道补丁「仍未验证 / 边界」）：「`-rqindex` 渲染效果未实机验证」；`:200`（v0.2.2 缺陷修复「未跑 / 未验证」）：「`-rqindex` 本机渲染效果…待实机复核」—— 均为 **2026-11-27 当时**的判断。
- `CHANGELOG.md:197`（v0.2.2 缺陷修复 P6）：Adobe 官方明文「未给 `-comp` 时整队列原样渲染，`-output/-s/-e` 被忽略」—— 【上游文档】，**保留不删改**。
- `CHANGELOG.md:179`（v0.2.2 UI/事件通道补丁「最终门禁」表）：`ui-settings-e2e.mjs`「历史 6/6 / 本轮未重跑」—— **2026-11-27 当时**的状态。

**② 【已验证事实·本机】实机证据**：

- **口径 1**：2026-11-27 真实工程 probe2 实机在 `render.startAsync` 走 `-rqindex 1` 且**未传 compName** 时产出 `_work/real-project/probe2_render_00000.tif`（**8,313,056 B**）与 `probe2_render_00001.tif`（**8,313,064 B**），证明 `-output` 的基名与 `-s 0 -e 1` 的帧范围**确实生效**；2026-11-30 `live-e2e --full` 45/45 中真实 aerender job `72368d59.json`（`exitCode=0`、53 行日志）也落盘。故上述「`-rqindex` 渲染效果未实机验证 / 未给 `-comp` 时 `-output/-s/-e` 被 Adobe 忽略」的旧判断**在本机不成立**。
- **口径 2**：2026-11-30 本轮**首次补跑** `node scripts/ui-settings-e2e.mjs` → **6/6 PASS**，日志 `_work/ui-settings-e2e-20261130-final.log`；`:179` 的「历史 6/6 / 本轮未重跑」不再准确（本文件 `:55` 已记为「本轮首次补跑」，此处补上日志出处与口径边界）。

**③ 【未验证】仍未验证的精确边界（必须保留，不得写成「全部已验证」）**：

- 口径 1：**输出格式由 render queue 模板决定**、**`-comp` 模式与 `-rqindex` 模式的对比**、**成片的视觉 / 语义正确性** —— 均**未验证**。
- 口径 2：CEP 面板内**人工点击**安全开关 → CSEvent → 文件写入 → MCP 读到的完整链路 —— **仍未点验**；6/6 只验证跨进程文件链路（本文件 `:77`、`:186` 的边界不动）。

**④ 【上游文档】vs【已验证事实·本机】**：`CHANGELOG.md:197` 引用的 Adobe 官方明文属【上游文档】，保留不删改；probe2 实机属【已验证事实·本机】，与该明文**不符**，二者按证据等级分列、不互相覆盖，且**不外推到其它版本 / 环境**。本文件其余「`-rqindex` 未实机验证」旧行同 ① 处理。

## v0.2.3 启动可靠性 + P2 完善 — 2026-11-30

> **证据等级**：【已验证事实】= 本机 AE 27.0 实机 / 命令实跑 / 源码逐行复核；【假设】= 机制推断、未独立复核；【未验证】= 明确未做或仅离线覆盖。本条只追加，不改下方任何历史条目。本轮用户确认「AE 已经关闭」，上一轮因 GUI AE 开着约 27 GB 工程被安全 guard 拦下的两项实机门禁（`live-e2e --full`、`headless-save-e2e`）本轮全部补齐，并修复新发现的缺陷 + 完成上一轮列出的 P2 两项完善。

### 触发与环境阻塞根因（【已验证事实】）

| # | 现象 / 结论 | 量化证据 |
|---|---|---|
| E1 | 启动 GUI AE 后 `live-e2e.mjs --full` 首次 FAIL | `L1_connected panel never connected within 180s` |
| E2 | CEP 面板引擎根本没起 | `CEPHtmlEngine.exe` 进程数 **0**；service 日志停在 **11:32**（上一会话） |
| E3 | 桌面处于锁屏 / 无交互前台 | `GetForegroundWindow()=0`、`SetForegroundWindow` 返回 false；`WM_ACTIVATEAPP` / `WM_ACTIVATE` / `WM_NCACTIVATE` 模拟均无效；`LogonUI.exe` 存在且启动于 **11:38:59** |
| 排除项 | 非签名 / 调试 / 模态 / 假死问题 | `PlayerDebugMode=1` 在 HKCU `CSXS.9`–`CSXS.13` 全在；部署目录 `ZXPSignCmd -verify` = `Signature verified successfully`；AE 主窗口 `Responding=True`；弹窗探测 `modal=false / dialogs=[]` |

**调研（只读子代理，【已验证事实】）**：CEP 官方定义 `applicationActivate` = "Event fired when the Application got an 'activation' event from the OS"；官方标准事件表 `PS|ID|AI|AN|PR|PL|AU` **无 AEFT 列**；官方 Invisible 示例注释只称 PS/PPro 在 startup 派发；本机随 AE 安装的 **6 个**官方/第三方扩展 manifest **无一使用 StartOn**。Adobe 社区对 AE 的被采纳写法是补 `com.adobe.csxs.events.ApplicationInitialized`（来源：https://community.adobe.com/questions-628/launch-secondary-extenssion-on-startup-ae-685123 ；https://github.com/Klustre/Hidden-CEP-Extension/blob/master/CSXS/manifest.xml ）。【假设 / 风险】该事件不在官方标准事件表，InDesign 社区报告不工作。

### 修复（只追加事实）

| # | 改动 | 文件 : 行号 / 契约 |
|---|---|---|
| F1 | service 的 `<StartOn>` **叠加** `<Event>com.adobe.csxs.events.ApplicationInitialized</Event>`，**保留**原两条 activation 事件，附英文注释说明背景会话原因与 additive 性质 | `ae-side/cep-bridge/CSXS/manifest.xml:26-36`（新增事件 `:35`，注释 `:29-34`） |
| F2 | 新增纯函数 `classifyLiveReport()`：仅当 **L0_tools PASS + L1_connected FAIL + 0 项产品检查** 时归 `aborted-at-connect` | `scripts/live-report-classify.mjs:24`、`:37-38` |
| F3 | `qa-full.mjs` C9.7 修正：原逻辑无条件以 newest `live-e2e-*.json` 的 `fail===0` 判 PASS，把「E2E 根本没跑起来」的 L1 中断误判为产品回归并长期污染离线门禁（实测离线从 74/0/7 掉到 **73/1/7**）。现 `aborted-at-connect` 记 **UNKNOWN**（框架自身定义：`scripts/qa-full.mjs:9` UNKNOWN 是声明边界，示例正是「AE 27.0 never started」），detail 保留原始证据 + 「需在解锁桌面复跑」指引；任何真实回归（L0 FAIL / 有产品检查执行 / 产品检查 FAIL）仍判 **FAIL**，不静默用旧成功报告替换 | `scripts/qa-full.mjs:22`、`:488-494`、`:501`、`:505-515` |
| F4 | `live-e2e.mjs` 报告新增 `environmentBlocked` / `abortStage` / `productChecks` 字段 | `scripts/live-e2e.mjs:38,122,169,172-174` |
| F5 | 新增 `core/test/live-report-classify.test.mjs` **9 条**：真实锁屏报告、legacy 无标记、新标记、真实回归不掩盖、L0 FAIL、已执行产品检查、45 项全绿、畸形报告、qa-full 导入契约 | `core/test/live-report-classify.test.mjs` |
| F6 | **P2-a** `project.items`：旧循环达到 limit 即停，774 items 工程用 `limit:500` 静默丢 274 项且无元信息。新增 `args.meta=true`（返回 `{items,total,offset,limit,returned,truncated,nextOffset,offsetOutOfRange}`）与 `args.offset` 分页；**默认仍返回数组**，保持 4 个既有门禁（headless-e2e H8、headless-save-e2e A5/B5、live-e2e E11）向后兼容 | `ae-side/cep-bridge/jsx/host.jsx:373-402` |
| F7 | **P2-a 配套**：`registry.json` 该 op params 增加 `offset` / `meta` 并更新 summary；新增 `core/test/project-items.test.mjs` **7 条** VM 回归 | `core/registry.json:126,140-141`；`core/test/project-items.test.mjs` |
| F8 | **P2-b** render job 持久化：默认 `~/.after-effects-mcp/render-jobs`，env `AE_TK_RENDER_JOB_DIR` 覆盖；原子写 `<id>.json.tmp` → rename；日志节流 500ms、error/close 强制写；`jobId` 必须 `/^[0-9a-f]{8}$/`，非法直接 `JOB_NOT_FOUND` 防目录穿越；`render.status` 无 jobId 保留原 `jobs` 并追加 `history`（倒序最多 20），有 jobId 内存未命中时从磁盘读回并标 `persisted/fromDisk`；写盘失败绝不影响渲染。新增导出 `renderJobFilePath` / `persistRenderJob` / `loadRenderJobIndex` | `core/src/local.ts:95-98,105,113,176,287,354-382`；`config/env.example:25` |
| F9 | **P2-b 测试**：新增 `core/test/local-render-jobs.test.mjs` **16 条** | `core/test/local-render-jobs.test.mjs` |

### 行为变更（【已验证事实·行为变更】，向后不兼容，须注意）

| 项 | 变更 | 后果 | 源码 / 测试 |
|---|---|---|---|
| `render.status` 的 `jobId` 空值处理 | `renderStatus()` 由 `if (!id)` 改为 **`if (id === undefined)`**（`core/src/local.ts:348-353`）；`asString()` 把缺失 / `null` 归一为 `undefined`，`''` 保留为字符串 `''`（`core/src/local.ts:77-80`） | 显式传 `args: {jobId: ''}` 过去走「列出全部 jobs」分支，现在落到路径安全守卫（`core/src/local.ts:359-361`）**fail-closed 抛 `JOB_NOT_FOUND`**；`{}` 与 `jobId: null` 仍走列表分支**不变** | `core/test/local-render-jobs.test.mjs:244-260`（invalid id 数组含 `''`，见 `:249`）；`npm test` **119/119** |
| 变更理由 | 显式提供的非法 id 不应被静默当成「未提供」，且路径安全守卫必须先于任何文件访问拦截 | — | `core/src/local.ts:351-352` 注释、`:359-361` 守卫 |

> **须注意（不写成「无变化」）**：这是一处**向后不兼容的语义变化** —— 过去 `jobId: ''` 被当作「未提供」而列出全部 jobs，现在会报错。其余 `render.status` 契约不受影响：`jobs` 字段原样保留 + 追加 `history`（`core/src/local.ts:354-357`）、有 jobId 且内存未命中时从磁盘读回并标 `persisted/fromDisk`（`core/src/local.ts:373-383`）、非法 id 一律 `JOB_NOT_FOUND`。全量 `npm test` **119/119** 通过。

**A/B 实证（【已验证事实】+【假设】）**：重签部署后 **12:00:54** 重启 AE，在**锁屏仍在**（`LogonUI.exe` 未消失）的情况下 `CEPHtmlEngine.exe` 从 **0 → 8 个进程**，service 日志从 11:32 更新到 **12:00:59**（`Injecting cep_node`）；`live-e2e --full` 随后 **45/45 PASS**。这是「事件叠加让后台 / 锁屏会话也能加载 service」的实机证据。仍标【假设】：本轮**未做「去掉该事件、同样锁屏」的对照重启**，故不声称 100% 因果，只声称**强相关 A/B**。

### 最终门禁（【已验证事实】，全部 2026-11-30 本机实跑）

| 项 | 结果 |
|---|---|
| 重签部署 | 包与部署目录 `-verify` 均 `Signature verified successfully`；**9/9** 源码 == 部署哈希；`.debug` **ABSENT**（见 `tools/SIGNING_REPORT.md` §13） |
| `npm run build` / `npm test` | **PASS** / **119/119** |
| `scripts/verify.mjs` | **11/11**（smoke 35/35、policy 6/6、host.jsx 9/9、ae_side_syntax 6 assets、wire 32 / local 5） |
| `scripts/qa-full.mjs`（离线） | **73/0/8**（8 UNKNOWN = 原有 7 + C9.7 环境边界） |
| `qa-full --live` | **80/0/3**，C9.7 恢复 **PASS**（45/45、43 产品检查） |
| `scripts/live-e2e.mjs --full` | **45/45 PASS**（`_work/live/live-e2e-2026-11-30T04-02-09-093Z.json`，`render.status` exitCode=0 / elapsedMs=**18095**） |
| `scripts/headless-save-e2e.mjs` | **20/20**（caseA 0→60857；caseB 60857→113307） |
| `scripts/headless-e2e.mjs` | **11/11** |
| `scripts/ui-settings-e2e.mjs` | **6/6**（**本轮首次补跑**；此前文档标注「历史未重跑」，已在 `docs/PANEL_UI.md` / `README.md` 追加更正说明，未删原文） |

**P2 真实工程实机（【已验证事实】）**：`_work/real-project/probe5-p2.mjs`，29 MB / **774 items** 的 `HUD_MCP_ANIM.aep` 副本，headless：

| 项 | 量化证据 |
|---|---|
| P2-a legacy 兼容 | 默认仍数组 **500 项** |
| P2-a `meta+limit:500` | `total=774 / returned=500 / truncated=true / nextOffset=500` |
| P2-a 第二页 `offset=500` | `returned=274 / truncated=false`，两页 `coversAll=true` |
| P2-a `limit:2000` | `returned=774 / truncated=false` |
| P2-a 越界 `offset=99999` | `offsetOutOfRange=true` |
| P2-b 落盘 + 读回 | 写入 `a1b2c3d4.json`（**426 B**）；同 server 读回 `fromDisk=true`；`render.status{}` 的 `history` 含该 job；`jobId:'../evil'` → `JOB_NOT_FOUND`；**新 server 进程**读回仍 `fromDisk=true` |
| VERDICT | `{p2a:true, p2b:true}` |
| 真实 aerender job 自动落盘 | `~/.after-effects-mcp/render-jobs/72368d59.json`（**2951 B**，`status=exited`、`exitCode=0`、**53 行日志**、`warnings=[]`）—— P2-b 在真实渲染上的实证，不只是离线单测 |

> **2026-11-30 补充更正（不删原文）**：上表末行 `~/.after-effects-mcp/render-jobs/72368d59.json`（**2951 B**，`status=exited` / `exitCode=0` / 53 行日志 / `warnings=[]`）是 **`scripts/live-e2e.mjs --full`（本轮 45/45 PASS）执行过程中由真实 `aerender` job 自动落盘**的产物，即 P2-b 的**实机持久化**证据 —— **不只是离线单测**（`core/test/local-render-jobs.test.mjs` 16 条仅覆盖离线逻辑）；与 `_work/real-project/probe5-p2.mjs` 的 headless 跨进程读回相互印证，二者口径不同（实机自动落盘 vs. 探测脚本主动读回）。

**收尾（【已验证事实】）**：AE 最后由 `CloseMainWindow()` 优雅关闭（无 `*` 未保存标记），无 `AfterFX` / `aerender` 残留进程；`ui-settings.json` 仍 `false`；原件 `D:\AE PS 工具\output\hud_mcp\HUD_MCP_ANIM.aep` 未改动。

### 仍未验证 / 边界（【未验证】/【假设】）

- `ApplicationInitialized` 修复**未在解锁桌面做 A/B 对照**（缺「去掉该事件、同锁屏」反向实验），因果为强相关而非 100% 确证；也未验证在解锁桌面是否引入重复连接（`connect()` 有 clearTimeout + close 旧 socket 保护，理论上安全，**未实测**）。
- CEP 面板内**人工点击**安全开关 → CSEvent → 文件写入 → MCP 读到的完整链路仍未点验；`ui-settings-e2e 6/6` 只验证跨进程链路。
- WorkBuddy 会话仍未挂载 `ae_*` MCP 工具（P0：需 Trust `ae-toolkit` 并新开会话）。
- 既有边界不变：P3 Text HOLD 插值、P5 batch 无事务（`atomic` 已实现但非事务）、P7 视觉语义验收、P8 无 shape/mask/trim path；`-rqindex` 渲染效果未实机验证；AE 大工程 in-place `save()` 静默 no-op 的**根因机制未定**（v0.2.2 P0 的 recovery 是绕过）。
- 自签证书 `OS Trusted=false`，**非 Adobe 兼容认证**。

### 12:10 追加更正（不删上方任何文字）

- **交付缺陷 F10（【已验证事实】）**：`scripts/pack.mjs` 的 `SCRIPTS_ALLOWED` 白名单未包含新增的 `scripts/live-report-classify.mjs`，而 `scripts/qa-full.mjs` 顶层 import 它，解压分发包后跑 QA 会在导入阶段崩溃。已把该模块加入白名单，并在 `qa-full` 新增 **C10.8_packaged_script_imports_resolve**：遍历 zip 内每个 `scripts/*.mjs` 的 relative import 并确认目标条目存在。重打包后实测 `packaged scripts=7, unresolved relative imports=0`，`live-report-classify.mjs`（2211 B）已在包内。
- **门禁数字更正**：上方表格里的 `73/0/8` 是「C9.7 修复前 + 最新 live 报告仍为 L1 中断」的**中间态**，保留作过程证据。最新 live 报告已恢复 45/45（C9.7 PASS）且新增 C10.8 后，**最终离线 `qa-full` 为 `75/0/7`（total 82）**；`--live` 80/0/3、`npm test` 119/119、`verify` 11/11 均在全部改动后复跑确认。
- **行为变更**：完整叙述见本条目上方 `### 行为变更（【已验证事实·行为变更】，向后不兼容，须注意）` 表格（含 `core/src/local.ts:77-80,348-361` 源码行号与单测证据）。此处不重复，避免并发编辑产生两份口径。

### 补充（16:45）：auto 不再隐式回退后台

> **口径**：本条属 **v0.2.3**（与 `core/src/bridge.ts` 的 `execute()` 注释及各文档的 v0.2.3 标注一致），**不新增 v0.2.4、也不新建平行的 v0.2.3 版本段落**。证据等级：【已验证事实·代码 / 离线 / 隔离 stdio】。**本条不含任何 AE 实机 / live E2E 验证结果**。

- **用户决定（2026-11-30 拍板）**：默认 `auto` 不再在 AE 界面桥未连接时偷偷启动后台无界面 AE。用户是 AE 美术，主场景是打开工程后实时对某个图层加效果；后台 AE 看不见、又慢（每次约 14 s），不适合当默认兜底。
- **行为变化**（代码依据：`core/src/bridge.ts` 的 `execute()`、`core/src/tools.ts` 的 `ae_status.transport.note` / `switchPolicy`）：
  - `auto` = **只用 GUI/live 实时通路**；界面桥未连接时**立即返回 `AE_NOT_CONNECTED`**，不再委托 `HeadlessExecutor`；错误文案明确提示「请先打开 After Effects、打开目标工程，并确认『窗口 > 扩展 > AE MCP 桥接』面板显示已连接」。`auto` 的 pin 只可能是 `live`，切路检查保留为 guard。
  - **只有显式设置 `AE_TK_TRANSPORT=headless` 才走后台**：每次约 14 秒，结果写入 `_work/headless/session.aep`，界面上看不到。显式 `live` / `headless` 行为不变。
- **影响**：界面未连接时**立即报错**，不再干等约 14 秒后把命令落进用户看不见的后台工程；AE 全关 / 面板未连时任何真命令（如 `comp.create`）会直接失败，须先打开 AE、打开目标工程、确认扩展面板显示「已连接」。需要无人值守批量须显式设 `AE_TK_TRANSPORT=headless` 并重启服务。`docs/MCP_SESSION_TROUBLESHOOT_2026-11-30.md` 记录的 15:57–16:20 新会话白测（AE 全关 → 旧版 auto 回退到已损坏的后台路 → 首条 `comp.create` 即失败、后续动画绕开工具手工做）是本次决定的背景，属历史证据，保持原样。
- **验证依据（仅代码 / 离线 / 隔离 stdio，无 AE 实机）**：本次变更的代码侧 + `core/test/transport-pin.test.mjs` 按新语义重写；`npm --prefix core test` **127/127**、`npm run build` 编译通过；**隔离 stdio 实测（非 AE 实机）** `ae_status` **26 ms**、`ae_do` **11 ms 即时报错**；离线门禁 `verify` **11/11**、`qa-full` **75 PASS / 0 FAIL / 7 UNKNOWN**（`docs/QA_REPORT.md` 已由 `qa-full` 自行重写，以刷新后为准）。**live 实机未重跑**，不声称任何实机 / live E2E 结果。
- **同步范围**：本轮只改文档与配置注释（`config/env.example`、`docs/HEADLESS_TRANSPORT.md`、`docs/MCP_TEST_SESSION_BRIEF.md`、`README.md`、本文件、`skills/ae-toolkit/SKILL.md`、`skills/ae-bridge-doctor/SKILL.md`），未改任何运行时代码 / 测试 / 构建产物 / `~/.workbuddy/mcp.json`，也未手改 `docs/QA_REPORT.md`。

### 补充（无版本号）：AI 制作标记（面板只标位置，需求在对话里说）

> **口径**：本条属上方 **`## v0.2.3`** 段落内的**无版本号补充**（沿用 `### 补充（16:45）` 的写法），**不新建平行的 v0.2.3 段、不改成 v0.2.4、不改任何既有门禁数字 / ops 计数**。证据等级：**【代码 / 离线】**；**未实机验证**：本轮**未启动 AE、未做 CEP 面板人工点击、未跑任何 live E2E / 构建 / 测试**（由主控统一执行，本条不引用任何门禁结果）。

- **能力**：AE 面板新增「AI 制作」卡片，「标记这一层」**只记录位置**（工程 `fsName` + 合成 id/name + 图层 index/name + `markedAt`），**不写需求文字、不改工程**；用户在 WorkBuddy 对话里说需求即开工信号（想只出方案就说「先别执行」）。助手开工前必须复述定位、`stale`（超过 30 分钟）先问、核对不上立刻停；执行成功后**由助手在对话里用文件写入**把标记置 `active:false`（一次性路标），**本轮无任何清除 op**。
- **契约**：`~/.after-effects-mcp/ai-marker.json`（`AE_TK_MARKER_PATH` 可覆盖），`{version:1, active, markedAt, clearedAt, project:{path}, comp:{id,name}, layer:{index,name,id:null}}`；**无文字字段**，`layer.id` 恒 `null`（现有 `host.jsx` 不暴露 `Layer.id`，刻意零 wire 改动）。读取 fail-closed：缺失 / 损坏 / `version!==1` / `active!==true` / 类型不对一律视为无标记、绝不抛异常。
- **改动**：新增 `core/src/marker.ts`（只读 `readMarker()` / `markerPath()` / `MARKER_STALE_MS`）、`core/test/marker.test.mjs`（离线双实现一致性）；`core/src/tools.ts` 的 `ae_status` **只增加** `marker: readMarker()` 字段（与 `settings` 并列）并在 description 补一句说明；文档追加 `docs/MCP_TEST_SESSION_BRIEF.md` §15、`docs/PANEL_UI.md` 的「AI 制作」卡片节、本条。**未改 `core/registry.json`、未新增任何 op / local op、未改 `ae_do`、未改 `~/.workbuddy/mcp.json`、未动 `docs/QA_REPORT.md` / `docs/SBOM.md` / 历史排错文档 / `_work/**`**；`ae_catalog` 条目数不变。
- **两侧一致**：CEP 侧 `ae-side/cep-bridge/js/marker-store.js` 与 `core/src/marker.ts` 的 `markerPath()` 都按 `AE_TK_MARKER_PATH` → `USERPROFILE` / `HOME` / `os.homedir()` → `~/.after-effects-mcp/ai-marker.json` 解析；`core/test/marker.test.mjs` 用 `createRequire()` 加载 CEP 侧模块（照 `settings.test.mjs` 写法），断言路径与 JSON 形状一致，测试只写 `mkdtemp` 临时目录、不碰用户真实目录。
- **证据边界（必须保留）**：以上全部为**代码 + 离线测试设计**，**不得写成「实机已验证」**；「参数对不对」可由现有只读 op 回读证明，「好不好看」仍需人眼看渲染帧（G1 视觉 / 语义验收未实现）。

### 补充（无版本号）：图层身份证号 Layer.id 稳定定位 + 面板高度 640

> **口径**：本条属上方 **`## v0.2.3`** 段落内的**无版本号补充**（沿用 `### 补充（16:45）` / `### 补充（无版本号）：AI 制作标记` 的写法），**不新建平行的 v0.2.3 段、不写成 v0.2.4、不改任何既有门禁数字 / ops 计数**。证据等级：**【代码 / 离线】**；**未实机验证，仅代码 / 离线**：本轮**未启动 AE、未做 CEP 面板人工点击、未跑任何 live E2E / 构建 / 测试**（由主控统一执行，本条不引用任何门禁结果），`Layer.id` 与面板高度**均未在 AE 实机验证**。

- **契约放宽（version 仍为 1，不升级）**：标记文件 `layer.id` 由「恒 `null`」放宽为 **`number | null`** —— `number` 是 `host.jsx` 的 `layerData()` 读到的官方 `Layer.id`（AE 22.0+，跨保存稳定；工程导入另一工程时会重分配），助手优先按它精确核对；`null` = 旧标记 / 旧版 AE / 取不到 id，退回 `name + index` 核对。旧的 `id:null` 文件照常可读，不破坏任何已写标记。上方 `### 补充（无版本号）：AI 制作标记` 里「`layer.id` 恒 `null` / 零 wire 改动」属**上一轮**口径，按纯追加约定保留原文，以本条为准。
- **改动（代码 + 离线）**：`ae-side/cep-bridge/jsx/host.jsx` 的 `layerData()` **只加一个字段** `id`，用 **try/catch 特性探测**读取（`Layer.id` 仅 AE **22.0+** 才有，`CSXS/manifest.xml:8` 声明 `Host Version [17.0,99.9]`，旧版 Legacy ExtendScript 访问缺失属性可能直接抛错，try/catch 保证 `layer.list` 不崩），且**不调用 `app.project.layerByID()`**（`layerByID(undefined)` 官方会抛异常，只在 `layer.list` 返回里比对 id）；不改 `findLayer` / 任何 op 分支；`core/registry.json` 只把 `layer.list` 的 `summary` 补 "layer id" 字样，**op 名称 / 数量 / params / wire / domain / access 一律不动**；`ae-side/cep-bridge/js/panel.js` 的 `setMarkerFromSelection()` 把 `L.id`（非 number 则 `null`）作为 `layerId` 传进 `writeMarker()`，`MARKER_EVENT` 的 8 字段扁平载荷**完全不变**（`status-ui.js` 不改）；`marker-store.js` 的 `validShape()` / `writeMarker()` 与 `core/src/marker.ts` 的 `MarkerLayer.id` / 校验 / 返回同步放宽为 `number | null`，string / boolean / 对象仍判损坏，fail-closed 与路径解析不变；`core/test/marker.test.mjs` 在原 9 条之外补 number 读回、旧 `id:null` 兼容、非 number fail-closed、带 id parity 四条用例。
- **面板高度**：`ae-side/cep-bridge/CSXS/manifest.xml:54` 的 panel `<Height>` **460 → 640**，Width / MinSize / MaxSize **全不动**（加第三张卡片后需滚动）。**注意**：源码已改而已部署包 / ZXP 未同步，主控稍后统一重签部署；本轮**不打包、不签名、不改 `~/.workbuddy/mcp.json`**。
- **交互规矩**：`docs/MCP_TEST_SESSION_BRIEF.md` §15 由「八条开工红线」改「十条」（新增「用户一句需求 → 一个 `batch.execute`、不顺手连发多个 `ae_do`」+ batch 非事务、`docs/LIVE_E2E_AE27.md:98-104` 实机 `undoGroups:1` / 改完可回读参数、好不好看仍需人眼 + 任何截帧方案须先确认取的是「当前内存工程」还是「磁盘工程」：`render.startAsync` / `aerender` 只读已保存的磁盘 `.aep`，live 写 op 不自动保存；第 3 / 6 / 7 条改为按图层身份证号 `layer.id` 精确匹配、再用当前 `index` 执行、不调 `layerByID`），`skills/ae-toolkit/SKILL.md` 在 Editing 加一条带「AI 制作标记」上下文的短句（复用既有 `batch:true` 规则，**不重复新增通用 batch 规则**）+ 保留「按 id 核对、用当前 index 执行」硬规则，`docs/PANEL_UI.md` §11 同步契约与高度。
- **两侧一致**：CEP 写侧 `marker-store.js` 与 Node 读侧 `marker.ts` 对 `layer.id` 同为「`null` 或有限 `number`」校验、其余字段类型与 fail-closed 规则不变；`core/test/marker.test.mjs` 用 `createRequire()` 加载 CEP 侧模块，断言带 `layerId` 的 payload 写出的 JSON 能被 `readMarker()` 原样读回。
- **证据边界（必须保留）**：以上全部为**代码 + 离线**，**不得写成「实机已验证」**；「参数对不对」可由只读 op 回读证明，「好不好看」仍需人眼看渲染帧（G1 视觉 / 语义验收未实现）。

### 补充（2026-12-02 主控收尾）：门禁、重签部署与「不实现自动截帧」决策

> **口径**：仍属 `## v0.2.3` 段内的无版本号补充；上方两条子条目写「未跑构建 / 测试」是指**各自交付当时**的证据状态，**以本条的主控验收结果为准**。不新建平行版本段、不改任何既有门禁数字 / ops 计数。

- **离线门禁（主控实跑，2026-12-02）**：`npm --prefix core run build` EXIT=0；`npm --prefix core test` **140 tests / 140 pass / 0 fail**；`npm --prefix core run verify` **11/11 steps PASS、0 FAIL**（断言 smoke 35/35 + policy 6/6 + host.jsx VM 9/9 = **50/50**，registry parity `wire=32 local=5 missing=0 extra=0`，`signed_cep_package` 验签通过并注明自签 `OS Trusted=false`）；`node scripts/qa-full.mjs`（离线默认）**PASS 75 / FAIL 0 / UNKNOWN 7（total 82）**。7 个 UNKNOWN 为脚本声明边界（注册表只读被安全策略拦截、`--fetch` 未执行、未跑 `--live`），非失败。重签**之前**的 8 个 FAIL（C1.1~C1.3、C3.2~C3.5、C7.13）与单测 `T06_doctor_no_fail` 全部同源：**源码已改而已部署包 / ZXP 仍旧版**，`deployed_matches_source` 如实报漂移；重签部署后自动转绿，**未改任何断言来换绿灯**。
- **重签与部署**：`ZXPSignCmd -sign` / `-verify` 均成功（旧 `.zxp` 先 `mv` 留备份，避免「目标已存在却不覆盖仍报成功」的坑）；从新包展开 **12 个文件**覆盖 `%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge`，**10/10 关键文件源码哈希一致**（含 `jsx/host.jsx`、`js/panel.js`、`CSXS/manifest.xml`、`js/marker-store.js`）；对部署目录 `-verify` 亦通过。旧包备份 `dist/*.zxp.bak-20261202-*`，旧部署目录备份 `_work/deploy-backup-20261202-200908/`。
- **主控额外修正（子代理交付后）**：① `host.jsx` 的 `layerData()` 读 `layer.id` 改为 **try/catch 特性探测** —— 官方 `Layer.id` 为 AE 22.0+，而 manifest 声明 `[17.0,99.9]`，旧版 Legacy ExtendScript 访问缺失属性可能直接抛异常，不能只写 `typeof` 判断；② `docs/MCP_TEST_SESSION_BRIEF.md` §15 第 6 条补「不要拿 id 调 `app.project.layerByID()` 猜层」（`layerByID(undefined)` 官方会抛异常），第 10 条去掉与第 8 条的重复、改为专门写「截图来源必须是当前未保存工程」的边界与本轮做法。
- **「改完自动截帧给助手看」决策：本轮不实现**。依据（只读调研 + 代码核实）：`comp.saveFrameToPng` 在 ExtendScript 官方指南**无记载**、仅社区做法且 Adobe 不保证（UXP 27.0 的同名方法不适用于 CEP12/ES3）；写文件需用户手动开启「允许脚本写入文件和访问网络」，未开时可能静默不写或弹模态框；渲染 / RQ 会**清空撤销历史**，破坏「一次 Ctrl+Z 全退」；现有 `render.startAsync` / `aerender -project` 读的是**已保存的磁盘 `.aep`**，而 live 写 op 不自动保存（`host.jsx` 只有显式 `project.save`），看不到实时改动。替代做法（零代码）：**用户把 AE 当前画面截图发到对话里**，助手读图 + 人眼复核渲染帧。
- **仍未验证 / 未知**：本轮**未启动 AE、未做 CEP 面板人工点击、未跑任何 live E2E**；`Layer.id` 在真实 AE 27.0 的返回值、面板高度 640 的实际观感、以及「标记 → 对话说需求 → 实时改层」整条链路**均未在实机验证**；`comp.saveFrameToPng` 在本机 AE 27.0 的实际行为未测（本轮不做）。

### 补充（2026-12-02 20:19）：面板「安全设置」文案极简化

> 用户原话：「不要那么多废话，一般人都看不懂写了什么东西，直接写：允许关闭意外弹窗。其它啥都不需要写。」本条属 `## v0.2.3` 段内**无版本号**补充，不改版本号、不改任何门禁数字 / ops 计数。

- **改动（仅 1 个产品文件）**：`ae-side/cep-bridge/index.html` 的「安全设置」卡片 —— 可见文字只剩**一句「允许关闭意外弹窗」+ 开关**。删除含 `dialog.dismiss` / 崩溃修复选项 / 环境变量 / MCP 的技术警告段；状态行 `#dialog-dismiss-state`、来源行 `#dialog-dismiss-source`、二次确认提示 `<span>` 全部加 `hidden`（DOM 保留，`status-ui.js` 仍可写 `textContent` 不报错；`panel.css:44` 的 `[hidden]{display:none!important}` 保证隐藏），确认按钮「确认开启」→「确认」。`安全设置` 四字保留在 `aria-label` 与隐藏 `<h2>` 中（无障碍语义 + `scripts/qa-full.mjs:212` 的 `/安全设置/` 静态检查），**屏幕不显示**。
- **不变**：开关功能、二次确认、`ui-settings.json` 落盘、`dialogDismissGate()` / `AE_TK_ALLOW_DIALOG_DISMISS`、MCP 侧错误文案与全部 37 ops。`docs/PANEL_UI.md` 顶部已加「2026-12-02 文案口径更正」块；下文「安全设置 → 允许自动关闭启动弹窗」「确认开启」等旧称均为历史记录。
- **重签部署**：`ZXPSignCmd -sign` / `-verify` 均成功；新包 17 entries、`index.html` 含新文案；部署 12 文件、**10/10 关键文件源码哈希一致**、部署目录 `index.html` 含新文案、部署目录验签通过。备份 `dist/AE_Toolkit_CEP_Bridge_v02.zxp.bak-20261202-2019*`、`_work/deploy-backup-20261202-201929/`。
- **验收（主控实跑）**：`npm --prefix core test` **140/140**、`verify` **11/11**（断言 50/50）、`qa-full` 离线 **75 PASS / 0 FAIL / 7 UNKNOWN**。重签后无部署漂移 FAIL，未改任何断言。
- **边界**：改的是 CEP 面板静态文件，**运行中的 AE 不会热更新** —— 需用户重启 AE（或至少关闭并重新打开扩展面板）才能看到新文案。本轮**未重启 AE**（用户工程有未保存内容 `*`、且正准备试标记流程），由用户自行决定时机；**未在 AE 实机目视确认新面板渲染**。

## v0.2.2 P0/P1 修复 — 2026-11-30（真实工程 headless 保存 + batch 返回契约）

> **证据等级**：【已验证事实】= 本机 AE 27.0 实机 / 命令实跑 / 源码逐行复核；【假设】= 机制未独立复核；【未验证】= 明确未做。本条只追加，不改下方历史条目。

**触发（【已验证事实】）**：2026-11-27 用 `D:\AE PS 工具\output\hud_mcp\HUD_MCP_ANIM.aep` 的副本（29,275,817 B、`numItems=774`、145 comp、首 comp 62 层）做真实工程实机探测，见 `_work/real-project/probe{,2,3,4}-results.json`：

| 级别 | 现象 | 量化证据 |
|---|---|---|
| P0 | 真实大工程上 headless 属性写入 4/4 失败：`property.set`×2 / `property.expression` / `property.keyframes(HOLD)` 各自独立 AE 进程均返回 `HEADLESS_SCRIPT_ERROR: synthetic project.save returned ok but on-disk file unchanged while project was dirty`，副本 size/mtime 不变；6-op 写 batch 在 AE 内 6/6 执行成功，但 guard 把结果全部丢弃 | `probe2-results.json` B1–B4、`probe-results.json` P5 |
| P1 | `ae_do(batch:true)` 外层 `ok` 硬编码 `true`（`core/src/tools.ts:205`）：属性矩阵 `outerOk=true` 而 16 行里 10 行失败；返回结构为嵌套 `{ok:true,result:{results:[…]}}`，与 `batch:false` 的扁平 `{results:[…]}` 不一致 | `probe-results.json` P3 / API_SHAPE |

**关键对照（【已验证事实】）**：空工程同代码路径 `comp.create`(60,831 B) → `layer.createSolid`(74,021 B) → `property.set`(74,327 B) 3/3 OK 且每次落盘 → P0 **不是「属性写必然失败」**，与 29 MB / 774 items / 485 MB 外部 PSD 引用的工程相关；AE 内部为何静默跳过 in-place `save()` 仍属【假设】，未做插桩。

### 修复（【已验证事实】）

| # | 改动 | 文件 |
|---|---|---|
| P0-a | 合成 `project.save` 自证发现 `hadEdits && (unchanged \|\| stillDirty)` 时，dispatch 一次 **save-as 到唯一 sibling recovery 文件**（`.tk-recovery-<ms>.aep`），并把 `{path, ok, stat, response}` 写入 `out.save.recovery`；ExtendScript 不做危险文件操作。正常 in-place 路径完全不变 | `ae-side/headless/runner.jsx` |
| P0-b | 新增导出纯函数 `promoteRecoveryFile()`：校验 recovery 非空 → 复制 staged → `renameSync` 覆盖 session `.aep`（Windows EPERM 5 次退避 + 直接覆盖兜底）→ 清理临时文件；在**下一个 AE 进程打开工程前**完成提升 | `core/src/headless.ts` |
| P0-c | 所有 headless 错误路径（`HEADLESS_SCRIPT_ERROR` / recovery 提升失败 / `HEADLESS_SAVE_NOT_PERSISTED`）在 `details` 里携带 `results: carriedResults`，**不再丢弃已成功 op**；recovery 成功时抑制「read-only by design」误导性警告 | `core/src/headless.ts` |
| P1 | 新增导出纯函数 `summarizeBatchResult()`；`batch:true` 分支外层 `ok` 改由内层 rows 派生，同时暴露扁平 `results` 与 `failed`，**保留 `result` 字段向后兼容**（smoke T12 / qa C7.9 仍读 `result.results`） | `core/src/tools.ts` |
| 脚本 | `probe2.mjs` 增加 `--writes` 模式与 `B5_cross_process_readback`；`probe.mjs` 的 API_SHAPE 描述改为动态判定（不再写死旧结论） | `_work/real-project/` |

### 验收（【已验证事实】，2026-11-30 本机实跑）

| 项 | 修复前 | 修复后 |
|---|---|---|
| 真实大工程属性写（4 个独立 AE 进程） | 4/4 FAIL，文件未变 | **4/4 OK，每次 `fileChanged=true`** |
| 跨进程读回（`B5`） | 未做 | **3/3 OK**：`numKeys=2`（HOLD 关键帧）、`Position=[100,100,0]`、`Rotation` 表达式 `time*5` 且 `expressionEnabled=true` |
| 6-op 写 batch（P5） | `rows=0` / `HEADLESS_SCRIPT_ERROR` | **`rows=6`、`failRows=0`、`topError=null`** |
| P3 外层 `ok` | `true`（掩盖 10 行失败） | **`false`**，且 `shape=flat` |
| 小工程正常路径 | 3/3 OK | **3/3 OK，最近 3 个 job `recovery=null`**（未触发 recovery） |
| 门禁 | — | `npm test` **87/87**、`verify` **11/11**、`qa-full` **74/0/7**、`headless-e2e` **11/11**、真实工程 `probe` 6 phase（P3 的 10 行 FAIL 是**故意探测不存在的属性路径**，非回归） |
| 残留 | — | 无 recovery/staged 临时文件、无 aerender 残留进程 |

### 边界（【未验证】/【假设】）

- `headless-save-e2e` 本轮**未重跑**：其 guard 正确检测到用户 GUI AE 正运行（`E:\2026\11\AX HUD\弹夹文件夹\HUD.aep`，约 27 GB 内存），按安全约定未绕过、未关闭用户进程；以 `probe4` 空工程对照 + `headless-e2e` H8（6 个独立进程状态保持）替代验证。用户关闭 GUI AE 后可补跑 20/20。
- **live transport 实机未跑**：用户 GUI AE 开着真实工程，避免 `live-e2e --full` 在工程里建 comp；P1 由离线 fake-AE 门禁 C7.9、源码契约单测、真实 headless 实机共同覆盖。
- AE 大工程 in-place `save()` 静默 no-op 的**内部机制未定**（AE 增量保存 / 外部引用锁定 / 写盘竞态均有可能）；本修复用「save-as + 原子提升」绕过，不声称解释根因。
- 本轮未改 `ae-side/cep-bridge/` 任何文件 → **CEP 扩展包无需重签/重部署**，`signed_cep_package` 仍 PASS；未引入新依赖，SBOM / 许可证边界无变化。

## v0.2.2 UI/事件通道补丁 — 2026-11-27（CEP 面板「一直显示检测中…」）

> **证据等级约定**：**【已验证事实】** = 本机 AE 27.0 实机 / 源码逐行复核 / 本机命令实跑；**【假设】** = 机制推断、未独立复核；**【未验证】** = 明确未做或仅离线覆盖。本条根因链均为【已验证事实】（日志 + 官方 `CSInterface.js:166-172` / `:544-548` 逐行比对），**不引入新的【假设】**。本条只追加，不改动下方任何历史条目。

**现象 / 结论（【已验证事实】）**：用户报告 CEP 面板一直显示「检测中…」。定位为两处叠加缺陷——自研 CSEvent shim 把 `appId` 写成 `''` 导致 PlugPlug 丢弃全部事件 + 面板静态占位缺乏完整兜底覆盖；已修复并在**真实 AE 27.0** 上用 CDP 直读真实 CEP 面板 DOM 验证。

### 根因（【已验证事实】，逐条可复核）

| # | 结论 | 证据（路径 : 行号 / 量化） |
|---|---|---|
| R1 | `ae-side/cep-bridge/js/CSInterface.js` 的自制精简 shim 把未传的 `CSEvent.appId` 设为 `''`；Adobe 官方实现是 `undefined` | 本机 `C:\Program Files\Adobe\Adobe After Effects 2027\Support Files\com.adobe.susi-dva.extension\js\CSInterface.js:166-172`；`getApplicationID()` 读 `hostEnvironment.appId`（同文件 `:544-548`） |
| R2 | CEP 12 PlugPlug 对 `APPLICATION` scope + 空 `appId` 报 `ERROR dispatchEvent: PlugPlugErrorCode_invalidParam (CmdDispatchEventImpl, appID not specified)`，`CMD` / `STATUS` / `SETTINGS` 三种 CSEvent 全部丢弃 | `%TEMP%/CEP12-AEFT.log` |
| R3 | 丢弃节律与面板重试一一对应 | 重启前 **73 条**错误（更早一段 **345 条 / 23 分钟**），**每 12 秒 3 条** = `js/panel.js` 的 `connect()` 重试 1 次 `setStatus` + 2 次 `onerror/onclose` 广播 |
| R4 | 「检测中…」是静态占位，原兜底覆盖不全 | `index.html:18`；唯一覆盖点是 `js/status-ui.js` 的 `STATUS_EVENT` 回调；原 5s / 5.5s 兜底只写 `status-text` / `dot`，**不写** `ae-version` / `server-address` / `command-count` |
| R5 | `send()` 原来无 try/catch 且排在定时器注册之前，事件抛错时连兜底都不会注册 | 子代理独立诊断（`js/status-ui.js`） |

### 修复（【已验证事实】，源码 / 测试 / 契约）

| # | 文件 | 改动 |
|---|---|---|
| F1 | `js/CSInterface.js` | 新增 `getApplicationID()`；`dispatchEvent` 在 `appId` 为空时填真实 host appId，取不到则 `delete` 属性退回官方默认；`CSEvent` 保留 `undefined` 语义，不再写 `''` |
| F2 | `js/status-ui.js` | `send()` 加 try/catch；所有 watchdog **先注册再发送**；新增 `showOffline()` 覆盖全部静态占位并给针对性诊断（区分「服务未响应」「状态广播未送达」「CSEvent 发送失败」）；新增 4s / 10s / 20s 周期重问；5s 与 21s 兜底 |
| F3 | `js/panel.js` | service 页（`bg.html`）无 DOM，`versionText` 是 stub，版本只写 stub 导致面板 After Effects 字段恒为 `-`；新增 `state.version = version; broadcast();` |
| F4 | `scripts/verify.mjs`、`scripts/qa-full.mjs` | `ae_side_syntax` 纳入 `CSInterface.js`；C3.6 增加 CSEvent appId + watchdog + 部署一致性契约 |
| F5 | `scripts/qa-full.mjs` C11 live | 硬编码 `compId:1` 改为从 `comp.list` 动态取真实 `compId`、从 `layer.list` 动态取 `layerIndex`；空工程改判 `UNKNOWN` 而非误报 `FAIL` → 修复前 **77/3/3**（3 个 `ITEM_NOT_FOUND: Project item 1 was not found`）、修复后 **77/0/6** |
| F6 | `core/test/cep-events.test.mjs`（新增） | 11 条 `vm` 回归测试：CSEvent appId 契约、面板 watchdog 全部字段、service 版本广播 |

### CDP 实机证据（【已验证事实】）

| 项 | 实测值 |
|---|---|
| 通道 | 部署目录临时放 `.debug`（端口 **8088** panel / **8089** service），用 `scripts/cdp-eval.mjs` 读**真实 CEP 面板 DOM** |
| 状态修复后 | `status-text="已连接"`、`dot="connected"`、`addr="127.0.0.1:19728"`、开关 `disabled=false`、`log=["17:23:06 已连接到 MCP 服务"]` |
| 版本修复后 | `ver="AEFT 27.0"` |
| `getHostEnvironment()` | `{appName:"AEFT",appVersion:"27.0",appId:"AEFT",appLocale:"zh_CN",appUILocale:"zh_CN"}` |
| 日志归零 | 三次优雅重启 AE（**17:20 / 17:23 / 17:26**）后 `CEP12-AEFT.log` 的 `appID not specified` 均为 **0 条** |
| 收尾 | `.debug` 已删除；部署目录 `-verify` 仍 `Signature verified successfully`；**9/9** 源码==部署哈希 |

### 最终门禁（【已验证事实】，全部本机实跑）

| 门禁 | 结果 |
|---|---|
| `npm test` | **78/78** |
| `scripts/verify.mjs` | **11/11**（smoke 35/35、policy 6/6、host.jsx 9/9、ae_side_syntax 6 assets） |
| `scripts/qa-full.mjs`（离线） | **74/0/7** |
| `qa-full --live`（空工程 / 非空工程） | **77/0/6** / **80/0/3** |
| `scripts/live-e2e.mjs --full` | **45/45 PASS**（`_work/live/live-e2e-2026-11-27T09-29-43-669Z.json`，含 `render.status` exitCode=0 / elapsedMs=15072） |
| `scripts/headless-e2e.mjs` | **11/11** |
| `scripts/headless-save-e2e.mjs` | **20/20**（case A size 0→60857；case B 60857→113307；跨进程读回 found=true） |
| `ui-settings-e2e.mjs` | 历史 **6/6**（**本轮未重跑**，非本轮实跑数字） |

> **重签踩坑（【已验证事实】）**：`tools/ZXPSignCmd.exe -sign` 在输出 `.zxp` **已存在时不覆盖**，仍打印 `Signed successfully` 且 exit 0；必须先 `mv` 旧包到 `_work/old_zxp/` 再签。A/B 哈希证据见 `tools/SIGNING_REPORT.md` §12。

### 仍未验证 / 边界（【未验证】）

- 自签证书 `OS Trusted=false`，**非 Adobe 兼容认证**。
- CEP 面板内**人工点击**安全开关 → CSEvent → 文件写入 → MCP 读到的完整链路，仍未在真实 CEP 运行时点击验证；离线 `ui-settings-e2e.mjs` 6/6 只验证跨进程链路。
- 当前 WorkBuddy 会话未挂载 `ae_*` MCP 工具（P0：需 Trust `ae-toolkit` 并新开会话）；若在无 MCP server 时启动 AE，面板会显示新的明确兜底错误文案，而不是「已连接」。
- 既有边界不变：P3 Text HOLD 插值、P5 batch 无事务、P7 视觉语义验收、P8 无 shape/mask/trim path；`-rqindex` 渲染效果本机未实机验证。

## v0.2.2 缺陷修复 — 2026-11-27（P1 / P2 / P4 / P6）

来源：新会话实跑报告 `D://AE PS 工具\output\hud_mcp\MCP_TEST_ISSUES_2026-11-27.md`（267/267 主构建 op PASS、89 层 12s HUD 成片，但需 9 项绕过）。以下四项已修，均为**工具侧缺陷**，不是 AE bug。

- **P1 · `auto` 静默切工程（最高危）**：`core/src/bridge.ts` 原来是每次调用按当前 WebSocket 状态选路；`core/src/tools.ts` 在 `batch:false` 时逐 op 独立调用，导致同一批 op 分别落进 GUI 工程与 `session.aep`，item id 互不认。现对 `auto` 加进程级 pin（首次**成功**命令锁定通路与目标工程），后续解析通路改变直接抛 `TRANSPORT_SWITCH_BLOCKED`；`ae_status.transport.active` 改为真实走向并新增 `pinned` / `resolvedProject` / `switchPolicy`。**代价**：首次成功后不再自动兜底，要兜底请显式 `AE_TK_TRANSPORT=headless`；强制 `live`/`headless` 完全绕过 pin，既有门禁不受影响。
- **P2 · headless 隐式保存不落盘**：`ae-side/headless/runner.jsx` 删除裸 `app.project.save(pf)`（对 `app.open(pf)` 打开的工程等于「另存到自身」，被跳过），改为 dispatch 合成 `project.save` 命令（复用用户实测有效的就地保存路径，且经过 undoGroup/suppress 配对）。新增 `out.save` 记录落盘前后 `length/modified/dirty`；「响应 ok 但文件未变且工程是脏的」判失败，`core/src/headless.ts` 抛 `HEADLESS_SAVE_NOT_PERSISTED`。只读 op 不受影响（只发 stderr warning）。**机制仍是假设，待 `scripts/headless-save-e2e.mjs` 实机 A/B 确认**。
- **P4 · 无描边文字让 `property.set/get` 返回路径崩溃**：`host.jsx` 的 `normalize(TextDocument)` 直接读 `strokeColor`/`fillColor`，Adobe 官方明文「Throws an exception on read if applyStroke/applyFill is not true」。现逐字段 try/catch 置 `null`，11 键与顺序不变；写入成功不再被误报 `ok:false`。
- **P6 · `render.startAsync` 的 `-output/-s/-e` 被忽略**：Adobe 官方明文「未给 `-comp` 时整队列原样渲染，`-output/-s/-e` 被忽略」。现抽出纯函数 `buildAerenderArgs`，省略 `compName` 但有 overrides 时自动 `-rqindex 1` 并回 `RQINDEX_DEFAULTED` warning；新增 `rqIndex` 参数（1-based 正整数，与 `compName` 互斥）；`core/registry.json` 的 `render.startAsync.params` 追加 `rqIndex`（op 总数仍 37）。`-rqindex` 不替换队列项模板，格式仍来自 `.aep`。
- **新增测试**：`core/test/transport-pin.test.mjs`（5）、`core/test/render-args.test.mjs`（8）、`core/test/host-jsx.test.mjs` 补 TextDocument mock 与 6 组断言。`npm test` 42→53→**67/67**。
- **验收**：`npm run build` PASS、`npm test` **67/67**、`verify` **11/11**、`qa-full` **74/0/7**、`ui-settings-e2e` **6/6**；ZXP 重签验签通过、8/8 文件源码==部署。
- **未跑 / 未验证**：`headless-e2e` / `headless-save-e2e` / `qa-full --live` / `live-e2e` 本轮均未跑（AE 开着用户未保存工程 `HUD.aep *`，约 33 GB 内存，不能冒险投递 `-noui -m -r` 或在其工程里建测试 comp），沿用 2026-11-26 的 45/45 与 80/0/3。P2 机制、`-rqindex` 本机渲染效果、TextDocument 真实 DOM 行为均待实机复核。
- **仍未修（边界）**：P0 WorkBuddy 连接器 Trust（接入层，AI 不能代做）、P3 文字 HOLD 插值（AE 属性限制）、P5 batch 无事务（G2）、P7 视觉验收（G1）、P8 37 ops 无 shape/mask/trim path。

## v0.2.2 UI 补丁 — 2026-11-27（面板开关 + 简体中文界面）

- **把 `dialog.dismiss` 做成插件开关**：CEP 面板新增「安全设置 → 允许自动关闭启动弹窗」，默认关闭、开启需二次确认、关闭即时生效。设置写入 `~/.after-effects-mcp/ui-settings.json`；`core/src/settings.ts` 每次调用前重新读盘（无缓存）。**没有任何 MCP op 能开启它**——启用破坏性能力的权力只在人手里。`AE_TK_ALLOW_DIALOG_DISMISS=0` 强制关闭、`=1` 强制开启，均覆盖面板；`ae_status.settings.dialogDismiss` 给出 `enabled/source/uiSetting/envOverride/settingsPath`。
- **架构**：Panel 无 `--enable-nodejs`，通过 CSEvent 把设置交给 headless service；新增 `ae-side/cep-bridge/js/settings-store.js`（UMD，Node 与 CEP 共用一份路径/JSON 契约，原子写 + Windows `EPERM` 退避重试）。`core/test/settings.test.mjs` 用 `createRequire` 实测两侧 parity。`scripts/ui-settings-e2e.mjs` 用真实 MCP server 子进程验证 **6/6**（含 env kill switch）。
- **汉化**：`index.html` / `js/status-ui.js` / `js/panel.js`（service 广播文案）/ `bg.html` / `css/panel.css`（CJK 字体族）/ `CSXS/manifest.xml` 的 `<Menu>` 与 `ExtensionBundleName` 全部简体中文；菜单为 `窗口 > 扩展 > AE MCP 桥接`。CSEvent 广播用 `asciiJson()` 作 `\uXXXX` 转义，规避 CEP < 6.1 Windows 非 ASCII 事件坑。
- **预防 service 启动竞态**：官方明确 `requestOpenExtension()` 无回调、事件会丢；改为 service 启动主动广播 settings + 面板延迟重问 + 5.5s 兜底提示。
- **验收**：`npm run build` PASS、`npm test` **53/53**、`verify` **11/11**、`qa-full` **74/0/7**、`ui-settings-e2e` **6/6**；380px 真实面板宽度渲染与交互状态机均实测；ZXP 重签验签通过、8/8 文件源码==部署。
- **边界**：运行中的 AE 仍加载旧扩展，**需重启 AE 新面板才生效**（本轮因用户工程 `HUD.aep *` 有未保存修改，未重启）；`qa-full --live` / `live-e2e` / `headless-e2e` 本轮未跑，沿用 2026-11-26 的 45/45 与 80/0/3。详见 `docs/PANEL_UI.md`。**不是 Adobe 兼容认证**。

## v0.2.2 — 2026-11-26（模态弹窗处理 + headless transport）

- **模态弹窗**：`core/src/dialog.ts` 用 `koffi@3.3.8`（MIT）从外部只读枚举 `AfterFX.exe` 窗口；`ae_status.dialog` / `ae_doctor C_dialog_probe` / `AE_TIMEOUT` / `AE_NOT_CONNECTED` 全部带弹窗证据。实机发现「崩溃修复选项」是 `visible #32770` + **主窗口隐藏且 enabled=true**，只查 `IsWindowEnabled` 会漏报。新增本地 op `dialog.dismiss`（`confirm:true` + `AE_TK_ALLOW_DIALOG_DISMISS=1` + 严格白名单，只对单个 HWND 发回车）。`host.jsx` 每次 dispatch 包 `beginSuppressDialogs`。
- **headless transport**：`AE_TK_TRANSPORT=auto|live|headless`。CEP 不可用时自动用 `AfterFX.com -noui -noerr -m -r ae-side/headless/runner.jsx` 复用 `$._aeMcp.dispatch`，靠 `session.aep` 跨进程保持状态；Node 侧幂等缓存、`UI_ONLY_OPS` 拒绝表、runner 内 raw-eval 硬拒绝。**不需要常驻 GUI AE**。
- **跨进程文件锁**：`core/src/headless-lock.ts`；修复 `openSync('wx')` create-then-write 竞态（空锁文件被误判为死持有者），`scripts/headless-lock-e2e.mjs` 用两个真实 MCP server 进程实证。
- **规模**：32 wire + 5 local = **37 operations**、**12 domains**（新增 `system`）。
- **验收**：live E2E **45/45**、headless E2E **11/11**、lock E2E **PASS**、`npm test` **42/42**、`verify` **11/11**、`qa-full` **74/0/7**（81 项）、`qa-full --live` **80/0/3**（83 项）。
- **新增可配环境变量**：`AE_TK_TRANSPORT`、`AE_TK_AFTERFX`、`AE_TK_HEADLESS_PROJECT`、`AE_TK_ALLOW_DIALOG_DISMISS`、`AE_TK_LOCK_DEBUG`（清单见 `config/env.example`）。
- **边界**：单机、自签 CEP、AE 27.0x78 中文界面的一次实跑，**不是 Adobe 兼容认证**；`-noerr` 抑制崩溃弹窗的效果未独立验证；自动点击弹窗按钮、其它弹窗类型的自动恢复、视觉验收均未实现。详见 `docs/DIALOG_HANDLING.md`、`docs/HEADLESS_TRANSPORT.md`、`docs/HANDOFF_2026-11-26.md`。

## v0.2.1 — 2026-11-25（真实 AE 27.0 实机 E2E 收口 / Live E2E）

- **统一版本号 0.2.1**：`manifest.json`、`core/package.json`、`core/package-lock.json`、`core/registry.json`（→ `ae_status.toolkit.version` / `serverInfo.version`）、CSXS/panel/host 六处一致；`qa-full.mjs` 的「core 0.2.0 + CEP 0.2.1 分裂」判据改回统一 0.2.1。
- **实机 E2E 41/41 PASS**（`scripts/live-e2e.mjs --full`，日志 `_work/live/live-e2e-2026-11-25T10-23-46-372Z.json`）：AE 27.0 (27.0x78, 中文界面)、CEP/PlugPlug 12.0.1.2、`PlayerDebugMode=1`（HKCU CSXS.5-20 已存在）。证据与已知行为见 `docs/LIVE_E2E_AE27.md`。
- 实机期间修复的真实缺陷（源码已改，本次未再改动 ae-side 逻辑）：
  - CEP 扩展需手动打开面板 → 新增 headless service `bg.html`（`StartOn ApplicationActivate`），`index.html` 只显示状态，找不到服务时 `requestOpenExtension` 拉起；
  - `js/CSInterface.js` 精简版缺 `addEventListener` / `dispatchEvent` / `CSEvent` / `requestOpenExtension` → 补全并 try/catch 加固；
  - ExtendScript 无内建 `JSON` → `host.jsx` 顶部加入 ES3 JSON polyfill（自写安全解析，不用 eval）；
  - `resolveProperty` 只收数组 → 支持 `"A/B"` / `"A>B"` 字符串、数字段，内置英文名→matchName 别名表（中文界面显示名失效）；
  - `layer.createSolid` 不传 width/height 产生 NaN → 默认合成尺寸/像素比/时长，`name` 默认 `Solid`；
  - `effect.setParam` 的 `param` 数字索引失败 → 支持数字；
  - `preset.find` 必须传 `path` → 可省略，默认递归搜索 AE 内置 Presets 与 `文档/Adobe/After Effects*/User Presets`。
- **实测确认**：batch 3 个写操作 = AE 中恰好 1 个撤销步（`executeCommand(16)` 逐步撤销）；`idempotencyKey` 重放不重复创建；`aerender` 异步渲染 `exitCode 0`、输出 `_work/live/tk_aerender.mp4`。
- **registry 参数文档**：`layer.update` 增 8 个开关参数、`layer.createSolid` 增 `pixelAspect?`、`preset.find` 的 `path?/query?/limit?`、4 个 `property.*` 增 `propertyPath` 描述（数组或字符串）。
- **离线测试**：`core/test/host-jsx.test.mjs` 增 2 组测试（删 JSON 后加载 polyfill 与原生 JSON 往返一致、非法 JSON 抛错；静态检查 `PROP_ALIAS` 与字符串 path）。
- **签名与部署**：`tools/ZXPSignCmd.exe` 重签 → `dist/AE_Toolkit_CEP_Bridge_v02.zxp`（旧包归档到 `_work/old_zxp/` 带时间戳）；删除部署目录 `.debug`，覆盖解压 10/10 文件成功，包与部署目录 `-verify` 均通过。详见 `tools/SIGNING_REPORT.md` §10。
- **文档**：新增 `docs/LIVE_E2E_AE27.md`；`docs/DEPLOYMENT_STATUS.md` / `docs/AE27_COMPAT.md` / `docs/P0_LIVE_CHECKLIST.md` 与 Skills 的「AE 27.0 未实机验证 / 需手动打开面板 / propertyPath 只能数组」表述更新为实机事实；**仍需注意自签证书与 CEP 2028-12 默认禁用**。

## v0.2.0 — 2026-11-25（Optimization / 优化与部署）

**协议与可靠性**
- 新增**可选 pickup-ack**：`hello.capabilities` 声明 `ack`/`idempotency`，CEP 面板在 `evalScript` 前发 ack；服务端只在声明后采信。保持 `protocolVersion:1`，v1 peer 完全向后兼容。
- 超时 `details.phase` 由单一 `UNKNOWN` 细分为 `NOT_PICKED_UP` / `RUNNING` / `UNKNOWN`，hint 明确禁止盲目重试。
- 新增 `ae_do.idempotencyKey`；`host.jsx` 在 AE 进程内缓存最近 **64** 个 key 的成功与失败结果，重放返回 `idempotentReplay:true`。缓存**不跨 AE 重启**，不是事务。
- 新增 `snapshot`（默认 false）：写前复制已保存 `.aep` 到 `_work/snapshots/` 并返回 `recoveryId`；明确「不含未保存内存改动、不自动回滚」。
- 新增可观测性：`ae_status.stats`（completed/failed/timedOut/replayed/p50/p95）与 `~/.after-effects-mcp/events.jsonl`（`AE_TK_EVENT_LOG=0` 关闭）。

**能力补齐（12 条）**
- 8 个 AE wire ops：`effect.list/add/remove/setParam`、`preset.find/apply`、`marker.list/add`。API 形态参考 `ConformLabs/surehand-mcp` (MIT) 的 `ADBE Effect Parade` / `canAddProperty` / `layer.applyPreset(File)` / `MarkerValue`，代码独立编写。wire ops 24 → **32**。
- 4 个本地 ops（`core/src/local.ts`，不经 WebSocket、AE 未连接亦可用）：`render.startAsync`（spawn `aerender.exe` 非阻塞）、`render.status`、`audio.waveform`（纯 PCM WAV 解析）、`project.snapshot`。
- `render.start`（阻塞 `project.renderQueue.render()`）标记为 v0.2 淘汰项，列入 `removed`。
- 能力回退 6 → **7** 条：前 4 条改为 `PORTED v0.2 (AE 27.0 live UNVERIFIED)`；新增「effect 参数时间关键帧 NOT PORTED」。

**工具面与工程**
- 保持 **5 个门面工具**；`ae_catalog` 默认精简（省 token），新增 `includeParams`；`ae_doctor` 新增 5 项检查（ES3 语法、ack/幂等资产、local handler、telemetry）。
- 注册表校验与 `verify.mjs` 不再硬编码 24/5，改为动态计数 + 至少 24 个 v0.1 wire ops 的回归下限；`license-gate.mjs` 区分 wire/local ops。
- 新增 `core/test/host-jsx.test.mjs`：Node VM + mock AE 对象**真实执行 `host.jsx.dispatch`**，9 条断言覆盖幂等重放、失败缓存、undo 配对、缓存上限、8 个新 op 分发。

**安装与部署（已执行）**
- 从 `github.com/Adobe-CEP/CEP-Resources` 官方组织取得 `ZXPSignCmd 4.1.103`，生成自签证书并对 v0.2 CEP 扩展签名；`dist/AE_Toolkit_CEP_Bridge_v02.zxp` 的 `-verify` 返回 `Signature verified successfully`（自签，`OS Trusted=false`）。v0.1 包归档至 `_work/`。
- 解压签名扩展（含 `META-INF/signatures.xml`）到 `%APPDATA%/Adobe/CEP/extensions/com.aftereffectsmcp.bridge/`。
- 备份 `~/.workbuddy/mcp.json` 为 `.bak-20261125-v02` 并切换到 `ae-toolkit`（Node 绝对路径直启 `core/dist/src/server.js`）；按真实配置实跑 initialize + tools/list → server 0.2.0、5 工具、stdout 纯 JSON-RPC PASS。
- **全程未读写注册表**（`reg.exe` 被安全策略拦截）；**未启动 After Effects**。

**验证**
- `node scripts/verify.mjs`：**11/11 步 PASS、0 FAIL**；**50/50 断言**（smoke 35 + policy 6 + host.jsx VM 9）；SBOM 13 repos / 0 problems；wire parity `32/32 missing=0 extra=0`。
- `ae_doctor`：新增 5 项 PASS，`FAIL=0`，`UNKNOWN=1`（AE 27.0 live）保持不变。

**新证据与结论修正**
- Adobe 官方 2026-09-24 公告 CEP 退场时间表：AE 等旗舰应用 **2028-12 起默认禁用 CEP、2029-12 起移除**；AE 27.0 早于窗口 → CEP 路线仍可用但属**有到期日的技术债**，不作兼容性结论（`docs/CEP_EOL.md`）。
- 第三方一手仓库 `Arman-Luthra/aftr` 报告现代 AE (2025+) 上 `PlayerDebugMode` 不可靠，与 Adobe 2024-11 官方口径冲突 → 改用签名 ZXP 路线，不依赖注册表。
- v0.1 README 中「未修改 mcp.json」的结论在 v0.2 **已被新事实取代**：用户授权安装后已切换并保留备份。

**仍未做（明确边界）**
- **AE 27.0 从未启动**：CEP 扩展能否加载、32 个 op 的 DOM 行为、undo 实机、`aerender` 实际输出、自签证书是否被 CEP 接受，全部 **UNVERIFIED**。
- 视觉语义验收（G1）、跨工具事务级回滚（G2）、effect 参数时间关键帧仍未实现。
- 未复用任何 Adobe 官方专有二进制；未做 UXP 迁移实现（仅登记为 v0.3 评估项）。

---

## v0.2.0 补记 — 2026-11-25（QA / 可复现性收口）

**新增工程项**
- `scripts/qa-full.mjs`：**独立于 `verify.mjs` 的全量 QA**，12 类 79 项（build/unit、registry、四方 wire parity、静态安全、许可证/SBOM、部署一致性、协议 E2E、负向测试、数据/文档一致性、产物完整性、上游 pins 可复现性、live 边界），每项 PASS/FAIL/UNKNOWN + 证据。自带 ZIP central-directory reader，不依赖 `unzip`/`tar`；用真实 stdio MCP + fake AE 做 E2E；`--live` 模式在 AE 27.0 已打开面板且端口空闲时自动执行只读实机检查。
- `upstream/pins.json` + `scripts/fetch-upstream.mjs` + `upstream/PINS_REPORT.md`：把「用 40 位 SHA 复现上游」从文档说法变成可执行工具。`--dry-run` 只打印计划（`git_commands_run=0`）、`--verify` 只读比对（**13/13 match / 0 mismatch**）、`--fetch` 用 `git fetch --depth 1 <sha>` + `checkout FETCH_HEAD`（**实现但从未执行**）。分发包只带 pins.json（5,980 B），不带 150MB 克隆目录。
- 可观测性补齐：`bridge.ts` 现在把 `timeout` / `send_failed` / **迟到响应 `late_response`** 也写进 `events.jsonl`（此前只有成功/失败响应）；`server.ts` 增加 `process.on('exit')` 同步兜底，防止 GUI host 直接关闭 stdio 时留下孤儿 `aerender` 子进程。
- `scripts/pack.mjs` 白名单加入 `upstream/fansist-mcp/LICENSE` **全文**（满足 MIT "included in all copies"）、`pins.json`、`PINS_REPORT.md`，`SCRIPTS_ALLOWED` 加入 `qa-full.mjs` / `fetch-upstream.mjs`；清理了早期调试残留 `_work/_*.zip`。

**最终全量 QA（交付前最后一次实跑）**：`node scripts/qa-full.mjs` → **72 PASS / 0 FAIL / 7 UNKNOWN，共 79 项**；分类 C1 4/0/0、C2 6/0/0、C3 5/0/0、C4 5/0/0、C5 6/0/0、C6 5/0/1、C7 13/0/0、C8 9/0/0、C9 6/0/0、C10 7/0/0、C12 5/0/1、C11 1/0/5。`verify.mjs` 仍 11/11 步、50/50 断言；最终分发包 **68 entries**（精确字节随文档微调，以 `node scripts/pack.mjs` 末行 JSON 为准）。
**7 项 UNKNOWN 全部是声明边界**：注册表未写入不可证、5 项 AE 27.0 live、`--fetch` 未执行。**0 项 FAIL**。

---

## v0.1.0 — 2026-11-25（Integration / 整合）

**新增**
- 下载并锁定 13 个上游仓库（12 MIT + 1 Apache-2.0），逐仓实读 LICENSE / NOTICE / package.json license，记录 40 位 HEAD SHA 与提交日期 → `upstream/inventory.json`。
- 新增整合层 `core/`：8 个 TypeScript 源文件、统一注册表 `registry.json`（24 wire ops / 5 门面工具 / 6 gaps / 1 compositionRecipe / 13 removed）、2 个 headless 测试套件。
- 运行时改用 `Fansist/MCP@9f4e095` 的认证 loopback WebSocket bridge + CEP 面板（vendored，逐字节未改），替换本机文件轮询。
- 新增 5 个门面工具 `ae_status` / `ae_catalog` / `ae_do` / `ae_verify` / `ae_doctor`；`dryRun`、batch=1 undo、`confirm` 闸门、6 类策略拒绝码、结构化错误载荷。
- 新增安全默认值：256-bit token 常量时比较、loopback 绑定、Host/Origin 校验、端口选举 + 禁用 3100、raw eval 默认关闭、只读模式、域白名单、批量上限、stdout 纯净。
- 新增 3 个 Agent Skills + 4 个分层 references（progressive disclosure）。
- 新增 `ae-side/AE27_PROBE.jsx`（只读 ES3 兼容探针）、`scripts/verify.mjs`、`scripts/license-gate.mjs`、`docs/SBOM.json`、Windows `.cmd` 启动器与 MCP 配置片段。
- 新增完整文档：README / ARCHITECTURE / VERIFICATION / REMOVAL_MANIFEST / SBOM / AE27_COMPAT / TERMS / NOTICE / LICENSE-THIRD-PARTY。

**删除 / 淘汰（详见 `docs/REMOVAL_MANIFEST.md`）**
- 文件轮询桥、两阶段 `get-results`、30 s stale 判据、ScriptUI 常驻面板 + 2 s `scheduleTask`、无 undo 的写操作、读工具隐式 `mkdirSync`、AE 2021–2026 硬编码版本探测、无鉴权共享目录命令注入面、raw eval 默认开放、3100 端口硬编码、停更 `TheLlamainator`/Dakkshin 运行时。
- 排除 AGPL-3.0 / 自定义非商用 / 无 LICENSE / 商业许可 / 路线不符仓库，以及全部 Adobe 官方专有二进制。

**验证**
- 离线 `node scripts/verify.mjs`：**8/8 步 PASS、27/27 断言 PASS**；SBOM 13 repos / 0 problems；registry ↔ `host.jsx` wire parity `missing=0 extra=0`。
- `ae_doctor`：PASS=10 / FAIL=0 / **UNKNOWN=1（AE 27.0 live 未做）**。

**结论修正（新证据驱动）**
- 基线 Survey §A.10「27.0 实测零命中」收窄：候选池内仍零证据；池外 `dha-aa/ae-motion` PR #62（merged 2026-11-24）有 macOS / 2.26.0 基线 / `review_motion` 单崩溃路径 33/33 的局部 live 回归，PR 自列 Windows、<26.3、rebase 分支未验证 → **不构成完整兼容认证**。已下载锁定为 `upstream/ae-motion` 参考。
- 子代理曾把 `create-adjustment-layer` 判为第 7 条能力回退；主控回读 `host.jsx:237` 确认 `adjustmentLayer` 在 `layer.update` 字段表内 → 修正为「组合配方，wire 层已支持」，登记 `compositionRecipes`，实机行为仍 UNKNOWN。
- 统一 raw-script 环境变量别名：`AE_TK_ALLOW_RAW_SCRIPT` 与 `MCP_AE_ALLOW_RAW_SCRIPT` 现在等价。

**未做（明确边界）**
- 未安装/未改造 Adobe 应用；未改 AE 配置、注册表或 BetaFeature gate；未跑 AE 27.0 实机探针；未实现视觉语义验收、跨工具事务回滚、effects/presets/markers/WAV 能力。
- 未修改用户已有的 `~/.workbuddy/mcp.json`，只提供合并片段。

---

## v1.1 — 2026-11-25（Survey / 调研基线）

- `00_BASELINE/AE_MCP_Survey_2026-11-25.md`：8 路中外文并行调研 + 本机只读取证，13 章 + 附录 A（20 条勘误），阶段止于 Survey，未安装、未改造、未写实现代码。

---

# v0.2.3 — 2026-12-18 整理类任务缺陷修复

> 追加式条目，以上全部历史内容不改。统一版本号 **0.2.3**（`manifest.json`、`core/package.json`、`core/registry.json`、`CSXS/manifest.xml` 3 处、`js/panel.js`、`jsx/host.jsx`）。计数由 **32 wire / 38 total** 变为 **36 wire / 42 total**；6 个 local op、`domains`(12)、`capabilityGaps`(7)、`removed`(14)、`toolSurface`(5) 全部不动。

**新增 4 个 operation（均为 wire op，domain 一律 `project`；folder/item 无独立域）**

| operation | 语义 | access | batchSafe |
|---|---|---|---|
| `item.update` | 按稳定条目 ID 改名和/或移入文件夹（`name?`、`parentFolderId?`）；不触碰 comp 图层/属性 | write | true |
| `folder.create` | `project.items.addFolder` 建项目面板文件夹，可选 `parentFolderId` 移入另一文件夹 | write | true |
| `project.revert` | 丢弃未保存改动并重开当前 `app.project.file`（`close(DO_NOT_SAVE_CHANGES)` + `app.open`），必须 `confirm:true` | destructive | **false** |
| `project.fingerprint` | 只读结构指纹（图层、关键帧时间点、表达式、effect matchName），供前后 diff；只取稳定字段（递归 `Layer.property` walk、`ADBE Effect Parade`） | read | true |

**`project.revert` 为何 `batchSafe:false` 且禁止进 batch**：重开工程会把 AE 的项目对象整体换掉，同一批 `batch.execute` 里后续命令仍按旧对象/旧 ID 寻址，会被**重定向到新工程**或落到失效引用上，且一个 undo step 无法回滚「关掉再打开」。因此它不参与批处理：进入 batch 一律拒绝，只能单独调用；`destructive:true` 且要求 `confirm:true`。

**`ae_do` 三个新可选参数**：`fields`（字段白名单裁剪）、`maxItems`（条目数上限）、`maxChars`（回包字符上限）。**默认行为不变**：三个参数都不传时返回完整结果，与 v0.2.2 逐字一致；只在显式传入时才裁剪，且裁剪只作用于回包展示，不改变执行语义。

**`ae_catalog`**：新增可选 `all`（要完整条目时才显式打开；默认仍返回全量的精简条目，精简条目不含 `params`）；`domain` 增加 `folder` / `item` 等别名映射到既有 `project` 域（注册表不新增域）。**坑位提示**：`project.items` 的 `id` 是「条目 ID」，而 `app.project.item(n)` 的 n 是「序号（1..numItems）」，两者不同；把 id 直接塞进 `item()` 会报「值 x 在 1 至 y 的范围外」或误动别的条目，必须用 ID→条目映射（`findItem`），4 个新操作已全部如此实现。

**policy 优先级与 doctor**：`allowRawScripting` 以环境变量显式设置为最高优先（`AE_TK_ALLOW_RAW_SCRIPT=1` 开、`=0` 关），**未设置**才回落到 config 的 `allowRawScripting`，默认仍是关。当 env 与 config 取值相反（矛盾态）时 `ae_doctor` 给 **WARN** 并说明实际生效值与来源，不再静默取其一。

**兼容性声明**：旧 operation 名、旧 wire 名、旧字段名与语义**一律不变**；新增 4 项只追加在 `marker.add` 之后、6 个 local op 之前，原 32 个 `hostWireOps` 的顺序与内容不变。安全门未放松：`AE_TK_ALLOW_RAW_SCRIPT` 默认关、`AE_TK_REQUIRE_CONFIRM` 默认开、写操作仍需 `confirm:true`。所有新参数不传时，行为与 v0.2.2 **完全一致**。
