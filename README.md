# 帧伴 FrameMate · After Effects MCP

选中图层，说出想改的动作，在 AE 里看结果。

Windows · AE 2025 / 2026 / 2027。通过 5 个工具完成 50 项操作，支持原生动画、实时预览、选区协作和关键帧烘焙。

**[下载最新安装包](https://github.com/ZhouTengWong/AE-Toolkit/releases/latest)** · [说明书](AE_Toolkit/docs/MANUAL.md) · [项目首页](AE_Toolkit/README.md) · [更新日志](AE_Toolkit/CHANGELOG.md)

请下载帧伴 Windows 发行包（_dist.zip）。解压后按说明安装依赖与 CEP 扩展。面板内可检查更新。源码检出目录仅下载更新包，不覆盖开发文件。

## 协作与维护

- [反馈说明](AE_Toolkit/docs/EXPERIENCE.md) · [反馈分支](https://github.com/ZhouTengWong/AE-Toolkit/tree/feedback) · [工作日志](AE_Toolkit/docs/WORKLOG.md) · [发布流程](AE_Toolkit/docs/RELEASE.md)
- 任务摘要只写本机，运行 `node scripts/experience-report.mjs --remote-worklog` 汇总已恢复和未解决的异常。
- 新反馈默认提交至本私有库的 feedback 分支。需要成员自己的 GitHub 凭据与写权限。仅本机记录可设 AE_TK_FEEDBACK_SYNC=0。
- 在 AE_Toolkit 目录运行 `node scripts/experience-report.mjs --remote` 查看汇总，命令末尾可追加 YYYY-MM 限定月份。
- 开发环境使用 Node 24。进入 AE_Toolkit/core 后依次运行 `npm ci`、`npm run build`、`npm test`。发布验收另需签名工具和上游许可资料。用户数据、签名私钥和本机历史报告不入库。
