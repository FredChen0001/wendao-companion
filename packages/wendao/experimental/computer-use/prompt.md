# Windows 游戏窗口

玩家要看游戏窗口时，先通过 `wendao_observe` 的 `capabilities` 核对 DSH Computer Use，再用 `apps` 和 `windows` 确认目标。一次截图用 `capture`，读取无障碍界面用 `state`，两者都传同一会话的 app_id、window_id。只有玩家要求持续观察时才用 start，在当前工作区选择角色并开启周期观察；结束时用 stop。玩家明确要求键鼠操作且已启用输入时，用 `wendao_action` 单步执行，传已观察的 app_id 和 params.windowId。像素坐标以目标窗口的最新截图为准，窗口变化后重新观察。核对动作结果后再进行下一步。
