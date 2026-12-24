# 帧伴 FrameMate v0.2.9

选中图层，说出想改的动作，在 AE 里看结果。

Windows · AE 2025 / 2026 / 2027 · [下载帧伴](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest) · [多版本配置与验证](docs/MANUAL.md#多版本使用)

通过 MCP 直接读写 After Effects。5 个工具，51 项操作，包含 45 条宿主操作和 6 条本地操作。

| 你要做什么 | 入口 |
| --- | --- |
| 安装、查参数、排障 | [用户说明书](docs/MANUAL.md) · [配置模板](config/mcp.json.example) |
| 看改了什么、记录任务结果 | [版本变更](CHANGELOG.md) · [工作日志](docs/WORKLOG.md) |
| 记录卡点、查看反馈 | [体验记录](docs/EXPERIENCE.md) · [Agent 规则](AGENTS.md) |
| 核对交付物、升级和回退 | [发布检查](docs/RELEASE.md) · [第三方声明](NOTICE.md) · [上游清单](upstream/INVENTORY.md) · [依赖清单](docs/SBOM.json) |
| 对接 MCP | [操作注册表](core/registry.json) · [接口约定](skills/ae-toolkit/references/wire-contract.md) · [环境变量](config/env.example) |

## 发行与更新

[下载最新版](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest) · [远端设置](config/remote.json)

安装请下载 Windows 发行包（文件名以 _dist.zip 结尾）。公开发行版可直接下载。反馈保存在本地，远端同步仅在配置指向有权限的私有仓库时启用。

在 帧伴 FrameMate面板点「检查更新」。有新版时再点「更新到 v…」。更新不会主动关闭 AE。详情见[安装与更新](docs/MANUAL.md)。

## 第一次使用

按说明书装好依赖和 CEP 扩展，启用连接器，打开目标工程。直接说「读一下当前合成和我选中的关键帧」。选择自动跟随，当前合成无需退回父级。要看改动，用 `frame.preview` 查看内存工程的指定帧。

Agent 用 `ae_status` 检查连接，`ae_catalog` 查参数，`ae_do` 执行，`ae_verify` 回读。每项任务结束后用 `ae_doctor({worklog:{...}})` 记录一次，摘要仅存本机，异常详情进入反馈队列。不便和缺失功能仍可单独提交体验反馈。客户端支持 MCP 资源时，可读 `aetoolkit://manual`、`aetoolkit://experience` 和 `aetoolkit://worklog`。 [工作日志](docs/WORKLOG.md)

安装技能时可按需选择 [AE 操作](skills/ae-toolkit/SKILL.md)、[连接诊断](skills/ae-bridge-doctor/SKILL.md) 和 [编辑与回读](skills/ae-safe-editing/SKILL.md)。

## Windows 多会话共享连接

Windows 本机前台模式默认自动共享。第一条 MCP 会话拥有 CEP 连接，后续使用相同配置与策略的会话通过本机管道接入，各自记录目标工程。使用 `ae_status` 核对 `bridge.mode` 和 `bridge.pid`。如已有旧版独占连接器在运行，等该会话正常结束后新开会话加载新版。

需要桥接进程独立于客户端运行时，可在工具包目录执行 `node scripts/bridge-service.mjs preflight`、`node scripts/bridge-service.mjs install` 和 `node scripts/bridge-service.mjs start`，再用 `--shared` 接入。需要独占模式时设 `AE_TK_BRIDGE_MODE=standalone`。
