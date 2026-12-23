---
name: extendscript-es3
description: AE 侧 ExtendScript 的 ES3 语言约束与一手踩坑（var、1-based、ADBE matchName、property() 返回 null、undo group 不跨脚本边界、模态弹窗、OutputModule 只读等），含 v0.2 新增 op 的 ES3 注意点（canAddProperty / MarkerValue typeof / getFiles 过滤 / .ffx 用 slice / applyPreset 需已存在 File / 3 处 undo wrapper）；在写或审查 script.execute / .jsx 脚本之前按需加载。
license: MIT
---

# ExtendScript / ES3 约束与踩坑（改写，非复制）

> 来源：`ae-ai-starter/AGENTS.md`（MIT ©2026 Randy Counsman）与 `engine-room-mcp` 的 `plugin/skills/after-effects/references/extendscript-gotchas.md`（MIT ©2026 Engine Room）；另 `00_BASELINE/AE_MCP_Survey_2026-11-25.md` 的中文一手工程文档记录；v0.2 新 op 实读 `ae-side/cep-bridge/jsx/host.jsx` / `js/panel.js` / `core/registry.json`。**均为改写，不整段复制，也不复制 Adobe 官方 Scripting Guide 原文**（其版权页禁止整段复刻）。
> v0.2 新 op（effect / preset / marker）的 **API 形态**参考 `ConformLabs/surehand-mcp`（MIT）`server/src/tools/{effects,comp}.ts`，但 **host.jsx 代码由本包独立编写**（见 `registry.json` 各 op 的 `provenance`）；`preset.find` / 幂等缓存 / `local.ts` 为本包原创 ES3 代码。
> 上游 gotchas 的实测标注是 **AE 26.3 / 26.5**，不是 27.0；本包结论为 **offline verified + AE 27.0 实机 E2E 45/45 PASS（2026-11-25，`docs/LIVE_E2E_AE27.md`）**。跨版本行为仍须用 `ae-side/AE27_PROBE.jsx` 或三行探针现测（G5）。`host-results.json` 的 VM 执行用 **mocked AE 对象**，只证明 JS 控制流；AE 27.0 DOM 行为由实机 E2E 独立证明。

## 1. 语言：ES3，不是现代 JS

- **一律 `var`**：无 `let` / `const`；无箭头函数、无模板字符串（用 `+` 拼接）、无解构 / spread / 尾逗号；`for...of` 不可用，`for...in` 受限，用传统 `for` 循环。
- **缺失的内建**：`Array.prototype.indexOf` / `forEach` / `map`、`Object.keys`、`String.prototype.trim`、`JSON`（宿主常无）、`app.undo` 都不可依赖；数组方法显式写循环或自造 helper。**`host.jsx` 顶部已内置自写 ES3 JSON polyfill**（`typeof JSON !== "object"` 时安装 `stringify`/`parse`，手写扫描器解析、不用 eval）——这是 2026-11-25 实机发现「每个 dispatch 返回空串」后的修复；自己写新 .jsx 时仍**不要假设有 JSON**，要么带上该 polyfill 段，要么手工拼串。**尤其别用 ES5 的 `String.prototype.endsWith`**（见 §7 的 `.ffx` 判定）。
- **保留字比标准 JS 多**：`short` / `int` / `char` / `byte` / `long` / `float` / `double` / `boolean` 是 ExtendScript 保留字；`var short = ...` 会 `Illegal use of reserved word`，且**整段脚本一行都不执行**（看起来像 bridge 断了）。用 `s` / `n` / `count` / `flag` 之类的名字。
- 文件 I/O 用 Adobe 的 `new File(path)` / `new Folder(path)`，不是 Node API；库用 **`#include`**（不是 `import` / `require`）。
- 序列化：AE 对象不能 JSON 化，用手工拼串或 `normalize` 成普通对象；活对象只会以 `"[AVLayer \"Hero\" #616]"` 之类的句柄字符串回传。

## 2. 索引与寻址

- **`comp.layer(index)` 是 1-based**；`precompose(indices, ...)` 也收 1-based 的 layer *indices*，且要在调用前用 id 现解析（插入/复制后旧 index 会指向别的层）。
- **ADBE matchName 优先于显示名**：形状层属性必须用 `"ADBE Vector Stroke Color"` / `"ADBE Vector Shape"` 之类 matchName，显示名在非英文 UI / 不同版本不可靠。`propertyPath` 走完整路径，别用 `layer.property("Position")` 这种捷径（某些版本返回 detached property）。**`propertyPath` 既可是数组，也可是 `"Group/Prop"` / `"Group>Prop"` 字符串或数字段**；`host.jsx` 的 `resolveProperty` 会切分字符串，并经内置 `PROP_ALIAS` 表把英文显示名（如 `"position"`、`"opacity"`）映射到 `ADBE Position` / `ADBE Opacity` —— 中文界面下英文显示名失效正是靠它解决（实机 `E5_property.get(string path)` PASS）。推荐仍优先传 matchName。
- **`property()` 返回 null 不抛错**：查不到名字时返回 `null`，失败会推迟到后面变成 `null is not an object`。**在查询那一行就判空**。例：2D rotation 的 matchName 是 `ADBE Rotate Z`，`layer.property("ADBE Rotation")` 为 null；audio 层 `layer.property("ADBE Audio Levels")` 为 null（应走 `layer.audioLevels`）；`ADBE Time Remap` 在 audio / precomp 层为 null。
- **`app.project.activeItem` 可能为 null**，也可能是 Project 面板选中项而非 viewer 里的 comp；用 `compId` / id 定位，别依赖 activeItem。
- 效果按显示名寻址**不唯一**（`effects.property("Slider Control")` 只返第一个），加效果时立刻命名，或按 index 定位；加效果会使该层已有 effect 句柄失效。

## 3. 值、时间与静默失败（G3）

- **`.value` 是播放头当前时刻的值**，不是 time 0；键控/表达式属性要用 `valueAtTime(t, false)`（`false`=post-expression）在目标时刻采样。
- 2D 层的 Position / Anchor Point / Scale **读回三个数**（`[0,0]` 写成会读成 `[0,0,0]`），别拿 `[x,y]` 比较，也别把第三个数当 3D 标志（看 `threeDLayer`）。
- `setValue` 在 comp 未在 viewer 打开时**可能值已写入却抛错**（如 shape 矩形 Size 的 `invalid numeric result`）：先 read-back 判断是否落地，别盲目重试。
- 大量「**不抛错、返回值与成功一致**」的路径：`$.evalFile` 作用域、`Error.start/end` 恒为 0、跨脚本 undo group 被丢弃、`CompItem.posterTime` 不存在等。凡依赖未验证的文档行为，先写三行探针证明。

## 4. 主线程、模态弹窗、重绘

- **AE 主线程在脚本执行期间不重绘 / UI 冻结**：ExtendScript 单线程，脚本跑多久界面就冻多久；跑过 timeout 在 server 侧看起来像**桥已死**，但脚本仍在 AE 里继续跑到结束。
- **模态弹窗会阻塞**：`app.newProject()` / 未保存工程的 Save 对话框可永久阻塞引擎与 bridge；`alert` / `confirm` / `prompt` 在受管桥里通常被抑制（`confirm` 恒答 No、`prompt` 恒答 Cancel）并以 `suppressedDialogs` / `aeWarnings` 回报 —— 见到这些标志先 read-back，别当干净成功。
- 对话框被抑制时 `app.open()` / `app.newProject()` / `app.project.close()` 在 `project.dirty` 为真时可能**直接覆盖保存**；先 `app.project.save()` 或显式 `close(DO_NOT_SAVE_CHANGES)`，并让用户知情。
- 不要在 `script.execute` 里调 `app.project.renderQueue.render()`：阻塞 AE 与连接，超时后渲染仍在跑且不可中止；v0.2 用 **`render.startAsync`**（local op，异步 `aerender.exe`）替代，或 `render.add` + `render.start`。

## 5. OutputModule 与渲染模板（只读项）

- **`OutputModule.setSettings` 多项只读**：`Format` / `Channels` / `Depth` / `Color` 会抛 `Invalid Value for key: <...>. Property is read-only`，尽管 `getSettings(GetSettingsFormat.SPEC)` 会列出完整枚举表 —— **SPEC 只报取值域，不代表可写**；`GetSettingsFormat.STRING_SETTABLE` 才是诚实清单，它不含这四项。「Video Codec」藏在 QuickTime Format Options 对话框里，无脚本面。
- 结论：**codec / 位深 / alpha 不能由脚本设置**。由人在 UI 里预建 Output Module 模板（Edit > Templates > Output Module，或 Render Queue 菜单 Make Template），脚本用 `om.applyTemplate(name)` / `aerender -OMtemplate` 按名字套用；套用后用 `getSettings(STRING)` 读回确认（如 ProRes 422 HQ 会报 Channels `RGB`，说不动）。
- `setSettings` 抛错发生在清理行之前 → 临时加的 render queue item 会遗留在用户队列里；用 `try { ... } finally { item.remove(); }`，或下次调用开头扫队列。

## 6. undo group：不跨脚本边界（F1，最致命）

- **undo group 不跨 `evalScript` / 脚本调用边界**：一次调用里 `beginUndoGroup`、另一次里 `endUndoGroup` → AE **静默丢弃**，且 `endUndoGroup()` 的返回值与成功完全一致，只有 Edit 菜单能看出真相。
- **`begin` 无 `end`**：下一次工具调用拿不到自己的 undo step，Undo 什么也不删却清空历史，且关闭重开工程后历史仍空。
- **多余的 `endUndoGroup()`**：弹阻塞式 `Undo group mismatch, will attempt to fix.` 对话框，下一次 Undo 时 **AE 直接崩溃**。
- 因此**不要在脚本里手写 `app.beginUndoGroup` / `app.endUndoGroup`**；undo 由 `host.jsx` 拥有，`ae_do` 的 `batch:true` 即「N ops = 1 undo step」。
- 失败时**错误行之前的所有行已生效且不回滚**：读错误里的 `line` / `fileName`，用 read-back（或 diff）查清落地了什么，**绝不重跑脚本验证**（会二次应用）。

## 7. v0.2 新增 op 的 ES3 注意点（实读 `host.jsx`）

v0.2 新增 8 个 wire ops（effect.list/add/remove/setParam、preset.find/apply、marker.list/add）。**API 形态参考 `surehand-mcp`（MIT），代码独立编写**；下列写法都是为规避 ES3 / ExtendScript 陷阱，并已在 **AE 27.0 实机 E2E 中抽查通过**（`docs/LIVE_E2E_AE27.md` 的 `E7`/`E10`/`E14` 等）。

- **加 effect 用 `canAddProperty(matchName)`，不猜显示名**：`effect.add` 先取 `layer.property("ADBE Effect Parade")`，再 `parade.canAddProperty(String(args.matchName))` 判可用，然后 `addProperty(matchName)`；不可用直接 `fail("UNKNOWN_EFFECT", ...)`。显示名在非英文 UI 下不可靠，且 `parade.property(显示名)` 只返第一个。`effect.remove` 的 `resolveEffect` 兼容 index / name / matchName 三种引用并显式判空。
- **`MarkerValue` 需 `typeof` 检查**：`marker.add` 先 `if (typeof MarkerValue === "undefined") fail("MARKER_VALUE_UNAVAILABLE", ...)` 再 `new MarkerValue(comment)`；`marker.list` 读 `mp.keyValue(i)` 的 `comment` / `duration` / `chapter` / `label` 时都用 `|| ""` / `|| 0` / `undefined` 判空兜底。marker 属性取 `comp.markerProperty` 或 `layer.property("ADBE Marker")`，取不到就 `MARKER_PROPERTY_MISSING`。写用 `mp.setValueAtTime(time, marker)`（**这是 marker 的时间写入**，与 §8 的 effect 参数缺口无关）。
- **`Folder.getFiles()` 返回数组，需过滤 `instanceof Folder`**：`preset.find` 遍历 `dir.getFiles() || []`，先 `if (entry instanceof Folder) continue;` 跳过子目录（`getFiles()` 会把子文件夹混进结果），再处理文件；`dir.exists` 要先判。**`path` 现在可省略**（registry `path?/query?/limit?`）：不传时默认**递归**搜索 AE 内置 `Presets` 与 `文档/Adobe/After Effects*/User Presets`，实机 `E14a_preset.find(default dirs)` 返回了内置 `.ffx` 列表；只有显式传入的目录不存在才 `PRESET_DIR_NOT_FOUND`。
- **`.ffx` 后缀用 `slice` 判断，避免依赖 ES5 方法**：`fileName.toLowerCase().slice(fileName.length - 4) !== ".ffx"` 而非 `endsWith(".ffx")`；长度 `< 4` 先跳过。同理全文用 `indexOf` 而非 `includes` 做 query 子串过滤。
- **`applyPreset` 需要已存在的 `File`**：`preset.apply` 先 `new File(String(args.path))` + `if (!presetFile.exists) fail("PRESET_NOT_FOUND", ...)`，再 `layer.applyPreset(presetFile)`；不能凭文件名字符串直接套用。
- **`effect.setParam` 只 `setValue`、不 `setValueAtTime`**：`setPropertyValue(sub, value, undefined)` 走 `setValue`；**时间关键帧的 effect 参数自动化 NOT PORTED**（capabilityGaps 第 7 条），别误写成支持。
- **undo group 仍由统一 `execute()` 包装，3 处 begin/end 覆盖所有 op**：① `execute()` 对「非只读 && 非 insideBatch && 非 batch.execute」的 op 用 `try { executeCore(...) } finally { app.endUndoGroup() }` 包一对（`host.jsx:204-209`）；② `batch.execute` 自身一对（`beginUndoGroup(name)` + `finally endUndoGroup`，内部命令 `execute(..., true)` 不再嵌套）；③ `script.execute` 自身一对。新增的 8 个 op **不各自写 begin/end**，只读判定 `isReadOperation()` 已把 `effect.list` / `preset.find` / `marker.list` 纳入只读。H06 验证 `begin=1 end=1`（finally 保证抛错也配对）。**结论仍是 §6：不要在脚本里手写 undo group。**
- **幂等缓存在 AE 进程内，不跨 AE 重启**：`dispatch` 用 `$._aeMcp._idem = { keys:[], payloads:[] }` 缓存最近 64 个 key 的成功与失败结果，命中返回 `idempotentReplay:true`（H03/H05/H07）；这是 JS 层的 ES3 数组实现，与 AE DOM 无关。

## 8. 与本包的对应

- `script.execute` 属 `raw` + `destructive` + `batchSafe:false`，默认 `RAW_SCRIPT_DISABLED`；写前先读本文件与 `SKILL.md` 的硬规则。
- `ae_doctor` 的 `undo_group_present` 检查 `host.jsx` 是否含 `beginUndoGroup` / `endUndoGroup`；v0.2 另有 **`es3_syntax_parse`**（`new Script(jsx)` 的 parse-only 检查，**只证明语法能编译，不证明 AE DOM 行为**）。
- `host-jsx.test.mjs` 的 VM 执行用 mocked AE 对象（`_work/host-results.json` 9/9 PASS）——**只证明 JS 控制流 / 分发 / 缓存边界，不证明 AE 27.0 里这些 DOM API 可用**。
- 跨版本差异（26.x 实测 vs 27.0 未知）属 **G5**；判据见 `ae27-compat.md`，用 `AE27_PROBE.jsx` 现测而非照搬本页。
