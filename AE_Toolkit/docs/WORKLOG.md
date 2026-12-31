# 常规工作日志

v0.2.8 起，能识别宿主时自动附上 AE 版本和构建号，无需手填。正常任务只记本机，异常反馈可按版本汇总。

[首页](../README.md) · [版本变更](../CHANGELOG.md) · [体验记录](EXPERIENCE.md) · [发布检查](RELEASE.md)

## 每项任务结束时记录

从 v0.2.7 起，使用 AE Toolkit 的 Agent 在每项任务结束时调用一次 `ae_doctor({worklog:{...}})`，读操作也记。按任务结束时的结果选状态。

- `normal` 表示过程正常。记录仅存本机。
- `recovered` 表示遇到异常后恢复，任务已完成。
- `unresolved` 表示异常仍未解决，影响任务完成或验收。

`summary` 必填，始终仅写本机。两种异常状态另需填写 `problem`，可补充 `operation`、`workaround`、`expected`。异常详情仅在使用者明确选择私有反馈同步时进入队列。同一异常只记录一次，使用不便和缺失功能仍走 `ae_doctor.feedback`。 [体验记录](EXPERIENCE.md)

```js
ae_doctor({worklog:{status:"normal",summary:"已读取并核对当前合成的选中关键帧"}})

ae_doctor({worklog:{
  status:"recovered", summary:"重连后完成预览", operation:"frame.preview",
  problem:"取帧请求超时", workaround:"重新连接后重试成功",
  expected:"取帧超时时显示可操作的错误提示"
}})
```

默认写入 `%USERPROFILE%\.after-effects-mcp\worklog.jsonl`。在工具包目录运行 `node scripts/experience-report.mjs --worklog` 查看本机记录。运行 `node scripts/experience-report.mjs --remote-worklog [YYYY-MM]` 查看远端异常，月份可省略。支持 MCP 资源的客户端可读取指引 `aetoolkit://worklog`。

日志只写必要事实。请勿上传整个日志或把日志写入工程资料。日志和反馈均省略工程内容、路径及凭据。


v0.2.11-rc.2：工具结果直接提醒登记，首次操作自动记录本地活动区间，成功工作日志确认该区间。--coverage 查看未确认区间；不把会话断开当作任务完成，不自动生成主观意见。
