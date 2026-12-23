# AE Toolkit Agent 协作规则

- 从[说明书](docs/MANUAL.md)和 ae_catalog 确认操作。按用户指定的合成或选择定位目标，任务中保留目标 ID。回读状态，需要看画面时用 frame.preview。
- 每次使用都检查是否遇到故障、不便、缺功能、意外结果、额外重试或绕路。每个新问题默认提交一次 ae_doctor({feedback:{category:"friction",problem:"具体步骤与现象",workaround:"实际绕法",expected:"期望行为"}})。任务成功也记录，不打断用户，不重复提交相同现象。无问题不填。
- 检查 feedback.recorded。新记录默认同步到私有反馈分支，本机写入回执不能证明远端已经送达。MCP 不可用时按[体验记录](docs/EXPERIENCE.md)补记。只写必要事实，区分观察和推测，不附工程内容或凭据。
- 维护时将重要决策追加到[常规日志](docs/WORKLOG.md)，用户可见改动写入[版本变更](CHANGELOG.md)。新增文档在[首页](README.md)建立入口，按[发布检查](docs/RELEASE.md)验证最终包。
