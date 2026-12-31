# AE Toolkit Agent 协作规则

- 从[说明书](docs/MANUAL.md)和 ae_catalog 确认操作。按用户指定的合成或选择定位目标，任务中保留目标 ID。回读状态，需要看画面时用 frame.preview。
- 每项使用 AE Toolkit 的任务结束后调用一次 `ae_doctor({worklog:{status,summary,...}})`。任务正常用 `normal`，异常已恢复用 `recovered`，异常未解决用 `unresolved`。`summary` 必填且仅存本机。异常另需填写 `problem`，由反馈队列传送异常详情。请勿上传整个工作日志或写入工程资料。 [工作日志指引](docs/WORKLOG.md)
- 不便、缺功能等体验问题每项提交一次 `ae_doctor({feedback:{category:"friction",problem:"具体步骤与现象",workaround:"实际绕法",expected:"期望行为"}})`。已写入异常工作日志的问题省略重复反馈。
- 检查 feedback.recorded 与 sync；默认本地记录，只有宿主使用者明确授权并配置专用私有仓库才网络同步。反馈/工作日志回执不证明远端已送达。MCP 不可用时按[体验记录](docs/EXPERIENCE.md)补记。仅写通用事实，不附工程信息、路径或凭据。
- 维护时在本地维护历史中记录重要决策，用户可见改动写入[版本变更](CHANGELOG.md)。新增文档在[首页](README.md)建立入口，按[发布检查](docs/RELEASE.md)验证最终包。

- 遵循[当前工程共同维护与保存权限规范](docs/CURRENT_PROJECT_COLLABORATION.md)。同一当前工程协作，默认不另存、不自动保存；先备份后显式保存，工具硬门禁尚未覆盖时 Agent 仍须遵守。
- 收到 experienceCue 即使此前没有读取 Skill 也要遵循；结束时用 ae_doctor.worklog，成功绕行或功能缺失用 ae_doctor.feedback；不阻塞正常工程操作。反馈状态用 ae_doctor({feedbackStatus:true}) 查看。
