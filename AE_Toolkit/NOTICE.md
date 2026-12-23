# NOTICE · 归属与许可声明

本包是**整合产物**，不是单一许可证项目。请按下列层次理解归属；本文件不代替各上游 LICENSE 全文，也不构成法律意见。**v0.2.2 · 2026-11-26**。

1. **运行时唯一基座**：`Fansist/MCP` @ `9f4e095e554dc176600b4c7da35f007889d7c741`，**MIT**，Copyright (c) 2026 After Effects MCP contributors。
   - v0.1（**历史口径，已被 v0.2 取代**）：`ae-side/cep-bridge/` 下 6 个文件与 `ae-side/SECURITY.md` 当时是上游的 byte-for-byte 副本；v0.2 起其中 `panel.js` / `host.jsx` 已修改，见下一条。
   - **v0.2 修正**：`ae-side/cep-bridge/js/panel.js` 与 `jsx/host.jsx` **已被 AE Toolkit 修改**（pickup-ack、idempotency 缓存、8 个新 ES3 op、版本号）。其余 4 个 CEP 资产与 `SECURITY.md` 仍未改动。修改点与上游原件的对照逐条列于 `core/LICENSE-THIRD-PARTY.md`。
   - `core/src/types.ts`（v0.2 新增 ack / idempotency / stats 类型）、`core/src/config.ts`、`core/src/bridge.ts` 均为带修改的衍生文件；修改点逐条列于 `core/LICENSE-THIRD-PARTY.md`。
   - 再分发时必须随附该仓库的 `LICENSE` 全文（原件在 `upstream/fansist-mcp/LICENSE`）。

2. **API 形态参考（未复制源码）**：`ConformLabs/surehand-mcp` (**MIT**) 的 `server/src/tools/effects.ts` / `comp.ts` 用于核实 `ADBE Effect Parade` + `canAddProperty()`、`layer.applyPreset(File)`、`MarkerValue` / `markerProperty` 等 ExtendScript API 形态。v0.2 新增的 8 个 `host.jsx` 分支为 **AE Toolkit 独立编写**，未复制其源码、未引入其依赖；该仓库仍是 `reference` 角色，不进入运行时。

3. **参考仓库（12 个，未进入运行时）**：各自保留原许可证与版权声明，完整清单、SHA 与角色见 `docs/SBOM.md` / `docs/SBOM.json`。其中 `adobe/skills` 为 **Apache-2.0**；如再分发其文件须履行 §4(a)-(d)（含 NOTICE 条件义务）。

4. **本包新增整合代码**：`core/src/local.ts`、`policy.ts`、`registry.ts`、`tools.ts`、`errors.ts`、`server.ts`、`core/registry.json`、`core/test/host-jsx.test.mjs`、`scripts/pack.mjs`、`docs/`、`skills/`、`ae-side/AE27_PROBE.jsx`、`tools/ZXPSignCmd.exe` 的**使用脚本与报告**等，许可由项目所有者决定；本文件**不代为授予、也不擅自为上游代码重新授权**。Skills 的 frontmatter `license: MIT` 表示各 Skill 文档按 MIT 提供，不覆盖所引用上游材料的原许可。
   - `tools/ZXPSignCmd.exe` 是 **Adobe-CEP/CEP-Resources 官方组织的独立工具二进制**，仅在本机用于生成自签 `.zxp`，**不是**本包运行时组件，也不随 `scripts/pack.mjs` 生成的最小分发包分发；其许可按上游仓库单独处理。
   - `dist/*.zxp` 是本机自签的 CEP 安装包（含本包 AE 侧代码），`OS Trusted=false`；再分发时须同时说明自签边界。
   - **v0.2.2 弹窗补丁新增运行时依赖 `koffi@3.3.8`（MIT）**：`core/node_modules/koffi/LICENSE.txt` 实读为 `MIT License, Copyright (C) 2026 Niels Martignène`，其 win32-x64 预编译二进制由 `@koromix/koffi-win32-x64` 提供。仅用于 `core/src/dialog.ts` 的只读窗口枚举与单个 `PostMessageW`。符合 `docs/SBOM.json` 的 `allowedSpdx`。再分发时须随附该 LICENSE 全文。

5. **明确排除**：AGPL-3.0 / GPL / CC BY-NC-SA / 自定义非商用 / 无 LICENSE / Remotion 商业许可 / 路线不符项目，以及 Adobe 官方专有二进制（`MCP Server.aex`、`dvamcp.dll`、`com.adobe.dva.ae.mcp`）。`scripts/license-gate.mjs` 会 fail-closed 阻断。

6. **合同级约束**：Adobe Developer Additional Terms §5.8 禁止把 SDK/API 与 GPL 类软件合并/集成/共同使用；§3.4(b)/§5.1 限制 Sample Code 分发与逆向。落地前请由法务按实际签署的 Adobe 协议版本与司法辖区核对。

7. **商标**：Adobe® 与 After Effects® 为 Adobe Inc. 的商标。本包为 independent, unofficial tool，**not affiliated with or endorsed by Adobe**；不得使用 "certified" 或暗示背书，兼容表述请用 "for use with" / "compatible with"。本包已在**本机单台** AE 27.0 实机验证（`docs/LIVE_E2E_AE27.md`，41/41 与 45/45 两轮），但这是单机、单次、真实进程的端到端实跑，**不是 Adobe 兼容认证**，不得据此写 "certified" 或暗示全版本兼容。

8. **文档版权**：未整段复制 Adobe After Effects Scripting Guide 或任何官方文档；第三方技术要点均为改写并标注出处。

9. **敏感材料**：`tools/ae-toolkit-dev.p12`（开发用自签私钥）与 `tools/.p12pass`（明文密码）仅存本机，不提交版本库、不随分发包发布；`scripts/pack.mjs` 已显式排除。
