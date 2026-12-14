# 维护说明的语言

- Git commit titles and bodies use English, as requested by the user.
- 固件发布标题、更新说明、修复说明和面向用户的修改摘要使用简体中文。
- 插件名称、命令、文件路径、版本号和提交编号保留原文，便于核对。
- Automatically generated package commit messages also use English.
- RELEASE_NOTES.md 只记录相对上次已发布版本的新增、修改和删除；不累计历史过程、旧版功能或测试流水。发布后为下一版本重新整理。历史说明保存于 docs，运行中构建的补充说明放在 docs/releases/<完整源码SHA>.md，不以新分支版本冒充旧构建。
- docs/FIRMWARE_HISTORY.md 按版本保存已发布固件的实际发布时间及更新内容；新 Release 正文顶部先放该文档链接，下面列本版改动。发布成功后自动补入历史，时间取 GitHub published_at（明确标注 UTC），未发布运行不预填版本或时间。
- `cloud-build-stock-accel-port` 实验固件从 `v2.3.2` 开始。每发布一个新版本，将上一版已发布实验固件的补丁号加一（`v2.3.3`、`v2.3.4`）。失败、重跑及同版补传沿用预定版本号。Release 标题、更新说明、两槽 ZIP 内的说明和发布历史统一使用该版本，并注明构建分支。Git 标签使用 `stock-accel-port-vX.Y.Z` 并指向实际通过产物核验的源码提交。实验版使用预发布，`cloud-build` 正式版的版本序列独立。
- 固件源码和编译工作在 cloud-build 分支进行；main 的修改范围须遵守用户授权。

## 固件编译授权

- 固件仅通过 GitHub Actions 的 `workflow_dispatch` 手动编译。保留手动入口，推送代码时不启动编译。
- 只有用户在指定的编译会话明确要求「开始编译」时，才启动或重跑固件构建。其他会话只负责修复、验证并推送代码。
