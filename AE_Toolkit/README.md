[Field safety iteration](docs/FIELD_ITERATION.md) · [Guarded property paths](docs/PROPERTY_PATHS.md) · [Retained stdio reconnect](docs/RETAINED_STDIO_RECONNECT.md)

# 帧伴 FrameMate v0.2.10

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

安装请下载 Windows 发行包（文件名以 _dist.zip 结尾）。公开发行版可直接下载。共享连接仅在本地记录反馈，不自动上传；其他显式模式仍使用私有目标验证。

在 帧伴 FrameMate面板点「检查更新」。有新版时再点「更新到 v…」。更新不会主动关闭 AE。详情见[安装与更新](docs/MANUAL.md)。

## 第一次使用

按说明书装好依赖和 CEP 扩展，启用连接器，打开目标工程。直接说「读一下当前合成和我选中的关键帧」。选择自动跟随，当前合成无需退回父级。要看改动，用 `frame.preview` 查看内存工程的指定帧。

Agent 用 `ae_status` 检查连接，`ae_catalog` 查参数，`ae_do` 执行，`ae_verify` 回读。每项任务结束后用 `ae_doctor({worklog:{...}})` 记录一次，摘要仅存本机，异常详情进入反馈队列。不便和缺失功能仍可单独提交体验反馈。客户端支持 MCP 资源时，可读 `aetoolkit://manual`、`aetoolkit://experience` 和 `aetoolkit://worklog`。 [工作日志](docs/WORKLOG.md)

安装技能时可按需选择 [AE 操作](skills/ae-toolkit/SKILL.md)、[连接诊断](skills/ae-bridge-doctor/SKILL.md) 和 [编辑与回读](skills/ae-safe-editing/SKILL.md)。

## Windows 多会话共享连接

Windows 前台模式默认由 AE 后台扩展启动并持有共享服务，各 MCP 客户端通过本机管道接入。所有客户端退出仍保持桥随 AE 存活。用 `ae_status` 核对 `bridge.mode`、`bridge.pid` 与 `connection.aeLifecycle`。AE 身份暂不可验证时暂停操作，不关闭 AE 或抢占连接。

安装后由独立 Node 执行 `node scripts/bridge-service.mjs configure-ae --node=<绝对 Node 路径>`，再在 AE 正常退出时安装已签名 CEP，下一次正常启动自动连接。旧 CEP 的当前进程迁移仅使用经过身份确认的按需任务。规范与边界见[共同维护与保存权限](docs/CURRENT_PROJECT_COLLABORATION.md)和[安装说明](docs/MANUAL.md)。
