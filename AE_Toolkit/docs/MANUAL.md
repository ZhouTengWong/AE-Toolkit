# 帧伴 FrameMate 用户手册

AE Toolkit 让支持 stdio MCP 的客户端读取和编辑 After Effects 工程。Windows 上的默认连接使用 CEP，作用于当前前台工程。工具包提供 **5 个 MCP 工具、45 条 AE 宿主操作和 6 条本地操作**。

[项目首页](../README.md) · [共同维护与保存权限](CURRENT_PROJECT_COLLABORATION.md) · [体验反馈](EXPERIENCE.md) · [工作日志](WORKLOG.md) · [发布说明](RELEASE.md)

## 多版本使用

Windows 目标版本为 AE 2025（25.x）、2026（26.x）和 2027（27.x）。三版共用一套插件和 MCP 配置。旧版本尽力兼容。v0.2.8 已通过三版模拟测试，尚未逐版上机验证。

1. 在目标 AE 中打开合成，调用 `ae_status` 核对连接、`compatibility.major` 和 `aerender`。多版本同时运行时，先确认连接的是目标实例。版本未知时不要假定与磁盘渲染器一致。
2. 用 `project.info` 刷新当前合成能力，再看 `ae_status` 的 `compatibility.features` 和 `hints`。空值表示尚未检测。预览、控制器、烘焙和挤出以实际合成及属性为准。无法实时预览时可回读属性，磁盘截图看不到未保存的修改。
3. 用 `selection.get` 核对选中的图层、属性、关键帧和播放头。取消图层选择后仍应返回当前合成。以上步骤无需保存或修改工程。

默认搜索 Windows 注册表和标准安装目录。自定义目录可设置 `AE_TK_AE_INSTALL_DIR`。指定渲染器用 `AE_TK_AERENDER`，独立后台用 `AE_TK_AFTERFX` 指向 AfterFX.com。已知宿主版本时，磁盘渲染和截图只匹配同一主版本。旧环境变量指错版本会尝试重新匹配，单次显式传错 aerenderPath 则报错。找不到时查看 `ae_doctor`。工具不会将新版 AEP 自动转换成旧版。

## 安装与连接

从[最新稳定发行版](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest)下载名称以 `_dist.zip` 结尾的附件。公开仓库可直接下载。如果 GitHub API 限流，连接器会尝试使用 Git Credential Manager 的登录。如果使用 `AE_TK_GITHUB_TOKEN`，请用有权访问目标仓库的凭据并保存在安装包之外。

共享模式的错误码与 Agent 反馈只保存在本机，不因建立连接而上传。其他显式模式仍须验证私有目标仓库。详见[体验记录](EXPERIENCE.md)。

1. 准备支持 CEP 的 Windows 版 After Effects、独立 Node.js（推荐 24，连接器最低要求 20；请勿依赖某个 MCP 客户端内置 Node 的安装目录）和支持 stdio MCP 的客户端。
2. 解压发行包。在含 `manifest.json` 的解压目录运行 `npm --prefix core ci --omit=dev`。发行包含 `core/dist/`。从源码准备编译产物时，用 `npm --prefix core ci` 和 `npm --prefix core run build`。
3. 将 [MCP 配置模板](../config/mcp.json.example) 的 `ae-toolkit` 条目合并到客户端的 MCP 配置中。替换 `<NODE_EXE>` 和 `<AE_TOOLKIT_ROOT>`。GUI 客户端请填绝对路径，Windows 路径可用正斜杠。`AE_TK_AERENDER` 指向 AE 安装目录中的 `Support Files/aerender.exe`，供磁盘渲染使用。
4. 在工具包目录显式运行 `node scripts/bridge-service.mjs configure-ae --node=<NODE_EXE绝对路径>`。它仅创建本机启动描述；缺少共享配置时初始化一次本机随机认证凭据，不覆盖现有设置、不启动 AE、不创建登录计划任务。
5. 在 AE 正常退出后，用支持 ZXP 的安装器安装发行包内的 `dist/AE_Toolkit_CEP_Bridge_v02.zxp`，或在 AE 退出后将其作为 ZIP 解压到 `%APPDATA%\Adobe\CEP\extensions\com.aftereffectsmcp.bridge\`，让 `CSXS/manifest.xml` 和 `META-INF/signatures.xml` 位于该目录内。启动 AE 并打开目标工程。在「窗口 → 扩展 → 帧伴 FrameMate」可以查看状态及点击「重新连接」。
5. 在客户端启用 `ae-toolkit`，如果客户端要求信任连接器则按其流程操作，再新开会话。调用 `ae_status({})` 检查 `connection.connected` 及 `transport.resolvedProject`。必要时读取 `project.info`。端口由连接器选举，可从 `bridge.port` 查看。

`AE_TK_TRANSPORT=auto`（默认）和 `live` 等效连接当前前台 AE。Windows 默认 stdio 代理最多等待约 12 秒寻找 AE 后台扩展启动的共享服务；客户端不能成为 owner，也不能接管独占桥。关闭/切换任意客户端不影响 AE 或其他客户端。旧版连线需先确认 AE 进程身份，再使用无登录触发的按需迁移；不要盲目启动旧服务或另存工程。显式设为 `headless` 时使用独立后台工程，默认路径为 `_work/headless/session.aep`，可通过 `AE_TK_HEADLESS_PROJECT` 修改。 [环境变量](../config/env.example)

## 检查更新

1. 帧伴 FrameMate面板连接成功后点「检查更新」。它从[远端配置](../config/remote.json)指定的 GitHub 仓库读取最新 Release。普通代码提交和反馈不会触发升级。
2. 有新版本时点「更新到 v…」。安装器校验版本和 SHA-256，独立安装目录会备份旧文件。Git 工作区只下载已校验的包，不覆盖源码。自动安装时需要 npm 可用。
3. 升级共享生命周期时，应在当前 AE 自然退出后更新已签名 CEP 与核心，不热加载运行中的签名文件。若仍在工作，先保留现状。首次配置或独立 Node 路径变化时重新核对启动描述；新 AE 启动后由后台扩展管理服务。
4. v0.2.5 及更早版本没有按钮，首次需按上方安装步骤更新核心及 CEP 两部分。

## 日常工作流

| 工具 | 用法 |
| --- | --- |
| `ae_status` | 查 AE 连接、当前工程、活动通路、策略和面板设置。 |
| `ae_catalog` | 查操作能力与参数，例如 `ae_catalog({domain:"layer",includeParams:true})`。不带筛选参数时返回全部操作的摘要。 |
| `ae_do` | 读取或执行 `operations:[{op,args}]`。`dryRun:true` 在下发前检查静态参数与策略。 |
| `ae_verify` | 用 `reads:[{op,args}]` 回读属性或工程结构，可拿前一次的 `snapshot` 作为 `baseline` 比较。 |
| `ae_doctor` | 无参检查连接配置、操作注册表和弹窗。传 `worklog` 记录任务结果，传 `feedback` 记录体验。两种记录均无需连接 AE。 |

每项任务结束后，Agent 用 `ae_doctor({worklog:{status,summary,...}})` 记录一次。三种状态分别为正常（`normal`）、异常已恢复（`recovered`）和异常未解决（`unresolved`）。`summary` 必填且仅存本机。异常时还需填写 `problem`，异常详情进入反馈队列。不便和缺失功能继续单独使用体验反馈，已记录的异常省略重复反馈。 [工作日志示例与查看方法](WORKLOG.md)

在 AE 选好对象后，可以直接说「读一下当前合成、选中层和关键帧，先别改」。面板的「AI 协作」自动跟随当前选择。用 `selection.get` 读取以后，按任务目标保留合成和图层 ID。选中两层只代表这两层被选中，「整个合成」仍需按合成范围检查。图层 ID 可用于 `layer:{id:42}`，旧版 AE 未提供图层 ID 时再用当前索引。项目条目和合成的 `id` 应传给 `itemId` 和 `compId`，AE 项目面板序号和图层索引另有各自的用途。

```js
ae_verify({ reads: [{ op: "selection.get" }] })
```

若要表达时间，建议明确区分「播放头所在帧」「选中的关键帧」和「从合成开头数的第几帧」。选择结果返回当前合成、选中图层、属性路径、关键帧 `index` 与 `time`，以及播放头 `time`、`frame` 和 `timecode`。`truncated:true` 表示有选择信息未列出。`selection.get` 的帧显示包含合成显示起始帧。`frame.preview` 和 `property.bake` 的帧参数从合成开头的 0 起算。

以「把选中的层在 0 秒设为透明，1 秒变为完全可见」为例，先确定实际合成及图层 ID，再按以下结构调用。所有示例中的数字 ID 都要替换为当前工程的回读结果。

```js
ae_do({ operations: [{ op: "property.keyframes", args: {
  compId: 12, layer: { id: 42 }, propertyPath: "Transform/Opacity",
  keyframes: [{ time: 0, value: 0 }, { time: 1, value: 100 }]
} }] })
ae_verify({ reads: [{ op: "property.get", args: {
  compId: 12, layer: { id: 42 }, propertyPath: "Transform/Opacity",
  time: 1, includeKeyframes: true
} }] })
```

## 在 AE 搭建程序动画控制台

「在这个合成做一个 240 × 80 的色条，用名为 `CTRL` 的控制层调节旋转速度。先给我看中间一帧，满意后再烘焙。」这个流程可以用原生形状、空对象上的表达式控件和关键帧完成。

1. 用 `layer.createShape` 创建色条，并从结果取实际 `id`。在同一合成内选择未占用的控制层名，用 `motion.rig` 建控制层并绑定目标属性。控件支持 `slider`、`angle`、`checkbox`、`point`（二维）与 `color`（RGBA，分量 0–1）。绑定需要 AE 22+ 的图层 ID，已有表达式的属性会被拒绝。

   ```js
   ae_do({ operations: [{ op: "layer.createShape", args: {
     compId: 12, name: "色条", shape: "rectangle", size: [240, 80],
     color: [0.1, 0.7, 0.9], roundness: 12
   } }] })
   ae_do({ operations: [{ op: "motion.rig", args: {
     compId: 12, name: "CTRL",
     controls: [{ name: "Speed", type: "slider", value: 90 }],
     bindings: [{ layerId: 42, propertyPath: "Transform/Rotation",
       expression: "time * thisComp.layer('CTRL').effect('Speed')(1)" }]
   } }] })
   ```

2. 需要调速时，在 AE 的「效果控件」修改 `CTRL` 的 `Speed`，或对控制层的 `propertyPath:["Effects","Speed",1]` 调用 `property.set` 或 `property.keyframes`。用 `property.get` 在指定秒数回读目标属性。单独调用 `frame.preview` 看当前工程含未保存改动的 PNG。

   ```js
   ae_do({ operations: [{ op: "frame.preview", args: { compId: 12, time: 0.5 } }] })
   ```

    `frame.preview` 可传 `frame:0`、`time:0` 或 `frames:[0,12,24]`，也可省略这些参数取播放头那一帧。帧列表限 1–16 项，按输入顺序逐帧取图。帧号从合成开头 0 起算，不含显示起始帧。工具先在同一工程实例读取合成帧率，再以明确的相对秒数取帧，核对宿主回执；收到不匹配的时间时停止，报告 `FRAME_PREVIEW_TIME_MISMATCH`，不把错误画面标为该帧。每帧返回 `requestedFrame`、`requestedTime`、宿主回执 `time`、`frameRate`、精确对齐帧号 `frameIndex`（非整帧时为 null）、`displayFrame` 与时间依据。`timeVerified` 只表示请求与宿主传给 AE 的时间一致，不代表独立验证画面语义；省略时间取播放头时为 false。

    结果包含临时 PNG 路径、实际 PNG `width/height`、合成 `compWidth/compHeight`、`fullResolution`、`resolutionScale` 和文件 `sha256`。相同哈希表明 PNG 文件相同，不自动判定静止画面为错误。精细字线验收可传 `requireFullResolution:true`，若 AE 输出低分辨率，则拒绝该帧并报告实际/预期尺寸；不会修改观看器或合成分辨率，也不以放大图片冒充原生尺寸。内嵌图像合计最多 4 MiB，只需要文件路径时传 `inline:false`。序列遇到错误会停止，保留已完成的 `previews`，并报告 `failedFrame` 和尚未下发的 `remainingFrames`。较重的合成可为整组取帧设置更长的 `timeoutMs`。

    普通预览的临时文件保留约 24 小时（回执 `previewExpiresAt`），之后在后续预览时后台限量清理。需长期保留的结果复制到自己的素材目录；保存工程同帧对照的目录不自动回收。工具只回收本版创建、带有效所有权标记且内容未被用户修改的文件，不清理旧版无标记目录、包含额外用户文件的目录或 AE 全局缓存。共享桥中昂贵的抓帧在各客户端之间逐帧排队，等待计入 `timeoutMs`，已取消或超时的任务不会取下一帧；即便迟到 PNG 写完也不返回成功回执。不锁住其他读写操作，AE 本身仍可能因复杂合成渲染而繁忙。

   需要从已保存磁盘工程出帧时，单独用 `frame.capture`，指定 `projectPath`、`compName`、`frame`、`outputPath` 和本机已安装的静帧 `outputModuleTemplate`，再凭 `jobId` 调用 `render.status` 并查看实际输出文件。

3. 预览满意后，用 `property.bake` 把开启的数值表达式采样为线性关键帧。默认全合成逐帧采样，可用 `startFrame`、`endFrame`（含上界）、`stepFrames` 选取范围与步长。示例要求合成至少有 24 帧。

   ```js
   ae_do({ operations: [{ op: "property.bake", args: {
     compId: 12, targets: [{ layerId: 42, propertyPath: "Transform/Rotation" }],
     startFrame: 0, endFrame: 23, stepFrames: 1
   } }] })
   ```

   烘焙创建 `原合成名 - Baked` 合成副本，在副本上禁用目标表达式并替换该属性全部关键帧。未采样的范围外保持首末值。每次最多 100,000 个属性样本。核对 `properties`、`skipped`、`keyframes` 和返回的副本 `compId`，再用 `frame.preview` 对照原合成和副本的同一帧。`ae_verify` 能核对数据，画面效果以实际预览判断。

## 3D 实时预览和磁盘渲染同帧对照

实时画面缺少模型时，可用一次请求取得前台 PNG，并启动磁盘工程的同帧独立渲染。先核对当前工程已保存且没有未保存改动，合成名在工程内唯一，合成和工程的帧编号从 0 开始。示例里的模板名须替换为本机安装的 PNG 序列和最终质量渲染设置模板。也可省略 `renderSettingsTemplate`，沿用磁盘渲染使用的设置。

```js
ae_do({operations:[{op:"frame.preview",args:{
  compId:12, frame:120,
  compareSaved:{outputModuleTemplate:"PNG Sequence",renderSettingsTemplate:"Best Settings"}
}}]})
```

结果的 `path` 是前台 PNG。用 `savedComparison.jobId` 调用 `render.status`，任务以 `exitCode:0` 结束后，在 `savedComparison.outputDirectory` 找到新输出的 PNG，与前台 PNG 并排核对。若磁盘工程在抓帧期间变化，或工程未保存、帧编号和合成名无法安全匹配，返回已取得的前台 PNG 和阻塞原因。`savedBaselineVerification:"checked-before-render-start-only"`、`postRenderBaselineVerified:false` 表示磁盘版本仅在启动渲染前核验，结束后不会自动重新确认；对照任务运行时必须保留同一磁盘版本，以免产生误导性的对照。此操作使用 `frame.capture` 的磁盘渲染策略，无需切换工程，也不会替当前工程存盘。重放回执时若已取的 PNG 被改写、替换或连接到其他文件，不再返回该路径或图片作为有效证据。

两张图有差异时，先核对 AE 合成面板中的活动摄像机、渲染器和快速预览模式，再用独立渲染作正式出图参考。模型图层类型正确仍可能出现前台显示差异，原生渲染器的具体原因需要在目标 AE 上复现。 [Adobe Advanced 3D 交互预览文档](https://helpx.adobe.com/after-effects/desktop/work-with-3d-composition/advanced-3d-renderer/advanced-3d-renderer.html) · [Adobe aerender 参数](https://helpx.adobe.com/after-effects/desktop/render-and-export/automate-rendering/automated-rendering-network-rendering.html)

## 地图轮廓、挤出和大合成

「把我选中的区域轮廓做成深蓝色地图，挤出 24 像素，再加一台对准地图的摄像机。」先激活目标合成并在时间线选中一条闭合贝塞尔形状路径或蒙版路径，再依次运行下列操作。挤出需要使用第一步回读的形状层 ID。

```js
ae_do({ operations: [{ op: "layer.createOutline", args: {
  compId: 12, selected: true, name: "区域轮廓", color: [0.04, 0.22, 0.45]
} }] })
ae_do({ operations: [{ op: "layer.extrude", args: {
  compId: 12, layer: { id: 73 }, depth: 24, renderer: "auto"
} }] })
ae_do({ operations: [{ op: "layer.createCamera", args: {
  compId: 12, name: "地图镜头", position: [960, 260, -1400],
  pointOfInterest: [960, 540, 0], zoom: 1200
} }] })
```

`layer.createOutline` 也可传 `source:{layer:{id:42},propertyPath:[...]}` 指定路径，或传 `path:{vertices:[[0,0],[240,0],[180,150]],closed:true}` 创建轮廓。三个来源选一个。可用 `selection.get` 获取真实路径数组。图中每个闭合区域可以单独建层。取已有路径时，`time` 是几何取样的合成秒数，省略时使用合成当前时间。自建路径使用图层坐标，可传 `position:[x,y]`，`inTangents` 和 `outTangents` 是相对顶点的偏移。若手头是 SVG、AI、EPS 或 PSD 文件，可先用 `project.importFile` 传绝对路径及 `compId`，查看 `shapeLayer` 和 `warning` 确认是否转换成功。转换依赖前台菜单命令，后台仅导入文件。

`layer.extrude` 仅接受原生形状或文本层，深度以像素计。运行前可通过 `ae_verify({reads:[{op:"comp.get",args:{compId:12,includeLayers:false}}]})` 读取 `renderer` 和 `renderers`。`auto` 会保留当前可用渲染器或选择受支持的 3D 渲染器。更换渲染器会影响整个合成。摄像机坐标为合成空间 `[x,y,z]`，应按合成尺寸和地图位置调整示例数值。

大型项目用 `project.items` 的 `meta:true` 与 `limit` 查询项目条目。图层超过 25 层时，`layer.list` 默认分页。建议用操作参数 `limit`（1–100）、`offset`（从 0 起）和 `fields` 控制每页数据，保留稳定 ID 和当前索引。

## 时间缓动与下拉控制

`property.keyframes` 的每条关键帧可以同时传入 `easeIn` 和 `easeOut`，两侧均为 `{speed,influence}` 数组。速度以属性单位每秒计，影响范围为 0.1 到 100。空间属性用一个元素，非空间二维或三维属性按每个维度传一个元素。带缓动的关键帧使用贝塞尔插值。通过 `property.get` 的 `includeTemporalEase:true` 核对实际值。已有关键帧的属性可用带 `time` 的 `property.set` 做单点修改。

`motion.rig` 可添加 `{type:"dropdown",name:"Camera Mark",items:["North","South"],value:2}`。选项从 1 开始编号。分隔符 `"(-"` 占一个位置，无法选中。AE 26 起可回读核对选项名，较早版本返回 `itemsVerified:false`。

## 原生 3D 模型导入

用 `project.importFile` 传入 GLB、GLTF、OBJ 或 FBX 的绝对路径和目标 `compId`。连接器以实际创建的模型层验证导入结果，在需要时启用 Advanced 3D。返回 `native3D:true`、素材 ID、图层 ID 和前后渲染器。切换渲染器会影响整个合成。只导入到工程面板时，`native3D:null` 表示尚未放入合成验证。

遇到 `NATIVE_3D_IMPORTER_REQUIRED`，先检查 `cleanupFailed` 并确认目标工程仍在前台。用户已授权本次导入、且 Agent 能操作该窗口时，由 Agent 在 AE 的「文件 > 导入 > 文件」中为同一模型选择原生 3D 格式。导入后，通过 `project.items` 找到新增素材 ID，再用 `layer.addItem` 传 `{compId,itemId,requireNative3D:true}` 验证并放置。已有确认过的同一原生素材时可直接复用。若桌面不可用、目标窗口不唯一或原生格式未出现，报告具体阻塞。确需保留插件素材用法时，传 `requireNative3D:false`。首次显示有加载延迟时，等模型就绪后使用 `frame.preview` 核对画面。

[Adobe 3D 模型导入](https://helpx.adobe.com/after-effects/desktop/import-files/import-and-add-3d-models/import-3d-model.html) · [Adobe 已知导入器冲突](https://community.adobe.com/bug-reports-528/after-effects-3d-object-always-imports-as-for-trapcode-1216224)

### 保留图层并更换来源

先用 `layer.list` 获取图层 ID 和当前 `sourceId`，再用 `project.items` 获取目标素材或预合成的 ID。调用 `layer.replaceSource` 时传 `{compId,layer:{id:42},itemId:123,expectedSourceId:100}`。`expectedSourceId` 用来阻止覆盖同时发生的换源，`fixExpressions:true` 可选。换源作用于这一层，核对回执的 `sourceId` 与请求一致。原生 3D 宿主如果继续返回旧素材，会报告 `LAYER_SOURCE_REPLACE_UNVERIFIED`，此时先回读图层。

长名称可直接提供在 `propertyPath` 数组中。名称包含 `/` 或 `>` 时使用数组传递完整名字。多个蒙版同名时，用属性数字索引定位。

```js
ae_do({ operations: [{ op: "layer.list", args: {
  compId: 12, limit: 25, offset: 0, fields: ["id", "index", "name"]
} }] })
```

下一页沿用原参数，把 `offset` 换成 `nextOffset`，为 `null` 时结束。分页期间若改动列表顺序，重新从第一页读起。若还用了外层 `maxItems` 或 `maxChars`，裁剪后优先按 `_resultShape.omittedArrays[].resumeOffset` 或顶层 `resumeOffset` 续读，也可以缩小页长重新读取当前页。

## 50 条操作速查

`本地` 由 Node 执行，其余经 AE 宿主执行。`确认` 表示默认策略要求外层 `confirm:true`。本地操作和 `frame.preview` 建议各自单独调用。用 `ae_catalog({query:"操作名",includeParams:true})` 查参数。

| 操作组 | 可用操作 |
| --- | --- |
| 选择与项目（10） | `selection.get` 当前选择和时间；`project.info` 工程状态；`project.items` 查项目面板；`project.save` 保存；`project.importFile` 导入；`folder.create` 建文件夹；`item.update` 改名或移动；`project.fingerprint` 结构指纹；`project.revert` 放弃未保存改动并重开（确认）；`project.snapshot` 复制磁盘工程（本地）。 |
| 合成（4） | `comp.list` 查询合成；`comp.get` 读合成详情；`comp.create` 新建；`comp.update` 修改尺寸、工作区或渲染器等。 |
| 图层（12） | `layer.list` 列图层；`layer.createText` 文本；`layer.createSolid` 纯色层；`layer.addItem` 加入项目条目；`layer.replaceSource` 保留图层并换源；`layer.update` 改图层设置；`layer.duplicate` 复制；`layer.delete` 删除（确认）；`layer.createShape` 椭圆或矩形；`layer.createOutline` 闭合轮廓；`layer.extrude` 挤出；`layer.createCamera` 双节点摄像机。 |
| 属性与程序动画（6） | `property.get` 回读；`property.set` 设值；`property.keyframes` 写关键帧；`property.expression` 设表达式；`property.bake` 在合成副本烘焙；`motion.rig` 建控制层并绑定属性。 |
| 特效（4） | `effect.list` 列特效及参数；`effect.add` 添加；`effect.remove` 移除（确认）；`effect.setParam` 设置参数值或关键帧。 |
| 预设与标记（4） | `preset.find` 查 `.ffx`；`preset.apply` 应用；`marker.list` 查合成或图层标记；`marker.add` 添加标记。 |
| 渲染与预览（7） | `render.queue` 看队列；`render.add` 加入队列；`render.start` 在 AE 启动队列（确认）；`frame.preview` 从内存工程取一帧或一组 PNG；`render.startAsync` 启动磁盘工程异步渲染（本地、确认）；`render.status` 查渲染任务（本地）；`frame.capture` 渲染磁盘工程单帧（本地）。 |
| 批处理、脚本、音频和系统（4） | `batch.execute` 宿主批处理；`script.execute` 执行 ExtendScript（确认，默认禁用）；`audio.waveform` 解析 PCM WAV 波形（本地）；`dialog.dismiss` 关闭已检测的弹窗（本地、确认，须已启用相关开关）。 |

## 失败时怎么处理

- **工具不在客户端里**。检查 Node、`core/dist/src/server.js` 的绝对路径及运行依赖，确认连接器已启用并新开会话。工具可见后用 `ae_doctor({})` 检查离线状态。
- **`AE_NOT_CONNECTED` 或面板未连接**。确认 AE 和目标工程已经打开，查看面板状态和 `ae_status`。共享模式检查常驻桥是否已启动。遇到弹窗，先查 `ae_status.dialog` 并处理实际阻塞。在后台模式中没有前台的选择与实时预览。
- **`PROJECT_CHANGED` 或对象找不到**。重新读取 `project.info`，再从 `selection.get`、`project.items` 或 `layer.list` 获取当前工程的目标 ID，确认对象仍符合原任务后再下发修改。
- **图片没有返回或预览超时**。核对 CEP 版本和宿主是否支持 `CompItem.saveFrameToPng`，检查 AE「脚本与表达式」中的文件写入权限。超过 4 MiB 时可用返回的临时路径查看。磁盘渲染失败可检查 `AE_TK_AERENDER`、工程路径、输出模块模板及 `render.status` 日志。
- **撤销组与渲染**。请单独调用 `render.start`、`project.revert` 或导入 AEP、AEPX、AET 的 `project.importFile`。它们和单独保存都不创建工具撤销组。把工程导入放在编辑批次中会在执行前拒绝。普通素材仍可批量导入。`undoGroups` 表示工具分组数，不能证明 AE 历史可用。原始脚本默认关闭，开启时会拦截直接调用撤销组、渲染、切换工程、导入及 evalFile 的常见写法。已授权执行的脚本中途报错时，先回读已创建的图层和属性，再按缺失项补做。
- **写入出现超时、断开或部分失败**。查看 `appliedOps`、`failedOps`、`skippedOps` 与 `outcomeUnknown`，下标从 0 开始。先回读，再决定是否重试。原样重试才复用同一 `idempotencyKey`。前台幂等记录随 AE 进程退出失效。一次前台批量写入通常归为一组撤销。`atomic:true` 仅尽力撤销，在后台禁用。
- **需要保存或备份**。前台的日常编辑留在内存，可手动保存或明确调用 `project.save`。面板「agent 每次工作前先保存」默认关闭。开启后，每轮前台编辑开始时会保存已有文件名的工程，并在同目录生成一份不覆盖的副本。需要手动恢复时，可为宿主写操作传 `snapshot:true`，获得已保存磁盘工程的恢复副本。
- **使用体验卡点**。用 `ae_doctor({feedback:{category:"friction",problem:"描述哪一步卡住及所见现象"}})` 记录额外步骤等不便并排队同步。反馈中省略工程名、文件路径和其他敏感内容。 [反馈说明](EXPERIENCE.md)

[操作参数和响应契约](../skills/ae-toolkit/references/wire-contract.md)
