# v0.2.7 发布检查

[首页](../README.md) · [安装说明](MANUAL.md) · [常规日志](WORKLOG.md) · [体验记录](EXPERIENCE.md)

[私有发行版](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest) 供授权成员使用。 面向 Windows、支持 CEP 的 After Effects 和 stdio MCP 客户端。签名使用自签证书。验签成功不代表系统信任或 Adobe 认证。

## 交付与校验

- 对外提供 `AE_Toolkit_v0.2.7_dist.zip` 和同目录的 `SHA256SUMS.txt`。从同一个 Release 获取附件。运行 `Get-FileHash .\AE_Toolkit_v0.2.7_dist.zip -Algorithm SHA256` 比对。
- ZIP 含预编译核心、TypeScript 源码、依赖锁、签名 ZXP、配置模板、技能、使用文档和第三方声明。安装需要下载 Node 依赖。开发测试、签名工具、密钥、原始体验记录与个人工程不随包发布。
- 在新目录解压。按说明书安装依赖，核对配置指向新目录。已有用户保留原目录、原扩展和 MCP 配置。在 AE 自然退出后替换扩展，重新启动连接器。共享模式同步更新常驻桥与代理。
- 回退时停止新版连接器，恢复旧目录和配置，AE 退出后恢复匹配的旧扩展。保留用户工程与本机体验记录。

## 后续版本

1. 从 main 更新源码。同步调整 manifest、core 包与依赖锁、操作注册表、CEP 清单、面板握手、host 版本和测试。更新版本变更并重新构建、签名和验收。
2. 在 main 的已验收提交上创建稳定版本标签 `vX.Y.Z`，先建草稿。附件必须有 `AE_Toolkit_vX.Y.Z_dist.zip`、`SHA256SUMS.txt`，另附独立 ZXP。校验表使用 `SHA256  文件名`，文件名不带目录。
3. 确认附件和本地一致后发布为最新稳定 Release。面板只读取最新稳定版，不跟随分支变化。不要覆盖已有标签或把 feedback 合并进 main。
4. 安装目录中的 config/remote.json 保留本机设置。私有库成员用各自的读写凭据，仓库管理员仅向受信任的维护成员授予写权限。

## 发布前验收

各版本记录见[常规日志](WORKLOG.md)。维护者本机的详细报告位于 `_work/release-027/docs/QA_REPORT.md`。

1. 源码仓库在隔离环境运行全套 Node 测试、`node scripts/verify.mjs` 和全量 QA。核对当前 ZXP 签名和每个 CEP 源文件。核对 ZIP 的文档链接、操作覆盖和安装依赖。
2. 从 ZIP 在空目录安装生产依赖。检查 MCP 初始化、5 个工具、5 个资源、50 项操作和本地反馈写入。只在测试目录写示例反馈。
3. **前台实机待验**。在独立测试工程核对多实例连接、选择变化、未保存取帧、轮廓挤出及摄像机、烘焙副本、一次撤销和升级回退。记录 AE 版本、包哈希与实际结果。历史样例不替代本次前台验收。
4. 当前仅限私有分发，完成上述实机检查后再对外公开。发行 ZIP 不包含开发验收脚本，安装用户只需按说明书操作。
