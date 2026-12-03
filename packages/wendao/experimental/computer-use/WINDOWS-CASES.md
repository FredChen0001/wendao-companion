# 原生 Windows Computer Use（DSH 0.2.3-alpha.3）

**准备**

在标准主会话开启官方 Computer use，按其指引配置与架构匹配的 helper，打开记事本的空白测试文档。

**验收步骤**

1. **会话与能力**　用 `wendao_observe` 的 `status` 检查会话入口，用 `capabilities` 核对 Windows、权限与方法。关闭官方组件后应报告入口不可用，再启用后可继续。
2. **窗口与截图**　调用 `apps`，选记事本，再调用 `windows`。批准 DSH 的应用请求后，用返回的窗口 ID 调用 `state` 与 `capture`，核对截图、尺寸和窗口内容。拒绝授权时应返回失败。
3. **桌面输入**　在问道关闭输入时要求输入测试文本，应得到 `INPUT_DISABLED`。启用输入并选定测试窗口后，用 `wendao_action` 的 `typeText` 输入指定文本。参数为观察时的 `app_id` 以及 `params` 中的 `windowId`、`text`，再用 `capture` 核对。对旧窗口 ID 的失败调用应只派发一次。
4. **周期观察**　选定测试角色、开启周期观察，使用相同标识 `start`，查看 `status` 的采样计数，再 `stop` 核对 `running`。更换工作区或会话后重新选择应用。仅需单次截图时无需开启周期观察。
