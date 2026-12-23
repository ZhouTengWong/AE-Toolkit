# core/ 第三方许可证与衍生代码声明（LICENSE-THIRD-PARTY）

> **版本提示（2026-11-26）**：本文是 **2026-11-25 / v0.2.1 历史快照**，正文数字与结论保留原样以便追溯。
> **当前事实**：v0.2.2；32 wire + 5 local = **37 ops**；**12 domains**；live E2E **45/45**；headless E2E **11/11**；`npm test` **67/67**；`qa-full` **74/0/7**、`--live` **80/0/3**。见 `README.md` §0、`CHANGELOG.md` v0.2.2 段、`docs/HEADLESS_TRANSPORT.md`、`docs/DIALOG_HANDLING.md`。


## 0. 开篇声明

**本目录（`core/`）包含衍生代码（derived / vendored code）。** 其中 `core/src/types.ts`、`core/src/config.ts`、`core/src/bridge.ts` 衍生自上游 `Fansist/MCP`（MIT）。**v0.2 修正**：`ae-side/cep-bridge/js/panel.js` 与 `jsx/host.jsx` 已不再是「原样 vendored 文件」，而是同一 MIT 上游的**带修改衍生文件**；`ae-side/cep-bridge/` 其余 4 个资产与 `ae-side/SECURITY.md` 仍为逐字节 vendored 副本。逐条差异见 §2.1 / §2.2。

- **各上游保留其原版权与许可证**：上述文件的版权仍归原权利人所有，仍适用其原始 MIT 许可证。
- **本包不擅自为上游代码重新授权（no re-licensing）**：本文件、本包、或 `AE_Toolkit` 的任何其他文档**均不**对这些衍生文件授予、变更、替换或撤销任何许可；不得据本文件推断上游代码被改授为其它许可证。
- 上游 MIT 要求「The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software」，因此**再分发时必须随附版权行与许可声明全文**（见 §4）。
- 全包 13 个去重后仓库的清单、角色与硬约束见 `docs/SBOM.md`；机器可读清单见 `docs/SBOM.json`。
- 本包为**离线整合**，整合日期 **2026-11-25**；本文件所有 SHA、版权行、许可证类型均来自本机实读文件，未联网、未编造。

---

## 1. 上游 MIT 版权行（逐字抄录，不得改写）

来源：`upstream/fansist-mcp/LICENSE:3`。以下为**逐字原文**，未添加或删改任何字符（含大小写、括号、年份、无句尾句号）：

```
Copyright (c) 2026 After Effects MCP contributors
```

`upstream/fansist-mcp/LICENSE` 前 3 行同为：

```
MIT License

Copyright (c) 2026 After Effects MCP contributors
```

> 该版权行亦出现在 `core/src/types.ts:3`、`core/src/config.ts:2`、`core/src/bridge.ts:2` 的 provenance 注释中（注释文本带有句尾句点，属注释排版；**许可证文件原文无句点**，以上方 LICENSE 逐字行为准）。

---

## 2. 逐文件 provenance（来源仓库 / Commit / 许可证 / 是否修改 / 修改点）

**统一项**：来源仓库 = `Fansist/MCP`（URL `https://github.com/Fansist/MCP.git`，本地目录 `upstream/fansist-mcp`）；Commit = **`9f4e095e554dc176600b4c7da35f007889d7c741`**（完整 40 位，`docs/SBOM.json` 与 `upstream/inventory.json` 实读）；许可证 = **MIT**，版权行 = 上文 §1 逐字行。
`core/src/config.ts` / `core/src/bridge.ts` 注释中的 `9f4e095` 为同一提交的 7 位缩写，无冲突。

### 2.1 `core/src/` 三个衍生 TypeScript 文件

| 文件 | 上游对应文件 | 来源仓库 | Commit | 许可证 | 是否修改 | 修改点 |
|---|---|---|---|---|---|---|
| `core/src/types.ts` | `src/types.ts` | `Fansist/MCP` | `9f4e095e554dc176600b4c7da35f007889d7c741` | MIT（版权行见 §1） | **是（v0.2）** | v0.1 仅加 provenance 注释、类型区零差异；**v0.2 新增** `BridgeAck`、`BridgeStats`、`ConnectionInfo.wireFeatures`、`BridgeCommand.idempotencyKey`、`BridgeResponse.idempotentReplay`，`BridgeHello.capabilities` 增加可选能力说明。`protocolVersion` 仍为 1，v1 peer 向后兼容。 |
| `core/src/config.ts` | `src/config.ts` | `Fansist/MCP` | 同上 | MIT（版权行见 §1） | **是** | ① port candidates + automatic fallback（**绝不硬编码 Adobe 的 3100**）；② 把选举出的端口持久化回共享 config 文件；③ 保留 Fansist 字段名与 `MCP_AE_*` env 名；④ v0.2 `AE_TK_ALLOW_RAW_SCRIPT` 与 `MCP_AE_ALLOW_RAW_SCRIPT` 别名统一。 |
| `core/src/bridge.ts` | `src/bridge.ts` | `Fansist/MCP` | 同上 | MIT（版权行见 §1） | **是** | ① Host/Origin 校验（DNS-rebinding guard）；② 自动端口选举 + fallback + 持久化；③ 结构化超时 details；④ `getPort()`。**v0.2 新增** ⑤ 可选 ack 能力协商与 `NOT_PICKED_UP`/`RUNNING`/`UNKNOWN` 三态 phase（v1 无 ack 仍 UNKNOWN）；⑥ `idempotencyKey` 转发；⑦ `getStats()`（p50/p95/replayed）与 `~/.after-effects-mcp/events.jsonl` jsonl 审计日志；⑧ v1 peer 的 stray ack 帧被忽略。 |

### 2.2 `ae-side/` 内同上游的 vendored 文件（4 个逐字节一致 + 2 个 v0.2 衍生修改）

以下 7 个文件均衍生 / vendored 自 `Fansist/MCP@9f4e095e554dc176600b4c7da35f007889d7c741`，许可证 MIT（版权行见 §1）。**v0.1 时 7 个全部逐字节一致；v0.2 起其中 2 个被 AE Toolkit 修改**，详见表内。

| 文件 | 上游对应文件 | 来源仓库 | Commit | 许可证 | 是否修改 | 修改点 |
|---|---|---|---|---|---|---|
| `ae-side/cep-bridge/CSXS/manifest.xml` | `extension/CSXS/manifest.xml` | `Fansist/MCP` | `9f4e095e554dc176600b4c7da35f007889d7c741` | MIT | 否（逐字节一致） | 无 |
| `ae-side/cep-bridge/css/panel.css` | `extension/css/panel.css` | `Fansist/MCP` | 同上 | MIT | 否（逐字节一致） | 无 |
| `ae-side/cep-bridge/index.html` | `extension/index.html` | `Fansist/MCP` | 同上 | MIT | 否（逐字节一致） | 无 |
| `ae-side/cep-bridge/js/CSInterface.js` | `extension/js/CSInterface.js` | `Fansist/MCP` | 同上 | MIT | 否（逐字节一致） | 无；归属标注存在口径冲突，见 §6 |
| `ae-side/cep-bridge/js/panel.js` | `extension/js/panel.js` | `Fansist/MCP` | 同上 | MIT | **是（v0.2）** | ① `processCommand()` 在 `evalScript` 前发 `{type:'ack',id,phase:'PICKED_UP'}`；② hello.capabilities 增加 `ack`/`idempotency`/`effect`/`preset`/`marker`；③ `extensionVersion` → `0.2.0`。 |
| `ae-side/cep-bridge/jsx/host.jsx` | `extension/jsx/host.jsx` | `Fansist/MCP` | 同上 | MIT | **是（v0.2）** | ① `VERSION` → `0.2.0`；② 新增 `resolveEffect()` / `markerProperty()` / `rememberIdempotent()` / `replayIdempotent()`；③ `dispatch` 支持最近 64 个 `idempotencyKey` 的成功/失败结果缓存与 `idempotentReplay` 重放；④ 新增 8 个 ES3 op（effect.list/add/remove/setParam、preset.find/apply、marker.list/add），`core/registry.json` 的 **32** 个 wire op 与之逐一对齐；⑤ `isReadOperation()` 增加 3 个读 op；统一 `execute()` 的 undo 包装（3 组 begin/end）覆盖全部 op。 |
| `ae-side/SECURITY.md` | 仓库根 `SECURITY.md` | `Fansist/MCP` | 同上 | MIT | 否（逐字节一致） | 无；env 名口径差异见 §6 |

### 2.3 其余 12 个上游仓库

`surehand-mcp`、`aftr`、`snail-mcp`、`kumo-mcp`、`engine-room-mcp`、`junkdoge-mcp`、`adobe-skills`（Apache-2.0）、`pouulll-extended`、`ae-ai-starter`、`irfanabdulhameed-mcp`、`dakkshin-baseline`、`ae-motion` **均仅作 `reference`**（方法论 / 后续扩展参考），**没有任何一行代码或 Skill 正文被复制进 `core/` 或运行时**。其版权与许可证仍归各自权利人；本文件不代其授予任何许可。**v0.2 补充**：`surehand-mcp` (MIT) 仅被用于**核实 ExtendScript API 形态**（`ADBE Effect Parade` / `canAddProperty()` / `layer.applyPreset(File)` / `MarkerValue` / `markerProperty`），v0.2 的 8 个 `host.jsx` 分支为 AE Toolkit 独立编写；「参考 API 形态」不等于复制源码，故其角色仍为 `reference`，不触发代码级随附义务。完整清单与逐字版权行见 `docs/SBOM.md` §1。

---

## 3. AE Toolkit 新增原创文件（本文件不代为授予许可）

以下文件为 **AE Toolkit 新增原创**（original work，非上游衍生）：

- `core/src/`：`server.ts`、`tools.ts`、`policy.ts`、`registry.ts`、`errors.ts`、**`local.ts`（v0.2 本地执行器）**
- `core/`：`registry.json`（v0.2：32 wire + 4 local ops）
- `core/test/*`（含 v0.2 新增 `host-jsx.test.mjs`）
- `scripts/*`（含 v0.2 新增 `pack.mjs`）
- `docs/*`（含 v0.2 新增 `DEPLOYMENT_STATUS.md`、`P0_LIVE_CHECKLIST.md`、`CEP_EOL.md`、`DISTRIBUTION.md`）
- `skills/*`（含 `EVAL.md`）
- `ae-side/AE27_PROBE.jsx`、`ae-side/cep-bridge/` 中 v0.2 新增的 ES3 分支（作为 MIT 衍生文件的修改部分，见 §2.2）

> **其许可由项目所有者（project owner）决定，本文件不代为授予、不推定、不声明任何许可证。** 在这些文件获得明确授权前，不得因本文件而推定其为 MIT / Apache-2.0 / 任何开源许可；亦不得因本包内含 MIT 衍生代码而推定整个 `core/` 目录被整体 MIT 化。

补充：`skills/` 下 3 个目录（`ae-bridge-doctor`、`ae-safe-editing`、`ae-toolkit`）各含 1 个新增原创 `SKILL.md`，`ae-toolkit/references/` 另含 4 个新增原创 `*.md`；本次**只借鉴上游 Skill 的目录结构，未复制任何 Skill 正文**（技术要点均为改写并标注上游来源与许可证），故不存在 `runtime-skill-source` 角色。

---

## 4. 上游 LICENSE 全文位置（相对路径）与再分发随附义务

### 4.1 全文位置（相对 `AE_Toolkit/` 根目录；从本文件所在 `core/` 出发需加 `../` 前缀）

| 仓库 | LICENSE 全文（根目录相对路径） | 从 `core/` 出发 | SPDX |
|---|---|---|---|
| **fansist-mcp** | **`upstream/fansist-mcp/LICENSE`** | **`../upstream/fansist-mcp/LICENSE`** | **MIT（本目录衍生代码的唯一必须随附项）** |
| `surehand-mcp` | `upstream/surehand-mcp/LICENSE` | `../upstream/surehand-mcp/LICENSE` | MIT |
| `aftr` | `upstream/aftr/LICENSE` | `../upstream/aftr/LICENSE` | MIT |
| `snail-mcp` | `upstream/snail-mcp/LICENSE` | `../upstream/snail-mcp/LICENSE` | MIT |
| `kumo-mcp` | `upstream/kumo-mcp/LICENSE` | `../upstream/kumo-mcp/LICENSE` | MIT |
| `engine-room-mcp` | `upstream/engine-room-mcp/LICENSE` | `../upstream/engine-room-mcp/LICENSE` | MIT |
| `junkdoge-mcp` | `upstream/junkdoge-mcp/LICENSE` | `../upstream/junkdoge-mcp/LICENSE` | MIT |
| `adobe-skills` | `upstream/adobe-skills/LICENSE` | `../upstream/adobe-skills/LICENSE` | **Apache-2.0**（另见 §4.3） |
| `pouulll-extended` | `upstream/pouulll-extended/LICENSE` | `../upstream/pouulll-extended/LICENSE` | MIT |
| `ae-ai-starter` | `upstream/ae-ai-starter/LICENSE` | `../upstream/ae-ai-starter/LICENSE` | MIT |
| `irfanabdulhameed-mcp` | `upstream/irfanabdulhameed-mcp/LICENSE` | `../upstream/irfanabdulhameed-mcp/LICENSE` | MIT |
| `dakkshin-baseline` | `upstream/dakkshin-baseline/LICENSE` | `../upstream/dakkshin-baseline/LICENSE` | MIT |
| `ae-motion` | `upstream/ae-motion/LICENSE` | `../upstream/ae-motion/LICENSE` | MIT |

### 4.2 再分发时必须随附（MIT 条款原文要求）

`upstream/fansist-mcp/LICENSE:7` 原文：`The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.`

因此，凡**再分发包含 §2 所列衍生文件的任何副本或实质部分**（不论源码 / 二进制 / 打包产物 / `ae-side/cep-bridge/` 面板），**必须随附**：

1. 版权行逐字原文：`Copyright (c) 2026 After Effects MCP contributors`；
2. **`upstream/fansist-mcp/LICENSE` 的完整 MIT 许可声明全文**（`MIT License` 标题 → 版权行 → Permission 段 → 「above copyright notice …」条件段 → 全大写 WARRANTY 免责段）；
3. 本文件（`core/LICENSE-THIRD-PARTY.md`）或等效的第三方归属声明，标明衍生来源 `Fansist/MCP@9f4e095e554dc176600b4c7da35f007889d7c741` 及本包所作的修改（§2.1）。

> 其余 12 个仓库仅为 `reference`，未复制其代码，故当前不因代码复用触发随附义务；**若未来复制其任何文件，则须按各自 LICENSE 重新履行随附义务**（不得仅引用本表代替全文）。

### 4.3 Apache-2.0（`adobe-skills`）的条件义务

`adobe-skills` 是唯一 Apache-2.0 仓库。`docs/SBOM.json` 标记 `notice_required: true`；但修复后的检出树**顶层未发现 `NOTICE` 文件**（`upstream/INVENTORY.md` 亦记「未找到 … NOTICE」），故 `LICENSE` §4(d) 为**条件义务**。若将来再分发其任何文件（或改用含 NOTICE 的版本/tag），必须随附：

- **`LICENSE` 全文**（§4(a)）；
- **`NOTICE` 文件中归属声明的可读副本**（§4(d)，条件触发）；
- 保留全部 copyright / patent / trademark / attribution notices（§4(c)），修改文件带显著变更声明（§4(b)）。

**本包现状**：`adobe-skills` 仅作 `reference`，**未打包其任何文件进运行时**（全仓 `*after*effect*` / `After Effects` 字符串 0 命中），因此当前不触发上述再分发义务。详见 `docs/SBOM.md` §5。

### 4.4 Adobe 专有二进制（S0，绝不可随附）

`MCP Server.aex`、`dvamcp.dll`、`com.adobe.dva.ae.mcp`（UXP plugin）等为 Adobe Inc. 专有、已签名、无开源许可的分发物，**绝不可复用、再分发、逆向或打包进本包**。13 个上游仓库 `contains_adobe_binaries` 全为 `false`；`scripts/license-gate.mjs` 对 `ae-side/`、`core/src/`、`skills/` 的二进制扫描 0 命中。详见 `docs/SBOM.md` §3.2。

---

## 5. 商标声明

- **Adobe®** 与 **After Effects®** 为 **Adobe Inc.** 的商标（trademarks of Adobe Inc.）。
- 本项目是 **independent, unofficial tool**（独立、非官方工具），**not affiliated with or endorsed by Adobe**（与 Adobe 无隶属关系，亦未获 Adobe 认可 / 背书）。
- **不得宣称或暗示获得 Adobe 官方认证、批准或背书**；本项目及相关文案一律禁用「已认证 / 官方认证」及对应的英文认证类措辞（含其常见变体与缩写），亦不得声称任何形式的官方认可或合作关系；兼容表述应使用 "for use with" / "for" / "compatible with" 一类中性措辞。
- 不得将 Adobe 商标用于项目名、公司名、域名、logo 或启动图标，亦不得用于软件 UI 标章；不得整段复制 Adobe 官方文档（After Effects Scripting Guide 版权页 "All rights reserved"）。

---

## 6. 如实记录的口径冲突

1. `upstream/fansist-mcp/extension/js/CSInterface.js`：`upstream/INVENTORY.md:141` 记为「Adobe 源码，非二进制」，但**实读为 13 行最小 shim**（仅包装 `global.__adobe_cep__`），**无 Adobe 版权 / 许可头**。本包按 `Fansist/MCP` 的 MIT 原样 vendored 并随附其 LICENSE；若单独再分发该文件，须单独核实上游归属声明。
2. 环境变量命名差异（**v0.2 已统一**）：`ae-side/SECURITY.md` 用 `MCP_AE_ALLOW_RAW_SCRIPT`，工具层用 `AE_TK_ALLOW_RAW_SCRIPT`。`core/src/config.ts` 与 `core/src/policy.ts` 现**同时接受两个别名**，不会静默分歧；`config/env.example` 已写明口径。
3. `adobe-skills` 的 `notice_required: true` 与「检出树无 NOTICE 文件」并存（§4.3）；另 `inventory.json` 有两条同名 `adobe-skills` 记录（部分检出历史 + 长路径修复后复核），`scripts/license-gate.mjs` 已按 name 去重并取修复后记录，**不是两个仓库**。
4. **原创代码许可口径未定（v0.2 新增记录）**：`core/package.json` 声明 `"license": "MIT"`，但 §3 与本文件明确「AE Toolkit 新增原创文件的许可由项目所有者决定，本文件不代为授予」。若项目所有者确实打算以 MIT 发布全部原创代码，应显式书面确认并补齐对应 LICENSE；在此之前，不得据 `package.json` 推断整个 `core/`（含 MIT 衍生文件与原创文件）已被统一 MIT 化。此为**文档口径冲突**，不是许可证违规，`license-gate.mjs` 不检测它。

---

## 7. 门禁实测（引用，不新增数字）

- `scripts/license-gate.mjs` 实测输出：`unique repos=13 MIT=12 Apache-2.0=1`；`PASS — no license, provenance, or proprietary-binary violations`。v0.2 门禁已区分 wire/local ops，不再硬编码 24。
- `docs/SBOM.json`：`problems = []`（0 problems）；`_work/verify-results.json` 的 `sbom_problems` 步骤记 `13 repos, 0 problems`。
- `_work/verify-results.json`（v0.2.0）：`totalSteps = 11`、`PASS = 11`、`FAIL = 0`（**11/11 PASS**）；断言 50/50（smoke 35 + policy 6 + host.jsx VM 9）；`boundary: All results are OFFLINE or VM-simulated. No After Effects 27.0 live test was performed.`
- `tools/SIGNING_REPORT.md` §8：v0.2 CEP 包 `-verify` = `Signature verified successfully`（自签、`OS Trusted=false`）。签名完整性**不等于** AE 27.0 会接受该扩展。

---

**非法律意见，落地前须法务按实际签署的 Adobe 协议版本核对**（not legal advice）：本文件为离线工程整理记录，不构成法律建议；须核对全部条款与适用范围。
