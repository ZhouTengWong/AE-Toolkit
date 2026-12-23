# AE_Toolkit 上游仓库清单：下载 + 锁定上游

- 目标目录为工具包内的 `upstream/`。
- 生成日期：2026-11-25；环境：Windows Git Bash / git 2.55.0.windows.3
- 操作口径：**只读克隆 + 新增清单文件**。统一执行 `git clone --depth 1 --single-branch <URL> <目录名>`，每个仓库仅执行 1 次，失败不重试、不绕过；未修改任何上游源码、未安装依赖、未改动 AE 配置或注册表。
- 数据口径：HEAD 用 `git rev-parse HEAD` 与 `git log -1 --format='%cI %s'` 实读；体积用 `du -sh --exclude=.git` 与 `find . -path ./.git -prune -o -type f -print | wc -l` 实读；许可证 SPDX **仅依据 LICENSE 文件原文、package.json license 字段、README License 段实读**判定，未根据仓库名/目录站推断。
- 字段 `package_json_license = null`、`README 无 License 段`、`AE 版本字符串未找到` 均表示**实读未找到**，不等于许可证 UNKNOWN；所有 12 个仓库的 SPDX 均有 LICENSE 文件原文支撑。

## 1. 汇总表

| # | 仓库 | clone | HEAD SHA（完整） | 最后提交 (ISO, %cI) | bytes / 文件数 | SPDX | transport | CEP/panel | skills/ | Adobe 专有二进制 |
|---|------|-------|------------------|---------------------|----------------|------|-----------|-----------|---------|------------------|
| 1 | `surehand-mcp` | OK | `0073d99e3217bc2bfba0af49aff3937cac7a5987` | 2026-10-27T22:41:20+02:00 | 13907716 / 415 | MIT | stdio + localhost HTTP/WS 桥 (:8765) | CEP manifest | 是 | 无 |
| 2 | `aftr` | OK | `628397d700d6282fe2be4d42f4a388392250947a` | 2026-07-12T18:35:01-07:00 | 12243159 / 102 | MIT | stdio + Streamable HTTP (:8787) + WS | CEP manifest | 否 | 无 |
| 3 | `fansist-mcp` | OK | `9f4e095e554dc176600b4c7da35f007889d7c741` | 2026-08-05T06:16:12Z | 196018 / 26 | MIT | stdio + 认证 WS (:19728) | CEP manifest | 否 | 无 |
| 4 | `snail-mcp` | OK | `e6359eaf7a920c3a5cd7d02a790c0197363e511c` | 2026-11-09T21:52:13+03:00 | 2123183 / 301 | MIT | stdio / HTTP (:8080) | 无 CEP（JSX 桥） | 否 | 无 |
| 5 | `kumo-mcp` | OK | `73fea51220c9b2a8a5afbb95e50c37e0ad08e978` | 2026-10-16T17:40:08+09:00 | 1563174 / 154 | MIT | stdio + 文件 IPC | 无 CEP（jsx/） | 否 | 无 |
| 6 | `engine-room-mcp` | OK | `a65fe088a6b5f0883e461f484bfff2a974bd030d` | 2026-11-19T19:32:01+02:00 | 8090205 / 334 | MIT | stdio + HTTP (:7777) | CEP manifest | 是 | 无 |
| 7 | `junkdoge-mcp` | OK | `10b0154ca64f5ed15096b367f160129ee9ffe503` | 2026-10-22T18:19:01+08:00 | 9712756 / 611 | MIT | stdio + Streamable HTTP (:11488) | CEP manifest | 否 | 无 |
| 8 | `adobe-skills` | **FAIL** | `6974af8eeefb84c914a4b6986ef5d79961e60a66` | 2026-11-25T08:05:37+01:00 | 25564888 / 2946 | Apache-2.0 | N/A（无 MCP server） | 无 CEP | 是 | 无 |
| 9 | `pouulll-extended` | OK | `c2a7b2ddfd3260b825984c55f3280c4bfadc6721` | 2026-10-22T12:36:47+03:00 | 3278697 / 40 | MIT | stdio + socket 桥 | 无 CEP（ScriptUI） | 是 | 无 |
| 10 | `ae-ai-starter` | OK | `b37b5ab51a558bff887dc3e50b724c7cbcce1c3e` | 2026-11-23T11:28:09-05:00 | 6913174 / 868 | MIT | 无 MCP server（未找到） | 无 CEP（ScriptUI） | 是 | 无 |
| 11 | `irfanabdulhameed-mcp` | OK | `6b88736c08a39b7396cfabc48a8bce91ee0c370e` | 2026-11-18T19:50:53+05:30 | 6959852 / 271 | MIT | stdio + file bridge | 无 CEP（panels/） | 是 | 无 |
| 12 | `dakkshin-baseline` | OK | `88d5fbf08b7ae9f015ee98e5f8c4904095cf8202` | 2026-04-01T08:50:00+05:30 | 280371 / 22 | MIT | stdio | 无 CEP（ScriptUI） | 否 | 无 |

## 2. 许可证判定依据（全部为一手实读）

| 仓库 | LICENSE 前 3 行原文 | package.json license | README License 段关键句 | SPDX |
|------|---------------------|----------------------|--------------------------|------|
| `surehand-mcp` | MIT License / (空行) / Copyright (c) 2026 Ron Yitzhaki (legal name spelling: Ron Yizhaki) | MIT | "MIT, see `LICENSE`. A Conform Labs product…"（README.md L1262/L1264，实读） | **MIT** |
| `aftr` | MIT License / (空行) / Copyright (c) 2026 Arman Luthra | MIT | "MIT. Use it, fork it, ship it."（README.md L719/L720，实读）；另有 License: MIT badge | **MIT** |
| `fansist-mcp` | MIT License / (空行) / Copyright (c) 2026 After Effects MCP contributors | MIT | README 无独立 License 段落（实读未找到 ## License 标题）；许可证依据为 LICENSE 文件与 package.json license 字段 | **MIT** |
| `snail-mcp` | MIT License / (空行) / Copyright (c) 2026 orldev | null（未找到） | "MIT"（README.md L116/L117，实读 License 段正文） | **MIT** |
| `kumo-mcp` | MIT License / (空行) / Copyright (c) 2026 kumo.productions, Inc. | MIT | "MIT © 2026 kumo.productions, Inc."（README.md L276/L277 与 README.ja.md L271/L272，实读）；紧随其后有 ## Trademark 段声明 Adobe® / Adobe After Effects® 为 Adobe Inc. 商标 | **MIT** |
| `engine-room-mcp` | MIT License / (空行) / Copyright (c) 2026 Engine Room | MIT | README 无独立 License 段落（实读未找到 ## License 标题）；仅有 [![License: MIT]] badge（README.md L13，实读） | **MIT** |
| `junkdoge-mcp` | MIT License / (空行) / Copyright (c) 2026 ae-mcp contributors | MIT | "ae-mcp is released under the MIT License; see `LICENSE`. Adobe's `CSInterface.js` retains its upstream license notice."（README.md L349/L351-352；README.zh-CN.md L319-320，实读） | **MIT** |
| `adobe-skills` | Apache License / Version 2.0, January 2004 / http://www.apache.org/licenses/ | Apache-2.0 | "Apache 2.0. See `LICENSE`."（README.md L140/L142，实读） | **Apache-2.0** |
| `pouulll-extended` | MIT License / (空行) / Copyright (c) 2026 Pauls Poikans | MIT | "MIT. See `LICENSE`."（README.md L163/L165，实读） | **MIT** |
| `ae-ai-starter` | MIT License / (空行) / Copyright (c) 2026 Randy Counsman | null（未找到） | README 无独立 License 段落（实读未找到 ## License 标题，README 中未出现 license 字样）；许可证依据为 LICENSE 文件 | **MIT** |
| `irfanabdulhameed-mcp` | MIT License / (空行) / Copyright (c) 2026 Irfan Abdul Hameed | MIT | "MIT. See `LICENSE`."（README.md L245/L247，实读）；另有 MIT license badge 与 "Yes, MIT licensed."（L235） | **MIT** |
| `dakkshin-baseline` | MIT License / (空行) / Copyright (c) 2025 Dakkshin | null（未找到） | "This project is licensed under the MIT License - see the LICENSE file for details."（README.md L245/L247，实读） | **MIT** |

## 3. 统计汇总

- clone：**成功 11 / 失败 1**（共 12）
- SPDX：Apache-2.0 = 1、MIT = 11；其它 = 0、无 LICENSE = 0、UNKNOWN = 0
- 含 `skills/` 或 `SKILL.md`：`surehand-mcp`、`engine-room-mcp`、`adobe-skills`、`pouulll-extended`、`ae-ai-starter`、`irfanabdulhameed-mcp`（共 6 个）
- 含 CEP 面板（`CSXS/manifest.xml` 实读存在）：`surehand-mcp`、`aftr`、`fansist-mcp`、`engine-room-mcp`、`junkdoge-mcp`（共 5 个）
- 含 Adobe 官方专有二进制 / 签署安装包：**无（12 个仓库全量扫描 0 命中）**

## 4. 逐仓库小节

### 1. `surehand-mcp`

- **URL**：https://github.com/ConformLabs/surehand-mcp.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`0073d99e3217bc2bfba0af49aff3937cac7a5987`
- **最后提交时间（ISO 8601, committer date）**：`2026-10-27T22:41:20+02:00`
- **提交信息**：README: point website links at conformlabs.co/surehand (#81)
- **体积**：13907716 bytes；`du -sh` = 15M	.；文件数 = 415（排除 .git）
- **顶层清单**：DIR  .claude-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE LICENSE; FILE PRIVACY.md; FILE README.md; DIR  brand; DIR  docs; DIR  extension; FILE glama.json; DIR  installer; FILE llms-install.md; DIR  media; DIR  server; FILE server.json; DIR  skills
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Ron Yitzhaki (legal name spelling: Ron Yizhaki)`；package.json license = MIT
- **README License 段**："MIT, see `LICENSE`. A Conform Labs product…"（README.md L1262/L1264，实读）
- **transport**：stdio（server.json: "type": "stdio"；llms-install.md/README 实读）+ localhost HTTP/WS 桥接 CEP 面板（extension/js/bridge-core.js 实读 bridgePort = 8765）
- **panel / JSX**：CEP 面板：extension/CSXS/manifest.xml（实读存在）；无 Scripts/Startup JSX；extension/META-INF/signatures.xml 存在
- **skills**：是
- **tool 定义文件**：25 个命中（采样上限 40）→ server/src/server.ts, server/src/tools/core.ts, server/src/tools/farm.ts, server/src/tools/files.ts, server/src/tools/handoff.ts, server/src/tools/localize.ts
- **AE 版本声明字符串**：After Effects 2025, After Effects 2026, After Effects 2020, AE 2026, VERSION = "24., AE 2025, AE 2023, Version: "26., version: "25., version: "26., After Effects 2024, After Effects 2021, version: "24., Version: "25.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 13907716 bytes；du -sh --exclude=.git = 15M	.；find | wc -l（排除 .git）= 415（与 Python 遍历 415 一致）。
> 顶层清单（实读）：DIR  .claude-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE LICENSE; FILE PRIVACY.md; FILE README.md; DIR  brand; DIR  docs; DIR  extension; FILE glama.json; DIR  installer; FILE llms-install.md; DIR  media; DIR  server; FILE server.json; DIR  skills
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Ron Yitzhaki (legal name spelling: Ron Yizhaki)
> package.json license 字段（实读）：MIT
> README License 段关键句："MIT, see `LICENSE`. A Conform Labs product…"（README.md L1262/L1264，实读）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（server.json: "type": "stdio"；llms-install.md/README 实读）+ localhost HTTP/WS 桥接 CEP 面板（extension/js/bridge-core.js 实读 bridgePort = 8765）
> panel / JSX（实读）：CEP 面板：extension/CSXS/manifest.xml（实读存在）；无 Scripts/Startup JSX；extension/META-INF/signatures.xml 存在
> skills（实读）：是；SKILL.md 命中路径样例 skills/surehand-ae-delivery/SKILL.md, skills/surehand-ae-delivery/references/localization.md, skills/surehand-ae-delivery/references/render-farm.md, skills/surehand-ae-delivery/references/stress-test.md, skills/surehand-ae-delivery/references/versions-from-data.md。
> tool 定义/相关文件（实读）：命中 25 个（脚本采样上限 40），路径样例：server/src/server.ts, server/src/tools/core.ts, server/src/tools/farm.ts, server/src/tools/files.ts, server/src/tools/handoff.ts, server/src/tools/localize.ts, server/src/tools/ondemand.ts, server/src/tools/profile.ts。
> AE 版本声明字符串（实读）：After Effects 2025, After Effects 2026, After Effects 2020, AE 2026, VERSION = "24., AE 2025, AE 2023, Version: "26., version: "25., version: "26., After Effects 2024, After Effects 2021, version: "24., Version: "25.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：README 另有 FFmpeg 外部下载说明：不随仓库分发 FFmpeg，其 GPL/LGPL 条款适用于用户自行下载的那份拷贝（README.md L609-611）。
> 补充：顶层含 installer/、skills/、.claude-plugin/、glama.json、server.json；二进制扫描 0 命中，未发现 CSInterface.js。

### 2. `aftr`

- **URL**：https://github.com/Arman-Luthra/aftr.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`628397d700d6282fe2be4d42f4a388392250947a`
- **最后提交时间（ISO 8601, committer date）**：`2026-07-12T18:35:01-07:00`
- **提交信息**：README: clean caption, add demo link under the GIF
- **体积**：12243159 bytes；`du -sh` = 12M	.；文件数 = 102（排除 .git）
- **顶层清单**：FILE .dockerignore; DIR  .github; FILE .gitignore; FILE .npmignore; FILE Dockerfile; FILE LICENSE; FILE README.md; DIR  bin; FILE config.json; DIR  controller; DIR  docs; DIR  examples; FILE package-lock.json; FILE package.json; DIR  packaging; DIR  panel; DIR  presets; DIR  shared; DIR  simulator; DIR  tools
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Arman Luthra`；package.json license = MIT
- **README License 段**："MIT. Use it, fork it, ship it."（README.md L719/L720，实读）；另有 License: MIT badge
- **transport**：双 MCP 传输：stdio（bin/aftr.js mcp；controller/src/mcp.js 实读 "aftr as a STDIO MCP server"）与 Streamable HTTP（README 实读 claude mcp add --transport http aftr http://127.0.0.1:8787/mcp）；AE 侧 WebSocket：AE_BRIDGE_PORT=8787、controller/src/server.js 实读 import { WebSocketServer } from 'ws'
- **panel / JSX**：CEP 面板：panel/CSXS/manifest.xml（实读存在）；panel/jsx/commands/*.jsx（ExtendScript 命令）；panel/src/csInterface.js（Adobe CSInterface 源码，非二进制）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：1 个命中（采样上限 40）→ controller/src/mcpServer.js
- **AE 版本声明字符串**：After Effects 2024, AE 2024, AE 2025, [24.0,, After Effects 2025, After Effects 2026, version = '25.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 12243159 bytes；du -sh --exclude=.git = 12M	.；find | wc -l（排除 .git）= 102（与 Python 遍历 102 一致）。
> 顶层清单（实读）：FILE .dockerignore; DIR  .github; FILE .gitignore; FILE .npmignore; FILE Dockerfile; FILE LICENSE; FILE README.md; DIR  bin; FILE config.json; DIR  controller; DIR  docs; DIR  examples; FILE package-lock.json; FILE package.json; DIR  packaging; DIR  panel; DIR  presets; DIR  shared; DIR  simulator; DIR  tools
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Arman Luthra
> package.json license 字段（实读）：MIT
> README License 段关键句："MIT. Use it, fork it, ship it."（README.md L719/L720，实读）；另有 License: MIT badge
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：双 MCP 传输：stdio（bin/aftr.js mcp；controller/src/mcp.js 实读 "aftr as a STDIO MCP server"）与 Streamable HTTP（README 实读 claude mcp add --transport http aftr http://127.0.0.1:8787/mcp）；AE 侧 WebSocket：AE_BRIDGE_PORT=8787、controller/src/server.js 实读 import { WebSocketServer } from 'ws'
> panel / JSX（实读）：CEP 面板：panel/CSXS/manifest.xml（实读存在）；panel/jsx/commands/*.jsx（ExtendScript 命令）；panel/src/csInterface.js（Adobe CSInterface 源码，非二进制）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 1 个（脚本采样上限 40），路径样例：controller/src/mcpServer.js。
> AE 版本声明字符串（实读）：After Effects 2024, AE 2024, AE 2025, [24.0,, After Effects 2025, After Effects 2026, version = '25.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：tools/ 顶层目录存在，工具定义集中在 controller/src/mcpServer.js（实读 "One place defines the tools; two transports use it"）。
> 补充：README 实读版本要求：Adobe After Effects 2024 (24.x)、2025 (25.x)、2026 (26.x)。

### 3. `fansist-mcp`

- **URL**：https://github.com/Fansist/MCP.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`9f4e095e554dc176600b4c7da35f007889d7c741`
- **最后提交时间（ISO 8601, committer date）**：`2026-08-05T06:16:12Z`
- **提交信息**：Build production-grade Adobe After Effects MCP connector
- **体积**：196018 bytes；`du -sh` = 254K	.；文件数 = 26（排除 .git）
- **顶层清单**：FILE .gitignore; FILE .mcp.json.example; FILE LICENSE; FILE README.md; FILE SECURITY.md; FILE eslint.config.js; DIR  extension; FILE package-lock.json; FILE package.json; DIR  scripts; DIR  src; DIR  test; FILE tsconfig.json
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 After Effects MCP contributors`；package.json license = MIT
- **README License 段**：README 无独立 License 段落（实读未找到 ## License 标题）；许可证依据为 LICENSE 文件与 package.json license 字段
- **transport**：stdio（src/server.ts 实读 import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'）+ 认证 localhost WebSocket 桥 ws://127.0.0.1:19728/bridge?token=… （README L115、src/bridge.ts 实读 WebSocketServer）
- **panel / JSX**：CEP 面板：extension/CSXS/manifest.xml（实读存在）；extension/jsx/host.jsx；extension/js/CSInterface.js（Adobe 源码，非二进制）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：1 个命中（采样上限 40）→ src/tools.ts
- **AE 版本声明字符串**：After Effects 2020, version: '25.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 196018 bytes；du -sh --exclude=.git = 254K	.；find | wc -l（排除 .git）= 26（与 Python 遍历 26 一致）。
> 顶层清单（实读）：FILE .gitignore; FILE .mcp.json.example; FILE LICENSE; FILE README.md; FILE SECURITY.md; FILE eslint.config.js; DIR  extension; FILE package-lock.json; FILE package.json; DIR  scripts; DIR  src; DIR  test; FILE tsconfig.json
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 After Effects MCP contributors
> package.json license 字段（实读）：MIT
> README License 段关键句：README 无独立 License 段落（实读未找到 ## License 标题）；许可证依据为 LICENSE 文件与 package.json license 字段
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（src/server.ts 实读 import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'）+ 认证 localhost WebSocket 桥 ws://127.0.0.1:19728/bridge?token=… （README L115、src/bridge.ts 实读 WebSocketServer）
> panel / JSX（实读）：CEP 面板：extension/CSXS/manifest.xml（实读存在）；extension/jsx/host.jsx；extension/js/CSInterface.js（Adobe 源码，非二进制）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 1 个（脚本采样上限 40），路径样例：src/tools.ts。
> AE 版本声明字符串（实读）：After Effects 2020, version: '25.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：README 实读自述 24 个 MCP tools；SECURITY.md 说明桥端口仅绑定 loopback。
> 补充：README L168 实读 "A signed ZXP installer is not included; signing requires a publisher certificate." —— 与二进制扫描 0 命中一致，确认无签署 ZXP 安装包。

### 4. `snail-mcp`

- **URL**：https://github.com/orldev/Snail.MCP.AfterEffects.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`e6359eaf7a920c3a5cd7d02a790c0197363e511c`
- **最后提交时间（ISO 8601, committer date）**：`2026-11-09T21:52:13+03:00`
- **提交信息**：chore: ModelContextProtocol 2.4.0
- **体积**：2123183 bytes；`du -sh` = 2.9M	.；文件数 = 301（排除 .git）
- **顶层清单**：FILE .dockerignore; FILE .editorconfig; DIR  .github; FILE .gitignore; DIR  .mcp; FILE Directory.Build.props; FILE Directory.Packages.props; FILE LICENSE; FILE README.md; FILE Snail.MCP.AfterEffects.slnx; DIR  benchmarks; FILE compose.yaml; DIR  deploy; DIR  docker; DIR  docs; DIR  extension; FILE global.json; FILE nuget.config; DIR  src; FILE stryker-config.json; DIR  tests; DIR  tools
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 orldev`；package.json license = null（实读未找到）
- **README License 段**："MIT"（README.md L116/L117，实读 License 段正文）
- **transport**：stdio（.mcp/server.json 实读 "type": "stdio"；README 实读 "talks to your client over stdio"）或 HTTP（README 实读 export SNAIL_MCP_AFTEREFFECTS_TRANSPORT=Http；compose.yaml 实读 http://localhost:8080；/healthz 于 127.0.0.1:8080）
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；extension/(snail_bridge)/*.jsx 共 10+ 个 ExtendScript 桥脚本（README 实读 bridge lives in its scripts folder）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：40 个命中（采样上限 40）→ docs/content/schemas/tools.json, docs/tools.json, src/Application/Access/ToolScopes.cs, src/Application/Discovery/ToolCommands.cs, src/Tools/Animation/AnimationTools.cs, src/Tools/Base/ApplicationTools.cs
- **AE 版本声明字符串**：After Effects 2026, version: "26.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 2123183 bytes；du -sh --exclude=.git = 2.9M	.；find | wc -l（排除 .git）= 301（与 Python 遍历 301 一致）。
> 顶层清单（实读）：FILE .dockerignore; FILE .editorconfig; DIR  .github; FILE .gitignore; DIR  .mcp; FILE Directory.Build.props; FILE Directory.Packages.props; FILE LICENSE; FILE README.md; FILE Snail.MCP.AfterEffects.slnx; DIR  benchmarks; FILE compose.yaml; DIR  deploy; DIR  docker; DIR  docs; DIR  extension; FILE global.json; FILE nuget.config; DIR  src; FILE stryker-config.json; DIR  tests; DIR  tools
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 orldev
> package.json license 字段（实读）：未找到 / 无 license 键
> README License 段关键句："MIT"（README.md L116/L117，实读 License 段正文）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（.mcp/server.json 实读 "type": "stdio"；README 实读 "talks to your client over stdio"）或 HTTP（README 实读 export SNAIL_MCP_AFTEREFFECTS_TRANSPORT=Http；compose.yaml 实读 http://localhost:8080；/healthz 于 127.0.0.1:8080）
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；extension/(snail_bridge)/*.jsx 共 10+ 个 ExtendScript 桥脚本（README 实读 bridge lives in its scripts folder）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 40 个（脚本采样上限 40），路径样例：docs/content/schemas/tools.json, docs/tools.json, src/Application/Access/ToolScopes.cs, src/Application/Discovery/ToolCommands.cs, src/Tools/Animation/AnimationTools.cs, src/Tools/Base/ApplicationTools.cs, src/Tools/Base/CaptureTools.cs, src/Tools/Base/CompositionTools.cs。
> AE 版本声明字符串（实读）：After Effects 2026, version: "26.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：.NET/C# 项目（Snail.MCP.AfterEffects.slnx、Directory.Build.props），无 package.json license 字段，package_json_license = null（未找到，非 UNKNOWN 许可证）。
> 补充：README 实读 "Always on, 40 tools"；src/Tools/**/*.cs 为工具定义主体。

### 5. `kumo-mcp`

- **URL**：https://github.com/kumoproductions/mcp-aftereffects.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`73fea51220c9b2a8a5afbb95e50c37e0ad08e978`
- **最后提交时间（ISO 8601, committer date）**：`2026-10-16T17:40:08+09:00`
- **提交信息**：0.3.2
- **体积**：1563174 bytes；`du -sh` = 1.9M	.；文件数 = 154（排除 .git）
- **顶层清单**：FILE .editorconfig; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .npmrc; FILE .oxfmtrc.json; FILE .oxlintrc.json; FILE CHANGELOG.md; FILE CONTRIBUTING.md; FILE LICENSE; FILE README.ja.md; FILE README.md; DIR  assets; DIR  docs; DIR  fixtures; DIR  jsx; FILE lefthook.yml; FILE package-lock.json; FILE package.json; DIR  scripts; FILE server.json; DIR  src; DIR  tests; FILE tsconfig.json; FILE tsconfig.test.json; FILE vitest.config.ts
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 kumo.productions, Inc.`；package.json license = MIT
- **README License 段**："MIT © 2026 kumo.productions, Inc."（README.md L276/L277 与 README.ja.md L271/L272，实读）；紧随其后有 ## Trademark 段声明 Adobe® / Adobe After Effects® 为 Adobe Inc. 商标
- **transport**：stdio（server.json 实读 "type": "stdio"；src/cli.ts、CONTRIBUTING.md 实读）；AE 侧为文件 IPC：src/index.ts 实读 const transport = new FileIpcTransport()，CHANGELOG 实读 AfterFX.exe -m / -r 脚本注入。【实读未找到】HTTP/WS 监听端口
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；jsx/ 下 8 个 .jsx（agent.jsx、dispatcher.jsx、export.jsx、helpers.jsx、import.jsx、json2.jsx、serve.jsx、toolkit.jsx）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：7 个命中（采样上限 40）→ docs/TOOLS.md, jsx/toolkit.jsx, scripts/generate-tools-doc.mjs, src/index.ts, src/tools/define-tool.ts, tests/e2e/tools.test.ts
- **AE 版本声明字符串**：AE 2024, After Effects 2024, After Effects 2026, After Effects 2025, AE 2026, version: "26., Version: "26.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 1563174 bytes；du -sh --exclude=.git = 1.9M	.；find | wc -l（排除 .git）= 154（与 Python 遍历 154 一致）。
> 顶层清单（实读）：FILE .editorconfig; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .npmrc; FILE .oxfmtrc.json; FILE .oxlintrc.json; FILE CHANGELOG.md; FILE CONTRIBUTING.md; FILE LICENSE; FILE README.ja.md; FILE README.md; DIR  assets; DIR  docs; DIR  fixtures; DIR  jsx; FILE lefthook.yml; FILE package-lock.json; FILE package.json; DIR  scripts; FILE server.json; DIR  src; DIR  tests; FILE tsconfig.json; FILE tsconfig.test.json; FILE vitest.config.ts
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 kumo.productions, Inc.
> package.json license 字段（实读）：MIT
> README License 段关键句："MIT © 2026 kumo.productions, Inc."（README.md L276/L277 与 README.ja.md L271/L272，实读）；紧随其后有 ## Trademark 段声明 Adobe® / Adobe After Effects® 为 Adobe Inc. 商标
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（server.json 实读 "type": "stdio"；src/cli.ts、CONTRIBUTING.md 实读）；AE 侧为文件 IPC：src/index.ts 实读 const transport = new FileIpcTransport()，CHANGELOG 实读 AfterFX.exe -m / -r 脚本注入。【实读未找到】HTTP/WS 监听端口
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；jsx/ 下 8 个 .jsx（agent.jsx、dispatcher.jsx、export.jsx、helpers.jsx、import.jsx、json2.jsx、serve.jsx、toolkit.jsx）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 7 个（脚本采样上限 40），路径样例：docs/TOOLS.md, jsx/toolkit.jsx, scripts/generate-tools-doc.mjs, src/index.ts, src/tools/define-tool.ts, tests/e2e/tools.test.ts, tests/tools-instance.test.ts。
> AE 版本声明字符串（实读）：AE 2024, After Effects 2024, After Effects 2026, After Effects 2025, AE 2026, version: "26., Version: "26.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：工具定义：src/tools/define-tool.ts、docs/TOOLS.md、scripts/generate-tools-doc.mjs。

### 6. `engine-room-mcp`

- **URL**：https://github.com/Engine-Room-Games/after-effects-mcp.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`a65fe088a6b5f0883e461f484bfff2a974bd030d`
- **最后提交时间（ISO 8601, committer date）**：`2026-11-19T19:32:01+02:00`
- **提交信息**：Merge pull request #305 from Engine-Room-Games/fix/304-run-jsx-silent-save
- **体积**：8090205 bytes；`du -sh` = 8.6M	.；文件数 = 334（排除 .git）
- **顶层清单**：DIR  .claude; DIR  .claude-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .node-version; FILE CLAUDE.md; FILE LICENSE; FILE Makefile; FILE README.md; DIR  demo; DIR  docs; FILE package-lock.json; FILE package.json; DIR  packages; DIR  plugin; DIR  scripts; DIR  tests; FILE tsconfig.base.json
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Engine Room`；package.json license = MIT
- **README License 段**：README 无独立 License 段落（实读未找到 ## License 标题）；仅有 [![License: MIT]] badge（README.md L13，实读）
- **transport**：stdio（README 实读 "type": "stdio"；CLAUDE.md 实读 stdio (JSON-RPC)）+ HTTP 面板桥 127.0.0.1:7777/reload-jsx（CLAUDE.md/Makefile 实读；docs/architecture.md 实读 AE_MCP_PORT=P、P+10000）
- **panel / JSX**：CEP 面板：packages/ae-panel/CSXS/manifest.xml（实读存在）；packages/jsx/*.jsx；packages/ae-panel/client/csinterface.js（Adobe 源码，非二进制）
- **skills**：是
- **tool 定义文件**：9 个命中（采样上限 40）→ .github/workflows/ci.yml, docs/tools.md, docs/verification-recipes.md, packages/mcp-server/src/server.ts, tests/unit/issue-journal.mjs, tests/unit/live-driver.mjs
- **AE 版本声明字符串**：AE 2026, After Effects 2026, [22.0,, After Effects 2023, (26.5,, AE 2023, Version: "26., version: "26., [23.0,, After Effects 2025
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 8090205 bytes；du -sh --exclude=.git = 8.6M	.；find | wc -l（排除 .git）= 334（与 Python 遍历 334 一致）。
> 顶层清单（实读）：DIR  .claude; DIR  .claude-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .node-version; FILE CLAUDE.md; FILE LICENSE; FILE Makefile; FILE README.md; DIR  demo; DIR  docs; FILE package-lock.json; FILE package.json; DIR  packages; DIR  plugin; DIR  scripts; DIR  tests; FILE tsconfig.base.json
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Engine Room
> package.json license 字段（实读）：MIT
> README License 段关键句：README 无独立 License 段落（实读未找到 ## License 标题）；仅有 [![License: MIT]] badge（README.md L13，实读）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（README 实读 "type": "stdio"；CLAUDE.md 实读 stdio (JSON-RPC)）+ HTTP 面板桥 127.0.0.1:7777/reload-jsx（CLAUDE.md/Makefile 实读；docs/architecture.md 实读 AE_MCP_PORT=P、P+10000）
> panel / JSX（实读）：CEP 面板：packages/ae-panel/CSXS/manifest.xml（实读存在）；packages/jsx/*.jsx；packages/ae-panel/client/csinterface.js（Adobe 源码，非二进制）
> skills（实读）：是；SKILL.md 命中路径样例 .claude/skills/orchestrate/SKILL.md, plugin/skills/ae-setup/SKILL.md, plugin/skills/after-effects/SKILL.md, plugin/skills/after-effects/references/animation.md, plugin/skills/after-effects/references/assembly.md。
> tool 定义/相关文件（实读）：命中 9 个（脚本采样上限 40），路径样例：.github/workflows/ci.yml, docs/tools.md, docs/verification-recipes.md, packages/mcp-server/src/server.ts, tests/unit/issue-journal.mjs, tests/unit/live-driver.mjs, tests/unit/tool-annotations.mjs, tests/unit/tool-budget.mjs。
> AE 版本声明字符串（实读）：AE 2026, After Effects 2026, [22.0,, After Effects 2023, (26.5,, AE 2023, Version: "26., version: "26., [23.0,, After Effects 2025。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：skills：.claude/skills/orchestrate/SKILL.md 与 plugin/skills/（ae-setup、after-effects）共 4 个 SKILL.md、2 个 skills 目录。
> 补充：顶层含 .claude-plugin/、plugin/、packages/、CLAUDE.md。

### 7. `junkdoge-mcp`

- **URL**：https://github.com/JUNKDOGE-JOE/after-effects-mcp.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`10b0154ca64f5ed15096b367f160129ee9ffe503`
- **最后提交时间（ISO 8601, committer date）**：`2026-10-22T18:19:01+08:00`
- **提交信息**：chore: prepare 0.11.1 release (#413)
- **体积**：9712756 bytes；`du -sh` = 11M	.；文件数 = 611（排除 .git）
- **顶层清单**：FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .mcp.json.template; DIR  .superpowers; FILE AGENTS.md; FILE CHANGELOG.md; FILE CONTRIBUTORS.md; FILE LICENSE; FILE README.md; FILE README.zh-CN.md; DIR  clients; DIR  docs; DIR  native; DIR  packaging; DIR  plugin; DIR  scripts; FILE server.json
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 ae-mcp contributors`；package.json license = MIT
- **README License 段**："ae-mcp is released under the MIT License; see `LICENSE`. Adobe's `CSInterface.js` retains its upstream license notice."（README.md L349/L351-352；README.zh-CN.md L319-320，实读）
- **transport**：stdio（server.json、host/stdio-shim.js、README/zh-CN README 实读 "仅支持 stdio 时…"）+ Streamable HTTP http://127.0.0.1:11488/mcp（README L278 实读）；CHANGELOG 实读 CEP 宿主内嵌 MCP server（实验性开关）
- **panel / JSX**：CEP 面板：plugin/CSXS/manifest.xml（实读存在）；plugin/jsx/templates/*.jsx；plugin/client/CSInterface.js（Adobe 源码，非二进制）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：40 个命中（采样上限 40）→ docs/TOOL_LIBRARY.md, docs/archive/superpowers/plans/2026-07-10-provider-route-closure.md, docs/archive/superpowers/plans/2026-07-10-tool-library.md, docs/archive/superpowers/specs/2026-07-10-macos-header-tool-library-dual-release-design.md, plugin/host/mcp/instructions.js, plugin/host/mcp/instructions.test.js
- **AE 版本声明字符串**：AE 2023, AE 2026, AE 2025, After Effects 2024, After Effects 2026, version: 24., [25.0,, version: "24., Version: "24., version: '25., version: '26., [22.0,, Version: '26., AE 2024
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 9712756 bytes；du -sh --exclude=.git = 11M	.；find | wc -l（排除 .git）= 611（与 Python 遍历 611 一致）。
> 顶层清单（实读）：FILE .gitattributes; DIR  .github; FILE .gitignore; FILE .mcp.json.template; DIR  .superpowers; FILE AGENTS.md; FILE CHANGELOG.md; FILE CONTRIBUTORS.md; FILE LICENSE; FILE README.md; FILE README.zh-CN.md; DIR  clients; DIR  docs; DIR  native; DIR  packaging; DIR  plugin; DIR  scripts; FILE server.json
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 ae-mcp contributors
> package.json license 字段（实读）：MIT
> README License 段关键句："ae-mcp is released under the MIT License; see `LICENSE`. Adobe's `CSInterface.js` retains its upstream license notice."（README.md L349/L351-352；README.zh-CN.md L319-320，实读）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（server.json、host/stdio-shim.js、README/zh-CN README 实读 "仅支持 stdio 时…"）+ Streamable HTTP http://127.0.0.1:11488/mcp（README L278 实读）；CHANGELOG 实读 CEP 宿主内嵌 MCP server（实验性开关）
> panel / JSX（实读）：CEP 面板：plugin/CSXS/manifest.xml（实读存在）；plugin/jsx/templates/*.jsx；plugin/client/CSInterface.js（Adobe 源码，非二进制）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 40 个（脚本采样上限 40），路径样例：docs/TOOL_LIBRARY.md, docs/archive/superpowers/plans/2026-07-10-provider-route-closure.md, docs/archive/superpowers/plans/2026-07-10-tool-library.md, docs/archive/superpowers/specs/2026-07-10-macos-header-tool-library-dual-release-design.md, plugin/host/mcp/instructions.js, plugin/host/mcp/instructions.test.js, plugin/host/mcp/tool-library.js, plugin/host/mcp/tool-library.test.js。
> AE 版本声明字符串（实读）：AE 2023, AE 2026, AE 2025, After Effects 2024, After Effects 2026, version: 24., [25.0,, version: "24., Version: "24., version: '25., version: '26., [22.0,, Version: '26., AE 2024。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：顶层有 .superpowers/ 目录，但实读未找到 skills/ 目录或 SKILL.md（skills = false）。
> 补充：第三方提示：随仓库附带 Adobe CSInterface.js 源码文件，README 明确其保留上游许可声明；该文件为 JS 源码，非 .aex/.dll 二进制、非签署安装包，故 contains_adobe_binaries = false，但整合时须单独核其上游许可。
> 补充：packaging/license-policy.json 与 packaging/schemas/license-inventory.schema.json 存在（许可策略元数据，非许可证文件）。

### 8. `adobe-skills`

- **URL**：https://github.com/adobe/skills.git
- **clone**：**失败（退出码 128，checkout 未完成）**
- **HEAD SHA**：`6974af8eeefb84c914a4b6986ef5d79961e60a66`
- **最后提交时间（ISO 8601, committer date）**：`2026-11-25T08:05:37+01:00`
- **提交信息**：chore(deps): update dependency @openai/codex to v0.170.0 (#819)
- **体积**：25564888 bytes；`du -sh` = 33M	.；文件数 = 2946（排除 .git）
- **顶层清单**：FILE .boy-scout.json; DIR  .claude-plugin; DIR  .cursor-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; DIR  .idea; FILE AGENTS.md; FILE CODE_OF_CONDUCT.md; FILE CONTRIBUTING.md; FILE LICENSE; FILE README.md; FILE SECURITY.md; DIR  docs; FILE package-lock.json; FILE package.json; FILE plugin.release.config.cjs; DIR  plugins; FILE release.config.cjs; FILE renovate.json; DIR  scripts
- **许可证**：`LICENSE`，SPDX = **Apache-2.0**；点名文件存在 LICENSE；前 3 行原文 `Apache License / Version 2.0, January 2004 / http://www.apache.org/licenses/`；package.json license = Apache-2.0
- **README License 段**："Apache 2.0. See `LICENSE`."（README.md L140/L142，实读）
- **transport**：N/A —— 该仓库为 Adobe 官方 skills / plugin 集合，实读未找到 MCP server 定义。命中 stdio 的均为子进程 spawn 的 stdio 参数（如 analyzer-runner.js）；http://localhost:4502 等为 AEM 文档示例，非本仓库监听端口
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；仅 1 个 .jsx：plugins/app-builder/skills/appbuilder-testing/evals/scaffolds/aem-extension-component.jsx（React 示例），非 AE CEP 面板
- **skills**：是
- **tool 定义文件**：19 个命中（采样上限 40）→ plugins/aem/6.5-lts/skills/dispatcher/config-authoring/references/config-authoring/mcp-tool-orchestration.md, plugins/aem/6.5-lts/skills/dispatcher/config-authoring/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/incident-response/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/performance-tuning/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/security-hardening/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/technical-advisory/references/dispatcher-foundation/core-7-tools-reference.md
- **AE 版本声明字符串**：实读未找到
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone 退出码 128（判定为失败，未重试、未绕过）。git 报错原文：
>   error: unable to create file plugins/aem/cloud-service/skills/migration/evals/files/legacy-project/ui.apps/src/main/content/jcr_root/apps/example/config.qa/org.apache.sling.commons.log.LogManager.factory.config-example.xml: Filename too long
>   error: unable to create file plugins/aem/cloud-service/skills/migration/evals/files/legacy-project/ui.apps/src/main/content/jcr_root/apps/example/config/org.apache.sling.commons.log.LogManager.factory.config-example.xml: Filename too long
>   error: unable to create file plugins/aem/edge-delivery-services-personalization/skills/personalize/scripts/test/fixtures/contract/examples/measurement-event/invalid/intentional-default-showing-variant.json: Filename too long
>   fatal: unable to checkout working tree
>   warning: Clone succeeded, but checkout failed.
>   You can inspect what was checked out with 'git status' / and retry with 'git restore --source=HEAD :/'
> 说明：Windows 路径长度限制导致 3 个超长路径文件无法创建；git ls-tree -r --name-only HEAD = 2949 个文件，工作树实检出 2946 个（缺 3 个）。HEAD SHA/日期/提交信息由 .git 实读；顶层 LICENSE 已落盘并实读为 Apache-2.0。因此下方文件数/字节数/顶层清单为【部分检出】结果，技术形态判定基于已检出的 2946 个文件，仍标注为不完整工作树。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树不完整但 .git 完整）。
> 体积：精确累加字节数 25564888 bytes；du -sh --exclude=.git = 33M	.；find | wc -l（排除 .git）= 2946（与 Python 遍历 2946 一致）。
> 顶层清单（实读）：FILE .boy-scout.json; DIR  .claude-plugin; DIR  .cursor-plugin; FILE .gitattributes; DIR  .github; FILE .gitignore; DIR  .idea; FILE AGENTS.md; FILE CODE_OF_CONDUCT.md; FILE CONTRIBUTING.md; FILE LICENSE; FILE README.md; FILE SECURITY.md; DIR  docs; FILE package-lock.json; FILE package.json; FILE plugin.release.config.cjs; DIR  plugins; FILE release.config.cjs; FILE renovate.json; DIR  scripts
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：                                 Apache License |                            Version 2.0, January 2004 |                         http://www.apache.org/licenses/
> package.json license 字段（实读）：Apache-2.0；全部命中：package.json=Apache-2.0, plugins/commerce/app-review/skills/commerce-app-review/evals/files/well-formed-app/package.json=Apache-2.0, plugins/stardust/evals/deploy-mobile-first/fixture/package.json=Apache License 2.0
> README License 段关键句："Apache 2.0. See `LICENSE`."（README.md L140/L142，实读）
> SPDX 判定 = Apache-2.0（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：N/A —— 该仓库为 Adobe 官方 skills / plugin 集合，实读未找到 MCP server 定义。命中 stdio 的均为子进程 spawn 的 stdio 参数（如 analyzer-runner.js）；http://localhost:4502 等为 AEM 文档示例，非本仓库监听端口
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；仅 1 个 .jsx：plugins/app-builder/skills/appbuilder-testing/evals/scaffolds/aem-extension-component.jsx（React 示例），非 AE CEP 面板
> skills（实读）：是；SKILL.md 命中路径样例 plugins/adobe-analytics/skills/README.md, plugins/adobe-analytics/skills/aa-conversion-funnel-analysis/SKILL.md, plugins/adobe-analytics/skills/aa-conversion-funnel-analysis/evals/evals.json, plugins/adobe-analytics/skills/aa-executive-briefing/SKILL.md, plugins/adobe-analytics/skills/aa-executive-briefing/evals/evals.json。
> tool 定义/相关文件（实读）：命中 19 个（脚本采样上限 40），路径样例：plugins/aem/6.5-lts/skills/dispatcher/config-authoring/references/config-authoring/mcp-tool-orchestration.md, plugins/aem/6.5-lts/skills/dispatcher/config-authoring/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/incident-response/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/performance-tuning/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/security-hardening/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/technical-advisory/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/6.5-lts/skills/dispatcher/workflow-orchestrator/references/dispatcher-foundation/core-7-tools-reference.md, plugins/aem/cloud-service/skills/dispatcher/config-authoring/references/config-authoring/mcp-tool-orchestration.md。
> AE 版本声明字符串（实读）：未找到。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：skills：21 个 skills/ 目录、201 个 SKILL.md（实读统计）；覆盖 adobe-analytics、aem、commerce 等插件，与 After Effects 无直接关联。
> 补充：package.json license 实读 3 处：根 package.json = Apache-2.0；plugins/commerce/app-review/skills/.../well-formed-app/package.json = Apache-2.0；plugins/stardust/evals/deploy-mobile-first/fixture/package.json = Apache License 2.0。
> 补充：另有 plugins/aem/.../LICENSE_APACHE、plugins/stardust/skills/prototype/assets/motion/LICENSE.md 等局部许可文件。
> 补充：AE 版本声明字符串：实读未找到（该仓库面向 Adobe 全产品线，无 After Effects 版本字符串）。
> 补充：工作树不完整：文件数/字节数/顶层清单/工具文件统计均为部分检出（2946/2949），判定置信度低于其余 11 个仓库。

### 9. `pouulll-extended`

- **URL**：https://github.com/pouulll/after-effects-mcp-extended.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`c2a7b2ddfd3260b825984c55f3280c4bfadc6721`
- **最后提交时间（ISO 8601, committer date）**：`2026-10-22T12:36:47+03:00`
- **提交信息**：After Effects MCP server and skills
- **体积**：3278697 bytes；`du -sh` = 3.3M	.；文件数 = 40（排除 .git）
- **顶层清单**：FILE .gitignore; FILE CAPABILITIES.md; FILE Install AE MCP (Mac).command; FILE Install AE MCP (Windows).bat; FILE LICENSE; FILE README.md; DIR  docs; DIR  examples; FILE install-bridge.js; FILE package-lock.json; FILE package.json; DIR  scripts; FILE setup.js; DIR  skills; DIR  src; DIR  tools; FILE tsconfig.json
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Pauls Poikans`；package.json license = MIT
- **README License 段**："MIT. See `LICENSE`."（README.md L163/L165，实读）
- **transport**：stdio（src/index.ts 实读 import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"）+ socket 桥：src/scripts/mcp-bridge-auto.jsx（实读 connectedPort）、diagnose-socket.jsx
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；install-bridge.js 实读注释 "Script to install the After Effects MCP Bridge to the ScriptUI Panels folder"（ScriptUI 面板桥）；src/scripts/commands.jsx 等 4 个 .jsx
- **skills**：是
- **tool 定义文件**：3 个命中（采样上限 40）→ src/index.ts, tools/audio_tools.py, tools/frame_tools.py
- **AE 版本声明字符串**：After Effects 2026, After Effects 2025, After Effects 2024, After Effects 2023, After Effects 2022, After Effects 2021, AE 2023, AE 2026, AE 2024, AE2025
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 3278697 bytes；du -sh --exclude=.git = 3.3M	.；find | wc -l（排除 .git）= 40（与 Python 遍历 40 一致）。
> 顶层清单（实读）：FILE .gitignore; FILE CAPABILITIES.md; FILE Install AE MCP (Mac).command; FILE Install AE MCP (Windows).bat; FILE LICENSE; FILE README.md; DIR  docs; DIR  examples; FILE install-bridge.js; FILE package-lock.json; FILE package.json; DIR  scripts; FILE setup.js; DIR  skills; DIR  src; DIR  tools; FILE tsconfig.json
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Pauls Poikans
> package.json license 字段（实读）：MIT
> README License 段关键句："MIT. See `LICENSE`."（README.md L163/L165，实读）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（src/index.ts 实读 import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"）+ socket 桥：src/scripts/mcp-bridge-auto.jsx（实读 connectedPort）、diagnose-socket.jsx
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；install-bridge.js 实读注释 "Script to install the After Effects MCP Bridge to the ScriptUI Panels folder"（ScriptUI 面板桥）；src/scripts/commands.jsx 等 4 个 .jsx
> skills（实读）：是；SKILL.md 命中路径样例 skills/LICENSE-motion-graphics.md, skills/README.md, skills/ae-explainer-default/SKILL.md, skills/ae-explainer-engaging/SKILL.md, skills/ae-explainer-high-energy/SKILL.md。
> tool 定义/相关文件（实读）：命中 3 个（脚本采样上限 40），路径样例：src/index.ts, tools/audio_tools.py, tools/frame_tools.py。
> AE 版本声明字符串（实读）：After Effects 2026, After Effects 2025, After Effects 2024, After Effects 2023, After Effects 2022, After Effects 2021, AE 2023, AE 2026, AE 2024, AE2025。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：README L161 实读："Started as a fork of Dakkshin/after-effects-mcp" —— 与本清单 dakkshin-baseline 为同源关系。
> 补充：skills/ 下 7 个 SKILL.md；另有 skills/LICENSE-motion-graphics.md（局部许可说明，非仓库主许可证）。
> 补充：顶层含 Install AE MCP (Mac).command / Install AE MCP (Windows).bat 安装脚本（文本脚本，非签署安装包）。

### 10. `ae-ai-starter`

- **URL**：https://github.com/boo13/ae-ai-starter.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`b37b5ab51a558bff887dc3e50b724c7cbcce1c3e`
- **最后提交时间（ISO 8601, committer date）**：`2026-11-23T11:28:09-05:00`
- **提交信息**：Merge pull request #15 from boo13/security/deps-2026-10-22
- **体积**：6913174 bytes；`du -sh` = 9.3M	.；文件数 = 868（排除 .git）
- **顶层清单**：DIR  .claude; DIR  .github; FILE .gitignore; FILE AGENTS.md; FILE CONTRIBUTING.md; DIR  Input; FILE LICENSE; FILE README.md; DIR  Scripts; DIR  docs; DIR  examples; DIR  screenshots; DIR  tools
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Randy Counsman`；package.json license = null（实读未找到）
- **README License 段**：README 无独立 License 段落（实读未找到 ## License 标题，README 中未出现 license 字样）；许可证依据为 LICENSE 文件
- **transport**：【实读未找到】MCP server / stdio / StdioServerTransport（stdio 命中数 0）。该仓库为 ExtendScript + ScriptUI 面板 + AI skills 模板；仅 examples/ticker-data/cep.config.ts 实读 port: 3002（CEP 开发服务器，非 MCP 监听端口）
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；Scripts/*.jsx 含 ScriptUI 面板（Scripts/setup.jsx、Scripts/panel/*_panel.jsx 等 10+ 个）；examples/ticker-data 含 CEP 示例（src/js/lib/cep/csinterface.js、init-cep.ts、cep.config.ts）
- **skills**：是
- **tool 定义文件**：0 个命中（采样上限 40）→ 未找到
- **AE 版本声明字符串**：After Effects 2025, AE 2022, AE 2024, AE CC 2019, [22.0,, After Effects CC 2022, AE 2026, AE
2026
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 6913174 bytes；du -sh --exclude=.git = 9.3M	.；find | wc -l（排除 .git）= 868（与 Python 遍历 868 一致）。
> 顶层清单（实读）：DIR  .claude; DIR  .github; FILE .gitignore; FILE AGENTS.md; FILE CONTRIBUTING.md; DIR  Input; FILE LICENSE; FILE README.md; DIR  Scripts; DIR  docs; DIR  examples; DIR  screenshots; DIR  tools
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE, examples/ticker-data/LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Randy Counsman
> package.json license 字段（实读）：未找到 / 无 license 键
> README License 段关键句：README 无独立 License 段落（实读未找到 ## License 标题，README 中未出现 license 字样）；许可证依据为 LICENSE 文件
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：【实读未找到】MCP server / stdio / StdioServerTransport（stdio 命中数 0）。该仓库为 ExtendScript + ScriptUI 面板 + AI skills 模板；仅 examples/ticker-data/cep.config.ts 实读 port: 3002（CEP 开发服务器，非 MCP 监听端口）
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；Scripts/*.jsx 含 ScriptUI 面板（Scripts/setup.jsx、Scripts/panel/*_panel.jsx 等 10+ 个）；examples/ticker-data 含 CEP 示例（src/js/lib/cep/csinterface.js、init-cep.ts、cep.config.ts）
> skills（实读）：是；SKILL.md 命中路径样例 .claude/skills/ae-add-ui-panel/SKILL.md, .claude/skills/ae-add-ui-panel/scripts/create_panel.sh, .claude/skills/install-actions-runner/SKILL.md, .claude/skills/install-example/SKILL.md, .claude/skills/install-starter/SKILL.md。
> tool 定义/相关文件（实读）：命中 0 个（脚本采样上限 40），路径样例：未找到。
> AE 版本声明字符串（实读）：After Effects 2025, AE 2022, AE 2024, AE CC 2019, [22.0,, After Effects CC 2022, AE 2026, AE
> 2026。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：无根 package.json（package_json_license = null）；另有 examples/ticker-data/LICENSE 局部许可文件。
> 补充：MCP tool 定义文件：实读未找到（0 个）；Scripts/lib/actions/index.json 为 AE action 索引，非 MCP tool 定义。
> 补充：skills：.claude/skills 下 4 个 SKILL.md（ae-add-ui-panel、install-actions-runner、install-example、install-starter）。

### 11. `irfanabdulhameed-mcp`

- **URL**：https://github.com/irfanabdulhameed/aftereffects-mcp.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`6b88736c08a39b7396cfabc48a8bce91ee0c370e`
- **最后提交时间（ISO 8601, committer date）**：`2026-11-18T19:50:53+05:30`
- **提交信息**：docs: hero banner, social card, demo clips, FAQ and search keywords
- **体积**：6959852 bytes；`du -sh` = 7.3M	.；文件数 = 271（排除 .git）
- **顶层清单**：DIR  .claude; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE CHANGELOG.md; FILE LICENSE; FILE README.md; DIR  docs; DIR  examples; DIR  legacy; DIR  native; FILE package-lock.json; FILE package.json; DIR  panels; DIR  server; DIR  setup
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2026 Irfan Abdul Hameed`；package.json license = MIT
- **README License 段**："MIT. See `LICENSE`."（README.md L245/L247，实读）；另有 MIT license badge 与 "Yes, MIT licensed."（L235）
- **transport**：stdio JSON-RPC（docs/ARCHITECTURE.md 实读 "MCP client … -- stdio JSON-RPC --> Node server"；docs/PLAN.md 实读 "starts stdio"）；AE 侧为 file bridge + panel。【实读未找到】HTTP/WS 监听端口：命中的 createServer() 为 MCP McpServer 工厂函数（server/src/index.ts），非网络监听
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；panels/ 目录 + legacy/standalone-scripts/*.jsx + server/src/scripts/commands/*.jsx
- **skills**：是
- **tool 定义文件**：5 个命中（采样上限 40）→ docs/DECISIONS.md, docs/TOOLS.md, server/scripts/gen-tools-doc.js, server/src/tools/registry.ts, server/test/bridge/tools.test.ts
- **AE 版本声明字符串**：After Effects 2022, (22.3,, After Effects 2026, After Effects 2023, After Effects 2025, After Effects 2020, After Effects 2019, After Effects 2024, After Effects 2021, (24.3,, After Effects 2018, version = '26., version: '26., version: '24.
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 6959852 bytes；du -sh --exclude=.git = 7.3M	.；find | wc -l（排除 .git）= 271（与 Python 遍历 271 一致）。
> 顶层清单（实读）：DIR  .claude; FILE .gitattributes; DIR  .github; FILE .gitignore; FILE CHANGELOG.md; FILE LICENSE; FILE README.md; DIR  docs; DIR  examples; DIR  legacy; DIR  native; FILE package-lock.json; FILE package.json; DIR  panels; DIR  server; DIR  setup
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2026 Irfan Abdul Hameed
> package.json license 字段（实读）：MIT
> README License 段关键句："MIT. See `LICENSE`."（README.md L245/L247，实读）；另有 MIT license badge 与 "Yes, MIT licensed."（L235）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio JSON-RPC（docs/ARCHITECTURE.md 实读 "MCP client … -- stdio JSON-RPC --> Node server"；docs/PLAN.md 实读 "starts stdio"）；AE 侧为 file bridge + panel。【实读未找到】HTTP/WS 监听端口：命中的 createServer() 为 MCP McpServer 工厂函数（server/src/index.ts），非网络监听
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；panels/ 目录 + legacy/standalone-scripts/*.jsx + server/src/scripts/commands/*.jsx
> skills（实读）：是；SKILL.md 命中路径样例 .claude/skills/after-effects-mcp/SKILL.md。
> tool 定义/相关文件（实读）：命中 5 个（脚本采样上限 40），路径样例：docs/DECISIONS.md, docs/TOOLS.md, server/scripts/gen-tools-doc.js, server/src/tools/registry.ts, server/test/bridge/tools.test.ts。
> AE 版本声明字符串（实读）：After Effects 2022, (22.3,, After Effects 2026, After Effects 2023, After Effects 2025, After Effects 2020, After Effects 2019, After Effects 2024, After Effects 2021, (24.3,, After Effects 2018, version = '26., version: '26., version: '24.。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：README/CHANGELOG 实读自述 278 tools（62 core + packs）。
> 补充：native/live-view/src/LiveView.cpp、stb_image_write.h 为 C/C++ 源码；二进制扫描 0 命中（无 .dll/.aex/.exe 等编译产物）。
> 补充：skills：.claude/skills/after-effects-mcp/SKILL.md（1 个）。

### 12. `dakkshin-baseline`

- **URL**：https://github.com/Dakkshin/after-effects-mcp.git
- **clone**：成功（退出码 0）
- **HEAD SHA**：`88d5fbf08b7ae9f015ee98e5f8c4904095cf8202`
- **最后提交时间（ISO 8601, committer date）**：`2026-04-01T08:50:00+05:30`
- **提交信息**：docs: update README with new features from PR #26
- **体积**：280371 bytes；`du -sh` = 329K	.；文件数 = 22（排除 .git）
- **顶层清单**：FILE .gitignore; FILE .mcp.json; FILE .npmignore; FILE LICENSE; FILE README.md; DIR  assets; FILE install-bridge.js; FILE package-lock.json; FILE package.json; DIR  src; FILE tsconfig.json
- **许可证**：`LICENSE`，SPDX = **MIT**；点名文件存在 LICENSE；前 3 行原文 `MIT License / (空行) / Copyright (c) 2025 Dakkshin`；package.json license = null（实读未找到）
- **README License 段**："This project is licensed under the MIT License - see the LICENSE file for details."（README.md L245/L247，实读）
- **transport**：stdio（src/index.ts 实读 import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"；const transport = new StdioServerTransport()）；install-bridge.js 将 mcp-bridge-auto.jsx 安装到 ScriptUI Panels
- **panel / JSX**：无 CSXS/manifest.xml（实读未找到）；src/scripts/*.jsx（10+ 个，含 mcp-bridge-auto.jsx）
- **skills**：否（实读未找到 skills/ 或 SKILL.md）
- **tool 定义文件**：1 个命中（采样上限 40）→ src/index.ts
- **AE 版本声明字符串**：After Effects 2026, After Effects 2025, After Effects 2024, After Effects 2023, After Effects 2022, After Effects 2021, AE 2025, AE 2026, AE2025
- **Adobe 专有二进制 / 签署安装包**：0 命中（无 .aex/.dll/.pkg/.exe/.zxp）

**Notes（实读记录）**

> git clone --depth 1 --single-branch：成功（退出码 0，单次执行，未重试）。
> HEAD 由 git rev-parse HEAD 与 git log -1（提交时间 / 提交信息）实读（工作树完整）。
> 体积：精确累加字节数 280371 bytes；du -sh --exclude=.git = 329K	.；find | wc -l（排除 .git）= 22（与 Python 遍历 22 一致）。
> 顶层清单（实读）：FILE .gitignore; FILE .mcp.json; FILE .npmignore; FILE LICENSE; FILE README.md; DIR  assets; FILE install-bridge.js; FILE package-lock.json; FILE package.json; DIR  src; FILE tsconfig.json
> 许可证文件实读：顶层点名文件中存在 LICENSE；未找到 LICENSE.md, COPYING, NOTICE, THIRD-PARTY-NOTICES.md。仓库内其它许可证相关文件：LICENSE。
> LICENSE 前 3 行原文（实读 LICENSE）：MIT License |  | Copyright (c) 2025 Dakkshin
> package.json license 字段（实读）：未找到 / 无 license 键
> README License 段关键句："This project is licensed under the MIT License - see the LICENSE file for details."（README.md L245/L247，实读）
> SPDX 判定 = MIT（依据上述实读文件，未根据仓库名或目录站推断）。
> transport（实读）：stdio（src/index.ts 实读 import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"；const transport = new StdioServerTransport()）；install-bridge.js 将 mcp-bridge-auto.jsx 安装到 ScriptUI Panels
> panel / JSX（实读）：无 CSXS/manifest.xml（实读未找到）；src/scripts/*.jsx（10+ 个，含 mcp-bridge-auto.jsx）
> skills（实读）：否；SKILL.md 命中路径样例 未找到。
> tool 定义/相关文件（实读）：命中 1 个（脚本采样上限 40），路径样例：src/index.ts。
> AE 版本声明字符串（实读）：After Effects 2026, After Effects 2025, After Effects 2024, After Effects 2023, After Effects 2022, After Effects 2021, AE 2025, AE 2026, AE2025。
> Adobe 专有二进制/签署安装包扫描（.aex/.dll/.pkg/.exe/.zxp 及 .dmg/.msi/.so/.dylib/.bundle/.node 等，排除 .git）：0 命中 → contains_adobe_binaries = false
> 补充：package.json 实读存在但无 license 键（grep 确认 NO license key），故 package_json_license = null；LICENSE 文件为准。
> 补充：src/index.ts 实读 server.tool( 定义工具；.mcp.json 配置 AfterEffectsMCP。

## 5. 失败仓库与限制说明

唯一失败仓库：`adobe-skills`。`git clone` 退出码 128，报错为 Windows `Filename too long`（3 个超长路径文件无法创建），随后 `fatal: unable to checkout working tree` / `warning: Clone succeeded, but checkout failed.`（原文见该仓库小节 Notes）。按要求**未重试、未用其它方式绕过**。

该仓库 `.git` 完整，HEAD SHA / 日期 / 提交信息由 git 实读；`git ls-tree -r --name-only HEAD` = 2949 个文件，工作树实检出 2946 个（缺 3 个），顶层 `LICENSE` 已落盘并实读为 Apache-2.0。因此其字节数、文件数、顶层清单、skills 与 tool 文件统计均为**部分检出**结果，判定置信度低于其余 11 个仓库，整合前应在支持长路径的环境复核。

其余 11 个仓库工作树完整，HEAD 均为单次 `git clone --depth 1 --single-branch` 锁定的浅克隆顶端提交。

## 6. 实读确认 vs 未找到 / UNKNOWN

- **实读确认**：12 个 LICENSE 文件前 3 行原文、9 个仓库的 package.json license 字段（adobe-skills 内共 3 处）、9 个仓库的 README License 段关键句、12 个 HEAD SHA/时间/提交信息、顶层清单、CSXS/manifest.xml 5 处、SKILL.md 计数、AE 版本字符串、全量二进制扫描。
- **实读未找到（非 UNKNOWN 许可证）**：`fansist-mcp`、`engine-room-mcp`、`ae-ai-starter` 的 README 无独立 License 段；`snail-mcp`（.NET 项目，无 package.json）、`ae-ai-starter`（无根 package.json）、`dakkshin-baseline`（package.json 实读无 license 键）的 package.json license 值记为 null；`kumo-mcp`、`dakkshin-baseline`、`ae-ai-starter` 实读未找到 MCP HTTP/WS 监听端口（`ae-ai-starter` 的 cep.config.ts port: 3002 为 CEP 开发服务器，非 MCP 监听）；`adobe-skills` 无 After Effects 版本字符串；`ae-ai-starter` 无 MCP tool 定义文件。
- **UNKNOWN / 无 LICENSE**：0 个。

产出文件：`INVENTORY.md`、`inventory.json`（UTF-8 / LF）。

## 补记 · 2026-11-25

> 本节仅追加，上文 12 条仓库记录及第 5/6 节结论均保留不改。操作范围：新增克隆 `ae-motion`、对 `upstream/adobe-skills` 执行长路径检出修复、只读核验 PR #62；未修改任何上游源码、未安装依赖、未修改 AE 配置。

### A. 新增候选 `ae-motion`（dha-aa/ae-motion）

- **URL**：https://github.com/dha-aa/ae-motion.git
- **clone**：`git clone --depth 1 --single-branch ... upstream/ae-motion` 成功（退出码 0，单次执行，未重试）。
- **HEAD SHA**：`dbb161682f79c3040ecc0076f5d5fc42e160ab1e`；`git log -1 --format='%cI %s'` = `2026-11-24T18:54:00+05:30 Merge pull request #64 from dha-aa/release-2.27.2`（即 2.27.2 发版合并提交）。
- **许可证（实读，确认 MIT）**：`LICENSE` 前 3 行 = `MIT License` / 空行 / `Copyright (c) 2026 dha-aa`；`package.json:13` = `"license": "MIT"`；`README.md:106` = `## License`、`README.md:108` = `MIT → LICENSE`。全仓仅 `LICENSE` 一个许可证文件。SPDX = **MIT**。
- **顶层清单**：DIR `.claude`, `.github`, `docs`, `host`, `panel`, `scripts`, `src`, `test`；FILE `.editorconfig`, `.gitignore`, `AGENTS.md`, `CHANGELOG.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `INSTALL.md`, `LICENSE`, `README.md`, `package-lock.json`, `package.json`, `tsconfig.json`, `tsconfig.host.json`, `tsconfig.host-emit.json`, `tsconfig.tools.json`。**无顶层 `skills/` 目录**。
- **skills / SKILL.md**：**有**。`.claude/skills/run-ae-motion/SKILL.md`（另有 `driver.ts`），全仓 SKILL.md 共 1 个。
- **`review_motion` / `ae_check` 类自检工具**：`review_motion` 是已注册的 MCP 工具（`src/tools/motion.ts`、`host/commands/motion.ts`、`src/tools/index.ts` 实读），2.27.2 配套新增 host 命令 `review_text`；**未找到字面 `ae_check` 文件或字符串**。等价自检工具实读存在：`scripts/check.ts`（`node scripts/check.ts --ae`，见 `INSTALL.md:80`、`docs/setup.md:99`）、`test/static-checks.ts`（`EXPECTED_TOOLS` 与 `tools/list` 对齐、ES3 lint）、`test/live/run.ts`（live 回归）、`test/check-script.test.ts`。
- **AE 27.0 相关字符串**：**有**，集中在崩溃修复链路。实读命中：`CHANGELOG.md:8`、`host/CLAUDE.md:47`、`test/live/run.ts:444`、`src/tools/motion.ts:70`、`host/commands/motion.ts:342/366/717`、`test/mock-motion.test.ts:99/482`、`test/server.test.ts:836`。`test/check-script.test.ts:39/40` 的 `27.0` 是 prefs 版本目录名（用于版本排序 `"26.10 > 26.5, 27.0 skipped"`），非实机证据。
- **tool 定义文件路径与数量级**：`src/tools/*.ts` 共 **17** 个定义/注册文件（`animate/audio/batch/design/index/inspect/layers/masks/meta/motion/output/project/registry/scene3d/schemas/scripting/timeline.ts`），配套 `host/commands/*.ts`、`src/tools/registry.ts`、`src/guide.ts`、`docs/tools.md`。`docs/tools.md:3` 实读 "80 tools in all: the 79 a client sees with every group shown, plus `load_tools`"；`CHANGELOG.md:18`（2.27.0）实读 "all 79 tools" → 数量级约 **80 个工具**。
- **Adobe 专有二进制**：**0 命中**（`.aex/.dll/.zxp/.pkg/.exe` 及 `.dmg/.msi/.so/.dylib/.bundle/.node` 全仓扫描，排除 `.git`）→ `contains_adobe_binaries = false`。
- **体积**：1301324 bytes / 112 文件（排除 `.git`，Python 实算）。
- **形态**：stdio MCP server + HTTP `127.0.0.1` + token 桥接 CEP 面板（`panel/main.js`、`src/bridge.ts`、`docs/setup.md:89` 端口 47670-47690）→ ExtendScript（`host/` → `panel/host/host.jsx`）。

### B. `adobe-skills` 长路径检出修复

- **尝试 1**：`git -c core.longpaths=true checkout -- .` → 失败，原文 `error: pathspec '.' did not match any file(s) known to git`（该仓库 index 在上次部分检出后处于全量 staged-deletion 状态，`git status --porcelain` 2949 行均为 `D `）。
- **尝试 2**：`git -c core.longpaths=true reset --hard HEAD` → **成功**（退出码 0；`Updating files: 100% (2949/2949), done.` / `HEAD is now at 6974af8 ...`）。仅作用于 `upstream/adobe-skills`，未对其它目录执行；共 2 次尝试，未用其它方式绕过。
- **修复后复核**：`git ls-tree -r --name-only HEAD` = 2949，工作树文件 = 2949，`git status --porcelain` = 0 行，缺失文件 = 0；此前失败的 3 个超长路径文件（最长 193 字符）均已落盘并 `os.path.isfile` 验证为 True。上文第 5 节「唯一失败仓库」及 `inventory.json` 原条目保留不改，仅作为历史记录。
- **HEAD SHA**：`6974af8eeefb84c914a4b6986ef5d79961e60a66`；**最后提交时间**：`2026-11-25T08:05:37+01:00`；提交信息 `chore(deps): update dependency @openai/codex to v0.170.0 (#819)`。
- **LICENSE 前 3 行（实读）**：`                                 Apache License` / `                           Version 2.0, January 2004` / `                        http://www.apache.org/licenses/`。**SPDX = Apache-2.0**（`package.json:33` = `"license": "Apache-2.0"`，与 LICENSE 全文一致，非 MIT）。
- **顶层清单**：DIR `.claude-plugin`, `.cursor-plugin`, `.github`, `.idea`, `docs`, `plugins`, `scripts`；FILE `.boy-scout.json`, `.gitattributes`, `.gitignore`, `AGENTS.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `LICENSE`, `README.md`, `SECURITY.md`, `package-lock.json`, `package.json`, `plugin.release.config.cjs`, `release.config.cjs`, `renovate.json`。`plugins/` 下 11 个产品目录：`adobe-analytics`, `adobe-cja`, `adobe-for-developers`, `aem`, `app-builder`, `commerce`, `creative-cloud`, `semrush`, `stardust`, `web`, `workfront`，各含 `skills/`。
- **是否含 After Effects 相关 plugin/skill**：**否**。全仓文件名 `*after*effect*` 0 命中，全仓内容字符串 `After Effects` 0 命中（Grep 实读）；`ae_version_strings = []`。按既定口径仍**仅作参考、不纳入运行时**。
- **体积（修复后）**：25565613 bytes / 2949 文件（Python 实算，排除 `.git`）。

### C. 关键证据核验：PR #62（只读网络 / git，未写仓库文件）

- **URL**：https://github.com/dha-aa/ae-motion/pull/62 ；API：https://api.github.com/repos/dha-aa/ae-motion/pulls/62
- **元数据（GitHub API 实读，2026-11-25 查）**：title `Fix review_motion crashing After Effects 27.0`；author `lowrezlab`；state `closed` / `merged = true`；`created_at = 2026-11-23T16:47:14Z`；`merged_at = 2026-11-24T04:55:10Z`；`updated_at = 2026-11-24T04:55:11Z`；`merge_commit_sha = 97b7ea1cc394327777222dd19642c3b34f96e5b9`。
- **是否 33/33 live 回归（原文，PR `Verified` 段）**："Live, After Effects 27.0 on macOS, on the 2.26.0 base: four full reviews in a row of a 61-layer comp and a 141-layer comp, each followed by a clean stress check. Before the fix, both comps crashed After Effects every time. `test/live/run.ts` passed 33/33." → **是**，但仅限 **macOS / AE 27.0 / 2.26.0 基线**。
- **CHANGELOG 2.27.2 关键句**：本地 `CHANGELOG.md:5-8` 实读 `## 2.27.2 — 2026-11-24` / `### Fixed` / "- `review_motion` no longer crashes After Effects 27.0. ..." → **该句确实存在**于已发布的 2.27.2。需区分：PR #62 正文只写 "with a `CHANGELOG.md` entry under Unreleased" 且 "The version is unchanged and nothing is tagged, as CONTRIBUTING.md asks."；`2.27.2` 版本号是随后 `release-2.27.2`（PR #64，即本次 clone 的 HEAD）才定版，PR #62 自身未标版本号。
- **PR 自列 `Not verified`（原文）**："Live tests on the rebased branch (2.27.1 plus this fix). Only the 2.26.0 base was run live." / "Windows, and After Effects versions before 26.3."
- **是否构成「AE 27.0 完整兼容性认证」：否。** 按证据只能算 **单一平台（macOS）、单一版本（AE 27.0）、单一崩溃点（`review_motion` 在含文本图层 comp 上读取 TextDocument 导致 ExtendScript 内存损坏/崩溃）的局部 live 回归修复验证**：2.26.0 基线上 `test/live/run.ts` 33/33，另加 rebase 分支的 `npm test`（17 个测试文件）与 `npm run typecheck` 静态验证。理由：① 仅 macOS，PR 明确 "Windows" 未验证；② 仅 AE 27.0，"After Effects versions before 26.3" 未验证；③ 验证对象是 `review_motion` 一条崩溃路径，不是全部约 80 个工具 / 全部 API 的兼容性矩阵；④ rebase 到 2.27.1+fix 的分支未跑 live，已发布的 2.27.2 本身亦无独立 live 回归记录；⑤ 无 Adobe 官方认证、签署或兼容性清单。

### D. 写入说明

- `INVENTORY.md`：末尾追加本节「补记 · 2026-11-25」，上文内容保留不改。
- `inventory.json`：数组末尾**追加 2 条记录**（`ae-motion` 新增、`adobe-skills` 修复后复核），字段与结构同原有 12 条；**未删除、未改写任何原有条目**。刻意保留两条同名 `adobe-skills`（前者为部分检出历史记录，后者为长路径修复后复核记录，复核条 `notes` 首行已标注；复核条的 `transport` / `panel` / `tool_files` 沿用原条目实读结论、本次未重新统计）。JSON 仍有效，无需另写 `inventory_addendum.json`。

