# Windows Computer Use · 暂存开发

目标宿主为 DSH `0.2.3-alpha.3`。本目录位于默认 TypeScript 源码目录之外，默认打包入口和插件发布文件清单均排除此目录。

- `observer/` 保留 CUA 调度、截图与键鼠操作、周期观察和日志增量读取。
- `host-integration.patch` 保存原有配置、工具注册、截图渲染、工作区服务创建和卸载钩子。恢复开发时先在独立分支核对补丁上下文，可从仓库根目录运行 `git apply --check packages/wendao/experimental/computer-use/host-integration.patch`。
- `prompt.md`、`windows.patch.example.yml` 和 `WINDOWS-CASES.md` 分别保存对应的 Agent 指引、配置示例和实机验收步骤。

恢复实验构建时使用 Node.js `^24.22.3 || >=26.13.1`，将 DSH 依赖（包括 `@deepseek-ai/dsh-fs`）和宿主约束对齐 `0.2.3-alpha.3`，Cordis 用 `~4.2.0-alpha.2`、Schemastery 用 `~3.20.0-alpha.2`。已生成的 alpha.29 套件内有对应的包清单。重新接入宿主后，恢复提示词和配置，在 Windows 按本目录用例验收。

## 配置

在原生 Windows DSH 0.2.3-alpha.3 的「插件 → 更多」启用实验性 Computer use。通过 npm 启动的 DSH Web 需要另行准备同版本、对应架构的官方 Windows helper；完整解压后将 `cua-windows.helperPath` 指向实际 exe。标准会话直接使用官方默认配置。见 [Windows 提供方说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/packages/experimental/cua-windows/README.zh.md)。

`observeEnabled` 只允许启动周期观察；仍需明确选择角色与窗口并调用 start。`inputEnabled` 控制辅助输入，默认关闭。日志必须列入 `allowedLogPaths`，其他文件不会自动扫描。

## 主动观察的当前行为

周期观察绑定发起它的 DSH Session 和选定角色。日志通过 DSH filesystem 解析和白名单匹配后，以本机增量读取器处理 UTF-8 内容、未完成行、截断和轮转；暂不支持远程 filesystem provider。

`wendao_observe(status)` 显示当前会话可直接调用的 `computer_use_entry`；`capabilities` 实际查询 helper 的平台、屏幕状态和支持的方法。标准会话使用官方 `cua_run_code`，直接提供原生 `cua` 的会话则走该入口。若预设只暴露外层 `run_code`，请切到标准会话使用问道这两个封装工具。两条路径都通过 DSH 的工具执行和授权，输入失败时不自动重放。
 
单次观察可依次调用 `apps`（运行中的应用）、`windows` 和 `capture`；也可用 `find_apps` 查安装的应用、用 `state` 读取选定窗口的无障碍树。使用截图像素坐标前先抓取目标窗口。开启 `inputEnabled` 后，`wendao_action` 可用同一会话已观察的 `app_id` 加 `params.windowId` 派发一个动作。返回后再观察窗口确认结果。

为避免原生 CUA 附件无界增长，自动截图按 `max(sampleMs, 3600000 / maxCapturesPerHour)` 间隔采样。默认上限 120 次/小时，对应约每 30 秒一次；日志按 sampleMs 轮询。模型分析只在有变化、Agent 空闲且满足 analysisIntervalMs 时触发。当前截图去重使用内容摘要，尚未实现像素级感知去重或 OCR。

观察启动时从日志末尾开始，不自动重放既有日志。改变所选角色会停止旧角色的观察。三次连续失败停止并保留错误状态。关闭插件会取消后台工作；暂停时也会取消本插件派发中的输入。

DSH 已保存的截图仍受 DSH 的附件策略管理，本插件不删除其共享附件。独立临时帧采集与 30 天证据清理仍是后续工作，不能把当前实现当作完整录像归档系统。

